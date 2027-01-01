import { escapeHtml } from "./menuScreen";
import { episodeListRows, missingNumbersLine, mobileWording, workCard, type EpisodeListRow, type WorkCard } from "./workListView";
import { toStorePath } from "../platform/paths";
import type { ScannedWork, WorkListItem } from "../platform/workScan";

/**
 * 作品一覧（A）と話の一覧（B）の HTML（設計書 4.2。見た目は画面の見本の札と一覧）。
 * 文字列で作るので、DOM の無いテストでも中身を確かめられる。配線は `shell.ts`。
 *
 * - 作品が1つも無い・話が1つも無いときは、空の形だけを置く（説明の文を並べない。設計書 4.6）
 * - 話を押すと原稿エディター（C）で開く（`data-episode` に置き場の根からの場所、`data-root` に作品）。
 *   競合の印のある話は開かない（保存がいつも止まる。直すのは同期の画面 G）
 */

/** 書庫の中の作品か（作品の場所が「書庫/作品」）。書庫の名前を返す */
export function libraryOf(root: string): string | undefined {
  const slash = root.indexOf("/");
  return slash > 0 ? root.slice(0, slash) : undefined;
}

/**
 * 作品一覧（A）。押すと話の一覧を開く（`data-work`）。
 *
 * **書庫ごとにまとめる**（2026-11-29 作者の答え「案C」。本体の設計書 6.97.7 の段と同じ考え）：書庫（1つのリポジトリに作品を
 * 並べたもの）の中の作品は、書庫の見出し（名前・作品の数・［たたむ］）の下に並べる。1作品だけの作品は
 * いまの行のまま。本体は書庫が2つ以上のときだけ段を出すが、モバイル版は見出しに同期の札を置くので、1つでも出す。
 *
 * **更新した作品を上に**（2026-12-04 作者「更新したものを上に並べてください」。引継ぎ書 254章）：書庫の中の作品は更新の時刻
 * （`ScannedWork.updatedAt`：話のファイルの時刻のいちばん新しいもの）の新しい順。書庫（中のいちばん新しい作品の時刻）と
 * 1作品だけの作品も混ぜて新しい順。時刻の無いもの（読めない作品・時刻を返さない置き場）は後ろに名前の順。話の一覧は変えない。
 * 同期の札と最後に書いた日は、描いたあとで見出しへ足す（`shell.ts` の `fillWorkSync`）。`folded` はたたんだ書庫（この端末で覚える）
 */
export function renderWorkList(items: readonly WorkListItem[], now: Date, folded: ReadonlySet<string> = new Set()): string {
  if (items.length === 0) return `<div class="work-list"><div class="work-empty" aria-hidden="true"></div></div>`;
  const rootOf = (item: WorkListItem) => (item.ok ? item.work.root : item.root);
  const libraries = new Map<string, WorkListItem[]>();
  const singles: WorkListItem[] = [];
  for (const item of items) {
    const library = libraryOf(rootOf(item));
    if (library === undefined) singles.push(item);
    else libraries.set(library, [...(libraries.get(library) ?? []), item]);
  }
  const updatedOf = (item: WorkListItem) => (item.ok ? item.work.updatedAt : undefined);
  const newestOf = (works: readonly WorkListItem[]) =>
    works.reduce<number | undefined>((newest, item) => {
      const at = updatedOf(item);
      return at !== undefined && (newest === undefined || at > newest) ? at : newest;
    }, undefined);
  const sectionHtml = (name: string) => {
    const works = byUpdated(libraries.get(name)!, updatedOf, rootOf);
    const closed = folded.has(name);
    return (
      `<section class="library" data-library="${escapeHtml(name)}">` +
      `<div class="library-head"><span class="library-title">${escapeHtml(name)}</span><span class="work-meta"><span>${works.length}作品</span></span>` +
      `<button type="button" class="library-fold" data-library-fold="${escapeHtml(name)}" aria-expanded="${closed ? "false" : "true"}">${closed ? "広げる" : "たたむ"}</button></div>` +
      `<div class="library-works"${closed ? " hidden" : ""}>${works.map((item) => cardHtml(workCard(item, now))).join("")}</div>` +
      `</section>`
    );
  };
  // 書庫と1作品の作品を混ぜて並べる。時刻が同じ・無いときは、書庫が先（いままでの並び）、そのあと名前の順
  type Top = { kind: "library"; name: string; at: number | undefined } | { kind: "single"; item: WorkListItem; at: number | undefined };
  const tops: Top[] = [
    ...[...libraries.keys()].map((name): Top => ({ kind: "library", name, at: newestOf(libraries.get(name)!) })),
    ...singles.map((item): Top => ({ kind: "single", item, at: updatedOf(item) })),
  ];
  const ordered = byUpdated(tops, (top) => top.at, (top) => (top.kind === "library" ? `0${top.name}` : `1${rootOf(top.item)}`));
  return `<div class="work-list">${ordered.map((top) => (top.kind === "library" ? sectionHtml(top.name) : cardHtml(workCard(top.item, now)))).join("")}</div>`;
}

