import { episodeNameOf } from "../platform/paths";
import { escapeHtml } from "./menuScreen";
import { dayLabel } from "./workListView";

/**
 * **最後に開いた話**（設計書 4.3「［書く］は最後に開いた話を開く」）。
 *
 * 原稿エディターで話を開くたびに端末ごとに覚え（`localStorage`）、［書く］のタブのいちばん上に
 * その話の札を置く。押すと原稿エディターで開く（`data-episode`・`data-root`。配線は `shell.ts`）。
 * タブを押しただけで話へ飛ぶ形にはしていない：［書く］には縦書きの試しも並んでいる（作者が試している最中）。
 *
 * 覚えるのは作品と話の場所だけ（原稿の字は覚えない）。場所が作品の外を指していたら `shell.ts` が捨てる
 */

export const LAST_EPISODE_KEY = "novelai.lastEpisode";

export interface LastEpisode {
  root: string;
  path: string;
}

export function encodeLastEpisode(entry: LastEpisode): string {
  return JSON.stringify({ root: entry.root, path: entry.path });
}

/** 読めない・形の違うものは undefined（覚えていないのと同じ） */
export function parseLastEpisode(raw: string | null | undefined): LastEpisode | undefined {
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null) return undefined;
    const { root, path } = value as Record<string, unknown>;
    if (typeof root !== "string" || typeof path !== "string" || !path.startsWith(`${root}/`)) return undefined;
    return { root, path };
  } catch {
    return undefined;
  }
}

/**
 * ［書く］のタブの頭に置く札。題は話のファイルの名前、下に作品と、書いた時刻（書いていれば）。
 * `openedOnly` のときは、薄い字にして「開いただけ」と添える（書いた話に見えないように。2026-12-05 作者の答え A）
 */
export function renderLastEpisodeCard(entry: LastEpisode | undefined, written?: string, openedOnly = false): string {
  if (!entry) return "";
  const name = episodeNameOf(entry.path);
  const when = written ? `<span>${escapeHtml(written)}</span>` : openedOnly ? "<span>開いただけ</span>" : "";
  return (
    `<div class="work-list last-episode${openedOnly && !written ? " opened-only" : ""}">` +
    `<button class="work-card" data-episode="${escapeHtml(entry.path)}" data-root="${escapeHtml(entry.root)}">` +
    `<span class="work-title">${escapeHtml(name)}</span>` +
    `<span class="work-meta"><span>${escapeHtml(workNameOf(entry.root))}</span>${when}</span>` +
    `</button></div>`
  );
}

/** 作品の名前（書庫の中の作品は書庫の名前を外す：「novels/作品」→「作品」） */
function workNameOf(root: string): string {
  return root.slice(root.lastIndexOf("/") + 1) || root;
}

export function readLastEpisode(storage: Pick<Storage, "getItem"> | undefined): LastEpisode | undefined {
  try {
    return parseLastEpisode(storage?.getItem(LAST_EPISODE_KEY));
  } catch {
    return undefined;
  }
}

export function rememberLastEpisode(storage: Pick<Storage, "setItem" | "getItem"> | undefined, entry: LastEpisode): void {
  try {
    storage?.setItem(LAST_EPISODE_KEY, encodeLastEpisode(entry));
    const recent = pushRecentEpisode(readRecentEpisodes(storage), entry, Date.now());
    storage?.setItem(RECENT_EPISODES_KEY, JSON.stringify(recent));
  } catch {
    /* 覚えられなくても書くのは止めない */
  }
}

/* ---------- 最近開いた話（2026-11-18 作者「最後に開いた話と、最近開いた話を5つほど」） ---------- */

export const RECENT_EPISODES_KEY = "novelai.recentEpisodes";

/** 時刻つきの話（開いた・書いた時刻。前の版で覚えた分は時刻が無い） */
export interface TimedEpisode extends LastEpisode {
  at?: number;
}
/** 最後に開いた話のほかに並べる数 */
export const RECENT_LIMIT = 5;

/** 読めない・形の違うものは捨てる。新しい順 */
export function parseRecentEpisodes(raw: string | null | undefined): TimedEpisode[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value
      .map((item): TimedEpisode | undefined => {
        const entry = parseLastEpisode(JSON.stringify(item));
        if (!entry) return undefined;
        const at = (item as Record<string, unknown>).at;
        return typeof at === "number" && Number.isFinite(at) ? { ...entry, at } : entry;
      })
      .filter((item): item is TimedEpisode => item !== undefined);
  } catch {
    return [];
  }
}

