import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, test } from "vitest";
import {
  EDITOR_RULES_SOURCE,
  RESCUE_MAX_AGE_MS,
  RULE_NAMES,
  editorRules,
} from "novel-ai-assistant/src/core/editorRules";
import { makeEditorRules, RESCUE_MAX_AGE_MS as BUILT_MAX_AGE } from "../src/platform/editorRulesBuilt";

/**
 * **本体の原稿エディターの決まりを書き出したもの**（`src/platform/editorRulesBuilt.ts`）が、
 * 取り込んでいる本体の版とずれていないか（2026-12-04 作者の答え B「決まりだけ借りる」。引継ぎ書 258章）。
 *
 * 本体は決まりを JavaScript の文字列（`EDITOR_RULES_SOURCE`）で持ち、関数は `new Function` で作る。
 * モバイル版の CSP（`script-src 'self'`）では `new Function` が止まるので、文字列を普通のモジュールへ書き出して使う。
 *
 * 落ちたら：本体の版を上げて文字列が変わった。次で書き出し直す（手で直さない）
 *
 *   UPDATE_EDITOR_RULES=1 npx vitest run test/editorRulesBuilt.test.ts
 */

const BUILT = path.resolve(__dirname, "..", "src", "platform", "editorRulesBuilt.ts");

function expectedSource(): string {
  return (
    "// @ts-nocheck\n" +
    "/* eslint-disable */\n" +
    "/**\n" +
    " * 生成物：本体 `core/editorRules.ts` の `EDITOR_RULES_SOURCE` を、そのまま普通の関数の中へ書き出したもの。**手で直さない。**\n" +
    " * 作り直しは `test/editorRulesBuilt.test.ts` の頭に書いた1行。モバイル版の CSP では `new Function` が使えないため\n" +
    " * （`docs/原稿エディターの共有の試し.md` 5章）\n" +
    " */\n" +
    'import type { EditorRules } from "novel-ai-assistant/src/core/editorRules";\n\n' +
    `export const RESCUE_MAX_AGE_MS = ${String(RESCUE_MAX_AGE_MS)};\n\n` +
    "export function makeEditorRules(): EditorRules {\n" +
    EDITOR_RULES_SOURCE +
    `\n  return { ${RULE_NAMES.join(", ")} };\n}\n`
  );
}

describe("本体の原稿エディターの決まりの書き出し（editorRulesBuilt）", () => {
  test("取り込んでいる本体の版の文字列と同じ", () => {
    const expected = expectedSource();
    if (process.env.UPDATE_EDITOR_RULES) fs.writeFileSync(BUILT, expected);
    expect(fs.readFileSync(BUILT, "utf8")).toBe(expected);
    expect(BUILT_MAX_AGE).toBe(RESCUE_MAX_AGE_MS);
  });

  test("書き出した関数は、本体が文字列から作る関数と同じ答えを返す（モジュールの strict でも動く）", () => {
    const ours = makeEditorRules();
    const theirs = editorRules();
    expect(Object.keys(ours).sort()).toEqual([...RULE_NAMES].sort());
    const lines = ["{吾輩|わがはい}は《《猫》》である。", "｜漢字《かんじ》と傍点《《語》》", "ただの行", "&nbsp; 空白\r\n改行"];
    for (const mode of [undefined, "curly", "site"]) {
      for (const line of lines) {
        expect(ours.composeParts(line, mode)).toEqual(theirs.composeParts(line, mode));
        expect(ours.composePartsToNotation(ours.composeParts(line, mode))).toBe(line);
        expect(ours.composeNotationPlain(line, mode)).toBe(theirs.composeNotationPlain(line, mode));
        expect(ours.emphasisRangeFor(line, 1, 3, mode)).toEqual(theirs.emphasisRangeFor(line, 1, 3, mode));
      }
    }
    for (const text of lines) {
      expect(ours.composeNormalizeText(text)).toBe(theirs.composeNormalizeText(text));
      expect(ours.composeNormalizeNewlines(text)).toBe(theirs.composeNormalizeNewlines(text));
    }
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      for (const vertical of [true, false]) expect(ours.composeArrowGoesForward(key, vertical)).toBe(theirs.composeArrowGoesForward(key, vertical));
    }
    const now = Date.UTC(2026, 11, 4);
    const rescue = { docKey: "a", text: "書きかけ", at: now - 1000 };
    expect(ours.rescueUsableAt(rescue, "a", now, RESCUE_MAX_AGE_MS)).toBe(true);
    expect(ours.rescueOffers([rescue, { ...rescue, docKey: "b" }], "a", "原稿", now, RESCUE_MAX_AGE_MS)).toEqual(
      theirs.rescueOffers([rescue, { ...rescue, docKey: "b" }], "a", "原稿", now, RESCUE_MAX_AGE_MS)
    );
    expect(ours.diffLength("あいうえお", "あいXえお")).toBe(theirs.diffLength("あいうえお", "あいXえお"));
  });
});
