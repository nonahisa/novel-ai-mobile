import { describe, expect, it } from "vitest";
import { shiftTerms, termsKeeper } from "../src/app/composingTerms";

const t = (start: number, end: number) => ({ start, end, kind: "character" as const });

describe("shiftTerms（変換中は用語の位置をずらすだけ）", () => {
  it("変わった所より前の用語はそのまま、うしろの用語は字数だけずらす", () => {
    // 「姉が灯台へ」の「が」のうしろに「あい」を挟む
    expect(shiftTerms("姉が灯台へ", [t(0, 1), t(2, 4)], "姉があい灯台へ")).toEqual([t(0, 1), t(4, 6)]);
  });
  it("変わった所に掛かる用語は外す", () => {
    expect(shiftTerms("姉が灯台へ", [t(2, 4)], "姉が灯あ台へ")).toEqual([]);
  });
  it("縮んだとき（変換中の字を消した）も、うしろをずらす", () => {
    expect(shiftTerms("姉があい灯台へ", [t(4, 6)], "姉があ灯台へ")).toEqual([t(3, 5)]);
  });
  it("同じなら同じ", () => {
    expect(shiftTerms("姉", [t(0, 1)], "姉")).toEqual([t(0, 1)]);
  });
});

describe("termsKeeper（確定しているときだけ探す）", () => {
  it("変換中は探さず、確定したら探す", () => {
    let calls = 0;
    const keeper = termsKeeper(() => (text) => {
      calls++;
      return text.includes("姉") ? [t(text.indexOf("姉"), text.indexOf("姉") + 1)] : [];
    });
    expect(keeper.terms("が姉", false)).toEqual([t(1, 2)]);
    expect(calls).toBe(1);
    expect(keeper.terms("あが姉", true)).toEqual([t(2, 3)]);
    expect(keeper.terms("あいが姉", true)).toEqual([t(3, 4)]);
    expect(calls).toBe(1);
    expect(keeper.terms("愛が姉", false)).toEqual([t(2, 3)]);
    expect(calls).toBe(2);
  });
});
