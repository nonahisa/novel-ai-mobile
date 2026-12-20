import { containsConflictMarkers } from "../shared";
import type { FileStore } from "./fileStore";
import { applyFindingCarrying, recordLineChange, type LineChange } from "./sameLine";
import { readTextFile, writeTextFilePreservingFormat } from "./textFile";

/**
 * **組ごとにまとめて採る**（表記ゆれ。2026-12-11 作者の答え「まとめて採れる」。引継ぎ書 302章）。
 *
 * 何話もの本文を一度に書き換えるので、1件ずつの［採る］（`applyProposal.ts`）より厳しくする：
 *
 * - **行が、見つけたときと一字違わず同じ所だけ**を替える。1件ずつなら作者がその行を見て押すが、まとめて採るときは見ていない。
 *   行が変わっていれば替えずに残す（アプリの中で採った直しで変わった行は、`lineText` を追って直してあるので当たる）
 * - 1話は1回で書く（何件あっても）。当てる位置は、**書く前の本文の上で全部決めてから**、行の後ろから替える
 * - 競合が残っている話・編集者が校閲中の話・読んでから書くまでに外で変わった話は、替えずに残して訳を返す
 * - 書く前の本文は、話ごとに必ず `.novelai-recovery` へ退避する（`skipRecovery` を使わない）
 * - 書く**前**に、替える所を `prepare` で渡す（戻すための控え）。控えを置けなければ書かない。書いた直後にアプリが落ちても戻せる
 * - 1話終わるごとに `onEpisode` で知らせる
 * - 1話の失敗で全体を止めない
 */
export interface BulkItem {
  id: string;
  path: string;
  line: number;
  original: string;
  target: string;
  suggestion: string;
  /** 原文の中で直す語が始まる位置（同じ語が並ぶ行だけ） */
  targetOffset?: number;
  /** 見つけたときの行の文（同じ語が並ぶ行だけ。行が違えば当てない） */
  lineAtDetection?: string;
  /** 覚えた時刻（`sameLine.ts` の付け替えに使う） */
  at?: string;
  /** 見つけたときの、その行の文。無ければまとめて採らない */
  lineText?: string;
}

export type BulkLeftReason =
  /** 行が変わっていて、替えてよい所か決められない */
  | "changed"
  /** 読んでから書くまでに、外で変わった・消えた */
  | "external"
  | "conflict"
  /** 編集者が校閲中 */
  | "locked"
  | "failed";

export interface BulkEpisode {
  path: string;
  /** 替えた指摘の id */
  applied: string[];
  /** 替えた所（書いた順。戻すときに逆にたどる） */
  changes: LineChange[];
  /** 替えずに残した指摘と、その訳 */
  left: { id: string; reason: BulkLeftReason }[];
}

/** 1話の本文（LF）の上で、替える所を全部決めて当てる。書かない */
export function planEpisode(path: string, text: string, items: readonly BulkItem[]): BulkEpisode & { text: string } {
  const lines = text.split("\n");
  const placed: { item: BulkItem; at: number }[] = [];
  const left: BulkEpisode["left"] = [];
  for (const item of items) {
    const outcome = item.lineText !== undefined && lines[item.line - 1] === item.lineText ? applyFindingCarrying(path, item, item.at, text) : undefined;
    if (outcome?.kind === "applied") placed.push({ item, at: outcome.change.edit.at });
    else left.push({ id: item.id, reason: "changed" });
  }
  // 同じ行は後ろから替える（前の位置がずれない）。行の順はどちらでもよい
  placed.sort((a, b) => a.item.line - b.item.line || b.at - a.at);
  const applied: string[] = [];
  const changes: LineChange[] = [];
  let before: { line: number; at: number } | undefined;
  for (const { item, at } of placed) {
    // 2つの直しが同じ字に重なる（同じ所を指している）なら、後ろの1つだけを替える
    if (before?.line === item.line && at + item.target.length > before.at) {
      left.push({ id: item.id, reason: "changed" });
      continue;
    }
    const lineBefore = lines[item.line - 1]!;
    const edit = { at, removed: item.target, inserted: item.suggestion };
    lines[item.line - 1] = lineBefore.slice(0, at) + item.suggestion + lineBefore.slice(at + item.target.length);
    changes.push({ line: item.line, lineBefore, edit });
    applied.push(item.id);
    before = { line: item.line, at };
  }
  return { path, applied, changes, left, text: lines.join("\n") };
}

export interface BulkRun {
  store: FileStore;
  items: readonly BulkItem[];
  /** まだ［こちら］［あちら］を選んでいない話（印が本文に無くても替えない） */
  undecidedConflicts?: ReadonlySet<string>;
  beforeWrite?: (path: string) => Promise<void>;
  /** 本文を書く直前。戻すための控えを置く。false なら、その話は書かない */
  prepare: (episode: Pick<BulkEpisode, "path" | "applied" | "changes">) => boolean;
  /** 1話終わるごと（替えた話も、残した話も）。`done` は終わった話の数 */
  onEpisode: (episode: BulkEpisode, done: number, total: number) => void;
  /** 次の話へ進む前に見る。true なら止める（いまの話は終わらせる） */
  stopped?: () => boolean;
}

