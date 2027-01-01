import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, test } from "vitest";
import { EDITOR_COMPOSE_RULES_SOURCE } from "novel-ai-assistant/src/core/editorRules";
import { NOTATION_RULES } from "novel-ai-assistant/src/core/manuscriptRender";
import { NOTE_LINE_PATTERNS, NOTE_LINES_SOURCE, NOTE_RULE_NAMES, noteLineRules } from "novel-ai-assistant/src/core/noteLines";
import { NOTE_LINE_PATTERNS as BUILT_PATTERNS, makeNoteLineRules } from "../src/platform/noteLinesBuilt";

/**
 * **本体の note の面の決まりを書き出したもの**（`src/platform/noteLinesBuilt.ts`）が、取り込んでいる本体とずれていないか。
 * 書き出す訳は `editorRulesBuilt.test.ts` と同じ（CSP で `new Function` が使えない）。
 *
 * 落ちたら：本体のバージョンを上げて文字列が変わった。次で書き出し直す（手で直さない）
 *
 *   UPDATE_NOTE_LINES=1 npx vitest run test/noteLinesBuilt.test.ts
 */
const BUILT = path.resolve(__dirname, "..", "src", "platform", "noteLinesBuilt.ts");

const expectedSource = (): string =>
  "// @ts-nocheck\n/* eslint-disable */\n/**\n" +
  " * 生成物：本体 `core/noteLines.ts` の `NOTE_LINES_SOURCE` を、そのまま普通の関数の中へ書き出したもの。**手で直さない。**\n" +
  " * 作り直しは `test/noteLinesBuilt.test.ts` の頭に書いた1行\n */\n" +
  'import type { NoteLineRules } from "novel-ai-assistant/src/core/noteLines";\n\n' +
  `export const NOTE_LINE_PATTERNS = ${JSON.stringify(NOTE_LINE_PATTERNS, null, 2)};\n\n` +
  "export function makeNoteLineRules(): NoteLineRules {\n" +
  `  const COMPOSE_NOTATION_RULES = ${JSON.stringify(NOTATION_RULES)};\n` +
  EDITOR_COMPOSE_RULES_SOURCE +
  NOTE_LINES_SOURCE +
  `\n  return { ${NOTE_RULE_NAMES.join(", ")} };\n}\n`;

describe("本体の note の面の決まりの書き出し（noteLinesBuilt）", () => {
  test("取り込んでいる本体の文字列と同じ", () => {
    const expected = expectedSource();
    if (process.env.UPDATE_NOTE_LINES) fs.writeFileSync(BUILT, expected);
    expect(fs.readFileSync(BUILT, "utf8")).toBe(expected);
    expect(BUILT_PATTERNS).toEqual(NOTE_LINE_PATTERNS);
  });

  test("書き出した関数は、本体が文字列から作る関数と同じ答えを返す", () => {
    const ours = makeNoteLineRules();
    const theirs = noteLineRules();
    expect(Object.keys(ours).sort()).toEqual([...NOTE_RULE_NAMES].sort());
    const text = "# 題\n\n冬に、**紙の灯台**を作った。\n- 厚紙\n  - ~~板~~\n> 灯り\n1. 切る\n```\n**字**\n```\n{灯台|とうだい}";
    const lines = text.split("\n");
    expect(ours.noteLineInfos(lines)).toEqual(theirs.noteLineInfos(lines));
    for (let at = 0; at <= text.length; at++) for (const key of ["Enter", "Backspace", "Delete", "Break"] as const) expect(ours.noteKeyEdit(key, text, at, at)).toEqual(theirs.noteKeyEdit(key, text, at, at));
  });
});
