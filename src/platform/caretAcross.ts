import type { CaretFollowRules } from "novel-ai-assistant/src/core/caretFollow";
import { makeCaretRules } from "./caretAcrossBuilt";

/**
 * **外から本文が入れ替わったとき、カーソルを同じ行の同じ所へ移す**（統合の `core/caretFollow.ts`。設計書 6.25.8）。
 * 統合は決まりを文字列で持ち、`new Function` で関数にする。モバイル版の CSP では止まるので、書き出したものを使う
 * （`editorRules.ts` と同じ）。`src/app/caretFollow.ts` は別の物（欄の大きさが変わったとき、カーソルの所を見せ直してよいか）
 */
let rules: CaretFollowRules | undefined;

/** 本文 `before` の中の位置 `at` が、本文 `after` のどこか */
export const caretAcross = (before: string, after: string, at: number): number => (rules ??= makeCaretRules()).caretAcross(before, after, at);