/** 話の並びは渡された順。止めたら、手を付けていない話の数を返す */
export async function applyBulk(run: BulkRun): Promise<{ untouched: number }> {
  const byPath = new Map<string, BulkItem[]>();
  for (const item of run.items) byPath.set(item.path, [...(byPath.get(item.path) ?? []), item]);
  let done = 0;
  for (const [path, items] of byPath) {
    if (run.stopped?.()) break;
    const episode = await applyEpisode(run, path, items);
    done++;
    run.onEpisode(episode, done, byPath.size);
  }
  return { untouched: byPath.size - done };
}

async function applyEpisode(run: BulkRun, path: string, items: readonly BulkItem[]): Promise<BulkEpisode> {
  const leaveAll = (reason: BulkLeftReason): BulkEpisode => ({ path, applied: [], changes: [], left: items.map((item) => ({ id: item.id, reason })) });
  try {
    if (run.undecidedConflicts?.has(path)) return leaveAll("conflict");
    let content;
    try {
      content = await readTextFile(run.store, path);
    } catch {
      return leaveAll("external");
    }
    if (containsConflictMarkers(content.text)) return leaveAll("conflict");
    const plan = planEpisode(path, content.text.replace(/\r\n?/g, "\n"), items);
    if (plan.applied.length === 0) return leaveAll("changed");
    await run.beforeWrite?.(path);
    if (!run.prepare(plan)) return leaveAll("failed");
    const written = await writeTextFilePreservingFormat(run.store, path, plan.text, content, content.hash);
    if (!written.ok) {
      return leaveAll(written.reason === "review_locked" ? "locked" : written.reason === "modified_externally" ? "external" : written.reason === "conflict_markers" ? "conflict" : "failed");
    }
    // 控えるのは、書き込みが通ったあと（同じ行に残ったほかの指摘が、付け替えて当たるように）
    for (const change of plan.changes) recordLineChange(path, change);
    return { path, applied: plan.applied, changes: plan.changes, left: plan.left };
  } catch {
    return leaveAll("failed");
  }
}

/** 戻す1話（`applyBulk` の `changes`） */
export interface UndoEpisode {
  path: string;
  changes: LineChange[];
}

export interface UndoResult {
  path: string;
  /** 戻した所の数 */
  restored: number;
  /** 戻せずに残った所 */
  left: LineChange[];
  reason?: BulkLeftReason;
}

/**
 * まとめて採った所を、1話ぶん元に戻す。**替えたあとの行と一字違わず同じ行だけ**を戻す（そのあと作者が直した行には触れない）。
 * ほかの行が変わっていてもよい。書き込みは同じ口（校閲中・競合・外で変わった話は書かない・退避あり）
 */
export async function undoBulkEpisode(store: FileStore, episode: UndoEpisode, beforeWrite?: (path: string) => Promise<void>): Promise<UndoResult> {
  const none = (reason: BulkLeftReason): UndoResult => ({ path: episode.path, restored: 0, left: episode.changes, reason });
  try {
    let content;
    try {
      content = await readTextFile(store, episode.path);
    } catch {
      return none("external");
    }
    if (containsConflictMarkers(content.text)) return none("conflict");
    const lines = content.text.replace(/\r\n?/g, "\n").split("\n");
    const undone: LineChange[] = [];
    const left: LineChange[] = [];
    // 行ごとに、書いた順の逆にたどる。1つでも合わなければ、その行は丸ごと残す（半分だけ戻さない）
    for (const line of new Set(episode.changes.map((change) => change.line))) {
      const mine = episode.changes.filter((change) => change.line === line);
      const first = mine[0]!;
      const last = mine[mine.length - 1]!;
      if (lines[line - 1] !== lineAfter(last)) {
        left.push(...mine);
        continue;
      }
      lines[line - 1] = first.lineBefore;
      for (const change of [...mine].reverse()) {
        undone.push({ line, lineBefore: lineAfter(change), edit: { at: change.edit.at, removed: change.edit.inserted, inserted: change.edit.removed } });
      }
    }
    if (undone.length === 0) return none("changed");
    await beforeWrite?.(episode.path);
    const written = await writeTextFilePreservingFormat(store, episode.path, lines.join("\n"), content, content.hash);
    if (!written.ok) return none(written.reason === "review_locked" ? "locked" : written.reason === "modified_externally" ? "external" : written.reason === "conflict_markers" ? "conflict" : "failed");
    for (const change of undone) recordLineChange(episode.path, change);
    return { path: episode.path, restored: undone.length, left, ...(left.length > 0 ? { reason: "changed" as const } : {}) };
  } catch {
    return none("failed");
  }
}

/** 1つ替えたあとの行 */
export function lineAfter(change: LineChange): string {
  const { at, removed, inserted } = change.edit;
  return change.lineBefore.slice(0, at) + inserted + change.lineBefore.slice(at + removed.length);
}
