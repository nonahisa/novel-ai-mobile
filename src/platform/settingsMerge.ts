import { POSTING_FILE, decideSettingsConflict, isSettingsJsonPath } from "../shared";
import { mergePostingLedgers } from "./postingLedgerMerge";

/**
 * **同期でぶつかった設定資料・指摘対象外の語・作品の設定を、欄ごと・件ごとに合わせる**。呼ぶのは `syncConflict.ts`。
 *
 * 決まりは統合と同じ部品（`core/settingsConflictRule.ts`）に任せる。欄の持ち方の表は統合の `docs/共通設計書.md` 2.8「設定資料の欄の持ち方」、
 * 例は部品の `test/fixtures/`（`test/settingsMerge.test.ts` が、入れてある部品の中の例をそのまま読む）。0.9.64 では、部品の答えのうち
 * 「どちらの直しも消えない」と確かめられた物だけを使っていた。統合 1.32.3 で、作者が決めた値を落とす形と、両側の話を落とす形が
 * 部品の側で塞がったので、確かめをやめて、2つの製品で同じ答えにした（引継ぎ書 369章）。
 *
 * - AI の抽出だけの違いは訊かない（1つの値は新しいほう、並びは足し合わせ、片側が外した件は外す）。作者が書いた・決めた値が両側で違えば訊く
 * - 分かれる前の版が無い（2台が別々に作った）ときも、番号・名前・作成日が同じなら合わせる
 */
export { isSettingsJsonPath };

export interface SettingsTexts {
  path: string;
  /** 分かれる前の版。無ければ省く。在るのに読めなければ `baseUnreadable` */
  base?: string;
  baseUnreadable?: boolean;
  ours: string;
  theirs: string;
}

/** 合わせた中身。作者が選ぶべきなら undefined */
export function mergeSettingsTexts(input: SettingsTexts): string | undefined {
  const decision = decideSettingsConflict(input);
  if (decision.side === "conflict") {
    // 投稿の記録は、選ばせると片側の印が落ち、公開済みの話が「まだ」に見える。両方の印を残す（`postingLedgerMerge.ts`）
    return input.path.endsWith(`/${POSTING_FILE}`) && input.baseUnreadable !== true ? mergePostingLedgers(input) : undefined;
  }
  if (decision.side === "merged") return decision.text;
  if (decision.side === "theirs") return input.theirs;
  // 意味の無い並びの違いは、あちらの並びをそのまま使う（こちらの並びを残すと「送っていない変更」になり、送るたびに記録が増える）。
  // 年表・章立てのように並びに意味がある物は、並べ替えた側を部品が選ぶので、入れ替えると答えが替わる。どちら向きでも「こちら」のときだけ
  const orderOnly = sameButOrder(input.ours, input.theirs) && decideSettingsConflict({ ...input, ours: input.theirs, theirs: input.ours }).side === "ours";
  return orderOnly ? input.theirs : input.ours;
}

/** 欄と件の並びのほかは、同じ中身か */
function sameButOrder(a: string, b: string): boolean {
  const settle = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map((one) => JSON.stringify(settle(one))).sort();
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1)).map(([key, inner]) => [key, settle(inner)]));
  };
  return JSON.stringify(settle(JSON.parse(a))) === JSON.stringify(settle(JSON.parse(b)));
}
