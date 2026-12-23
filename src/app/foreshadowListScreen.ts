import { noteFailure } from "../platform/failureLog";
import type { FileStore } from "../platform/fileStore";
import { readForeshadowLedger, type ForeshadowLedger } from "../platform/foreshadowStore";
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
 * - AI は使わない。編集部の作品でも見られる
 */
export interface ForeshadowListDeps {
  store: FileStore;
  root: string;
  title: Promise<string>;
  stillHere: () => boolean;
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

function renderRecord(record: Foreshadow): string {
  const rows = [
    place("張った所", record.plantedChapter, record.plantedQuote),
    // 回収予定は未回収のものだけ（回収済みなら、実際に回収した話が下に出る。本体と同じ）
    ...(record.status === "open" && record.plannedResolveChapter !== null ? [["回収予定", chapterText(record.plannedResolveChapter)] as const] : []),
    ...(record.status === "resolved" ? [place("回収した所", record.resolvedChapter, record.resolvedQuote)] : []),
    ...(record.authorNotes.trim() ? [["作者メモ", record.authorNotes.trim()] as const] : []),
  ];
  return (
    `<li class="foreshadow-card" data-foreshadow-id="${escapeHtml(record.id)}"><h3>${escapeHtml(record.label)}</h3>` +
    (record.note.trim() ? `<p class="foreshadow-note">${escapeHtml(record.note.trim())}</p>` : "") +
    `<dl class="proposal-compare">${rows.map(([label, text]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(text)}</dd>`).join("")}</dl></li>`
  );
}

/** 一覧の中身（DOM の無い試験で確かめる） */
export function renderForeshadowList(ledger: ForeshadowLedger): string {
  const { records, errors } = ledger;
  if (records.length === 0 && errors.length === 0) return `<p class="menu-empty">登録してある伏線はまだありません</p>`;
  const unreadable =
    errors.length === 0 ? "" : `<p class="flag warn long">${records.length === 0 ? `登録してある伏線 ${errors.length}件が、どれも読めません` : `ほかに、読めない伏線が ${errors.length}件あります`}</p>`;
  const sections = STATUS_ORDER.map((status) => {
    const group = sortForReading(records.filter((record) => record.status === status));
    if (group.length === 0) return "";
    return `<section class="menu-section" data-foreshadow-status="${status}"><h2>${FORESHADOW_STATUS_LABELS[status]}・${group.length}件</h2><ul class="foreshadow-list">${group.map(renderRecord).join("")}</ul></section>`;
  });
  const details =
    errors.length === 0
      ? ""
      : `<section class="materials-errors menu-section"><h2>読めない伏線</h2><ul>${errors.map((error) => `<li><code>${escapeHtml(error.file.slice(error.file.lastIndexOf("/") + 1))}</code><span>${escapeHtml(error.message)}</span></li>`).join("")}</ul></section>`;
  return unreadable + sections.join("") + details;
}

export function mountForeshadowList(screen: HTMLElement, deps: ForeshadowListDeps): void {
  screen.innerHTML = `${renderAppBar("伏線一覧", { back: true, subId: "foreshadowSub" })}<div id="foreshadowSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#foreshadowSlot")!;
  void (async () => {
    try {
      const { settings } = await readWorkLayout(deps.store, deps.root);
      const [ledger, title] = await Promise.all([readForeshadowLedger(deps.store, settings), deps.title]);
      if (!deps.stillHere()) return;
      screen.querySelector<HTMLElement>("#foreshadowSub")!.textContent = title;
      slot.innerHTML = renderForeshadowList(ledger);
    } catch (error) {
      noteFailure("伏線一覧（読み込み）", error);
      if (deps.stillHere()) slot.innerHTML = `<p class="flag shu long">${escapeHtml(`伏線の記録を読めませんでした：${error instanceof Error ? error.message : String(error)}`)}</p>`;
    } finally {
      slot.removeAttribute("aria-busy");
    }
  })();
}
