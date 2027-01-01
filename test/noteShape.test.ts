import { describe, expect, test } from "vitest";
import { hiddenSpans, noteShapes, settleCaret } from "../src/app/noteShape";

const shape = (text: string, n = 0) => noteShapes(text.split("\n"), "curly")[n]!;

describe("note の記事の見た目（noteShape）", () => {
  test("どんな行でも、字の並びをつなぐと元の行に戻る", () => {
    const text = "# 題\n\n冬に、**紙の~~灯台~~**を\n- 厚紙\n  - ~~板~~ 段\n\n> 灯り\n1. 切る\n   続き\n---\n```js\n**字**\n```\n<!-- **メモ** -->\n| a | b |\n![図](a.png)\nhttps://example.com/a**b**\n** 片方\n{灯台|とうだい}**\n***太***\n𠮟る**👨‍👩‍👧**";
    const lines = text.split("\n");
    for (const mode of ["curly", "site"]) expect(noteShapes(lines, mode).map((s) => s.runs.map((r) => r.text).join(""))).toEqual(lines);
  });

  test("隠すのは、対になった記号と行の頭の記号だけ。コード・メモ・URL・片方だけの記号は隠さない", () => {
    expect(hiddenSpans(shape("## 用意"))).toEqual([{ start: 0, end: 3 }]);
    expect(shape("冬**紙**を").runs).toEqual([{ cls: "", text: "冬" }, { cls: "nmk", text: "**" }, { cls: "nb", text: "紙" }, { cls: "nmk", text: "**" }, { cls: "", text: "を" }]);
    expect(shape("**太~~消~~**").runs.find((r) => r.text === "消")?.cls).toBe("nb ns");
    for (const line of ["** 片方", "// **メモ**", "https://example.com/**a**", "---"]) expect(hiddenSpans(shape(line))).toEqual([]);
    expect(hiddenSpans(shape("```\n**字**\n```", 1))).toEqual([]);
  });

  test("カーソルは、行の頭の記号の中なら字の頭へ、文の中の記号の途中なら進む向きの端へ", () => {
    expect(settleCaret(shape("## 用意"), 0, false)).toBe(3);
    expect(settleCaret(shape("## 用意"), 2, true)).toBe(3);
    expect(settleCaret(shape("冬**紙**を"), 2, false)).toBe(3);
    expect(settleCaret(shape("冬**紙**を"), 2, true)).toBe(1);
    expect(settleCaret(shape("**紙**を"), 0, false)).toBe(0);
  });

  test("低く見せる空行は、段落の切れ目の1つ目だけ。書き足す終わりの行は低くしない", () => {
    expect(noteShapes(["あ", "", "", "い", ""], "curly").map((s) => s.cls.includes("nl-gap"))).toEqual([false, true, false, false, false]);
  });
});