/** 更新の時刻の新しい順。時刻が同じなら名前の順、時刻の無いものは後ろに名前の順 */
function byUpdated<T>(list: readonly T[], at: (entry: T) => number | undefined, name: (entry: T) => string): T[] {
  return [...list].sort((a, b) => {
    const x = at(a);
    const y = at(b);
    if (x !== y) {
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return y - x;
    }
    return name(a).localeCompare(name(b), "ja");
  });
}

function cardHtml(card: WorkCard): string {
  const meta = card.meta.length > 0 ? `<span class="work-meta">${card.meta.map((m) => `<span>${escapeHtml(m)}</span>`).join("")}</span>` : "";
  // 読めなかった作品の印は理由が長いので、丸めすぎない形（long）
  const long = card.meta.length === 0 ? " long" : "";
  const flags = card.flags.map((flag) => `<span class="flag ${flag.tone}${long}">${escapeHtml(flag.text)}</span>`).join("");
  return `<button class="work-card" data-work="${escapeHtml(card.root)}"><span class="work-title">${escapeHtml(card.title)}</span>${meta}${flags}</button>`;
}

/** 話の一覧（B）の中身（上のバーは `shell.ts`） */
export function renderEpisodeList(work: ScannedWork): string {
  const missing = missingNumbersLine(work);
  const warn =
    (work.chapterError ? `<p class="flag shu long work-warn">${escapeHtml(`⚠ 章立てを読み込めません：${mobileWording(work.chapterError)}`)}</p>` : "") +
    (missing ? `<p class="flag warn long work-warn">${escapeHtml(missing)}</p>` : "");
  const rows = episodeListRows(work);
  if (rows.length === 0) return `${warn}<div class="ep-list"><div class="work-empty" aria-hidden="true"></div></div>`;
  return `${warn}<div class="ep-list">${rows.map((row) => rowHtml(row, work.root)).join("")}</div>`;
}

/** 編集者が校閲中の話の印（本体の鍵。誰かは出さない） */
export const LOCKED_LABEL = "校閲中";
/** 同じ話数をほかの話も名乗っている話の印 */
export const DUPLICATED_LABEL = "話数の重複";

/** 競合の印のある話を押したとき */
export const CONFLICTED_EPISODE_MESSAGE = "競合が残っているため開けません";

function rowHtml(row: EpisodeListRow, root: string): string {
  if (row.type === "chapter") {
    const missing = row.missingStart ? `<span class="flag warn">開始の話が見つかりません</span>` : "";
    return `<h2 class="chap">${escapeHtml(row.name)}${missing}</h2>`;
  }
  const marks =
    (row.locked ? `<span class="flag warn">${LOCKED_LABEL}</span>` : "") + (row.duplicated ? `<span class="flag warn">${DUPLICATED_LABEL}</span>` : "");
  const chars = row.conflict ? `<span class="flag shu">競合</span>` : `${marks}${escapeHtml(row.chars)}`;
  const storePath = toStorePath(row.path);
  const open =
    row.conflict || storePath === undefined
      ? `aria-disabled="true" data-planned="${CONFLICTED_EPISODE_MESSAGE}"`
      : `data-episode="${escapeHtml(storePath)}" data-root="${escapeHtml(root)}"`;
  return `<button class="ep" ${open}><span class="no">${escapeHtml(row.no)}</span><span class="name">${escapeHtml(row.name)}</span><span class="chars">${chars}</span></button>`;
}

/** 読めなかった作品の話の一覧（理由だけ） */
export function renderWorkError(error: string): string {
  return `<p class="flag shu long work-warn">${escapeHtml(`⚠ ${error}`)}</p>`;
}
