import { describe, expect, it } from "vitest";
import { awayShifts, caretShiftEm, paragraphHtml, splitParagraphs } from "../src/app/leftTcy";
import { tcyRuns } from "../src/shared";

/** 字ごとのよけ（em を千分の1で。よける字だけ） */
const shiftsOf = (text: string) => Object.fromEntries([...awayShifts(text, tcyRuns(text))].map(([at, em]) => [`${at}${text[at]}`, Math.round(em * 1000)]));
const html = (text: string, spans: { start: number; end: number; kind: "character" }[] = []) => paragraphHtml(text, spans, tcyRuns(text), () => -3, []);
const plain = (markup: string) => markup.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

describe("awayShifts（立てた1字のまわりの字をよけさせる量）", () => {
  it("1つだけなら、前後3字ずつ。隣が 0.1em で、離れるほど小さい（作者が選んだ見本と同じ）", () => {
    expect(shiftsOf("いた午後3時頃だった")).toEqual({ "1た": -33, "2午": -67, "3後": -100, "5時": 100, "6頃": 67, "7だ": 33 });
  });
  it("続くとき（3月5日）は、どの間も 0.1em 空くように、まとめて広げる", () => {
    const text = "後3月5日";
    const shifts = awayShifts(text, tcyRuns(text));
    const at = [0, 1, 2, 3, 4].map((i) => shifts.get(i) ?? 0);
    for (let i = 1; i < at.length; i += 1) expect(at[i]! - at[i - 1]!).toBeCloseTo(0.1, 5);
  });
  it("長く続いても、端の字は 0.35em より動かない", () => {
    const text = "その後1年2月3日4時5分6秒に";
    for (const em of awayShifts(text, tcyRuns(text)).values()) expect(Math.abs(em)).toBeLessThanOrEqual(0.3501);
  });
  it("寝た幅が狭い字（!）のまわりは、その分だけ広く空ける", () => {
    const text = "、あ!い";
    const shifts = awayShifts(text, tcyRuns(text), (one) => (one === "!" ? 0.24 : 0.1));
    expect([1, 2, 3].map((i) => shifts.get(i) ?? 0)).toEqual([-0.24, 0, 0.24]);
  });
  it("段落の頭から続く数字は、上へはほとんど動かさず、下へ広げる（字下げが浅く見えない）", () => {
    for (const text of ["　1年2月3日4時5分6秒に", "3月5日は雨", "　3時に"]) {
      const shifts = awayShifts(text, tcyRuns(text));
      // 後ろに別のまとまりがあっても、「、」の空きで吸うので、頭の数字はほとんど押し上げられない
      const more = `${text}、あ!い?う`;
      const first = text.search(/[0-9]/);
      expect(awayShifts(more, tcyRuns(more), (one) => (one === "!" ? 0.24 : 0.1)).get(first) ?? 0, more).toBeGreaterThanOrEqual(-0.16);
      const values = [...text].map((_, i) => shifts.get(i) ?? 0);
      expect(Math.min(...values), text).toBeGreaterThanOrEqual(-0.0501);
      expect(Math.max(...values), text).toBeLessThanOrEqual(0.4501);
    }
    const at = awayShifts("3月5日は雨", tcyRuns("3月5日は雨"));
    expect(at.get(3)! - at.get(2)!).toBeCloseTo(0.1, 5);
  });
  it("近くに別のまとまりがあっても、空けた間は縮まない（2026-12-20 Mac：「6秒に、あ!い」の「あ!」がまだ触れた）", () => {
    const text = "後1年2月3日4時5分6秒に、あ!い";
    const wide = (one: string) => (one === "!" ? 0.24 : 0.1);
    const shifts = awayShifts(text, tcyRuns(text), wide);
    const at = (i: number) => shifts.get(i) ?? 0;
    const bang = text.indexOf("!");
    expect(at(bang) - at(bang - 1)).toBeCloseTo(0.24, 5);
    expect(at(bang + 1) - at(bang)).toBeCloseTo(0.24, 5);
    // 数字のまとまりの間は、どこも同じ
    const gaps = [...text.slice(0, text.indexOf("秒"))].map((_, i) => at(i + 1) - at(i));
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0]!, 5);
  });
  it("2字（11・!?）は場所に収まるので、まわりをよけさせない", () => {
    expect(shiftsOf("朝の11時に")).toEqual({});
    expect(shiftsOf("なに!?と")).toEqual({});
  });
  it("触れない側（、の後ろ・全角の空白の後ろ・「の前）には、間を足さない", () => {
    expect(shiftsOf("、3「")).toEqual({});
    const shifts = awayShifts("、3時", tcyRuns("、3時"));
    const at = [0, 1, 2].map((i) => shifts.get(i) ?? 0);
    expect(at[1]! - at[0]!).toBeLessThanOrEqual(0);
    expect(at[2]! - at[1]!).toBeCloseTo(0.1, 5);
  });
  it("改行と、寝ている半角の並びをまたがない", () => {
    const shifts = shiftsOf("あい\n3時\nうえABCお");
    expect(Object.keys(shifts).sort()).toEqual(["33", "4時"]);
  });
});

