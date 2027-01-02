import { convertForPosting, longNarouRubyNotice, noteCopyMessage, postingCopySource, postingCopyTargets, unescapedKeptNotice, type PostingCopyTarget, type PostingSiteId } from "../shared";
import type { MemoMarkers, ParenRubyKept } from "../shared";

/**
 * **［…］→ 書き出し：投稿サイト向けの本文を写す**（2026-11-19 夜 作者の決定、案1。設計書 4.4「上のバーの［…］：
 * 作品と話の操作（新しい話・章を立てる・書き出し・AI を走らせる）」）。
 *
 * 本体の「コピー（投稿サイト用）」と同じ変換を通す（`postingCopySource` で写す元を決め、`convertForPosting` で
 * 貼り付け先の書き方へ。設計書 6.84・6.12.8）。スマホから投稿サイトの入力欄へ貼るのに使う。
 *
 * - 範囲を選んでいればそこだけ。選んでいなければ話ぜんぶ（頭書きを外し、前後の空行を詰める。合本ならカーソルの話）
 * - 付箋の行（作品のメモの印）は落とす（本体と同じ。変換の中で落とす）
 * - 貼り付け先は本体と同じ一覧（サイトの名前で選ぶ）。投稿の台帳に登録した投稿先を先に並べる（2026-11-27。本体と同じ。
 *   台帳は読むだけ：`platform/postingSites.ts`）
 * - 写したあと、そのサイトの投稿ページが分かれば［◯◯の投稿ページを開く］を添える（本体の設計書 6.68.6）
 */
export function exportTargets(registered: readonly PostingSiteId[] = []): PostingCopyTarget[] {
  return postingCopyTargets(registered);
}

export interface ExportResult {
  /** 写しに入れるもの */
  text: string;
  /** 写したあとの知らせ */
  message: string;
}

/** 写すものと知らせを作る */
export function exportCopy(
  fullText: string,
  selection: { start: number; end: number },
  target: PostingCopyTarget,
  memoMarkers?: MemoMarkers,
  keptParens: readonly ParenRubyKept[] = []
): ExportResult {
  const caretLine = fullText.slice(0, selection.start).split("\n").length;
  const selectedText = selection.end > selection.start ? fullText.slice(selection.start, selection.end) : undefined;
  const { source, selected } = postingCopySource(fullText, caretLine, selectedText);
  const converted = convertForPosting(source, target, { trimEdges: !selected, keptParens, ...(memoMarkers ? { memoMarkers } : {}) });
  const length = [...converted.text].length;
  // なろうでルビにならない・避けられない所は、統合と同じ文で言い添える（引継ぎ書 449章）。直し方は作者しか決められない
  const narou = target.site === "narou" ? [longNarouRubyNotice(converted.text, "narou") ?? "", unescapedKeptNotice(source, keptParens)].filter(Boolean) : [];
  const message = converted.note
    ? noteCopyMessage(converted.note, length)
    : [`${target.label}向けに${selected ? "選んだところを" : ""}コピーしました（${length.toLocaleString("ja-JP")}字）`, ...narou].join("。");
  return { text: converted.text, message };
}
