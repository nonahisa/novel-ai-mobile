import {
  emptyDeviceStats,
  fileCountKey,
  parseDeviceWritingStats,
  placeOpenBaseline,
  rebaseline,
  recordMeasurement,
  sameBaseline,
  shouldPersist,
} from "novel-ai-assistant/src/core/writingStats";
import { WRITING_STATS_SCHEMA_VERSION, type DeviceWritingStats, type FileCountMap, type WritingMeasurement } from "novel-ai-assistant/src/models/writingStats";
import { noteFailure } from "./failureLog";
import { ledgerShapeProblem } from "./ledgerShapeGate";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { toStorePath } from "./paths";
import { scanWorkFolder, type ScannedWork } from "./workScan";
import { WRITING_STATS_FOLDER } from "./writingStatsRead";

/**
 * **この端末で書いた字数を記録する**（設計書 2章の I「端末ごとに記録して、表示のときに足す」。2026-11-20 夜 作者の答え
 * 「パソコンと同じく基準も記録のファイルに」）。
 *
 * 記録は本体と同じ `.aiwriter/stats/<この端末>.json`（日ごとの字数と、差を取るための基準）。決まりは本体の
 * `core/writingStats.ts` をそのまま使う（写さない）。読み書きの流れは本体の `core/writingStatsStore.ts`・
 * `features/writingProgress.ts` と同じ：
 *
 * - **保存したとき**（`record`）：作品を測り、基準との差をその日の字数に積む。初回・話の数や競合の数が変わった回は数えず基準だけ
 *   置き直す。増減が無ければ書かない（`shouldPersist`）
 * - **話を開いたとき**（`noteOpened`）：その日にその話の起点が無ければ、開いた話の分だけ基準を置き直す（1日1回。本体の
 *   2026-11-12 の答え）。数えない
 * - **パソコンの変更を取り込んだとき・競合を選んだとき**（`rebaseline`）：数えずに基準だけ置き直す（取り込んだ字を、この端末で
 *   書いたことにしない）
 * - 基準が字数として同じなら書かない（`sameBaseline`。測った時刻だけ変わったファイルを作らない。本体の 2026-09-15 の直し）
 *
 * 基準だけを置き直した記録は、送っていない変更に数えず、自動の取得も止めない（`workSync.ts` の `isBaselineOnlyStatsChange`）。
 * 書いてすぐ消しただけで保存の回数だけ増えた記録も同じ（2026-12-05 作者の答え B）。
 * 記録のファイルが**在るのに読めない**ときは、書かずに残す（空から始め直すと、前の日の字数を消す。2026-12-23）。基準も前のままなので、
 * その回の字数は、次に読めた保存でまとめて数える。訳は失敗の記録に残す（`noteFailure`）。
 * **取り込みのあとの置き直しに失敗したら、次の保存・開くときは、数える代わりに置き直す**（そのまま数えると、取り込んだ字が「今日書いた字」に
 * なる。2026-12-23 統合の 1.31.1 と同じ形）。そのあいだに書いた字は数えない。印はメモリーだけなので、アプリを閉じると消える。
 * 記録に失敗しても書くことは止めない（黙って次の回に任せる）。同じ作品の読み書きは1つずつ（開いた直後の保存と重ならない）
 */
export function statsFilePath(root: string, deviceId: string): string {
  return joinStorePath(root, WRITING_STATS_FOLDER, `${deviceId}.json`);
}

/** 作品の中の話の鍵（作品フォルダーからの道。区切りは `/`。本体の `fileCountKeyFor` と同じ） */
export function episodeKey(root: string, storePath: string): string {
  const prefix = `${root}/`;
  return fileCountKey(storePath.startsWith(prefix) ? storePath.slice(prefix.length) : storePath);
}

/** 読んだ作品を、記録の入力へ（本体の `toMeasurement`。競合の印のある話は内訳に載せない） */
export function measurementOf(work: ScannedWork): WritingMeasurement {
  const files: FileCountMap = {};
  for (const episode of work.episodes) {
    if (episode.hasConflictMarkers) continue;
    const storePath = toStorePath(episode.filePath);
    if (storePath === undefined) continue;
    files[episodeKey(work.root, storePath)] = { net: episode.counts.net, gross: episode.counts.gross };
  }
  return { net: work.stats.totals.net, gross: work.stats.totals.gross, fileCount: work.episodes.length, conflictedCount: work.stats.conflictedCount, files };
}

