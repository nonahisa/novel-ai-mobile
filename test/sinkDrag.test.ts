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

import { sinkDragStep, sinkMovingEnd, sinkRangeFromTouch } from "../src/app/imeSinkModel";

/**
 * **0.2.45 の Mac の結果から**（2026-12-01。引継ぎ書 243章）：
 * - 行をまたぐ向き：縦の右・横の下で、前へ8字跳んだ。受け口は1行なので、iPad は選びを受け口の端（0 か 18）へいきなり置く。
 *   真ん中から端へいきなり飛んだ選びは写さない（端の近くから少しずつ着いたときだけ写す）
 * - 指2本：範囲が押した所の1字前から始まった。シフトを押した瞬間に iPad が受け口の真ん中の前後1字を選ぶ（記録 8-9・9-10）。
 *   範囲の動かない端は、指を置いた時の原稿のカーソル。受け口の中の端は使わない
 */
describe("sinkDragStep（受け口の選び → 写す・写さない）", () => {
  const drag = { home: 9, length: 18, base: 30, anchor: 30, last: 9 };
  const plain = (from: number, count: number) => from + count;

  it("真ん中から端（18・0）へいきなり飛んだ選びは写さない（行をまたぐ向き）", () => {
    expect(sinkDragStep(drag, 18, 18, "none", plain)).toEqual({ kind: "ignore" });
    expect(sinkDragStep(drag, 0, 0, "none", plain)).toEqual({ kind: "ignore" });
  });
  it("端の近くから少しずつ着いたときは写す（縮めた端の字まで）", () => {
    expect(sinkDragStep({ ...drag, last: 16 }, 18, 18, "none", plain)).toEqual({ kind: "move", anchor: 38, focus: 38 });
    expect(sinkDragStep({ ...drag, last: 2 }, 0, 0, "none", plain)).toEqual({ kind: "move", anchor: 22, focus: 22 });
  });
  it("ふつうの動きは、動き始めからの差で写す", () => {
    expect(sinkDragStep(drag, 13, 13, "none", plain)).toEqual({ kind: "move", anchor: 34, focus: 34 });
  });
  it("指2本：シフトを押した瞬間の真ん中の前後1字（8-9・9-10）は範囲にしない", () => {
    expect(sinkDragStep(drag, 8, 9, "none", plain)).toEqual({ kind: "move", anchor: 30, focus: 30 });
    expect(sinkDragStep(drag, 9, 10, "none", plain)).toEqual({ kind: "move", anchor: 30, focus: 30 });
  });
  it("指2本：のばした範囲の動かない端は、指を置いた時の原稿のカーソル（記録 8-13 → 30-34。受け口の 8 は使わない）", () => {
    expect(sinkDragStep(drag, 8, 13, "none", plain)).toEqual({ kind: "move", anchor: 30, focus: 34 });
    expect(sinkDragStep(drag, 9, 14, "none", plain)).toEqual({ kind: "move", anchor: 30, focus: 35 });
  });
  it("指2本：前へのばした範囲も同じ（5-9 → 26-30、動かない端は 30）", () => {
    expect(sinkDragStep(drag, 5, 9, "none", plain)).toEqual({ kind: "move", anchor: 30, focus: 26 });
    expect(sinkDragStep(drag, 5, 10, "none", plain)).toEqual({ kind: "move", anchor: 30, focus: 26 });
  });
  it("前から選んでいた範囲の続き：動かない端は、選んでいた範囲の動かない端のまま", () => {
    expect(sinkDragStep({ ...drag, base: 34, anchor: 30 }, 9, 11, "none", plain)).toEqual({ kind: "move", anchor: 30, focus: 36 });
  });
});

/** 2026-12-12 Mac の 0.9.18 の記録（縦書き・長押しで語を選んだあとの空白キーの長押し。引継ぎ書 314章） */
describe("sinkRangeFromTouch（指2本の範囲か、iPad が勝手に置いた範囲か）", () => {
  it("指2本の記録（8-9・9-10・8-13・9-14・5-9・9-18）は、どれも片方の端が真ん中にある", () => {
    for (const [start, end] of [[8, 9], [9, 10], [8, 13], [9, 14], [5, 9], [9, 18]] as const) expect(sinkRangeFromTouch({ home: 9, last: 9 }, start, end)).toBe(true);
  });
  it("端へ飛んでいるあいだの範囲（12-17・11-18・1-3・1-17・1-18）は、どちらの端も真ん中に無い", () => {
    for (const [start, end] of [[12, 17], [11, 18], [1, 3], [1, 17], [1, 18]] as const) expect(sinkRangeFromTouch({ home: 9, last: 9 }, start, end)).toBe(false);
  });
  it("指1本で動かしてから2本目を置いた範囲は、直前に写した所から始まる", () => {
    expect(sinkRangeFromTouch({ home: 9, last: 13 }, 13, 16)).toBe(true);
    expect(sinkRangeFromTouch({ home: 9, last: 9 }, 13, 16)).toBe(false);
  });
});

