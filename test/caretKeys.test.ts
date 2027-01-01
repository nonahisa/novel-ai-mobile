import { describe, expect, test } from "vitest";
import { lineKeyMove, type CaretKeyView } from "../src/app/caretKeys";
import type { CharBox } from "../src/app/tapCaret";

/** 1字 10×10。縦書きは右から左へ列が並ぶ。改行の字は大きさ0の幅で列の末に付く */
function layout(text: string, vertical: boolean, perLine = 5): CharBox[] {
  const boxes: CharBox[] = [];
  let line = 0;
  let step = 0;
  for (let i = 0; i < text.length; i++) {
    const newline = text[i] === "\n";
    if (step === perLine && !newline) [line, step] = [line + 1, 0];
    const [a, b] = [step * 10, step * 10 + (newline ? 0 : 10)];
    const [p, q] = vertical ? [500 - (line + 1) * 10, 500 - line * 10] : [line * 10, line * 10 + 10];
    boxes.push({ i, n: 1, newline, ...(vertical ? { left: p, right: q, top: a, bottom: b } : { left: a, right: b, top: p, bottom: q }) });
    if (newline) [line, step] = [line + 1, 0];
    else step++;
  }
  return boxes;
}
// 列：0「あいうえお」1「かき⏎」2「⏎」3「さしすせ」（末尾の改行なし）
const TEXT = "あいうえおかき\n\nさしすせ";

for (const vertical of [true, false]) {
  describe(vertical ? "縦書き" : "横書き", () => {
    const view = (at: number, more: Partial<CaretKeyView> = {}): CaretKeyView => ({ boxes: layout(TEXT, vertical), at, length: TEXT.length, vertical, page: 25, ...more });
    const key = (name: string, more = {}) => ({ key: name, ctrlKey: false, metaKey: false, altKey: false, ...more });
    const [next, back] = vertical ? ["ArrowLeft", "ArrowRight"] : ["ArrowDown", "ArrowUp"];

    test("列をまたぐ矢印は、同じ高さの次の列へ。短い列・空の列を通っても、はじめの高さへ戻る", () => {
      const first = lineKeyMove(key(next!), view(3))!;
      expect(first.to).toBe(7); // 「かき」の末（改行の前）
      const second = lineKeyMove(key(next!), view(first.to, { goal: first.goal! }))!;
      expect(second.to).toBe(8); // 空の列
      const third = lineKeyMove(key(next!), view(second.to, { goal: second.goal! }))!;
      expect(third.to).toBe(12); // 「さしす」のあと
      expect(lineKeyMove(key(back!), view(12, { goal: first.goal! }))!.to).toBe(8);
      expect(lineKeyMove(key(back!), view(6))!.to).toBe(1);
    });
    test("端の列では、本文の頭・末へ。本文の末からも動ける", () => {
      expect(lineKeyMove(key(back!), view(3))!.to).toBe(0);
      expect(lineKeyMove(key(next!), view(10))!.to).toBe(TEXT.length);
      expect(lineKeyMove(key(back!), view(TEXT.length))!.to).toBe(8);
    });
    test("改行で終わる本文の末（字の無い列）から前へ動いても、列を飛ばさない", () => {
      const text = "あいう\nかきく\n";
      const end = view(text.length, { boxes: layout(text, vertical), length: text.length });
      expect(lineKeyMove(key(back!), end)!.to).toBe(4);
      expect(lineKeyMove(key("Home"), end)!.to).toBe(8);
      expect(lineKeyMove(key("End"), end)!.to).toBe(8);
      expect(lineKeyMove(key(next!), end)!.to).toBe(8);
    });
    test("改行の字が大きさ0で返る端末でも、改行で終わる本文の末から列を飛ばさない", () => {
      const text = "あいう\nかきく\n";
      const boxes = layout(text, vertical).map((c) => {
        if (!c.newline) return c;
        const [x, y] = [(c.left + c.right) / 2, (c.top + c.bottom) / 2];
        return { ...c, left: x, right: x, top: y, bottom: y };
      });
      expect(lineKeyMove(key(back!), view(text.length, { boxes, length: text.length }))!.to).toBe(4);
    });
    test("折り返す長い段落で続けて押しても、列を1つおきに飛ばさない（列の頭・列の末の高さ）", () => {
      const text = "あ".repeat(25);
      for (const [start, along] of [[0, 0], [4, 49]] as const) {
        const seen: number[] = [];
        let at: number = start;
        let goal: number = along;
        for (let i = 0; i < 4; i++) {
          const move = lineKeyMove(key(next!), view(at, { boxes: layout(text, vertical), length: text.length, goal }))!;
          [at, goal] = [move.to, move.goal!];
          seen.push(Math.floor(Math.min(at, 24) / 5));
        }
        expect(seen).toEqual([1, 2, 3, 4]);
      }
      for (const [start, along] of [[20, 0], [25, 49]] as const) {
        const seen: number[] = [];
        let at: number = start;
        let goal: number = along;
        for (let i = 0; i < 4; i++) {
          const move = lineKeyMove(key(back!), view(at, { boxes: layout(text, vertical), length: text.length, goal }))!;
          [at, goal] = [move.to, move.goal!];
          seen.push(Math.floor(at / 5));
        }
        expect(seen).toEqual([3, 2, 1, 0]);
      }
    });
    test("Home・End は列の頭・末。Ctrl・⌘ と一緒なら本文の頭・末", () => {
      expect(lineKeyMove(key("Home"), view(6))!.to).toBe(5);
      expect(lineKeyMove(key("End"), view(5))!.to).toBe(7);
      expect(lineKeyMove(key("End"), view(9))!.to).toBe(TEXT.length);
      expect(lineKeyMove(key("Home", { ctrlKey: true }), view(6))!.to).toBe(0);
      expect(lineKeyMove(key("End", { metaKey: true }), view(1))!.to).toBe(TEXT.length);
    });
    test("PageDown・PageUp は、見えている幅の9割ぶん動く", () => {
      expect(lineKeyMove(key("PageDown"), view(1))!.to).toBe(8);
      expect(lineKeyMove(key("PageUp"), view(10))!.to).toBeLessThan(8);
    });
    test("受けないキー：字の進む向きの矢印・Alt や Ctrl と一緒の矢印・字", () => {
      for (const e of [key(vertical ? "ArrowDown" : "ArrowRight"), key(next!, { altKey: true }), key(next!, { ctrlKey: true }), key("a")]) expect(lineKeyMove(e, view(3))).toBeUndefined();
      expect(lineKeyMove(key("Home"), { ...view(0), boxes: [], length: 0 })).toBeUndefined();
    });
  });
}
