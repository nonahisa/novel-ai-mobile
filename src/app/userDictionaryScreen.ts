import { noteFailure } from "../platform/failureLog";
import { FILE_MAX, UserDictionary, addWords, decodeWords, parseWords, type UserWord } from "../platform/userDictionary";
import { askChoice, tell } from "./dialog";
import { element, openWindow } from "./learningDialog";
import { escapeHtml } from "./menuScreen";

/**
 * **ユーザー辞書の画面**（`#/userDictionary`。自前のキーボードの［形］→［ユーザー辞書］）。文と並びは、作者が選んだ見本のとおり
 * （D0357。`docs/試作/辞書連携の案2/見本.png` の B-2〜B-4）。見本に無いのは、削除の確かめ・読めなかったとき・足す語が無いときの文
 */
const INTRO = `<p>登録した語を、どの作品でも変換の候補に表示します。登録した語は、この端末にだけ保存します。</p><p>パソコンの Rittoku IME の［辞書］で書き出したファイルを、この端末に保存してから選択してください。</p>`;
const ADD = `<button type="button" class="ud-button" data-ud="add">ファイルから追加</button>`;
const NO_WORDS = "このファイルには、追加できる語がありません。";
const SAVE_FAILED = "ユーザー辞書を保存できませんでした。もう一度お試しください。";

/** 一度に描く語の数。続きは、一覧の終わりが見えたら足す */
const PAGE = 200;

/** 読みか単語に `query` を含む語（読みはカタカナで探しても当たる） */
export function findWords(words: readonly UserWord[], query: string): readonly UserWord[] {
  const text = query.trim();
  if (text === "") return words;
  const kana = parseWords(`${text}\t-`).words[0]?.reading ?? text;
  return words.filter((word) => word.reading.includes(kana) || word.surface.includes(text));
}

const rowHtml = (word: UserWord, index: number) =>
  `<li><span class="ud-reading">${escapeHtml(word.reading)}</span><b>${escapeHtml(word.surface)}</b><i>${escapeHtml(word.pos)}</i><button type="button" data-ud="remove" data-index="${index}" aria-label="「${escapeHtml(word.surface)}」を削除">×</button></li>`;

/** 足す前の窓の文（B-3）。見本の2文は、どちらも在るときだけ */
export function addingText(known: number, bad: number): string {
  return `${known > 0 ? `登録済みの ${known}語は、そのまま残します。` : ""}${bad > 0 ? `読み込めない行が ${bad}行あり、追加しません。` : ""}`;
}

