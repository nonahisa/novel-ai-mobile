import { describe, expect, test } from "vitest";
import { linkTarget, visibleSelection, wrapVisible } from "../src/app/noteWrap";

/** ［ ］で選んだ所を示す。選びの印ごと返す */
function run(marked: string, action: "bold" | "strike" = "bold"): string {
  const start = marked.indexOf("［");
  const end = marked.indexOf("］") - 1;
  const result = wrapVisible(marked.replace(/[［］]/g, ""), { start, end }, action, "curly");
  if (!result) return "何もしない";
  if ("refused" in result) return `断る:${result.refused}`;
  const { text, selStart, selEnd } = result.edit;
  return `${text.slice(0, selStart)}［${text.slice(selStart, selEnd)}］${text.slice(selEnd)}`;
}

describe("選んだ字に太字・取り消し線を付ける（noteWrap）", () => {
  test.each([
    // 2度押しで、行の終わりの改行・次の行の頭の記号まで選ばれた
    ["## ［用意\n］- 厚紙", "## **［用意］**\n- 厚紙"],
    ["## ［用意\n- ］厚紙", "## **［用意］**\n- 厚紙"],
    ["［## 用意］\n本文", "## **［用意］**\n本文"],
    ["［- 厚紙\n］", "- **［厚紙］**\n"],
    ["［> 引用］", "> **［引用］**"],
    ["［1. 切る］", "1. **［切る］**"],
    // 端の空白（全角も）は外
    ["　［　冬に 　］紙", "　　**［冬に］** 　紙"],
    // 何行かをまたぐ
    ["冬［に\n\n- 厚紙\n## 用］意", "冬**［に**\n\n- **厚紙**\n## **用］**意"],
    ["［冬\n```\nコード\n```\n---\n夏］", "**［冬**\n```\nコード\n```\n---\n**夏］**"],
    // 途中まで付いている・隣に続いている：1つにつなげる
    ["**冬［に**紙］を", "**冬［に紙］**を"],
    ["**冬**［に］", "**冬［に］**"],
    ["［冬**に**紙］", "**［冬に紙］**"],
    // 全部付いていれば外す。一部だけなら、前後に分ける
    ["**［冬に］**", "［冬に］"],
    ["［**冬に**］", "［冬に］"],
    ["**冬［に］紙**", "**冬**［に］**紙**"],
    ["［**冬**\n- **夏**\n］", "［冬\n- 夏］\n"],
    // もう片方の記号と交わる：境目で分ける
    ["［冬~~に］紙~~", "**［冬**~~**に］**紙~~"],
    ["［冬~~に~~紙］", "**［冬~~に~~紙］**"],
    ["~~［冬に］~~", "~~**［冬に］**~~"],
    // ほかの所の太字は動かさない
    ["**春**と［夏］と**秋**", "**春**と**［夏］**と**秋**"],
    // 断る・何もしない
    ["彼は****［と］言った", "断る:here"],
    ["冬［*］夏", "断る:here"],
    ["冬［\n］夏", "何もしない"],
    ["```\n［コード］\n```", "何もしない"],
  ])("%s → %s", (from, to) => expect(run(from)).toBe(to));

  test("取り消し線も同じ", () => {
    expect(run("## ［用意\n］- 厚紙", "strike")).toBe("## ~~［用意］~~\n- 厚紙");
    expect(run("**冬［に**紙］", "strike")).toBe("**冬~~［に~~**~~紙］~~");
  });

  test("付けて外すと元に戻り、見えている字は1字も変わらない（でたらめな範囲）", () => {
    const body = "# 題\n冬に、紙の灯台 を作った。\n- 厚紙と糊\n  - 子\n1. 切る\n> 引く\n\n　字下げの段落。\n終わり";
    const bare = (text: string) => text.replace(/\*\*|~~/g, "");
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let n = 0; n < 400; n++) {
      const [a, b] = [pick(body.length + 1), pick(body.length + 1)].sort((x, y) => x - y) as [number, number];
      for (const action of ["bold", "strike"] as const) {
        const on = wrapVisible(body, { start: a, end: b }, action, "curly");
        if (!on) continue;
        if ("refused" in on) throw new Error(`断った：${a}-${b}`);
        expect(bare(on.edit.text)).toBe(body);
        for (const line of on.edit.text.split("\n")) expect((line.match(/\*\*|~~/g) ?? []).length % 2).toBe(0);
        const off = wrapVisible(on.edit.text, { start: on.edit.selStart, end: on.edit.selEnd }, action, "curly");
        expect(off && "edit" in off && off.edit.text, `${a}-${b}`).toBe(body);
      }
      // 続けて重ねても、字は変わらず、対は閉じている
      let text = body;
      for (let k = 0; k < 4; k++) {
        const [c, d] = [pick(text.length + 1), pick(text.length + 1)].sort((x, y) => x - y) as [number, number];
        const next = wrapVisible(text, { start: c, end: d }, k % 2 ? "strike" : "bold", "curly");
        if (next && "edit" in next) text = next.edit.text;
        expect(bare(text)).toBe(body);
        for (const line of text.split("\n")) for (const mark of [/\*\*/g, /~~/g]) expect((line.match(mark) ?? []).length % 2, line).toBe(0);
      }
    }
  });

  test("リンクにする範囲：改行・行の頭の記号を除く。行や太字の境目をまたげば断る", () => {
    const at = (marked: string) => {
      const start = marked.indexOf("［");
      const end = marked.indexOf("］") - 1;
      const text = marked.replace(/[［］]/g, "");
      const got = linkTarget(text, { start, end }, "curly");
      return got && "start" in got ? text.slice(got.start, got.end) : got;
    };
    expect(at("## ［用意\n］- 厚紙")).toBe("用意");
    expect(at("［**冬**に］")).toBe("**冬**に");
    expect(at("［冬\n夏］")).toEqual({ refused: "lines" });
    expect(at("［冬**に］紙**")).toEqual({ refused: "crossing" });
    expect(visibleSelection("冬\n\n夏", { start: 1, end: 3 }, "curly")).toBeUndefined();
  });
});
