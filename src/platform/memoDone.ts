import { containsConflictMarkers, removeMemoLine, type SceneMemo } from "../shared";
import type { FileStore } from "./fileStore";
import { readWorkMemoMarkers } from "./memoMarkers";
import { readTextFile, writeTextFilePreservingFormat, type WriteTextFailureReason } from "./textFile";

/**
 * **付箋の［済み］：その付箋の行を本文から消す**（本体の設計書 6.40.4 の「済みにする」。引継ぎ書 159章）。
 * 消してよいかの照らしと消す計算は、本体の `removeMemoLine` のまま。
 *
 * - **見たときの行の文（`memo.raw`）と一字でも違えば消さない**。行の番号だけで消すと、別の行が消える
 * - 競合が残っている話（本文の印と、まだ選んでいない話の両方）・編集者が校閲中の話・作品の設定が読めない作品では消さない
 * - 消すのは付箋の行だけ。ほかの行・改行・文字コードは元のバイトのまま。末の改行も、行が減った分のほかは変えない
 *   （書き戻しの部品は、末に改行の無い話の末の空行を全部落とすので、有無をここで決めて渡す）
 * - 書く前の本文は、**毎回** `.novelai-recovery` へ残す（消す操作なので、2回目からも省かない。まとめて採ると同じ）
 */
export type MemoDoneOutcome =
  /** 消した。`text` は消す前の本文（LF）、`count` は消した行の数 */
  | { kind: "removed"; text: string; count: number }
  /** 行の文が、見たときと違う */
  | { kind: "changed" }
  | { kind: "conflict" }
  /** 作品の設定（付箋の印）が読めない */
  | { kind: "config" }
  | { kind: "failed"; reason: WriteTextFailureReason | "read_failed"; detail?: string };

export interface MemoDoneOptions {
  /** まだ［こちら］［あちら］を選んでいない話 */
  undecidedConflicts?: ReadonlySet<string>;
  beforeWrite?: (path: string) => Promise<void>;
}

/** @param memo 一覧に出したときの付箋（`parseMemos` を LF の本文に掛けたもの。押したあとで読み直したものを渡さない） */
export async function removeMemoFromEpisode(store: FileStore, root: string, path: string, memo: Pick<SceneMemo, "line" | "raw">, options: MemoDoneOptions = {}): Promise<MemoDoneOutcome> {
  // iOS の置き場の名前は NFD のことがあり、競合の一覧の道は NFC なので、そろえて比べる（引継ぎ書 263章）
  if ([...(options.undecidedConflicts ?? [])].some((item) => item.normalize("NFC") === path.normalize("NFC"))) return { kind: "conflict" };
  let markers;
  try {
    markers = await readWorkMemoMarkers(store, root);
  } catch {
    return { kind: "config" };
  }
  let content;
  try {
    content = await readTextFile(store, path);
  } catch {
    return { kind: "failed", reason: "read_failed" };
  }
  if (containsConflictMarkers(content.text)) return { kind: "conflict" };
  const text = content.text.replace(/\r\n?/g, "\n");
  const removed = removeMemoLine(text, memo.line, memo.raw, markers);
  if (removed === null) return { kind: "changed" };
  const count = memo.raw.split("\n").length;
  // 末に改行の無い話の、最後の行の付箋：残った上の行の改行を1つだけ落とす（上に空行が在れば、それは残す）
  const wasLast = memo.line - 1 + count === text.split("\n").length;
  const next = wasLast && removed.endsWith("\n") ? removed.slice(0, -1) : removed;
  await options.beforeWrite?.(path);
  const written = await writeTextFilePreservingFormat(store, path, next, { ...content, hasTrailingNewline: next.endsWith("\n") }, content.hash);
  if (!written.ok) return { kind: "failed", reason: written.reason, ...(written.detail !== undefined ? { detail: written.detail } : {}) };
  return { kind: "removed", text, count };
}

/** 作者に出す一言 */
export function memoDoneText(outcome: MemoDoneOutcome): string {
  switch (outcome.kind) {
    case "removed":
      return "付箋を消しました";
    case "changed":
      return "本文が変わっているため、この付箋は消しませんでした";
    case "conflict":
      return "競合が残っている話の付箋は消せません";
    case "config":
      return "作品の設定を読み込めないため、付箋は消しませんでした";
    case "failed":
      if (outcome.reason === "review_locked" && outcome.detail !== undefined) return outcome.detail;
      return outcome.reason === "modified_externally" ? "読み込んだあとで本文が変わったため、付箋は消しませんでした" : "本文を保存できないため、付箋は消しませんでした";
  }
}