export function mountUserDictionary(slot: HTMLElement, stillHere: () => boolean, dictionary = new UserDictionary()): void {
  let words: UserWord[] | undefined;
  let shown: readonly UserWord[] = [];
  let drawn = 0;
  /** 書いている・窓で訊いているあいだは、次の操作を受けない */
  let busy = false;
  let watch: IntersectionObserver | undefined;

  const drawMore = () => {
    const list = slot.querySelector("#udList");
    if (!list || drawn >= shown.length) return;
    list.insertAdjacentHTML("beforeend", shown.slice(drawn, drawn + PAGE).map((word, i) => rowHtml(word, drawn + i)).join(""));
    drawn = Math.min(shown.length, drawn + PAGE);
  };
  const drawList = () => {
    shown = findWords(words!, slot.querySelector<HTMLInputElement>("#udFind")?.value ?? "");
    drawn = 0;
    slot.querySelector("#udCount")!.textContent = `${shown.length}語`;
    const list = slot.querySelector<HTMLElement>("#udList")!;
    list.innerHTML = "";
    list.hidden = shown.length === 0;
    drawMore();
  };
  const draw = () => {
    watch?.disconnect();
    if (!words) return;
    if (words.length === 0) {
      slot.innerHTML = `<div class="ud-page">${INTRO}${ADD}</div>`;
      return;
    }
    slot.innerHTML =
      `<div class="ud-page">${ADD}<input class="menu-search" id="udFind" type="search" autocomplete="off" placeholder="読みか単語で検索" aria-label="読みか単語で検索" />` +
      `<p class="ud-note" id="udCount" role="status"></p><ul class="ud-list" id="udList"></ul><div id="udEnd"></div>` +
      `<p class="ud-note">削除しても、パソコンの辞書からは削除しません。</p><button type="button" class="ud-button danger" data-ud="clear">すべて削除</button></div>`;
    slot.querySelector("#udFind")!.addEventListener("input", drawList);
    drawList();
    watch = new IntersectionObserver((seen) => {
      if (!stillHere()) return watch?.disconnect();
      if (!seen.some((one) => one.isIntersecting)) return;
      drawMore();
      // 足しても終わりが見えたままのことがあるので、見直させる
      const end = slot.querySelector("#udEnd");
      if (end && drawn < shown.length) {
        watch!.unobserve(end);
        watch!.observe(end);
      }
    }, { rootMargin: "400px" });
    watch.observe(slot.querySelector("#udEnd")!);
  };

  /** 書けてから画面を替える。書けなければ、いまの語のまま */
  const save = async (next: UserWord[]): Promise<boolean> => {
    try {
      await dictionary.write(next);
    } catch (error) {
      noteFailure("ユーザー辞書の保存", error);
      await tell(SAVE_FAILED);
      return false;
    }
    words = next;
    return true;
  };
  const addFrom = async (file: File): Promise<void> => {
    const text = file.size > FILE_MAX ? undefined : decodeWords(new Uint8Array(await file.arrayBuffer()));
    const { words: read, bad } = text === undefined ? { words: [], bad: 0 } : parseWords(text);
    const { added, known } = addWords(words!, read);
    if (!stillHere()) return;
    if (added.length === 0) return tell(`${NO_WORDS}${known > 0 ? `登録済みの ${known}語は、そのまま残します。` : ""}`);
    const rest = addingText(known, bad);
    const answer = await openWindow(
      [
        element("h2", `${added.length}語を追加しますか`),
        element("p", file.name),
        ...(rest ? [element("p", rest)] : []),
        element("p", "短縮よみに登録した、住所やメールアドレスも含まれることがあります。", "learning-note"),
      ],
      [],
      [{ id: "no", label: "やめる" }, { id: "yes", label: "追加する", className: "primary" }]
    );
    if (answer === "yes" && (await save([...words!, ...added])) && stillHere()) draw();
  };
  const pick = (): Promise<File | undefined> =>
    new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".txt,text/plain";
      input.hidden = true;
      input.id = "udFile";
      const done = () => {
        const file = input.files?.[0];
        input.remove();
        resolve(file);
      };
      input.addEventListener("change", done);
      input.addEventListener("cancel", done);
      slot.querySelector("#udFile")?.remove();
      slot.append(input);
      input.click();
    });
  const run = async (action: string, index: number): Promise<void> => {
    if (action === "remove") {
      const word = shown[index];
      if (!word || !(await askChoice(`「${word.surface}」を削除しますか？`, "削除する", "やめる"))) return;
      const top = window.scrollY;
      if (!(await save(words!.filter((one) => one !== word))) || !stillHere()) return;
      if (words!.length === 0) return draw();
      // 見ていた所のまま、1行だけ減らす
      const many = drawn;
      drawList();
      while (drawn < Math.min(many, shown.length)) drawMore();
      window.scrollTo(0, top);
    } else if (action === "clear") {
      if (!(await askChoice(`ユーザー辞書の ${words!.length}語を、すべて削除しますか？`, "削除する", "やめる"))) return;
      if ((await save([])) && stillHere()) draw();
    }
  };
  slot.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-ud]");
    if (!button || busy || !words) return;
    const action = button.dataset.ud!;
    // 選ぶ画面を閉じた知らせが届かない端末があるので、選んでいるあいだは止めない
    if (action === "add") {
      void pick().then(async (file) => {
        if (!file || busy || !stillHere()) return;
        busy = true;
        await addFrom(file)
          .catch(async (error: unknown) => {
            noteFailure("ユーザー辞書のファイルの読み込み", error);
            await tell("ファイルを読み込めませんでした。もう一度お試しください。");
          })
          .finally(() => (busy = false));
      });
      return;
    }
    busy = true;
    void run(action, Number(button.dataset.index)).finally(() => (busy = false));
  });

  void dictionary.read().then(
    (read) => {
      if (!stillHere()) return;
      words = read;
      draw();
      slot.removeAttribute("aria-busy");
    },
    (error: unknown) => {
      noteFailure("ユーザー辞書の読み込み", error);
      if (!stillHere()) return;
      slot.removeAttribute("aria-busy");
      slot.innerHTML = `<div class="ud-page"><p class="flag warn long">ユーザー辞書を読み込めませんでした。アプリを開き直してください。</p></div>`;
    }
  );
}
