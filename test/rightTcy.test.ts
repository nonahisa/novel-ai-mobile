import { describe, expect, it } from "vitest";
import { initialPaneState, renderPaneHtml, snapOutOfRuns } from "../src/app/editContextModel";
import { tcyRuns } from "../src/shared";

describe("snapOutOfRuns（縦中横の字の中にカーソルを止めない）", () => {
  const runs = [{ start: 2, end: 4 }];
  it("前へ動いたときは並びの頭、うしろへ動いたときは並びの末へ", () => {
    expect(snapOutOfRuns(runs, 3, -1)).toBe(2);
    expect(snapOutOfRuns(runs, 3, 1)).toBe(4);
  });
  it("向きが無ければ近い側（同じなら頭）", () => {
    expect(snapOutOfRuns(runs, 3, 0)).toBe(2);
  });
  it("並びの端と外はそのまま", () => {
    expect(snapOutOfRuns(runs, 2, 1)).toBe(2);
    expect(snapOutOfRuns(runs, 4, -1)).toBe(4);
    expect(snapOutOfRuns(runs, 0, 1)).toBe(0);
  });
});

describe("renderPaneHtml の縦中横", () => {
  const text = "姉は11時";
  it("並びを1つの字（span.tcy・data-n は字数）として描く", () => {
    const html = renderPaneHtml({ ...initialPaneState(text), selection: 0, anchor: 0 }, [], tcyRuns(text));
    expect(html).toContain('<span data-i="2" data-n="2" class="tcy">11</span>');
  });
  it("カーソルが並びの中にあるときは立てない（変換中の字の端など）", () => {
    const html = renderPaneHtml({ ...initialPaneState(text), selection: 3, anchor: 3 }, [], tcyRuns(text));
    expect(html).not.toContain("tcy");
  });
});
