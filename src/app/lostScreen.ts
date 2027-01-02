import { noteFailure } from "../platform/failureLog";
import { joinStorePath, type FileStore } from "../platform/fileStore";
import { hideLost, listLost, putBack, type LostStory } from "../platform/storyRoll";
import { storyNameFromPath } from "../platform/storyName";
import { listSaves, restoreSave, type StorySave } from "../platform/storySaves";
import { WORK_CONFIG_PATH } from "../platform/memoMarkers";
import { readWorkLayout } from "../platform/workScan";
import { WorkZipProblem, fileSource, isOtherWork, openWorkZip, planFromZip, readZipEntry, type WorkZip, type ZipPlan } from "../platform/workZipRead";
import { askChoice } from "./dialog";
import { escapeHtml, renderAppBar } from "./menuScreen";

/**
 * **見つからない話の画面**（`#/lost/<作品>`・`#/lost/<作品>/<中の道>`・`#/lostzip/<作品>`。D0403「この形で作る」・D0405。記録 446章。
 * 見本は `docs/試作/端末だけの作品の守りの案.html`）。気づく所は `platform/storyRoll.ts`。
 *
 * **押すまで何も書かない。今ある話には触れない**（無いときだけ置く）。文字列で作る所は、DOM の無いテストでも確かめられる
 */
export const LOST_LABEL = "見つからない話";
export const HIDE_LABEL = "削除した話として非表示";
export const ZIP_RESTORE_LABEL = "書き出した ZIP から復元";

/** 話の一覧と同じ呼び方 */
const nameOf = (story: Pick<LostStory, "path" | "name">): string => story.name ?? storyNameFromPath(story.path);

const number = (value: number) => value.toLocaleString("ja-JP");
const field = (label: string, value: string) => `<p class="extract-field"><b>${label}</b>${escapeHtml(value)}</p>`;

