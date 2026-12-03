import { describe, expect, it } from "vitest";
import { SINK_PAD, SINK_SENTINEL, SINK_TAIL, pageEditFor, readSinkValue, sinkLinePlace, sinkLinesHome, sinkLinesIdle } from "../src/app/imeSinkModel";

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
