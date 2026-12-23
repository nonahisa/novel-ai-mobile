import { describe, expect, it } from "vitest";
import { mergeKeepWordTexts } from "../src/platform/keepWordMerge";

/** 同期でぶつかった指摘対象外の記録の合わせ方（母艦の決め。2026-12-24）。語は作り物 */
const w = (word: string, note = "", addedAt = "2026-12-01", more = {}) => ({ word, note, addedAt, ...more });
const text = (words: unknown[], more = {}) => `${JSON.stringify({ schemaVersion: 1, words, ...more }, null, 2)}\n`;
const merge = (base: unknown[] | undefined, ours: unknown[], theirs: unknown[]) => {
  const merged = mergeKeepWordTexts(base && text(base), text(ours), text(theirs));
  return merged === undefined ? undefined : (JSON.parse(merged) as { words: unknown[] }).words;
};
const [a, b, c, d] = [w("はよ"), w("ほな"), w("せや"), w("あかん")];

describe("足した・外したを当てる", () => {
  it("両側の足しは両方残す（あちらの並びの後ろにこちら）", () => expect(merge([a], [a, b], [a, c])).toEqual([a, c, b]));
  it("片側だけの外しは外す。両側が外したら無い", () => {
    expect(merge([a, b, c], [a, b, d], [b, c])).toEqual([b, d]);
    expect(merge([a, b], [b, c], [b, d])).toEqual([b, d, c]);
  });
  it("片側が外して、片側が書き換えたら残す（どちら向きでも）", () => {
    const changed = w("はよ", "姉の口癖");
    expect(merge([a, b], [b, c], [changed, b])).toEqual([changed, b, c]);
    expect(merge([a, b], [changed, b], [b, c])).toEqual([b, c, changed]);
  });
  it("祖先が無い（両方の端末が初めて作った）ときは、両方の語を残す", () => expect(merge(undefined, [a, b], [b, c])).toEqual([b, c, a]));
  it("片側だけが書き換えた語は、書き換えたほう", () => {
    const changed = w("はよ", "姉の口癖");
    expect(merge([a], [changed], [a, b])).toEqual([changed, b]);
    expect(merge([a], [a, b], [changed])).toEqual([changed, b]);
  });
});

describe("同じ語を両側が足した・書き換えた", () => {
  it("語は1つにして、理由は両方、足した日は早いほう。もう含んでいる理由は重ねない", () => {
    expect(merge([], [w("はよ", "スマホで断った", "2026-12-24")], [w("はよ", "姉の口癖", "2026-12-20")])).toEqual([w("はよ", "姉の口癖／スマホで断った", "2026-12-20")]);
    expect(merge([], [w("はよ", "姉"), b], [w("はよ", "姉の口癖")])).toEqual([w("はよ", "姉の口癖"), b]);
    expect(merge([], [w("はよ", ""), b], [w("はよ", "姉の口癖")])).toEqual([w("はよ", "姉の口癖"), b]);
  });
  it("理由と日付のほかの欄が両側で違えば、合わせずに選んでもらう", () => {
    expect(merge([], [w("はよ", "", "", { color: "red" })], [w("はよ", "", "", { color: "blue" })])).toBeUndefined();
    expect(mergeKeepWordTexts(text([]), text([a], { memo: "甲" }), text([b], { memo: "乙" }))).toBeUndefined();
  });
});

describe("書き方と守り", () => {
  it("字だけの語と、空の理由・日付の付いた同じ語は、書き換えに数えない（パソコン版が書き直した形）", () => {
    // あちらが書き直しただけなので、こちらの「外した」が効く
    expect(merge(["はよ", "ほな"], ["ほな", c], [w("はよ", "", ""), w("ほな", "", ""), d])).toEqual([w("ほな", "", ""), d, c]);
    expect(merge(["はよ"], ["はよ", "ほな"], ["はよ", "せや"])).toEqual(["はよ", "せや", "ほな"]);
  });
  it("知らない欄と、あちらの改行の形を残す", () => {
    const merged = mergeKeepWordTexts(text([a]), text([a, b]), JSON.stringify({ schemaVersion: 1, memo: "残す", words: [a, w("せや", "", "", { color: "red" })] }, null, 2).replace(/\n/g, "\r\n"))!;
    expect(merged).toContain('\r\n  "memo": "残す"');
    expect(JSON.parse(merged)).toMatchObject({ memo: "残す", words: [a, { word: "せや", color: "red" }, b] });
  });
  it("こちらから足す物が無ければ、あちらの字をそのまま返す（送る物を作らない）", () => {
    const theirs = '{"schemaVersion":1,"words":["はよ","ほな"]}';
    expect(mergeKeepWordTexts(text([]), text([w("はよ", "", "")]), theirs)).toBe(theirs);
  });
  it("どれかが壊れている・新しい形・語の読めない項目があれば合わせない", () => {
    const good = text([a]);
    for (const bad of ["{壊れ", "", '{"words":"はよ"}', '{"words":[null]}', '{"words":[{"note":"語なし"}]}', JSON.stringify({ schemaVersion: 2, words: [] }), `<<<<<<< a\n${good}=======\n${good}>>>>>>> b\n`]) {
      expect(mergeKeepWordTexts(bad, good, text([b]))).toBeUndefined();
      expect(mergeKeepWordTexts(good, bad, text([b]))).toBeUndefined();
      expect(mergeKeepWordTexts(good, text([b]), bad)).toBeUndefined();
    }
  });
  it("足す・外すの組み合わせを総当たりで：向きを替えても残る語は同じで、もう一度合わせても増えない", () => {
    const all = [a, b, c, w("はよ", "書き換えた")];
    const sets = Array.from({ length: 16 }, (_, bits) => all.filter((_, i) => bits & (1 << i)).filter((item, i, list) => list.findIndex((other) => other.word === item.word) === i));
    const names = (list: unknown[] | undefined) => (list as { word: string }[]).map((item) => item.word).sort();
    for (const base of [undefined, ...sets])
      for (const ours of sets)
        for (const theirs of sets) {
          const one = merge(base, ours, theirs)!;
          expect(names(one)).toEqual(names(merge(base, theirs, ours)));
          expect(new Set(names(one)).size).toBe(one.length);
          for (const list of [ours, theirs]) for (const item of list) if (!base?.some((old) => old.word === item.word)) expect(names(one)).toContain(item.word);
          // 合わせた物をあちらが受け取ったあと、もう一度ぶつかっても同じ
          expect(merge(theirs, one, one)).toEqual(one);
        }
  });
});
