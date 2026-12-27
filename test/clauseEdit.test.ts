import { describe, expect, it } from "vitest";
import { ClauseEdit, chunkBefore, keepEnding, runAround } from "../src/app/clauseEdit";

const ANSWERS: Record<string, string[]> = { ひを: ["日を", "火を", "灯を"], おとした: ["落とした"], ひをおとした: ["火を落とした", "日を落とした"], ひ: ["日", "火"], を: ["を"] };
const wait = () => new Promise((resolve) => setTimeout(resolve, 0));
const make = (focus = 1, convert = async (reading: string) => ANSWERS[reading] ?? []) => {
  const asked: string[] = [];
  const edit = new ClauseEdit(
    {
      convert: (reading, before) => {
        asked.push(`${before}/${reading}`);
        return convert(reading);
      },
    },
    "霧。",
    [
      { text: "灯台の", reading: "とうだいの" },
      { text: "日を", reading: "ひを" },
      { text: "落とした", reading: "おとした" },
    ],
    focus,
    () => {}
  );
  return { edit, asked };
};

describe("文節ごとの選び直し", () => {
  it("選んだ文節の候補を、前の字を渡して引き、選ぶとその文節だけ替わる", async () => {
    const { edit, asked } = make();
    await wait();
    expect(asked).toEqual(["霧。灯台の/ひを"]);
    expect(edit.items).toEqual(["日を", "火を", "灯を", "ひを", "ヒヲ"]);
    edit.choose("火を");
    expect(edit.text).toBe("灯台の火を落とした");
    expect([...edit.picks]).toEqual([["ひを", "火を"]]);
    // 選んでも、候補の並びは動かない
    expect(edit.items[0]).toBe("日を");
    edit.next();
    expect(edit.text).toBe("灯台の灯を落とした");
    expect([edit.indexAt(0), edit.indexAt(3), edit.indexAt(5), edit.indexAt(99)]).toEqual([0, 1, 2, 2]);
    expect(edit.range()).toEqual({ start: 3, end: 5 });
  });
  it("文節を移したあとに届いた、前の文節の答えは使わない", async () => {
    const held: (() => void)[] = [];
    const { edit } = make(1, (reading) => new Promise((resolve) => held.push(() => resolve(ANSWERS[reading] ?? []))));
    edit.focusOn(2);
    held[1]!();
    held[0]!();
    await wait();
    expect(edit.items).toEqual(["落とした", "おとした", "オトシタ"]);
  });
  it("まとめると、ひらがなに戻ってから変換し直す。読みの途中でも区切り直せる", async () => {
    const { edit } = make();
    const merged = edit.merge(2, 1);
    expect(edit.text).toBe("灯台のひをおとした");
    await merged;
    expect(edit.clauses.map((c) => c.text)).toEqual(["灯台の", "火を落とした"]);
    await edit.recut(0, 1);
    expect(edit.clauses.map((c) => c.reading)).toEqual(["とうだいの", "ひ", "をおとした"]);
    expect([edit.focus, edit.text]).toEqual([1, "灯台の日をおとした"]);
  });
  it("確定した字は、句読点・かっこの中だけを見る。ルビ・傍点の記法には触らない", () => {
    const at = (text: string) => {
      const i = text.indexOf("^");
      const body = text.replace("^", "");
      const run = runAround(body, i);
      return run && body.slice(run.start, run.end);
    };
    expect(at("霧が出た。灯台の^日を落とした。")).toBe("灯台の日を落とした");
    expect(at("「^待って」")).toBe("待って");
    expect(at("霧^。灯")).toBeUndefined();
    expect(at("{^風見|かざみ}は")).toBeUndefined();
    expect(at("{風見|^かざみ}は")).toBeUndefined();
    expect(at("{{^風見}}は")).toBeUndefined();
    expect(at("{風見|かざみ}^は来た")).toBe("は来た");
    expect(at("^風見《かざみ》")).toBeUndefined();
    expect(at("^" + "あ".repeat(61))).toBeUndefined();
  });
  it("終わりの助詞が消える候補は、出さないか後ろへ", () => {
    expect(keepEnding(["果何", "仮名を", "カナヲ", "加奈を"], "仮名を", "かなを")).toEqual(["仮名を", "加奈を", "カナヲ"]);
    expect(keepEnding(["今日は", "教派", "京は"], "今日は", "きょうは")).toEqual(["今日は", "京は", "教派"]);
    expect(keepEnding(["返還", "変換"], "変換", "へんかん")).toEqual(["返還", "変換"]);
  });
  it("文節が分からないときの、ひとまとまり", () => {
    expect(["灯を落とした", "カモメが", "ABC", "あ。", "𠮷", "🐦", ""].map(chunkBefore)).toEqual([4, 4, 3, 1, 2, 2, 0]);
  });
});