/** 開いた話を頭に足す（同じ話は前の所から外す）。最後に開いた話＋{@link RECENT_LIMIT} だけ残す */
export function pushRecentEpisode(list: readonly TimedEpisode[], entry: LastEpisode, at?: number): TimedEpisode[] {
  const rest = list.filter((item) => !(item.root === entry.root && item.path === entry.path));
  return [{ root: entry.root, path: entry.path, ...(at !== undefined ? { at } : {}) }, ...rest].slice(0, RECENT_LIMIT + 1);
}

export function readRecentEpisodes(storage: Pick<Storage, "getItem"> | undefined): TimedEpisode[] {
  try {
    return parseRecentEpisodes(storage?.getItem(RECENT_EPISODES_KEY));
  } catch {
    return [];
  }
}

function episodeName(path: string): string {
  return episodeNameOf(path);
}

/* ---------- 最近書いた話（2026-12-04 作者「最近書いたものと画面上分かりやすくしてください」→ 答え B） ---------- */

export const WRITTEN_EPISODES_KEY = "novelai.writtenEpisodes";

/** 書いた話（保存した話）を、書いた時刻と一緒に頭に足す。開いた話と同じく最後の話＋{@link RECENT_LIMIT} まで */
export function rememberWrittenEpisode(storage: Pick<Storage, "setItem" | "getItem"> | undefined, entry: LastEpisode, at: number = Date.now()): void {
  try {
    const list = pushRecentEpisode(readWrittenEpisodes(storage), entry, at);
    storage?.setItem(WRITTEN_EPISODES_KEY, JSON.stringify(list));
  } catch {
    /* 覚えられなくても書くのは止めない */
  }
}

/** 書いた話。時刻の無いもの・読めないものは捨てる。新しい順 */
export function readWrittenEpisodes(storage: Pick<Storage, "getItem"> | undefined): Required<TimedEpisode>[] {
  try {
    return parseRecentEpisodes(storage?.getItem(WRITTEN_EPISODES_KEY)).filter((item): item is Required<TimedEpisode> => item.at !== undefined);
  } catch {
    return [];
  }
}

/** 時刻の言い方：今日・昨日は時刻まで（「今日 20:05」）、それより前は日だけ（作品一覧の「最後に書いた日」と同じ言い方） */
export function whenLabel(at: number, now: Date): string {
  const date = new Date(at);
  const day = dayLabel(date, now);
  if (day !== "今日" && day !== "昨日") return day;
  return `${day} ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

const same = (a: LastEpisode, b: LastEpisode) => a.root === b.root && a.path === b.path;

/** 最近の話の1行：話の名前、下に作品、右に時刻 */
function recentRow(item: TimedEpisode, now: Date): string {
  const when = item.at !== undefined ? whenLabel(item.at, now) : "";
  return (
    `<button class="ep recent-ep" data-episode="${escapeHtml(item.path)}" data-root="${escapeHtml(item.root)}">` +
    `<span class="recent-ep-text"><span class="name">${escapeHtml(episodeName(item.path))}</span><span class="recent-ep-work">${escapeHtml(workNameOf(item.root))}</span></span>` +
    `<span class="chars">${escapeHtml(when)}</span></button>`
  );
}

/**
 * ［書く］の頭：最後に開いた話の札、その下に「最近書いた話」（書いた時刻）と「開いただけの話」（薄い字）。
 * 最後に開いた話はどちらにも重ねない。書いた話は開いただけの段に出さない（2026-12-04 作者の答え B）
 */
export function renderWriteLead(
  last: LastEpisode | undefined,
  recent: readonly TimedEpisode[],
  written: readonly Required<TimedEpisode>[] = [],
  now: Date = new Date()
): string {
  const lastWritten = last ? written.find((item) => same(item, last)) : undefined;
  const wrote = written.filter((item) => !(last && same(item, last))).slice(0, RECENT_LIMIT);
  const opened = recent.filter((item) => !(last && same(item, last)) && !written.some((w) => same(w, item))).slice(0, RECENT_LIMIT);
  const section = (title: string, extra: string, items: readonly TimedEpisode[]) =>
    items.length > 0
      ? `<section class="menu-section recent-episodes${extra}"><h2>${title}</h2><div class="ep-list">${items.map((item) => recentRow(item, now)).join("")}</div></section>`
      : "";
  return (
    renderLastEpisodeCard(last, lastWritten ? `${whenLabel(lastWritten.at, now)} に書いた` : undefined, !lastWritten) +
    section("最近書いた話", " written", wrote) +
    section("開いただけの話", " opened-only", opened)
  );
}
