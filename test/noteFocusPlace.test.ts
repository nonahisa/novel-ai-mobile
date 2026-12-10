import { describe, expect, it } from "vitest";
import { LineEditJournal } from "../src/shared";
import { acceptProposalCarrying, proposalPlaceShown, recordLineChange } from "../src/platform/sameLine";
import { DEFAULT_MEMO_MARKERS } from "../src/shared";

/**
 * 電話の全画面の蛍光ペン：編集者の提案は、［採る］で替わる所を光らせる（2026-12-11 作者の答え「替わる行を光らせる」。引継ぎ書 299章）
 */
const PATH = "灯台守_確認用/本文/第1話.txt";
const TIME = "2026-12-10T05:00:00Z";
const NL = String.fromCharCode(10);
const text = (...lines: string[]) => lines.join(NL);
const base = { line: 2, original: "姉は笑った。", target: "姉", suggestion: "兄" };
const arrived = { ...base, lineText: "姉は笑った。", bodyLine: 1, bodyLineAt: 1 };
const show = (proposal: Parameters<typeof proposalPlaceShown>[1], body: string, journal = new LineEditJournal()) => proposalPlaceShown(PATH, proposal, TIME, body, DEFAULT_MEMO_MARKERS, journal);

describe("編集者の提案の蛍光ペン", () => {
  it("上にメモの行が足されてずれても、替わる行の替わる字を光らせる（台帳の行には、同じ字のある別の行が来ている）", () => {
    const body = text("// あとで直す", "姉の灯台。", "姉は笑った。", "");
    expect(show(arrived, body)).toEqual({ line: 3, start: 0, end: 1 });
    const accepted = acceptProposalCarrying(PATH, arrived, TIME, body, DEFAULT_MEMO_MARKERS, new LineEditJournal());
    expect(accepted).toMatchObject({ kind: "applied", change: { line: 3 } });
  });
  it("ずれていなければ、今までと同じ所", () => {
    expect(show(arrived, text("姉の灯台。", "姉は笑った。", ""))).toEqual({ line: 2, start: 0, end: 1 });
    expect(show(base, text("姉の灯台。", "それでも姉は笑った。", ""))).toEqual({ line: 2, start: 4, end: 5 });
  });
  it("行が見つからない・［採る］が断る提案は、どこも光らせない", () => {
    expect(show(arrived, text("姉の灯台。", "弟は笑った。", ""))).toBeUndefined();
    expect(show(base, text("姉の灯台。", "弟は笑った。", ""))).toBeUndefined();
    expect(proposalPlaceShown(PATH, arrived, TIME, text("// メモ", "姉の灯台。", "姉は笑った。", ""), "unreadable", new LineEditJournal())).toBeUndefined();
  });
  it("意見だけの提案も、ずれた先の行で、選ばれた字を光らせる", () => {
    expect(show({ ...arrived, suggestion: "" }, text("// あとで直す", "姉の灯台。", "姉は笑った。", ""))).toEqual({ line: 3, start: 0, end: 1 });
  });
  it("同じ行の別の直しを先に採ったあとは、付け替えた所（古い提案）。重なるときは行ぜんたい", () => {
    const journal = new LineEditJournal();
    const before = text("姉の灯台。", "姉は笑った。", "");
    const first = acceptProposalCarrying(PATH, { ...base, target: "笑った", suggestion: "黙った" }, TIME, before, DEFAULT_MEMO_MARKERS, journal);
    if (first.kind !== "applied") throw new Error(first.kind);
    recordLineChange(PATH, first.change, journal);
    expect(show(base, first.text, journal)).toEqual({ line: 2, start: 0, end: 1 });
    expect(show({ ...base, target: "笑った", suggestion: "泣いた" }, first.text, journal)).toEqual({ line: 2, start: 0, end: 6 });
  });
});