describe("sinkMovingEnd（範囲の、指で動かしている端）", () => {
  it("2026-12-12 Mac の 0.9.19：頭のほうへ動かしているとき、iPad がおしりを端（17）へ置いても、動いた端は頭（6・3）", () => {
    expect(sinkMovingEnd({ home: 9, last: 7 }, 6, 17, "none")).toBe(6);
    expect(sinkMovingEnd({ home: 9, last: 6 }, 3, 17, "none")).toBe(3);
    // 写した端に続く範囲を写す（前のまま）
    expect(sinkDragStep({ home: 9, length: 18, base: 11, anchor: 11, last: 7 }, 6, 17, "none")).toEqual({ kind: "move", anchor: 11, focus: 8 });
  });

  it("選び始めは、真ん中のそばの端（動かない端）を動いた端と取り違えない", () => {
    expect(sinkMovingEnd({ home: 9, last: 10 }, 9, 13, "none")).toBe(13);
    expect(sinkMovingEnd({ home: 9, last: 8 }, 5, 9, "none")).toBe(5);
    expect(sinkMovingEnd({ home: 9, last: 9 }, 9, 14, "none")).toBe(14);
    expect(sinkMovingEnd({ home: 9, last: 9 }, 4, 9, "backward")).toBe(4);
  });

  /*
    2026-12-17 Mac の 0.9.31 の記録（縦・指2本・前〔上〕へ。3回目）：動き始めに iPad が範囲のおしりを受け口の端（18）へ置き、
    こちらが写さずに 17 へ縮めた。そのあと頭の側が 8 → 3 → 2 → 1 と動いたのに、8 は真ん中のそばで「続く端」に数えず、
    真ん中から遠い 17 を写して、後ろ側（原稿 12-21）を選んだ（引継ぎ書 333章）
  */
  it("縮めた受け口の端（17・1）も、受け口の端と同じに、直前に写した所から3字より離れていれば写さない", () => {
    const drag = { home: 9, length: 18, base: 13, anchor: 12, last: 9 };
    expect(sinkDragStep(drag, 8, 17, "none")).toEqual({ kind: "ignore" });
    expect(sinkDragStep(drag, 1, 10, "none")).toEqual({ kind: "ignore" });
    expect(sinkDragStep(drag, 17, 17, "none")).toEqual({ kind: "ignore" });
    // 後ろ〔下〕へのばしている途中で 4字飛んで 17 が来ても、写さない（範囲は前のまま。元の選びへ縮めない）
    expect(sinkDragStep({ ...drag, last: 13 }, 9, 17, "none")).toEqual({ kind: "ignore" });
    // 指で端の近くまで動かしてきたなら写す（Mac の 0.9.31 の後ろ〔下〕へ：9-11・9-13 は前のまま写す）
    expect(sinkDragStep({ ...drag, last: 14 }, 9, 17, "none")).toEqual({ kind: "move", anchor: 12, focus: 21 });
    expect(sinkDragStep({ ...drag, last: 11 }, 9, 13, "none")).toEqual({ kind: "move", anchor: 12, focus: 17 });
    expect(sinkDragStep({ ...drag, last: 3 }, 1, 9, "none")).toEqual({ kind: "move", anchor: 12, focus: 5 });
  });

  it("Mac の 0.9.31 の3回目の並び：後ろ側（原稿 12 より後ろ）へ広がらない", () => {
    const drag = { home: 9, length: 18, base: 13, anchor: 12, last: 9 };
    const steps: (readonly [number, number])[] = [[8, 17], [3, 17], [2, 17], [1, 17]];
    for (const [start, end] of steps) {
      const result = sinkDragStep(drag, start, end, "none");
      if (result.kind === "move") {
        expect(Math.max(result.anchor, result.focus)).toBeLessThanOrEqual(13);
        drag.last = sinkMovingEnd(drag, start, end, "none");
      }
    }
  });
});
