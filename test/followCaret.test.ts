import { describe, expect, test } from "vitest";
import { followDelta } from "../src/app/caretVisible";

/** カーソルを追う送りの量（受付の台帳 T0094）。欄は 0〜300、列の幅は 24 */
describe("カーソルを追う送り", () => {
  test("見えていれば、端に近くても動かさない", () => {
    expect(followDelta(0, 24, 0, 300, false)).toBe(0);
    expect(followDelta(276, 300, 0, 300, false)).toBe(0);
    expect(followDelta(-0.6, 23.4, 0, 300, false)).toBe(0);
  });
  test("外へ出たら、余白を足して入れる", () => {
    expect(followDelta(-24, 0, 0, 300, false)).toBe(-40);
    expect(followDelta(300, 324, 0, 300, false)).toBe(40);
  });
  test("同じ列なら、3分の1が見えていれば動かさない。別の列なら入れる", () => {
    expect(followDelta(-12, 12, 0, 300, true)).toBe(0);
    expect(followDelta(-12, 12, 0, 300, false)).toBe(-28);
    expect(followDelta(-20, 4, 0, 300, true)).toBe(-36);
  });
});