/** 記録のファイルが在るのに読めない（「無い」と取って空から始め直さないため） */
class StatsUnreadableError extends Error {}

async function loadOwn(store: FileStore, root: string, deviceId: string): Promise<DeviceWritingStats> {
  let text: string;
  try {
    text = new TextDecoder().decode(await store.readFile(statsFilePath(root, deviceId)));
  } catch (error) {
    // 無い：新しく始める。在るのに読めない：投げて、記録の口に書かずに終わらせる
    if (error instanceof FileNotFoundError) return emptyDeviceStats(deviceId);
    throw new StatsUnreadableError(error instanceof Error ? error.message : String(error));
  }
  /*
    **知らない新しい形の記録は、空から始め直して上書きしない**（2026-11-21 作者の答え「台帳の形が変わったときだけ止める」）。
    本体の `parseDeviceWritingStats` は形の版が違うと読まない（undefined）ので、そのまま空から始めると記録を消してしまう。
    投げて、記録の口（record・noteOpened・rebaseline）に書かずに終わらせる
  */
  const newer = ledgerShapeProblem("この端末の字数の記録", text, WRITING_STATS_SCHEMA_VERSION);
  if (newer) throw new Error(newer);
  try {
    return parseDeviceWritingStats(JSON.parse(text)) ?? emptyDeviceStats(deviceId);
  } catch {
    // 壊れている（競合の印が混ざったなど）：本体と同じく新しく始める（原稿は無事）
    return emptyDeviceStats(deviceId);
  }
}

async function save(store: FileStore, root: string, deviceId: string, stats: DeviceWritingStats): Promise<void> {
  await store.createDirectory(joinStorePath(root, WRITING_STATS_FOLDER)).catch(() => undefined);
  const bytes = new TextEncoder().encode(`${JSON.stringify(stats, null, 2)}\n`);
  try {
    await store.writeFile(statsFilePath(root, deviceId), bytes, { mode: "overwrite" });
  } catch (error) {
    // 初めての記録（置き場の決まりで、無いファイルは overwrite では書けない）
    if (!(error instanceof FileNotFoundError)) throw error;
    await store.writeFile(statsFilePath(root, deviceId), bytes, { mode: "create" });
  }
}

export interface WritingRecorder {
  /** 保存したとき。数えたら増えた字数（数えなければ 0） */
  record(root: string): Promise<number>;
  /** 話を開いたとき（その日に1回だけ） */
  noteOpened(root: string, storePath: string): Promise<void>;
  /** パソコンの変更を取り込んだとき・競合を選んだとき */
  rebaseline(root: string): Promise<void>;
}

export interface WritingRecorderDeps {
  store: FileStore;
  deviceId(): Promise<string>;
  /** 作品を測る（既定は `scanWorkFolder`） */
  scan?: (root: string) => Promise<ScannedWork>;
  now?: () => Date;
}

/** 日の境目（朝4時。本体の既定。作者の答え 2026-11-20 夜「既定のまま」） */
const BOUNDARY_HOUR = 4;

