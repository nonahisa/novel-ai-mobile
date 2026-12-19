import { describe, expect, it } from "vitest";
import { clipToBand, firstShown, keepScrollDelta, sideOf } from "../src/app/orientKeep";

const box = { left: 100, top: 100, right: 400, bottom: 500 };
const at = (left: number, top: number) => ({ left, top, right: left + 20, bottom: top + 20 });

describe("sideOf（字が見える所の前・中・後ろのどこか）", () => {
  it("縦書きは右が前、左が後ろ", () => {
    expect(sideOf(at(420, 200), box, "vertical")).toBe(-1);
    expect(sideOf(at(200, 200), box, "vertical")).toBe(0);
    expect(sideOf(at(60, 200), box, "vertical")).toBe(1);
  });
  it("横書きは上が前、下が後ろ", () => {
    expect(sideOf(at(200, 60), box, "horizontal")).toBe(-1);
    expect(sideOf(at(200, 300), box, "horizontal")).toBe(0);
    expect(sideOf(at(200, 520), box, "horizontal")).toBe(1);
  });
});

describe("firstShown（見える所に入る最初の字）", () => {
  it("前の字が終わる所を返す", () => {
    const sides = [-1, -1, -1, 0, 0, 1, 1] as const;
    expect(firstShown(sides.length, (i) => sides[i]!)).toBe(3);
  });
  it("見える字が無ければ undefined", () => {
    const sides = [-1, -1, 1] as const;
    expect(firstShown(sides.length, (i) => sides[i]!)).toBeUndefined();
  });
});

describe("keepScrollDelta（目じるしを見せる送り）", () => {
  it("カーソルが見えていれば送らない", () => {
    expect(keepScrollDelta(at(200, 300), box, "horizontal", "caret")).toEqual({ dx: 0, dy: 0 });
  });
  it("見えないカーソルは欄の真ん中へ（横書きは縦、縦書きは横）", () => {
    expect(keepScrollDelta(at(200, 1290), box, "horizontal", "caret")).toEqual({ dx: 0, dy: 1000 });
    expect(keepScrollDelta(at(-750, 200), box, "vertical", "caret")).toEqual({ dx: -990, dy: 0 });
  });
  it("端で半分より切れたカーソルも、真ん中へ送る（半分より見えていれば送らない）", () => {
    expect(keepScrollDelta(at(85, 200), box, "vertical", "caret")).toEqual({ dx: -155, dy: 0 });
    expect(keepScrollDelta(at(95, 200), box, "vertical", "caret")).toEqual({ dx: 0, dy: 0 });
  });
  it("頭の字は欄の頭へ（横書きは上の端、縦書きは右の端）", () => {
    expect(keepScrollDelta(at(200, 900), box, "horizontal", "start")).toEqual({ dx: 0, dy: 800 });
    expect(keepScrollDelta(at(-500, 200), box, "vertical", "start")).toEqual({ dx: -880, dy: 0 });
  });
});

describe("clipToBand（キーボードの分を除いた欄の見える所）", () => {
  it("見えている範囲で上下を切る", () => {
    expect(clipToBand(box, { top: 0, height: 300 })).toEqual({ ...box, bottom: 300 });
  });
  it("見えている範囲が無い・切ると低すぎるときは切らない", () => {
    expect(clipToBand(box, undefined)).toEqual(box);
    expect(clipToBand(box, { top: 0, height: 130 })).toEqual(box);
  });
});
