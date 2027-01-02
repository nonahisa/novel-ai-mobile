import {
  episodeListLabel,
  episodeTitle,
  formatChapterLabel,
  formatCount,
  groupEpisodesByChapter,
  isCollectedFile,
  checkWorkEpisodeNumbers,
  episodeUnit,
  postingSiteInfo,
  workEpisodeNumberMarks,
  type EpisodeFile,
  type PostingSiteId,
} from "../shared";
import { lockOfFile } from "../platform/reviewLockGate";
import { conflictAmount, fromStorePath, toStorePath } from "../platform/paths";
import type { ScannedWork, WorkListItem } from "../platform/workScan";
import type { WorkSyncState, WorkSyncView } from "../platform/workSync";

/**
 * 作品一覧（A）と話の一覧（B）に出す中身（設計書 4.2）。画面の描き方は `workScreens.ts`、ここは何をどの順に出すかだけ。
 *
 * - 字数は本体の作品一覧の既定と同じ純文字数（`counts.net`。本体の `DEFAULT_COUNT_MODE`）
 * - 話の見出し・題は本体と同じ部品（`formatChapterLabel`・`episodeTitle`・`episodeListLabel`）
 * - 章の束ねは本体の `groupEpisodesByChapter`。章立てが無ければ章なしで並べる。並びは本体の作品一覧と同じ
 *   （話は `compareEpisodes` の順、最初の章より前の話を先に、開始の話が見つからない章は最後）
 */

/**
 * 本体の文の、パソコンの画面を指す言い回しを、モバイル版の言い方に置き換える
 * （2026-11-16 作者の答え「モバイル版の中で言い方を置き換える」）。
 * スマホには作品別設定の画面がまだ無いので、パソコンで直して同期してもらう
 */
const PC_WORDINGS: readonly [RegExp, string][] = [
  [/詳細メニューの作品別設定の「([^」]+)」で選び直すか、手で直してください/g, "パソコンで作品別設定の「$1」を選び直してから、同期してください"],
  // 統合 1.38.0 からの言い方
  [/メニューの「作品管理 → 作品別設定 → ([^」]+)」で選び直すか、手で直してください/g, "パソコンで作品別設定の「$1」を選び直してから、同期してください"],
  [/詳細メニューの作品別設定/g, "パソコンの作品別設定"],
  [/(?<!パソコンの)詳細メニュー/g, "パソコンの詳細メニュー"],
];
export function mobileWording(text: string): string {
  return PC_WORDINGS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), text);
}

/** 作品一覧の1枚 */
export interface WorkCard {
  root: string;
  title: string;
  /** 話数・字数・最後に書いた日。読めなかった作品では空 */
  meta: string[];
  /** 印（競合など） */
  flags: { text: string; tone: "shu" | "warn" }[];
}

export function workCard(item: WorkListItem, now: Date): WorkCard {
  if (!item.ok) return { root: item.root, title: item.title, meta: [], flags: [{ text: `⚠ ${mobileWording(item.error)}`, tone: "shu" }] };
  const { work } = item;
  const meta = [`${work.stats.episodeCount}話`, `${formatCount(work.stats.totals.net)}字`];
  if (work.lastWrittenAt !== undefined) meta.push(`最後に書いた日：${dayLabel(new Date(work.lastWrittenAt), now)}`);
  const flags: WorkCard["flags"] = [];
  if (work.stats.conflictedCount > 0) flags.push({ text: `競合：${work.stats.conflictedCount}話`, tone: "shu" });
  // 話数の重複・欠番（本体の作品一覧と同じ印。設計書 4.2 A・B）
  for (const mark of workEpisodeNumberMarks(checkWorkEpisodeNumbers(work.episodes, work.format))) flags.push({ text: mark, tone: "warn" });
  return { root: work.root, title: work.title, meta, flags };
}

/** 日の言い方：今日・昨日・「10月21日」・年が違えば「2025年10月21日」（端末の時刻の日で見る） */
export function dayLabel(date: Date, now: Date): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(now) - day(date)) / 86_400_000);
  if (diff === 0) return "今日";
  if (diff === 1) return "昨日";
  const md = `${date.getMonth() + 1}月${date.getDate()}日`;
  return date.getFullYear() === now.getFullYear() ? md : `${date.getFullYear()}年${md}`;
}

