import { describe, expect, it } from "vitest";
import { SINK_PAD, SINK_SENTINEL, SINK_TAIL, pageEditFor, readSinkValue, sinkLinePlace, sinkLinesHome, sinkLinesIdle, sinkLinesStep, type SinkLinesDrag } from "../src/app/imeSinkModel";

/**
 * **見えない受け口を3行にする試し**（2026-12-03 作者の答え「作り直す」：行・列をまたぐ向きと、速く前へ動かす件。引継ぎ書 245章）。
 * 受け口が1行だと、行をまたぐ向きでも速く前へ動かしても、iPad は選びを受け口の端へ置き、見分けられなかった（243・244章）。
 * 上の行・真ん中の行・下の行に幅のある見えない字を並べ、カーソルは真ん中の行の真ん中。まず測る（写さない）
 */
describe("3行の受け口の形", () => {
  it("頭の字・16字・改行・16字・改行・16字・おしりの字。カーソルは真ん中の行の 8字目（26）", () => {
    const line = SINK_PAD.repeat(16);
    expect(sinkLinesIdle(8)).toBe(SINK_SENTINEL + line + "\n" + line + "\n" + line + SINK_TAIL);
    expect(sinkLinesIdle(8)).toHaveLength(52);
    expect(sinkLinesHome(8)).toBe(26);
  });
  it("位置を行と字に読む（記録に書くため）", () => {
    const value = sinkLinesIdle(8);
    expect(sinkLinePlace(value, 26)).toEqual({ line: 1, column: 8 });
    expect(sinkLinePlace(value, 9)).toEqual({ line: 0, column: 8 });
    expect(sinkLinePlace(value, 43)).toEqual({ line: 2, column: 8 });
    expect(sinkLinePlace(value, 0)).toEqual({ line: 0, column: -1 });
  });
  it("打った字は、受け口の改行（行の区切り）を本文へ入れない", () => {
    const idle = sinkLinesIdle(8);
    expect(readSinkValue(idle.slice(0, 26) + "あ" + idle.slice(26), 0, true)).toEqual({ backspaces: 0, forwards: 0, inserted: "あ" });
    expect(readSinkValue(idle.slice(1), 0, true)).toEqual({ backspaces: 1, forwards: 0, inserted: "" });
  });
  it("⌫ はページが受け持つ（消えるのは幅のある字か改行で、頭の字は残る）", () => {
    expect(pageEditFor("deleteContentBackward", sinkLinesIdle(8), false, true, true)).toBe("backspace");
  });
});

/**
 * **3行の受け口の選びを、原稿のカーソル・範囲へ写す**（候補 "linesmap"。2026-12-03 Mac の 0.2.48 の記録。引継ぎ書 246章）。
 * 記録（真ん中 26＝1行目 8字目・中身 52字）の並びをそのまま使う。原稿の字は 100 から、隣の行へは ±1000 とまねる
 */
describe("3行の受け口の写し方", () => {
  const value = sinkLinesIdle(8);
  const drag = (): SinkLinesDrag => ({ home: 26, length: 52, origin: 26, base: 100, anchor: 100, last: 26 });
  const lineStep = (from: number, lines: number) => from + lines * 1000;
  const run = (d: SinkLinesDrag, moves: readonly (readonly [number, number, string?])[]) =>
    moves.map(([start, end, direction]) => {
      const result = sinkLinesStep(d, value, start, end, direction ?? "none", undefined, lineStep);
      if (result.kind === "move") d.last = result.moved;
      if (result.kind === "ignore" && result.rebase !== undefined) {
        d.origin = result.rebase;
        d.last = result.rebase;
      }
      return result.kind === "move" ? [result.anchor, result.focus] : result.rebase !== undefined ? `rebase ${result.rebase}` : "ignore";
    });

  it("行の中：ゆっくり右 28・30・31、左 24・22・21 は、真ん中からの差で写す（横の記録）", () => {
    expect(run(drag(), [[28, 28], [30, 30], [31, 31]])).toEqual([[102, 102], [104, 104], [105, 105]]);
    expect(run(drag(), [[24, 24], [22, 22], [21, 21]])).toEqual([[98, 98], [96, 96], [95, 95]]);
  });
  it("速く前へ 29・32・34（行の末）と、速く後ろへ 23・20・18（行の頭）は、どちらも 8字まで写す（1行の受け口では前へは動かなかった）", () => {
    expect(run(drag(), [[29, 29], [32, 32], [34, 34]])).toEqual([[103, 103], [106, 106], [108, 108]]);
    expect(run(drag(), [[23, 23], [20, 20], [18, 18]])).toEqual([[97, 97], [94, 94], [92, 92]]);
  });
  it("行をまたぐ向き：下の行の同じ字（43）は次の行へ、上の行の同じ字（9）は前の行へ写す", () => {
    expect(run(drag(), [[43, 43]])).toEqual([[1100, 1100]]);
    expect(run(drag(), [[9, 9]])).toEqual([[-900, -900]]);
  });
  it("縦の記録：上へ1字（25）のあと左へ列をまたぐ（42＝下の行の7字目）は、次の行の1字前", () => {
    expect(run(drag(), [[25, 25], [42, 42]])).toEqual([[99, 99], [1099, 1099]]);
  });
  it("隣でない行へ飛んだ選び（下の行 42 から上の行 8）は写さない", () => {
    expect(run(drag(), [[42, 42], [8, 8]])).toEqual([[1099, 1099], "ignore"]);
  });
  it("受け口の端（0・52）へ飛んだ選びは写さず、縮めた所（1・51）を基準に取り直す。続く動きはそこからの差", () => {
    const d = drag();
    expect(run(d, [[43, 43], [52, 52]])).toEqual([[1100, 1100], "rebase 51"]);
    // 取り直した原稿の位置は、写していた所（呼ぶ側で入れる）
    d.base = 1100;
    expect(run(d, [[50, 50], [49, 49]])).toEqual([[1099, 1099], [1098, 1098]]);
    const up = drag();
    expect(run(up, [[0, 0]])).toEqual(["rebase 1"]);
    expect(run(up, [[2, 2]])).toEqual([[101, 101]]);
  });
  it("指2本：シフトの瞬間の真ん中の前後1字（25-26）は範囲にしない。のばした範囲は押した所から（25-27・25-30・25-31）", () => {
    expect(run(drag(), [[25, 26, "forward"], [25, 27, "forward"], [25, 30, "forward"], [25, 31, "forward"]])).toEqual([
      [100, 100],
      [100, 101],
      [100, 104],
      [100, 105],
    ]);
  });
  it("指2本で行をまたぐ（51-52 は縮める前の端なので写さない。17-52 は動く端が 17 で前の行）", () => {
    expect(run(drag(), [[26, 43, "forward"]])).toEqual([[100, 1100]]);
    expect(run(drag(), [[17, 26, "backward"]])).toEqual([[100, -900 + 8]]);
  });
});
