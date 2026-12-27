import { describe, expect, it } from "vitest";
import { beforeCloser, closersFor, insideEmptyPair, stepsOver } from "../src/app/bracketPairs";

/** `|` の所に `typed` を入れたあと、足される閉じ括弧 */
const typed = (text: string, inserted: string) => {
  const at = text.indexOf("|");
  return closersFor(text.replace("|", inserted), at, at + inserted.length);
};

describe("括弧の対", () => {
  it("行の頭なら閉じ括弧を足す。字下げの後ろも行の頭。入れ子は内側から", () => {
    expect(typed("|", "「")).toBe("」");
    expect(typed("霧が出た。\n　|\n次の行", "「")).toBe("」");
    expect(typed("|", "「今日は")).toBe("」");
    expect(typed("|", "「『")).toBe("』」");
    for (const [open, close] of ["『』", "（）", "【】", "〈〉", "《》"]) expect(typed("|", open!)).toBe(close);
  });
  it("行の途中・うしろに字がある・もう閉じているときは足さない", () => {
    expect(typed("彼は|", "「")).toBe("");
    expect(typed("|灯台", "「")).toBe("");
    expect(typed("|」", "「")).toBe("");
    expect(typed("|", "「」")).toBe("");
    expect(typed("|", "霧")).toBe("");
  });
  it("空の対・閉じ括弧の手前・同じ閉じ括弧", () => {
    expect(insideEmptyPair("「」", 1)).toBe(true);
    expect(insideEmptyPair("「』", 1)).toBe(false);
    expect(insideEmptyPair("「あ」", 2)).toBe(false);
    expect(beforeCloser("「あ」", 2)).toBe(true);
    expect(beforeCloser("「あ」", 3)).toBe(false);
    expect(stepsOver("「あ」", 2, "」")).toBe(true);
    expect(stepsOver("「あ」", 2, "』")).toBe(false);
  });
});