/** 話の一覧の上のバーの補い（「19話・41,200字」） */
export function workSummary(work: ScannedWork): string {
  return `${work.stats.episodeCount}話・${formatCount(work.stats.totals.net)}字`;
}

/** 端末では何も書いていないのに、送信が要る話（GitHub の同じ話の古い名前に、前の内容が残っている。`sameStory.ts`） */
export const needsSendText = (count: number): string => `送信が必要な話：${count}`;

/** 話の一覧の1行 */
export type EpisodeListRow =
  | { type: "chapter"; name: string; missingStart: boolean }
  | {
      type: "episode";
      path: string;
      no: string;
      name: string;
      chars: string;
      conflict: boolean;
      /** 編集者が校閲中（本体の鍵。誰かは出さない。設計書 4.2 B「校閲中の鍵」） */
      locked: boolean;
      /** 同じ話数をほかの話も名乗っている */
      duplicated: boolean;
    };

/** 話の一覧の頭に出す欠番（「話数の欠番：第5話・第7話」。多ければ先頭の5つと「ほかN件」）。無ければ undefined */
export function missingNumbersLine(work: ScannedWork): string | undefined {
  const { missing } = checkWorkEpisodeNumbers(work.episodes, work.format);
  if (missing.length === 0) return undefined;
  const unit = episodeUnit(work.format);
  const shown = missing.slice(0, 5).map((number) => unit.label(number)).join("・");
  return `話数の欠番：${shown}${missing.length > 5 ? ` ほか${missing.length - 5}件` : ""}`;
}

/** 話の一覧の行（章の見出しと話） */
export function episodeListRows(work: ScannedWork): EpisodeListRow[] {
  const duplicated = new Set(checkWorkEpisodeNumbers(work.episodes, work.format).duplicated);
  const row = (episode: EpisodeFile): EpisodeListRow => episodeRow(episode, work, duplicated);
  if (work.chapters.length === 0) return work.episodes.map(row);
  const grouping = groupEpisodesByChapter(work.episodes, work.chapters, workFolderLocation(work));
  return [
    ...grouping.ungrouped.map(row),
    ...grouping.groups.flatMap((group): EpisodeListRow[] => [
      { type: "chapter", name: group.chapter.name, missingStart: group.missingStart },
      ...group.episodes.map(row),
    ]),
  ];
}

function episodeRow(episode: EpisodeFile, work: ScannedWork, duplicatedNumbers: ReadonlySet<number>): EpisodeListRow {
  const no = formatChapterLabel(episode, work.format);
  const title = episodeTitle(episode, no);
  // 話数が読めない話は、本体と同じくファイルの名前を見出しにする
  const name = no ? (title ?? "") : [episodeListLabel(episode, no, work.format), title].filter(Boolean).join("　");
  const chars = isCollectedFile(episode.collectedCount)
    ? `${episode.collectedCount}話・${formatCount(episode.counts.net)}字`
    : `${formatCount(episode.counts.net)}字`;
  const storePath = toStorePath(episode.filePath);
  const inWork = storePath?.startsWith(`${work.root}/`) ? storePath.slice(work.root.length + 1) : undefined;
  const lock = inWork ? lockOfFile(work.locks, inWork) : undefined;
  const start = episode.chapterStart;
  const end = episode.chapterEnd ?? start;
  let duplicated = false;
  if (start !== null && end !== null && !episode.date && (episode.kind === "本編" || episode.kind === "不明")) {
    for (let number = start; number <= Math.min(end, start + 10000); number += 1) if (duplicatedNumbers.has(number)) duplicated = true;
  }
  return {
    type: "episode",
    path: episode.filePath,
    no,
    name,
    chars,
    conflict: episode.hasConflictMarkers,
    locked: lock?.holderKind === "editor",
    duplicated,
  };
}

