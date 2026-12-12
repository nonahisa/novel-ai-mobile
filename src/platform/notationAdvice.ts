import {
  buildNotationAdvicePrompt,
  buildNotationAdviceSchema,
  NOTATION_ADVICE_EXCERPT_MAX_CHARS,
  NOTATION_ADVICE_EXCERPTS_PER_FORM,
  NOTATION_ADVICE_SYSTEM_PROMPT,
  NOTATION_ADVICE_TEMPERATURE,
  notationAdviceChoices,
  parseNotationAdvice,
  type NotationAdvice,
  type NotationAdviceGroup,
  type NotationVariantGroup,
} from "../shared";
import type { ModelCall } from "./typoCheck";

/**
 * **表記ゆれの助言**：1組の書き方を、どれに揃えるのがよいか AI に1回訊く（本体の設計書6.73・`features/notationAdvice.ts`。
 * 2026-12-12。引継ぎ書 320章）。頼みの文・答えの検算は統合のまま。返るのは助言だけで、本文は替えない。揃える先を選ぶのは作者。
 *
 * 使う AI は誤字脱字の割り当て（本体と同じ。誤字脱字を無料の AI に割り当てた作者が、ここだけ有料の AI で動くと驚く）。
 */
export type NotationAdviceOutcome =
  | { kind: "answered"; advice: NotationAdvice }
  /** AI に訊けなかった（通信・鍵・答えが切れた） */
  | { kind: "failed"; reason: string }
  /** 答えは来たが読めなかった（形が違う・選択肢に無い書き方） */
  | { kind: "unreadable" }
  | { kind: "cancelled" };

/**
 * AI へ渡す材料（統合の `features/checkNotation.ts` の `notationMaterial` と同じ。そちらは vscode に頼るので借りられない）。
 * 数と出現例の両方を渡す。本文は送らず、渡すのはこの組の出てくる行だけ（書き方ごとに3行まで・1行80字まで）
 */
export function notationAdviceMaterial(group: NotationVariantGroup): NotationAdviceGroup {
  return {
    label: group.label,
    forms: group.forms.map((form) => ({
      surface: form.surface,
      count: form.occurrences.length,
      excerpts: form.occurrences
        .slice(0, NOTATION_ADVICE_EXCERPTS_PER_FORM)
        .map((occurrence) => occurrence.lineText.trim().slice(0, NOTATION_ADVICE_EXCERPT_MAX_CHARS))
        .filter(Boolean),
    })),
  };
}

/** 確認の窓に出す字数（頼みの文の中の、抜粋の字の数） */
export function notationAdviceExcerptChars(material: NotationAdviceGroup): number {
  return material.forms.reduce((sum, form) => sum + form.excerpts.reduce((n, line) => n + [...line].length, 0), 0);
}

export async function adviseNotation(material: NotationAdviceGroup, workTitle: string, call: ModelCall, signal?: AbortSignal): Promise<NotationAdviceOutcome> {
  if (material.forms.length === 0 || signal?.aborted) return { kind: "cancelled" };
  let text: string;
  try {
    text = await call({
      system: NOTATION_ADVICE_SYSTEM_PROMPT,
      user: buildNotationAdvicePrompt({ workTitle, group: material }),
      schema: buildNotationAdviceSchema(material),
      temperature: NOTATION_ADVICE_TEMPERATURE,
      signal,
    });
  } catch (error) {
    if (signal?.aborted) return { kind: "cancelled" };
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
  // 選択肢（その組に在る書き方か、幅の組なら半角・全角）に無い答えは読まない。AI の書いた字を画面に出さない
  const advice = parseNotationAdvice(text, notationAdviceChoices(material));
  return advice ? { kind: "answered", advice } : { kind: "unreadable" };
}

/**
 * 画面の1行（本体の `describeNotationAdvice` と同じ言い方。そちらは vscode に頼るので借りられない）。
 * `shown` は揃える先の、画面のボタンと同じ名前（書き方と見せ方が違う組があるため）
 */
export function describeNotationAdvice(advice: NotationAdvice, shown: (surface: string) => string = (surface) => surface): string {
  const head = advice.noUnify ? "AIの答え：揃えないほうがよい" : advice.width ? `AIの答え：${advice.choice}に揃える` : `AIの答え：「${shown(advice.choice)}」に揃える`;
  return advice.reason ? `${head}——${advice.reason}` : `${head}（理由は返りませんでした）`;
}
