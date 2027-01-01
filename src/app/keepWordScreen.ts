import { noteFailure } from "../platform/failureLog";
import { isEditorWork } from "../platform/editorWorkspace";
import type { FileStore } from "../platform/fileStore";
import { addKeepWord, readKeepWordList, removeKeepWord, type KeepWordChange, type KeepWordList } from "../platform/keepWords";
import { KEEP_WORDS_FILE } from "../platform/proofreadCheck";
import { readWorkLayout } from "../platform/workScan";
import { isKeptWord, validateKeepWord } from "../shared";
import { askChoice, askText } from "./dialog";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { canKeepWord, kindOf, readProposals, writeProposals, type TypoProposal } from "./typoProposals";

/**
 * **指摘対象外**（2026-12-24 作者の答え「一覧と、指摘を見たその場の両方」。絵は `docs/試作/指摘対象外の案/`。本体の
 * `features/manageKeepWords.ts` と提案の［今後直さない］）。
 *
 * - 一覧（`#/keepwords/<作品>`）：［校正・メモ］→ 作品を見る → 指摘対象外。見直す・足す（右下の［＋］）・外す
 * - その場：誤字脱字・推敲・表記ゆれの指摘の［対象外］（{@link keepProposalWord}）。記録へ書けてから、指摘を一覧から外す
 * - AI は使わない。本文は1字も替えない。編集部の作品では見るだけ（作者の設定のため。見分けられないときも書かない）
 * - 本体の一覧の下に並ぶ「意図的とした食い違い」は、モバイル版に事実の照合が無いので出さない
 */
export interface KeepWordDeps {
  store: FileStore;
  toast: (text: string) => void;
  beforeWrite?: (path: string) => Promise<void>;
  /** いま同期している置き場 */
  busyRepos?: () => readonly string[];
  /** 取ってきた版と競合していて、まだ選んでいないファイル */
  undecidedConflicts: (root: string) => Promise<readonly string[]>;
}

const BUSY = "この作品は同期中です。完了後に、もう一度お試しください";
const isBusy = (deps: KeepWordDeps, root: string) => deps.busyRepos?.().includes(root.split("/")[0]!) ?? false;

/** 書いてよいかを見てから書く。書けなければ訳 */
async function write(deps: KeepWordDeps, root: string, run: (settingsDir: string) => Promise<KeepWordChange>): Promise<KeepWordChange> {
  try {
    if ((await isEditorWork(deps.store, root)) !== false) return { kind: "refused", detail: "編集部として受信した作品のため、指摘対象外は書き換えられません" };
    const { settings } = await readWorkLayout(deps.store, root);
    const path = `${settings}/${KEEP_WORDS_FILE}`.normalize("NFC");
    if ((await deps.undecidedConflicts(root)).some((item) => item.normalize("NFC") === path)) return { kind: "refused", detail: "指摘対象外の記録に競合が残っています。同期の画面で選んでから、もう一度お試しください" };
    if (isBusy(deps, root)) return { kind: "refused", detail: BUSY };
    return await run(settings);
  } catch (error) {
    if (error instanceof Error && error.message === BUSY) return { kind: "refused", detail: BUSY };
    noteFailure("指摘対象外", error, { 作品: root });
    return { kind: "refused", detail: "指摘対象外の記録を保存できませんでした。もう一度お試しください" };
  }
}

/** 書く直前に、もう一度同期中かを見る（確かめてから書くまでに、同期が始まることがある） */
const optionsOf = (deps: KeepWordDeps, root: string) => ({
  beforeWrite: async (path: string) => {
    await deps.beforeWrite?.(path);
    if (isBusy(deps, root)) throw new Error(BUSY);
  },
});

/**
 * 指摘の［対象外］：直す字を指摘対象外に足し、その指摘と、同じ作品でこの語を含むほかの指摘を一覧から外す
 * （直す字に含む物だけなので、どれも次に走らせても出ない。推敲と異字同訓の検知は文ぜんたいで見るが、もう出ている、ほかの字への
 * 指摘までは外さない）。書けなければ指摘は残す
 */
export async function keepProposalWord(deps: KeepWordDeps & { storage: Pick<Storage, "getItem" | "setItem"> }, id: string): Promise<void> {
  const item = readProposals(deps.storage).find((proposal) => proposal.id === id);
  if (!item || !canKeepWord(item)) return;
  const word = item.target.trim();
  const fileName = item.path.slice(item.path.lastIndexOf("/") + 1);
  const note = item.suggestion ? `「${item.suggestion}」への指摘を断った（${fileName}）` : `指摘を断った（${fileName}）`;
  const result = await write(deps, item.root, (settings) => addKeepWord(deps.store, settings, word, note, optionsOf(deps, item.root)));
  if (result.kind === "refused") return deps.toast(result.detail);
  const kept = [{ word, note: "", addedAt: "" }];
  const has = (other: TypoProposal) => other.id === id || (other.root === item.root && ["typo", "proofread", "notation"].includes(kindOf(other)) && isKeptWord(other.target, kept));
  const before = readProposals(deps.storage);
  // 表記ゆれの検知は組ごと外すので、同じ組のほかの書き方への指摘も外す（残すと、まとめて採ったときに片方だけが直る）
  const groups = new Set(before.filter((other) => kindOf(other) === "notation" && other.group && has(other)).map((other) => other.group));
  const covered = (other: TypoProposal) => has(other) || (other.root === item.root && kindOf(other) === "notation" && other.group !== undefined && groups.has(other.group));
  const after = before.filter((other) => !covered(other));
  writeProposals(deps.storage, after);
  const others = before.length - after.length - 1;
  deps.toast(`「${word}」を指摘対象外にしました${others > 0 ? `（ほかの指摘 ${others}件も外しました）` : ""}`);
}