/** 章立ての開始の話（作品フォルダーからの相対）と照らす作品の場所（話の `filePath` と同じ形） */
function workFolderLocation(work: ScannedWork): string {
  return fromStorePath(work.root);
}

/**
 * 同期の状態の印（見本の作品一覧の「送っていない話：1」「同期済み」）。git で持っていない作品は出さない。
 * 原稿のほかの変更しか無いときは「送っていない変更」（送り忘れに気づけるように。設計書 6章）。
 * 取ってきた版と競合して、まだ選んでいない話（`undecided`。自動の取得で見つかったものも）があれば、それをいちばん先に
 * 「競合：N話」（設定資料が入っていれば「N件」）で出す（設計書 4.2 A「同期の状態（送っていない話の数・競合の印）」。押すと同期の画面で選べる）。
 * 区別できない名前で受信が止まっている（`same_names`）あいだは、選んでも進まないので「競合」と言わない（訳は同期の画面に出す）
 */
export type Undecided = readonly string[] | "same_names";
export function syncFlag(state: WorkSyncView, undecided: Undecided = []): { text: string; tone: "warn" | "ok" | "shu" } | undefined {
  if (!state) return undefined;
  if (state === "half") return { text: "追加の途中で停止", tone: "shu" };
  if (undecided === "same_names") return { text: "受信できません", tone: "shu" };
  if (undecided.length > 0) return { text: `競合：${conflictAmount(undecided)}`, tone: "shu" };
  // git で持っているのに数えられない（2026-12-04 作者の iPad。札が出ず同期の画面へ入れなかった。引継ぎ書 250章）
  if (state === "unreadable") return { text: "状態を読み込めません", tone: "shu" };
  if (state.unsent.length > 0) return { text: `未送信の話：${state.unsent.length}`, tone: "warn" };
  if (state.otherCount > 0) return { text: `未送信の変更：${state.otherCount}`, tone: "warn" };
  if (state.toAlign) return { text: needsSendText(state.toAlign), tone: "warn" };
  return { text: "送信済み", tone: "ok" };
}

/**
 * 書庫の中の作品の、送っていない話の数と、そのいちばん新しい書いた時刻（2026-11-29 作者の答え「案C」）。書庫の同期の状態は
 * 書庫ぜんぶを1回だけ調べ、作品の行にはその作品の中の話だけを数えて出す（本体の設計書 5.5.17「その作品に触れたぶんだけを数える」）
 */
export function libraryWorkUnsent(state: WorkSyncState | undefined, workRoot: string): { count: number; latest: number | undefined } {
  const mine = (state?.unsent ?? []).filter((file) => file.path.startsWith(`${workRoot}/`));
  const times = mine.map((file) => file.mtimeMs).filter((t): t is number => t !== undefined);
  return { count: mine.length, latest: times.length > 0 ? Math.max(...times) : undefined };
}

/**
 * まだ投稿していない話の札（作品一覧。2026-11-29 作者の答え「両方に出す」）。話の数で出す。0話なら出さない。
 * 数え方は `platform/postingUnposted.ts`（本体の作品一覧の「未投稿」と同じ見分け方）
 */
export function unpostedWorkFlag(count: number): { text: string; tone: "warn" } | undefined {
  return count > 0 ? { text: `未投稿：${count}話`, tone: "warn" } : undefined;
}

/**
 * 話の行の印。登録したサイトの全部にまだ出していなければ「未投稿」、一部だけならまだのサイトの名前を添える
 * （本体は「未投稿2」とサイトの数を出し、どのサイトかはホバーで読む。端末にはホバーが無いので名前で出す）
 */
export function unpostedEpisodeLabel(sites: readonly PostingSiteId[], registered: number): string {
  if (sites.length >= registered) return "未投稿";
  return `未投稿：${sites.map((site) => postingSiteInfo(site).label).join("・")}`;
}

/** 話の行の「直した」の印（投稿のあとで直し、まだ出し直していないサイト。2026-12-06 作者の答え「出し直しの記録：大」） */
export function revisedEpisodeLabel(sites: readonly PostingSiteId[]): string {
  return `直した：${sites.map((site) => postingSiteInfo(site).label).join("・")}`;
}