function dayKey(at: Date): string {
  const shifted = new Date(at.getTime() - BOUNDARY_HOUR * 60 * 60 * 1000);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, "0")}-${String(shifted.getDate()).padStart(2, "0")}`;
}

export function createWritingRecorder(deps: WritingRecorderDeps): WritingRecorder {
  const unreadableStories = new Set<string>();
  /** 読めなかった話を0字として測ると、1話分がまるごと「書いた字・消した字」になる。1つでもあれば投げて、記録に書かずに終わらせる */
  const scan = async (root: string): Promise<ScannedWork> => {
    const work = await (deps.scan ?? ((at: string) => scanWorkFolder(deps.store, at)))(root);
    if (work.unreadable) {
      // 黙って数えなくなると気づけないので、作品ごとに1度だけ障害の記録に残す
      if (!unreadableStories.has(root)) noteFailure("字数の記録（本文の読み込み）", `読み込めない話 ${work.unreadable}`, { 種別: "読み込めない話があるため書かなかった" });
      unreadableStories.add(root);
      throw new Error(`読み込めない話があるため、字数を記録しませんでした（${work.unreadable}）`);
    }
    unreadableStories.delete(root);
    return work;
  };
  const now = deps.now ?? (() => new Date());
  const tails = new Map<string, Promise<unknown>>();
  /** その日にもう起点を置いた話（開き直しで置き直さない。本体の `OpenDayGate`） */
  const opened = new Map<string, string>();
  /** 読めないことを失敗の記録に残した作品（保存のたびに同じ失敗で埋めない。読めたら外す） */
  const unreadable = new Set<string>();
  const load = async (root: string, id: string): Promise<DeviceWritingStats> => {
    try {
      const stats = await loadOwn(deps.store, root, id);
      unreadable.delete(root);
      return stats;
    } catch (error) {
      if (error instanceof StatsUnreadableError && !unreadable.has(root)) {
        unreadable.add(root);
        noteFailure("字数の記録（読み込み）", error.message, { 種別: "読み込めないため書かずに残した" });
      }
      throw error;
    }
  };
  /** 取り込みのあとの置き直しが済んでいない作品 */
  const owed = new Set<string>();
  const replaceBaseline = async (root: string): Promise<void> => {
    owed.add(root);
    const id = await deps.deviceId();
    const current = await load(root, id);
    const next = rebaseline(current, measurementOf(await scan(root)), now());
    if (!sameBaseline(current.baseline, next.baseline)) await save(deps.store, root, id, next);
    owed.delete(root);
  };
  const serial = <T>(root: string, task: () => Promise<T>): Promise<T> => {
    const run = (tails.get(root) ?? Promise.resolve()).then(task, task);
    tails.set(root, run.catch(() => undefined));
    return run;
  };
  return {
    record: (root) =>
      serial(root, async () => {
        try {
          if (owed.has(root)) {
            await replaceBaseline(root);
            return 0;
          }
          const id = await deps.deviceId();
          const current = await load(root, id);
          const result = recordMeasurement(current, measurementOf(await scan(root)), { at: now(), boundaryHour: BOUNDARY_HOUR });
          if (shouldPersist(result)) await save(deps.store, root, id, result.stats);
          return result.counted ? result.delta : 0;
        } catch {
          return 0;
        }
      }),
    noteOpened: async (root, storePath) => {
      const key = `${root}\u0000${storePath}`;
      const day = dayKey(now());
      if (opened.get(key) === day) return;
      opened.set(key, day);
      await serial(root, async () => {
        try {
          if (owed.has(root)) return await replaceBaseline(root);
          const id = await deps.deviceId();
          const current = await load(root, id);
          const next = placeOpenBaseline(current, measurementOf(await scan(root)), episodeKey(root, storePath), now());
          if (!sameBaseline(current.baseline, next.baseline)) await save(deps.store, root, id, next);
        } catch {
          opened.delete(key);
        }
      });
    },
    rebaseline: (root) =>
      serial(root, async () => {
        try {
          await replaceBaseline(root);
        } catch {
          // 置き直せなくても止めない。次の保存・開くときに、数える代わりに置き直す（`owed`）
        }
      }),
  };
}

/**
 * 記録のファイルの変更が、**基準を置き直しただけ**か（日ごとの字数が変わっていない）。
 * 送っていない変更に数えるか・自動の取得を止めるかに使う（2026-11-20 夜 作者の答えの「取り込むたびに記録が変わり、
 * 自動の取り込みが止まる」を避ける。書いてすぐ消しただけの保存も数えない：2026-12-05 作者の答え B「PC も揃えてください」）。
 *
 * 本体 v1.10.0 が同じ数え方を `core/writingStatsFiles.ts` に入れたので、写しをやめて本体のものを使う（引継ぎ書 269章）。
 */
export { isBaselineOnlyStatsChange } from "novel-ai-assistant/src/core/writingStatsFiles";

/** 記録のファイルの道か（作品フォルダーの中の `.aiwriter/stats/*.json`） */
export function isStatsFilePath(path: string): boolean {
  return /(^|\/)\.aiwriter\/stats\/[^/]+\.json$/.test(path);
}