describe("paragraphHtml（裏の層の1段落の中身）", () => {
  it("字は1字も変わらない（印を除くと本文と同じ）", () => {
    const text = '<b>3時&"5分"　11時、A4の紙。No.1は12:30に!?と「4」';
    expect(plain(html(text))).toBe(text);
    expect(plain(html(text, [{ start: 4, end: 9, kind: "character" }]))).toBe(text);
  });
  it("横書き（立てる字が無い）なら、用語の色だけ", () => {
    expect(paragraphHtml("姉は3時に", [{ start: 0, end: 1, kind: "character" }], [], () => 0, [])).toBe('<span class="term-character">姉</span>は3時に');
  });
  it("用語の中の数字も立て、色も付く。2字の途中で用語が切れたら、立てた字ごと色を付ける", () => {
    expect(html("第11話の", [{ start: 0, end: 4, kind: "character" }])).toBe('<span class="term-character">第<span class="tcy" style="margin-inline:-3.00px">11</span>話</span>の');
    expect(html("第11話の", [{ start: 0, end: 2, kind: "character" }])).toBe('<span class="term-character">第<span class="tcy" style="margin-inline:-3.00px">11</span></span>話の');
  });
  it("測った位置で列を切る。用語の途中でも、立てた字の前でも切れる", () => {
    const text = "姉と11人で";
    expect(paragraphHtml(text, [{ start: 0, end: 2, kind: "character" }], tcyRuns(text), () => 1, [1, 2, 4])).toBe(
      '<span class="term-character">姉<br>と</span><br><span class="tcy" style="margin-inline:1.00px">11</span><br>人で'
    );
  });
  it("3字以上と、半角が続く並びは立てない", () => {
    expect(html("120段とNo.1と12:30")).toBe("120段とNo.1と12:30");
  });
});

describe("caretShiftEm（カーソルを、よけた字と字の間に描く）", () => {
  const at = (text: string, i: number) => caretShiftEm(text, i, tcyRuns(text), () => 0.1, () => 0.22);
  it("前の字の終わりと次の字の頭の、真ん中", () => {
    // 後（-0.1）｜3（0、はみ出し 0.08）｜時（+0.1）
    expect(at("午後3時", 2)).toBeCloseTo((-0.1 - 0.08) / 2, 5);
    expect(at("午後3時", 3)).toBeCloseTo((0.08 + 0.1) / 2, 5);
  });
  it("段落の頭と終わりは、ある側の字だけで決める。立てた2字の途中はずらさない", () => {
    expect(at("あ3", 2)).toBeCloseTo(0.05 + 0.08, 5);
    expect(at("11時", 1)).toBe(0);
    expect(at("あいう", 2)).toBe(0);
  });
});

describe("splitParagraphs（段落ごとに分ける）", () => {
  it("用語の位置は段落の頭から。改行をまたぐ用語は段落ごとに切る", () => {
    const parts = splitParagraphs("姉と\n\n妹が\n", [
      { start: 0, end: 1, kind: "character" },
      { start: 1, end: 5, kind: "character" },
      { start: 5, end: 6, kind: "character" },
    ]);
    expect(parts.map((part) => part.text)).toEqual(["姉と", "", "妹が", ""]);
    expect(parts.map((part) => part.spans.map((span) => [span.start, span.end]))).toEqual([[[0, 1], [1, 2]], [], [[0, 1], [1, 2]], []]);
  });
});
