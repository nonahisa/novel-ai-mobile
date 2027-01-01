import { noteFailure } from "../platform/failureLog";
import type { FileStore } from "../platform/fileStore";
import { isEditorWork } from "../platform/editorWorkspace";
import { readForeshadowLedger, setForeshadowOpenness, type ForeshadowLedger, type ForeshadowOpenness } from "../platform/foreshadowStore";
import { readWorkLayout } from "../platform/workScan";
import { FORESHADOW_STATUS_LABELS, type Foreshadow } from "../shared";
import { escapeHtml, renderAppBar } from "./menuScreen";

/**
 * **伏線一覧**（［校正・メモ］の頭の［作品を見る］から。`#/foreshadows/<作品>`）。作品の伏線の台帳（`設定/foreshadows/`）を並べる。
 * 並べる順と出す欄は、本体の伏線一覧（`core/foreshadowMarkdown.ts`）と同じ：未回収 → 意図して開けたまま → 回収済み。
 * 中は張った話の早い順で、話数の分からないものは最後。
 *
 * - **「無い」と「在るのに読めない」を分ける**：1件も無い・在るのにどれも読めない・何件かだけ読めない・台帳ごと読めない
 * - 読めない件は、ファイルの名前と訳を下に並べる（黙って減らさない）
 * - 札の［未回収］［意図して開けたまま］で状態を入れ替える（いまの状態に印が付く）。替わるのは状態の字だけ。取り消しは押し直すだけ
 *   なので、確認は出さない。回収済みの伏線には出さない（［回収済み］にするのは、伏線回収確認の候補から。`foreshadowAccept.ts`）
 * - AI は使わない。編集部の作品でも見られるが、状態は変えられない（台帳は作者のもの。見分けられないときも出さない）
 */
export interface ForeshadowListDeps {
  store: FileStore;
  root: string;
  title: Promise<string>;
  stillHere: () => boolean;
  toast: (text: string) => void;
  beforeWrite?: (path: string) => Promise<void>;
  /** いま同期している置き場 */
  busyRepos: () => readonly string[];
  /** 取ってきた版と競合していて、まだ選んでいないファイル */
  undecidedConflicts: () => Promise<readonly string[]>;
}

const STATUS_ORDER = ["open", "intentional", "resolved"] as const satisfies readonly Foreshadow["status"][];

const chapterText = (chapter: number | null) => (chapter === null ? "話数不明" : `第${chapter}話`);

/** 張った話の早い順（話数不明は最後、同じなら登録した順） */
function sortForReading(records: readonly Foreshadow[]): Foreshadow[] {
  const at = (record: Foreshadow) => record.plantedChapter ?? Number.MAX_SAFE_INTEGER;
  return [...records].sort((a, b) => at(a) - at(b) || a.id.localeCompare(b.id));
}

/** 引用が在れば「張った所（第2話）」と引用、無ければ「張った所」と話数 */
function place(label: string, chapter: number | null, quote: string): [string, string] {
  return quote.trim() ? [`${label}（${chapterText(chapter)}）`, quote.trim()] : [label, chapterText(chapter)];
}

const OPENNESS = ["open", "intentional"] as const satisfies readonly ForeshadowOpenness[];

function renderOpenness(record: Foreshadow): string {
  if (record.status === "resolved") return "";
  const buttons = OPENNESS.map(
    (status) => `<button type="button" role="radio" aria-checked="${record.status === status}"${record.status === status ? ' class="on"' : ""} data-openness="${status}">${FORESHADOW_STATUS_LABELS[status]}</button>`
  );
  return `<div class="variant-options" role="radiogroup" aria-label="状態">${buttons.join("")}</div>`;
}

