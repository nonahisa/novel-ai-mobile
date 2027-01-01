import { shownOriginal } from "../platform/sameLine";
import { canCheckFixedInText, isFixedInText } from "../shared";
import { kindOf, PROPOSALS_CHANGED, type TypoProposal } from "./typoProposals";

/**
 * **作者が本文を手で直した指摘を、一覧に出さない**（受付の台帳 T0003。統合の「誤字脱字を直接書き換えるとパネルから消えない」と同じ）。
 * 照らし方は統合の部品（`core/findingFixedInText.ts`）：その行にも、本文のどこにも原文が無いときだけ「直された」とする。
 * 行が動いただけの指摘は残る。
 *
 * - **一覧に出さないだけで、覚えは消さない**。取り消しで本文が元に戻れば、また出る
 * - 見るのは、本文の字を直す指摘（誤字脱字・推敲・異字同訓・表記ゆれ）だけ。矛盾・逸脱・伏線の引用は、本文でない所の文のことがある
 * - 本文が空・競合の印があるときは決めない（全部「直された」になる）
 */
const FIXABLE = new Set(["typo", "proofread", "ijidokun", "notation"]);

/** いま出していない指摘の番号（タブの数を、並ぶ数とそろえる） */
const hidden = new Set<string>();

export function withoutFixed(items: readonly TypoProposal[], text: string): TypoProposal[] {
  const body = text.replace(/\r\n?/g, "\n");
  const check = canCheckFixedInText(body);
  const lines = body.split("\n");
  let changed = false;
  const open = items.filter((item) => {
    // 同じ行の別の直しを［採る］で先に当てていれば、いまの原文で照らす
    const fixed = check && FIXABLE.has(kindOf(item)) && isFixedInText(body, { ...item, ...shownOriginal(item.path, item, item.at, body) }, lines);
    if (fixed !== hidden.has(item.id)) changed = true;
    if (fixed) hidden.add(item.id);
    else hidden.delete(item.id);
    return !fixed;
  });
  // タブの数を描き直してもらう
  if (changed && typeof globalThis.dispatchEvent === "function") globalThis.dispatchEvent(new Event(PROPOSALS_CHANGED));
  return open;
}

/** 一覧に並ぶ数（まだ照らしていない話の分は数える） */
export const openCount = (items: readonly TypoProposal[]): number => items.filter((item) => !hidden.has(item.id)).length;