/** 一覧の中身（DOM の無い試験で確かめる）。`editable` は作者の作品だけ */
export function renderKeepWords(list: KeepWordList, editable: boolean): string {
  if (list.kind === "unreadable") return `<p class="flag shu long">${escapeHtml(`指摘対象外の記録を読み込めませんでした：${list.detail}`)}</p>`;
  if (list.words.length === 0) return `<p class="menu-empty">指摘対象外の語はまだありません</p>`;
  return `<ul class="keep-words">${list.words
    .map(
      ({ word, note }) =>
        `<li><span>${escapeHtml(word)}${note ? `<small>${escapeHtml(note)}</small>` : ""}</span>` +
        (editable ? `<button type="button" data-keep-remove="${escapeHtml(word)}" aria-label="「${escapeHtml(word)}」を解除">解除</button>` : "") +
        `</li>`
    )
    .join("")}</ul>`;
}

export function mountKeepWords(screen: HTMLElement, deps: KeepWordDeps & { root: string; title: Promise<string>; stillHere: () => boolean }): void {
  const { root, store, stillHere, toast } = deps;
  screen.innerHTML =
    `${renderAppBar("指摘対象外", { back: true, subId: "keepWordSub" })}<div id="keepWordSlot" aria-busy="true"></div>` +
    `<button class="fab" id="addKeepWord" aria-label="指摘対象外の語を追加" hidden>＋</button>`;
  const slot = screen.querySelector<HTMLElement>("#keepWordSlot")!;
  const add = screen.querySelector<HTMLButtonElement>("#addKeepWord")!;
  const paint = async () => {
    let list: KeepWordList;
    let editable = false;
    try {
      const [{ settings }, title, editor] = await Promise.all([readWorkLayout(store, root), deps.title, isEditorWork(store, root).catch(() => "unknown" as const)]);
      editable = editor === false;
      list = await readKeepWordList(store, settings);
      if (!stillHere()) return;
      screen.querySelector<HTMLElement>("#keepWordSub")!.textContent = title;
    } catch (error) {
      noteFailure("指摘対象外（読み込み）", error, { 作品: root });
      list = { kind: "unreadable", detail: error instanceof Error ? error.message : String(error) };
    }
    if (!stillHere()) return;
    slot.innerHTML = renderKeepWords(list, editable);
    slot.removeAttribute("aria-busy");
    // 読めない記録には足さない（作者が書き足した語を消さない）
    add.hidden = !editable || list.kind !== "words";
  };
  /** 書いているあいだ（続けて押しても、窓を2つ出さない） */
  let busy = false;
  const act = async (run: () => Promise<{ text: string; refused?: true } | undefined>) => {
    if (busy) return;
    busy = true;
    try {
      const told = await run();
      // 書けなかったことは、画面を離れていても知らせる（足したつもりのままにしない）
      if (told && (told.refused || stillHere())) toast(told.text);
      if (stillHere()) await paint();
    } finally {
      busy = false;
    }
  };
  add.addEventListener("click", () =>
    void act(async () => {
      const word = await askText("指摘しない語", { okLabel: "次へ", placeholder: "例：はよ", validate: (value) => validateKeepWord(value) ?? undefined });
      if (word === undefined || !stillHere()) return undefined;
      const note = await askText(`「${word.trim()}」を指摘しない理由`, { okLabel: "追加", placeholder: "例：姉の口癖", note: "空のままでも追加できます" });
      if (note === undefined || !stillHere()) return undefined;
      const result = await write(deps, root, (settings) => addKeepWord(store, settings, word, note, optionsOf(deps, root)));
      return result.kind === "refused" ? { text: result.detail, refused: true } : result.kind === "same" ? { text: `「${word.trim()}」は、すでに入っています` } : undefined;
    })
  );
  slot.addEventListener("click", (event) => {
    const word = (event.target as HTMLElement).closest<HTMLElement>("[data-keep-remove]")?.dataset.keepRemove;
    if (word === undefined) return;
    void act(async () => {
      if (!(await askChoice(`「${word}」を指摘対象外から解除します。次の校正から、また指摘します。`, "外す", "やめる")) || !stillHere()) return undefined;
      const result = await write(deps, root, (settings) => removeKeepWord(store, settings, word, optionsOf(deps, root)));
      return result.kind === "refused" ? { text: result.detail, refused: true } : undefined;
    });
  });
  void paint();
}
