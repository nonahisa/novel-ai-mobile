import { describe, expect, test } from "vitest";
import { openCount, withoutFixed } from "../src/app/fixedByHand";
import type { TypoProposal } from "../src/app/typoProposals";

/** 手で直した指摘を一覧に出さない（受付の台帳 T0003） */
const item = (over: Partial<TypoProposal> = {}): TypoProposal => ({
  root: "灯台守_確認用", path: "灯台守_確認用/本文/第1話.txt", id: "a", line: 2,
  original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high", ...over,
});
const BODY = "霧が出た。\n姉から手紙がが届いた。\n";
const ids = (items: readonly TypoProposal[], text: string) => withoutFixed(items, text).map((one) => one.id);

describe("手で直した指摘を一覧に出さない", () => {
  test("直したら出さず、数からも外す。元に戻せばまた出る", () => {
    const list = [item(), item({ id: "b", line: 1, original: "霧が出た。", target: "霧", suggestion: "靄" })];
    expect(ids(list, BODY)).toEqual(["a", "b"]);
    expect(ids(list, BODY.replace("がが", "が"))).toEqual(["b"]);
    expect(openCount(list)).toBe(1);
    expect(ids(list, BODY)).toEqual(["a", "b"]);
    expect(openCount(list)).toBe(2);
  });

  test("上に行を足しただけ・改行が CRLF なだけでは、消えない", () => {
    expect(ids([item()], `足した行。\n${BODY}`)).toEqual(["a"]);
    expect(ids([item()], BODY.replace(/\n/g, "\r\n"))).toEqual(["a"]);
  });

  test("本文が空・競合の印があるときは決めない。矛盾などの引用は照らさない", () => {
    expect(ids([item()], "")).toEqual(["a"]);
    expect(ids([item()], "<<<<<<< HEAD\nあ\n=======\nい\n>>>>>>> b\n")).toEqual(["a"]);
    for (const kind of ["contradiction", "deviation", "foreshadow", "resolution"] as const) expect(ids([item({ kind })], "別の文。\n")).toEqual(["a"]);
  });

  test("推敲・異字同訓・表記ゆれも同じ", () => {
    for (const kind of ["proofread", "ijidokun", "notation"] as const) expect(ids([item({ kind })], BODY.replace("がが", "が"))).toEqual([]);
  });
});