/** 「1月2日 14:05」。今年でなければ年も */
export function savedWhen(at: number | undefined, now = new Date()): string {
  if (at === undefined) return "日時不明";
  const date = new Date(at);
  return `${date.getFullYear() === now.getFullYear() ? "" : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日 ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** ［作品］の一覧の印。開かないと、話が無くなったことに気づけなかった（2027-01-02 Mac の確かめ） */
export const lostFlagHtml = (count: number): string => (count > 0 ? `<span class="flag shu" data-lost-flag>${LOST_LABEL}：${count}</span>` : "");

/** 話の一覧の上の知らせ */
export function renderLostNotice(root: string, count: number): string {
  if (count === 0) return "";
  return `<div class="extract-missed lost-notice"><p>話のファイルが${count}つ見つかりません。</p><div><button type="button" data-lost="${escapeHtml(root)}">確認</button></div></div>`;
}

const storyCard = (story: LostStory, now: Date) => `<p class="extract-name">${escapeHtml(nameOf(story))}</p>${field("最後に確認した日", savedWhen(story.at, now))}${field("そのときの字数", `${number(story.chars)}字`)}`;

/** 2つ以上あるとき：どの話かを選ぶ */
export function renderLostList(stories: readonly LostStory[], now = new Date()): string {
  return `<ul class="extract-cards">${stories.map((story) => `<li><button type="button" class="extract-card lost-pick" data-lost-story="${escapeHtml(story.path)}"><span>${storyCard(story, now)}</span></button></li>`).join("")}</ul>`;
}

/** 1つの話：どこから戻すかを選ぶ */
export function renderLostStory(story: LostStory, found: { saves: readonly StorySave[]; unreadable: boolean }, chosen: string | undefined, lastExport: string, now = new Date()): string {
  const save = (one: StorySave) =>
    `<li><label class="extract-card"><input type="radio" name="save" data-save="${escapeHtml(one.id)}"${one.id === chosen ? " checked" : ""} /><div><p class="extract-name">${savedWhen(one.at, now)}${one.draft ? `<span class="extract-tag">保存していない書きかけ</span>` : ""}</p>${field("字数", `${number(one.chars)}字`)}${field("冒頭", one.head)}</div></label></li>`;
  const list = found.saves.length > 0 ? `<ul class="extract-cards">${found.saves.map(save).join("")}</ul>` : found.unreadable ? "" : `<p class="extract-empty">残っていません</p>`;
  return (
    `<div class="extract-card lost-one"><div>${storyCard(story, now)}</div></div>` +
    `<h2 class="extract-group">端末に残っている保存</h2>${list}` +
    (found.unreadable ? `<p class="extract-notice">読み込めない保存があります。もう一度開くと、読み込めることがあります。</p>` : "") +
    `<div class="lost-actions">${found.saves.length > 0 ? `<button type="button" class="primary" data-restore-save>この保存から復元</button>` : ""}` +
    `<button type="button" class="ghost" data-open-zip>${ZIP_RESTORE_LABEL}</button><p class="extract-notice">このアプリの［書き出す（ZIP）］で作った ZIP です。最後に書き出した日：${escapeHtml(lastExport)}</p>` +
    `<button type="button" class="ghost" data-hide-lost>${HIDE_LABEL}</button></div>`
  );
}

/** ZIP の中身を見てから戻す */
export function renderZipRestore(zip: Pick<WorkZip, "title" | "when"> & { source: { name: string } }, plan: ZipPlan, chosen: ReadonlySet<string>, now = new Date()): string {
  const cards = plan.found
    .map(
      ({ story, chars }) =>
        `<li><label class="extract-card"><input type="checkbox" data-zip-story="${escapeHtml(story.path)}"${chosen.has(story.path) ? " checked" : ""} /><div><p class="extract-name">${escapeHtml(nameOf(story))}</p>${field("字数", `${number(chars)}字`)}</div></label></li>`
    )
    .join("");
  const rows = (list: readonly (readonly [string, string])[]) => `<ul class="extract-kinds">${list.map(([name, note]) => `<li class="plain"><span>${escapeHtml(name)}</span><small>${note}</small></li>`).join("")}</ul>`;
  return (
    `<div class="extract-card lost-one"><div><p class="extract-name">${escapeHtml(zip.source.name)}</p>${field("作品", zip.title)}${field("書き出した日", savedWhen(zip.when, now))}${field("話", `${plan.stories}話`)}</div></div>` +
    `<h2 class="extract-group">${LOST_LABEL}</h2>` +
    (cards ? `<ul class="extract-cards">${cards}</ul>` : "") +
    (plan.absent.length > 0 ? rows(plan.absent.map((story) => [nameOf(story), "この ZIP にはありません"] as const)) : "") +
    (plan.present.length > 0 ? `<h2 class="extract-group">端末にある話（変更しません）</h2>${rows(plan.present.map(({ path, same }) => [storyNameFromPath(path), same ? "同じ内容" : "内容が違います"] as const))}` : "") +
    (cards ? `<div class="lost-actions"><button type="button" class="primary" data-restore-zip${chosen.size === 0 ? " disabled" : ""}>${chosen.size}話を復元</button></div>` : "")
  );
}

export const restoredText = (names: readonly string[]): string => (names.length === 1 ? `「${names[0]}」を復元しました` : `${names.length}話を復元しました`);

/** 選んだ ZIP（道に載せられないので、画面を移るあいだだけ持つ） */
let held: { root: string; zip: WorkZip } | undefined;

export interface LostDeps {
  store: FileStore;
  root: string;
  toast(text: string): void;
  stillHere(): boolean;
  lastExport: string;
  /** 1つの話の画面へ（1つしか無いときは、履歴を増やさない） */
  openStory(path: string, replace: boolean): void;
  openZip(): void;
  /** 話の一覧へ戻る。`restored`：戻した話がある */
  done(notice: string, restored: boolean): void;
}

function frame(screen: HTMLElement, title: string): HTMLElement {
  screen.innerHTML = `${renderAppBar(title, { back: true })}<div class="extract lost" id="lostSlot" aria-busy="true"></div>`;
  return screen.querySelector<HTMLElement>("#lostSlot")!;
}

const show = (slot: HTMLElement, html: string) => {
  slot.innerHTML = html;
  slot.removeAttribute("aria-busy");
};

export function mountLost(screen: HTMLElement, deps: LostDeps, path: string | undefined): void {
  const { store, root, toast, stillHere } = deps;
  const slot = frame(screen, LOST_LABEL);
  let story: LostStory | undefined;
  let saves: StorySave[] = [];
  let chosen: string | undefined;
  let busy = false;
  const act = (what: string, work: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    void work()
      .catch((error: unknown) => {
        noteFailure(what, error, { 作品: root });
        if (stillHere()) toast(error instanceof WorkZipProblem ? error.message : `${what}を完了できませんでした。もう一度お試しください`);
      })
      .finally(() => (busy = false));
  };
  const load = async () => {
    const lost = await listLost(store, root);
    if (!stillHere()) return;
    if (path === undefined) {
      if (lost.length === 1) return deps.openStory(lost[0]!.path, true);
      return show(slot, lost.length === 0 ? `<p class="extract-empty">${LOST_LABEL}はありません</p>` : renderLostList(lost));
    }
    story = lost.find((one) => one.path === path);
    if (!story) return show(slot, `<p class="extract-empty">「${escapeHtml(storyNameFromPath(path))}」は、話の一覧にあります</p>`);
    const found = await listSaves(store, root, story);
    if (!stillHere()) return;
    ({ saves } = found);
    chosen = saves[0]?.id;
    show(slot, renderLostStory(story, found, chosen, deps.lastExport));
  };
  void load().catch((error: unknown) => {
    noteFailure("見つからない話の確認", error, { 作品: root });
    if (stillHere()) show(slot, `<p class="extract-notice">確認できませんでした。もう一度開いてください。</p>`);
  });

  // ZIP を選ぶ欄。押すたびに作ると、選び終える前に片づけられて答えが届かないことがあるので、画面に置いておく
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = ".zip,application/zip,application/x-zip-compressed";
  picker.hidden = true;
  picker.id = "lostZip";
  screen.appendChild(picker);
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    picker.value = "";
    if (!file) return;
    act("ZIP の読み込み", async () => {
      const zip = await openWorkZip(fileSource(file));
      const title = (await readWorkLayout(store, root)).title;
      const createdAt = await store.readFile(joinStorePath(root, WORK_CONFIG_PATH)).then((bytes) => (JSON.parse(new TextDecoder().decode(bytes)) as { createdAt?: unknown }).createdAt, () => undefined);
      if (isOtherWork(zip, { title, ...(typeof createdAt === "string" ? { createdAt } : {}) })) {
        // 題を変える前の自分の ZIP かもしれないので、断らない（置くのは、話の無い所だけ）
        if (!stillHere() || !(await askChoice(`「${zip.title}」を書き出した ZIP です。「${title}」の話の復元に使いますか？`, "使う", "やめる"))) return;
      }
      if (!stillHere()) return;
      held = { root, zip };
      deps.openZip();
    });
  });

  slot.addEventListener("change", (event) => {
    chosen = (event.target as HTMLElement).dataset.save ?? chosen;
  });
  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("button");
    if (!target || busy) return;
    if (target.dataset.lostStory) return deps.openStory(target.dataset.lostStory, false);
    if (target.dataset.openZip !== undefined) return picker.click();
    const now = story;
    if (!now) return;
    const name = nameOf(now);
    if (target.dataset.hideLost !== undefined) {
      return act("非表示", async () => {
        if (!(await askChoice(`「${name}」を、削除した話として非表示にしますか？\n端末に残っている保存は削除しません。この画面からは復元できなくなります。`, "非表示", "やめる")) || !stillHere()) return;
        await hideLost(store, root, now.path);
        deps.done(`「${name}」を非表示にしました`, false);
      });
    }
    if (target.dataset.restoreSave !== undefined) {
      const save = saves.find((one) => one.id === chosen);
      if (!save) return;
      act("復元", async () => {
        const result = await restoreSave(store, root, now, save);
        deps.done(result === "restored" ? restoredText([name]) : `「${name}」は、すでに話の一覧にあります`, result === "restored");
      });
    }
  });
}

/** ZIP から戻す画面。選んだ ZIP が無ければ（開き直した・別の作品）、false */
export function mountLostZip(screen: HTMLElement, deps: LostDeps): boolean {
  const { store, root, toast, stillHere } = deps;
  if (held?.root !== root) return false;
  const { zip } = held;
  const slot = frame(screen, "ZIP から復元");
  let plan: ZipPlan | undefined;
  const chosen = new Set<string>();
  let busy = false;
  const failed = (error: unknown) => {
    noteFailure("ZIP から復元", error, { 作品: root });
    return error instanceof WorkZipProblem ? error.message : "ZIP を読み込めませんでした。もう一度選択してください。";
  };
  void listLost(store, root)
    .then((lost) => planFromZip(store, root, zip, lost))
    .then(
      (made) => {
        if (!stillHere()) return;
        plan = made;
        for (const { story } of made.found) chosen.add(story.path);
        show(slot, renderZipRestore(zip, made, chosen));
      },
      (error: unknown) => {
        const text = failed(error);
        if (stillHere()) show(slot, `<p class="extract-notice">${escapeHtml(text)}</p>`);
      }
    );
  slot.addEventListener("change", (event) => {
    const box = event.target as HTMLInputElement;
    if (!plan || !box.dataset.zipStory) return;
    if (box.checked) chosen.add(box.dataset.zipStory);
    else chosen.delete(box.dataset.zipStory);
    const button = slot.querySelector<HTMLButtonElement>("[data-restore-zip]")!;
    button.textContent = `${chosen.size}話を復元`;
    button.disabled = chosen.size === 0;
  });
  slot.addEventListener("click", (event) => {
    if (!(event.target as HTMLElement).closest("[data-restore-zip]") || busy || !plan) return;
    const wanted = plan.found.filter(({ story }) => chosen.has(story.path));
    if (wanted.length === 0) return;
    busy = true;
    void (async () => {
      const restored: string[] = [];
      try {
        // 先に全部を読んで確かめる（途中で壊れた物に当たって、半分だけ戻さない）
        const ready: { name: string; path: string; bytes: Uint8Array }[] = [];
        for (const { story, entry } of wanted) ready.push({ name: nameOf(story), path: story.path, bytes: await readZipEntry(zip.source, entry) });
        for (const { name, path, bytes } of ready) if ((await putBack(store, root, path, bytes)) === "restored") restored.push(name);
      } catch (error) {
        const text = failed(error);
        // 一部だけ戻せたときは、そのことも言う
        if (restored.length === 0) {
          busy = false;
          if (stillHere()) toast(text);
          return;
        }
        held = undefined;
        return deps.done(`${restoredText(restored)}。残りは復元できませんでした。もう一度お試しください`, true);
      }
      held = undefined;
      deps.done(restored.length > 0 ? restoredText(restored) : "すでに話の一覧にあります", restored.length > 0);
    })();
  });
  return true;
}
