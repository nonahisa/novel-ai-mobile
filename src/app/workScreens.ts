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
 * 並べたもの）の中の作品は、書庫の見出し（名前・作品の数・［たたむ］）の下に並べる。書庫は名前の順に先、1作品だけの作品は後ろに
 * いまの行のまま。本体は書庫が2つ以上のときだけ段を出すが、モバイル版は見出しに同期の札を置くので、1つでも出す。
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
  const sections = [...libraries.keys()]
    .sort((a, b) => a.localeCompare(b, "ja"))
    .map((name) => {
      const works = libraries.get(name)!;
      const closed = folded.has(name);
      return (
        `<section class="library" data-library="${escapeHtml(name)}">` +
        `<div class="library-head"><span class="library-title">${escapeHtml(name)}</span><span class="work-meta"><span>${works.length}作品</span></span>` +
        `<button type="button" class="library-fold" data-library-fold="${escapeHtml(name)}" aria-expanded="${closed ? "false" : "true"}">${closed ? "広げる" : "たたむ"}</button></div>` +
        `<div class="library-works"${closed ? " hidden" : ""}>${works.map((item) => cardHtml(workCard(item, now))).join("")}</div>` +
        `</section>`
      );
    });
  return `<div class="work-list">${sections.join("")}${singles.map((item) => cardHtml(workCard(item, now))).join("")}</div>`;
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
    (work.chapterError ? `<p class="flag shu long work-warn">${escapeHtml(`⚠ 章立てを読めません：${mobileWording(work.chapterError)}`)}</p>` : "") +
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
export const CONFLICTED_EPISODE_MESSAGE = "競合が残っているので開けません";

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
