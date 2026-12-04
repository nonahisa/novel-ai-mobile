import type { ComposePart, EditorRules, NotationRange } from "novel-ai-assistant/src/core/editorRules";
import { makeEditorRules } from "./editorRulesBuilt";

/**
 * **本体の原稿エディターの決まり**（本体 `core/editorRules.ts`。2026-12-04 作者の答え B「画面はモバイル版のまま、
 * 決まりだけ借りる」。引継ぎ書 258章）。
 *
 * 本体は決まりを JavaScript の文字列で持ち、`new Function` で関数にする。モバイル版の CSP（`script-src 'self'`）では
 * `new Function` が止まるので、文字列を `editorRulesBuilt.ts` へ書き出したものを使う（生成物。本体の版とずれていないかは
 * `test/editorRulesBuilt.test.ts` が見張る）。本体の `core/editorRules.ts` は読まない（`test/androidReach.test.ts` が見張る）。
 *
 * 借りるもの：記法と塊の行き来（`composeParts`）・揺れの戻し（`composeNormalizeText`）・傍点の範囲（`emphasisRangeFor`）・
 * ルビと傍点を重ねてよいか（`notationOverlapAllowed`）。書きかけの控えの決まり（`rescueOffers` など）は借りない：
 * 本体は画面の状態の控え（文書の鍵と古さで選ぶ）、モバイル版は端末のファイルの控え（もとの本文のハッシュで選ぶ。
 * 2026-11-16 作者の答え「本文が変わったときだけ訊く」）で、作りが違う
 */

export type { ComposePart, NotationRange };

let rules: EditorRules | undefined;

/** 最初に使うときに1回だけ作る */
export function editorRules(): EditorRules {
  rules ??= makeEditorRules();
  return rules;
}

export const composeParts = (line: string, mode?: string): ComposePart[] => editorRules().composeParts(line, mode);
export const composeNormalizeText = (text: string): string => editorRules().composeNormalizeText(text);
export const emphasisRangeFor = (text: string, start: number, end: number, mode: string | undefined): NotationRange | null =>
  editorRules().emphasisRangeFor(text, start, end, mode);
export const notationOverlapAllowed = (kind: "ruby" | "emphasis", chunkCount: number, onlyChunkIsRuby: boolean): boolean =>
  editorRules().notationOverlapAllowed(kind, chunkCount, onlyChunkIsRuby);
