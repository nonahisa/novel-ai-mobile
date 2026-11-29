import { describe, expect, it } from "vitest";
import { editStaysNearSelection, tokenizeComposed } from "../src/app/composedText";

/**
 * **見たままの守り**（見たままの段2。引継ぎ書 211章）。打ったあとの読み戻しで、触っていない所（離れた塊・ほかの行）まで
 * 変わっていたら、保存の手前で止める。消えた所が「打つ前の選び（カーソル）の近く」に収まっているかだけを見る
 */
const check = (prev: string, next: string, start: number, end = start, mode: "curly" | "site" = "site") =>
  editStaysNearSelection(prev, next, tokenizeComposed(prev, mode), { start, end });

describe("editStaysNearSelection", () => {
  it("カーソルの所に打った・選びを打ち替えた・カーソルの前の1字を消した", () => {
    expect(check("吾輩は猫", "吾輩は黒い猫", 3)).toBe(true);
    expect(check("吾輩は猫", "吾輩は犬", 3, 4)).toBe(true);
    expect(check("吾輩は猫", "吾輩猫", 3)).toBe(true);
  });

  it("サロゲートペアの字を1つ消した・カーソルのすぐ前の塊をまるごと消した", () => {
    expect(check("𠮷野家", "野家", 2)).toBe(true);
    expect(check("あ｜猫《ねこ》い", "あい", 7)).toBe(true);
  });

  it("離れた所の塊が消えた・ほかの行が消えた・カーソルの遠くの字が変わった", () => {
    expect(check("｜猫《ねこ》がいる。\n犬もいる", "猫がいる。\n犬もいるよ", 13)).toBe(false);
    expect(check("一行目\n二行目\n三行目", "一行目\n三行目あ", 11)).toBe(false);
    const far = "猫".repeat(40) + "である";
    expect(check(far, "犬" + far.slice(1) + "か", far.length)).toBe(false);
  });

  it("同じ行の中で前の語を打ち直した（Gboard が語の頭から変換し直す）・行の頭の改行を消した", () => {
    expect(check("吾輩は猫である", "吾輩は狐であるか", 7)).toBe(true);
    expect(check("一行目\n二行目", "一行目二行目", 4)).toBe(true);
    expect(check("一行目\n二行目", "一行目\n二行", 7)).toBe(true);
  });

  it("同じ字が続く所で打った・消したときも、カーソルの近くと見る（打った字を止めない）", () => {
    expect(check("ああああ", "あああああ", 0)).toBe(true);
    expect(check("ああああ", "あああああ", 2)).toBe(true);
    expect(check("ああああ", "あああ", 4)).toBe(true);
    expect(check("ああああ", "あああ", 1)).toBe(true);
  });

  it("変わっていなければ、いつも通す", () => {
    expect(check("吾輩", "吾輩", 0)).toBe(true);
  });
});