function renderRecord(record: Foreshadow, editable: boolean): string {
  const rows = [
    place("伏線の箇所", record.plantedChapter, record.plantedQuote),
    // 回収予定は未回収のものだけ（回収済みなら、実際に回収した話が下に出る。本体と同じ）
    ...(record.status === "open" && record.plannedResolveChapter !== null ? [["回収予定", chapterText(record.plannedResolveChapter)] as const] : []),
    ...(record.status === "resolved" ? [place("回収の箇所", record.resolvedChapter, record.resolvedQuote)] : []),
    ...(record.authorNotes.trim() ? [["作者メモ", record.authorNotes.trim()] as const] : []),
  ];
  return (
    `<li class="foreshadow-card" data-foreshadow-id="${escapeHtml(record.id)}"><h3>${escapeHtml(record.label)}</h3>` +
    (record.note.trim() ? `<p class="foreshadow-note">${escapeHtml(record.note.trim())}</p>` : "") +
    `<dl class="proposal-compare">${rows.map(([label, text]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(text)}</dd>`).join("")}</dl>${editable ? renderOpenness(record) : ""}</li>`
  );
}

/** 一覧の中身（DOM の無い試験で確かめる）。`editable` は作者の作品だけ */
export function renderForeshadowList(ledger: ForeshadowLedger, editable = false): string {
  const { records, errors } = ledger;
  if (records.length === 0 && errors.length === 0) return `<p class="menu-empty">登録済みの伏線はありません</p>`;
  const unreadable =
    errors.length === 0 ? "" : `<p class="flag warn long">${records.length === 0 ? `登録済みの伏線 ${errors.length}件が、どれも読み込めません` : `ほかに、読み込めない伏線が ${errors.length}件あります`}</p>`;
  const sections = STATUS_ORDER.map((status) => {
    const group = sortForReading(records.filter((record) => record.status === status));
    if (group.length === 0) return "";
    return `<section class="menu-section" data-foreshadow-status="${status}"><h2>${FORESHADOW_STATUS_LABELS[status]}・${group.length}件</h2><ul class="foreshadow-list">${group.map((record) => renderRecord(record, editable)).join("")}</ul></section>`;
  });
  const details =
    errors.length === 0
      ? ""
      : `<section class="materials-errors menu-section"><h2>読み込めない伏線</h2><ul>${errors.map((error) => `<li><code>${escapeHtml(error.file.slice(error.file.lastIndexOf("/") + 1))}</code><span>${escapeHtml(error.message)}</span></li>`).join("")}</ul></section>`;
  return unreadable + sections.join("") + details;
}

/** その番号の伏線のファイルに、まだ選んでいない競合があるか */
export function hasForeshadowConflict(undecided: readonly string[], settings: string, id: string): boolean {
  const head = `${settings}/foreshadows/${id}`.normalize("NFC");
  return undecided.some((path) => [`${head}.json`, `${head}_`].some((name) => path.normalize("NFC").startsWith(name)));
}

/** 状態を入れ替え、知らせの文を返す。書いたかもしれないので、呼ぶ側は読み直して描く */
export async function changeOpenness(deps: Omit<ForeshadowListDeps, "title" | "stillHere" | "toast">, id: string, change: { from: ForeshadowOpenness; to: ForeshadowOpenness }, label?: string): Promise<string> {
  try {
    if ((await isEditorWork(deps.store, deps.root)) !== false) return "編集部として受信した作品のため、伏線の記録は書き換えられません";
    const { settings } = await readWorkLayout(deps.store, deps.root);
    if (hasForeshadowConflict(await deps.undecidedConflicts(), settings, id)) return "この伏線は競合が残っています。同期の画面で選んでから、もう一度お試しください";
    if (deps.busyRepos().includes(deps.root.split("/")[0]!)) return "この作品は同期中です。完了後に、もう一度お試しください";
    const result = await setForeshadowOpenness(deps.store, settings, id, change, { ...(label !== undefined ? { label } : {}), ...(deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {}) });
    switch (result.kind) {
      case "changed":
        return change.to === "open" ? `伏線「${result.label}」を未回収に戻しました` : `伏線「${result.label}」を意図して開けたままにしました`;
      case "stale":
        return `伏線「${result.label}」の状態は、すでに変わっています`;
      case "missing":
        return "伏線の記録が見つからないか読み込めないため、保存しませんでした";
      case "refused":
        return result.detail;
    }
  } catch (error) {
    noteFailure("伏線の状態", error);
    return "伏線の状態を変えられませんでした。もう一度お試しください";
  }
}

export function mountForeshadowList(screen: HTMLElement, deps: ForeshadowListDeps): void {
  screen.innerHTML = `${renderAppBar("伏線一覧", { back: true, subId: "foreshadowSub" })}<div id="foreshadowSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#foreshadowSlot")!;
  let busy = false;
  const paint = async () => {
    try {
      const { settings } = await readWorkLayout(deps.store, deps.root);
      const [ledger, title, editor] = await Promise.all([readForeshadowLedger(deps.store, settings), deps.title, isEditorWork(deps.store, deps.root).catch(() => "unknown" as const)]);
      if (!deps.stillHere()) return;
      screen.querySelector<HTMLElement>("#foreshadowSub")!.textContent = title;
      slot.innerHTML = renderForeshadowList(ledger, editor === false);
    } catch (error) {
      noteFailure("伏線一覧（読み込み）", error);
      if (deps.stillHere()) slot.innerHTML = `<p class="flag shu long">${escapeHtml(`伏線の記録を読み込めませんでした：${error instanceof Error ? error.message : String(error)}`)}</p>`;
    } finally {
      slot.removeAttribute("aria-busy");
    }
  };
  void paint();
  slot.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-openness]");
    const id = button?.closest<HTMLElement>("[data-foreshadow-id]")?.dataset.foreshadowId;
    if (!button || !id || busy || button.getAttribute("aria-checked") === "true") return;
    busy = true;
    const to = button.dataset.openness as ForeshadowOpenness;
    void changeOpenness(deps, id, { from: to === "open" ? "intentional" : "open", to }, button.closest("[data-foreshadow-id]")?.querySelector("h3")?.textContent ?? undefined)
      .then(async (text) => {
        if (!deps.stillHere()) return;
        await paint();
        if (deps.stillHere()) deps.toast(text);
      })
      .finally(() => {
        busy = false;
      });
  });
}
