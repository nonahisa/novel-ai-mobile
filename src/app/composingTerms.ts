import type { TermSpan } from "./termHighlight";

/**
 * **変換中は用語を探し直さない**（2026-11-30 作者の答え「1：変換中は用語を探し直さない」。統合の設計書 6.34.5
 * 「変換中に走る処理を増やさない」。引継ぎ書 236章）。
 *
 * 右傍線は変換中の字をこちらで描くので、打つたびに欄を描き直す。そのたびに本文の全部から用語を探すと、長い話ほど重い。
 * 変換中は、前に探した用語の位置を、変わった所の前後でずらすだけにする（変わった所に掛かる用語は外す）。
 * 確定したら探し直す（変換中の字に用語の色が付くのは確定してから）
 */
export function shiftTerms(before: string, terms: readonly TermSpan[], after: string): TermSpan[] {
  if (before === after) return [...terms];
  // 前から同じ字数・うしろから同じ字数（重ならないように）
  let head = 0;
  const limit = Math.min(before.length, after.length);
  while (head < limit && before.charCodeAt(head) === after.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < limit - head && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++;
  const changedEnd = before.length - tail;
  const delta = after.length - before.length;
  const out: TermSpan[] = [];
  for (const term of terms) {
    if (term.end <= head) out.push(term);
    else if (term.start >= changedEnd) out.push({ ...term, start: term.start + delta, end: term.end + delta });
  }
  return out;
}

/** 欄ごとの用語の控え：確定しているときは探し、変換中は控えをずらす */
export function termsKeeper(find: () => (text: string) => TermSpan[]) {
  let last: { text: string; terms: TermSpan[] } | undefined;
  return {
    terms(text: string, composing: boolean): TermSpan[] {
      if (composing && last) {
        const terms = shiftTerms(last.text, last.terms, text);
        last = { text, terms };
        return terms;
      }
      const terms = find()(text);
      last = { text, terms };
      return terms;
    },
    /** 用語の探し方が替わったとき（控えを捨てる） */
    reset(): void {
      last = undefined;
    },
  };
}
