import { describe, expect, it } from "vitest";
import { clampSinkSelection, sinkDragTarget, stepUnits } from "../src/app/imeSinkModel";

/**
 * **右傍線の空白キーの長押し：受け口の動きを原稿のカーソルへ写す**（2026-12-01 作者の答え「作り直す」。引継ぎ書 239章）。
 * 材料は Mac の iPad mini シミュレーターの記録（ime-log-20261201-004651.txt。「幅のある字と広い箱」。真ん中 9・中身 18字）：
 * - 横書き・ゆっくり右 10pt×3 → 選び 11・13・14、ゆっくり左 → 12・10・9、速く右 40pt → 18
 * - 縦書き・ゆっくり下 → 9・11・12、ゆっくり上 → 10・8・7、速く下 → 18
 * - 指2本（シフト＋下）→ 16-17、16-18。シフト＋右 → 17-18（おしりの字 17 まで掛かったまま打つと、原稿の字が1字消えた）
 */

const HOME = 9;
const LENGTH = 18;

describe("sinkDragTarget（受け口の選び → 原稿のカーソル・範囲。動き始めの位置からの差で決める）", () => {
  it("横書き・ゆっくり右の並び 11・13・14 は、動き始めから +2・+4・+5（足し上げない）", () => {
    expect([11, 13, 14].map((at) => sinkDragTarget(HOME, at, at, "none", 30))).toEqual([
      { anchor: 32, focus: 32 },
      { anchor: 34, focus: 34 },
      { anchor: 35, focus: 35 },
    ]);
  });
  it("戻る並び 12・10・9 は、+3・+1・±0", () => {
    expect([12, 10, 9].map((at) => sinkDragTarget(HOME, at, at, "none", 30).focus)).toEqual([33, 31, 30]);
  });
  it("縦書き・ゆっくり上 10・8・7 は、+1・-1・-2", () => {
    expect([10, 8, 7].map((at) => sinkDragTarget(HOME, at, at, "none", 30).focus)).toEqual([31, 29, 28]);
  });
  it("指2本の範囲 16-18（前から）は、動かない端が +7、動く端が +9", () => {
    expect(sinkDragTarget(HOME, 16, 18, "forward", 30)).toEqual({ anchor: 37, focus: 39 });
  });
  it("うしろから選んだ範囲（backward）は、動く端が頭", () => {
    expect(sinkDragTarget(HOME, 7, 9, "backward", 30)).toEqual({ anchor: 30, focus: 28 });
  });
});

describe("clampSinkSelection（頭の字・おしりの字を選びに入れない。入れたまま打つと原稿の字が消える）", () => {
  it("おしりの字 17 まで掛かった選び 17-18 は 17-17 に、16-18 は 16-17 に縮める", () => {
    expect(clampSinkSelection(17, 18, LENGTH)).toEqual({ start: 17, end: 17 });
    expect(clampSinkSelection(16, 18, LENGTH)).toEqual({ start: 16, end: 17 });
  });
  it("頭の字に掛かった選び 0-0・0-3 は、1 から", () => {
    expect(clampSinkSelection(0, 0, LENGTH)).toEqual({ start: 1, end: 1 });
    expect(clampSinkSelection(0, 3, LENGTH)).toEqual({ start: 1, end: 3 });
  });
  it("中にあれば、そのまま（undefined）", () => {
    expect(clampSinkSelection(9, 9, LENGTH)).toBeUndefined();
    expect(clampSinkSelection(1, 17, LENGTH)).toBeUndefined();
  });
});

describe("stepUnits（原稿の字で数えて進む・戻る）", () => {
  it("サロゲートペアと縦中横の並びは1字として数える。本文の端で止まる", () => {
    const text = "姉𠮷11時";
    const runs = [{ start: 3, end: 5 }];
    expect(stepUnits(text, 0, 2, runs)).toBe(3);
    expect(stepUnits(text, 0, 3, runs)).toBe(5);
    expect(stepUnits(text, 5, -2, runs)).toBe(1);
    expect(stepUnits(text, 0, 99, runs)).toBe(text.length);
    expect(stepUnits(text, 3, -99, runs)).toBe(0);
  });
});
