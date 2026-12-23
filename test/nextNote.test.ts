import { describe, expect, it } from "vitest";
import { nextAfterDecision, noteKey, type NoteRow } from "../src/app/noteBoard";

/** 1件を決めたあとに出す次の1件。付箋の印には行の番号が入るので、上の付箋を消すと下の付箋の印が替わる */
const memo = (line: number, text: string) => ({ kind: "memo", line, memo: { line, text } }) as unknown as NoteRow;
const ai = (id: string, line: number) => ({ kind: "ai", line, proposal: { id } }) as unknown as NoteRow;
const before = (...rows: NoteRow[]) => new Set(rows.map(noteKey));

describe("決めたあとの次の1件", () => {
  it("付箋を消して下の付箋の行が詰まっても、飛ばさずにその付箋を出す", () => {
    expect(nextAfterDecision([ai("a", 1), memo(2, "下の付箋"), ai("b", 5)], before(ai("a", 1)))).toEqual(memo(2, "下の付箋"));
  });
  it("前の行だけが残っていれば undefined（一覧へ戻る）", () => {
    expect(nextAfterDecision([ai("a", 1)], before(ai("a", 1)))).toBeUndefined();
    expect(nextAfterDecision([], before())).toBeUndefined();
  });
});
