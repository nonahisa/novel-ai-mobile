import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, test } from "vitest";
import { CARET_FOLLOW_SOURCE, caretFollowRules } from "novel-ai-assistant/src/core/caretFollow";
import { makeCaretRules } from "../src/platform/caretAcrossBuilt";

/**
 * **外から本文が入れ替わったとき、カーソルを同じ行の同じ所へ移す決まり**（統合の `core/caretFollow.ts`）を書き出したもの
 * （`src/platform/caretAcrossBuilt.ts`）が、取り込んでいる統合の版とずれていないか。書き出す訳は `editorRulesBuilt.test.ts` と同じ（CSP）。
 *
 * 落ちたら：統合の版を上げて文字列が変わった。次で書き出し直す（手で直さない）
 *
 *   UPDATE_EDITOR_RULES=1 npx vitest run test/caretAcrossBuilt.test.ts
 */
const BUILT = path.resolve(__dirname, "..", "src", "platform", "caretAcrossBuilt.ts");
const expected =
  "// @ts-nocheck\n" +
  "/* eslint-disable */\n" +
  "/**\n" +
  " * 生成物：統合 `core/caretFollow.ts` の `CARET_FOLLOW_SOURCE` を、そのまま普通の関数の中へ書き出したもの。**手で直さない。**\n" +
  " * 作り直しは `test/caretAcrossBuilt.test.ts` の頭に書いた1行。モバイル版の CSP では `new Function` が使えないため\n" +
  " */\n" +
  'import type { CaretFollowRules } from "novel-ai-assistant/src/core/caretFollow";\n\n' +
  "export function makeCaretRules(): CaretFollowRules {\n" +
  CARET_FOLLOW_SOURCE +
  "\n  return { caretAcross, caretRangeAcross };\n}\n";

describe("カーソルの追い方の書き出し（caretAcrossBuilt）", () => {
  test("取り込んでいる統合の版の文字列と同じ", () => {
    if (process.env.UPDATE_EDITOR_RULES) fs.writeFileSync(BUILT, expected);
    expect(fs.readFileSync(BUILT, "utf8")).toBe(expected);
  });
  test("書き出した関数は、統合が文字列から作る関数と同じ答えを返す（モジュールの strict でも動く）", () => {
    const [ours, theirs] = [makeCaretRules(), caretFollowRules()];
    const before = "一行目の文。\n二行目の文。\n\n三行目の文。\n四行目の文。\n";
    for (const after of [`足した行。\n${before}`, before.replace("三行目", "三つめの行"), before.replace("二行目の文。\n", ""), "", before, `足した行。\n${before.replace("四行目の文。\n", "")}終わり。\n`]) {
      for (let at = 0; at <= before.length; at += 1) {
        const to = ours.caretAcross(before, after, at);
        expect(to).toBe(theirs.caretAcross(before, after, at));
        expect(to).toBeGreaterThanOrEqual(0);
        expect(to).toBeLessThanOrEqual(after.length);
      }
    }
    // 上に行が足されたら、その分だけうしろの、同じ行の同じ所
    expect(ours.caretAcross(before, `足した行。\n${before}`, 10)).toBe(16);
  });
});
