import { describe, expect, test } from "vitest";
import {
  SINK_IDLE,
  SINK_SENTINEL,
  SINK_TAIL,
  sinkMoveFor,
  commitSinkValue,
  dropRangeForComposition,
  initialSinkState,
  pageEditFor,
  readSinkValue,
  renderSinkHtml,
  sinkDisplayState,
} from "../src/app/imeSinkModel";

/**
 * B の「見えない受け口」の形（iOS 向け。作者の答え 2026-11-07「iPhone にも足す」）。
 * 変換中の字を本文のカーソルの位置に挟んで全体に1本の線を引く・確定で本文へ移す・消す改行はページが受け持つ、を見張る。
 * 線が右に出るか・受け口の位置が合うかは実機（iOS シミュレーター）で見る。
 */

describe("変換中の字を描く", () => {
  test("カーソルの位置に挟み、全体に1本の線（区切りは1つ）", () => {
    const s = { ...initialSinkState("朝の駅"), selection: 2, anchor: 2, composing: true, compText: "きょう" };
    expect(sinkDisplayState(s)).toEqual({
      text: "朝のきょう駅",
      selection: 5,
      anchor: 5,
      composing: true,
      formats: [{ start: 2, end: 5, style: "solid", thickness: "thin" }],
    });
    const html = renderSinkHtml(s);
    expect(html.match(/class="comp"/g)).toHaveLength(3);
    // カーソルの印は変換中の字のうしろ
    expect(html).toContain('<span data-i="4" data-n="1" class="comp">う</span><span class="caret"');
  });

  test("変換していないとき・変換中の字が空のときは線を引かない", () => {
    expect(renderSinkHtml(initialSinkState("あい"))).not.toContain("comp");
    expect(renderSinkHtml({ ...initialSinkState("あい"), composing: true, compText: "" })).not.toContain("comp");
  });
});

describe("確定して本文へ移す", () => {
  test("カーソルの位置へ入れ、カーソルを進め、変換中を終える", () => {
    const s = { ...initialSinkState("朝の駅"), selection: 2, anchor: 2, composing: true, compText: "きょう" };
    expect(commitSinkValue(s, "今日")).toEqual({ text: "朝の今日駅", selection: 4, anchor: 4, composing: false, compText: "" });
  });
  test("受け口が空なら本文は変えず、変換中だけを終える（変換を取り消したとき）", () => {
    const s = { ...initialSinkState("あ"), composing: true, compText: "い" };
    expect(commitSinkValue(s, "")).toEqual({ text: "あ", selection: 1, anchor: 1, composing: false, compText: "" });
  });
});

describe("消す・改行はページが受け持つ", () => {
  test("後ろへ消すは、受け口の頭の見えない字が消えたことで読む（iOS は空の受け口で ⌫ の知らせを出さない）", () => {
    expect(readSinkValue("")).toEqual({ backspaces: 1, forwards: 0, inserted: "" });
    expect(readSinkValue(SINK_IDLE)).toEqual({ backspaces: 0, forwards: 0, inserted: "" });
    expect(readSinkValue(SINK_SENTINEL)).toEqual({ backspaces: 0, forwards: 1, inserted: "" });
  });
  test("見えない字のあいだの字は確定した字。本文に見えない字は入らない", () => {
    expect(readSinkValue(`${SINK_SENTINEL}今日${SINK_TAIL}`)).toEqual({ backspaces: 0, forwards: 0, inserted: "今日" });
    // 頭の見えない字が消えて字が入った（選んで打ち替えたなど）：消す1回と字
    expect(readSinkValue(`a${SINK_TAIL}`)).toEqual({ backspaces: 1, forwards: 0, inserted: "a" });
    // おしりの見えない字が消えて字が入った：前へ消す1回と字
    expect(readSinkValue(`${SINK_SENTINEL}a`)).toEqual({ backspaces: 0, forwards: 1, inserted: "a" });
  });
  test("確定でもう本文へ移した字は、二度入れない（2026-11-07 Mac：押してすぐ速く打つと崩れた）", () => {
    // 「今日」を確定で移し、受け口を空にする前に読んだ
    expect(readSinkValue(`${SINK_SENTINEL}今日${SINK_TAIL}`, 2)).toEqual({ backspaces: 0, forwards: 0, inserted: "" });
    // 移したあとに続けて字が入った（次の確定の字や、変換を通らない字）
    expect(readSinkValue(`${SINK_SENTINEL}今日。${SINK_TAIL}`, 2)).toEqual({ backspaces: 0, forwards: 0, inserted: "。" });
    // 移したあと、空にする前に ⌫ で1字減った
    expect(readSinkValue(`${SINK_SENTINEL}今${SINK_TAIL}`, 2)).toEqual({ backspaces: 1, forwards: 0, inserted: "" });
  });
  test("改行と前へ消すは beforeinput で受ける。後ろへ消すは beforeinput では扱わない", () => {
    expect(pageEditFor("insertLineBreak", SINK_SENTINEL, false)).toBe("newline");
    expect(pageEditFor("insertParagraph", SINK_SENTINEL, false)).toBe("newline");
    expect(pageEditFor("deleteContentForward", SINK_SENTINEL, false)).toBe("delete");
    expect(pageEditFor("deleteContentBackward", SINK_SENTINEL, false)).toBeUndefined();
  });
  test("変換中・受け口に字があるときは、受け口（IME）に任せる", () => {
    expect(pageEditFor("insertLineBreak", SINK_SENTINEL, true)).toBeUndefined();
    expect(pageEditFor("deleteContentForward", `${SINK_SENTINEL}き`, false)).toBeUndefined();
    expect(pageEditFor("insertText", SINK_SENTINEL, false)).toBeUndefined();
  });
});

describe("選んだ範囲（2026-11-18 作者の答え D「右の欄で範囲を選べるようにする」）", () => {
  test("範囲を選んで確定すると、範囲と置き換わる", () => {
    const s = { ...initialSinkState("朝の駅へ"), selection: 3, anchor: 1, composing: true, compText: "" };
    expect(commitSinkValue(s, "夜")).toMatchObject({ text: "朝夜へ", selection: 2, anchor: 2 });
  });
  test("変換が始まったら範囲を本文から外し、範囲の頭にカーソル。範囲が無ければ何もしない", () => {
    const s = { ...initialSinkState("朝の駅へ"), selection: 1, anchor: 3 };
    expect(dropRangeForComposition(s)).toMatchObject({ text: "朝へ", selection: 1, anchor: 1 });
    const none = initialSinkState("朝");
    expect(dropRangeForComposition(none)).toBe(none);
  });
  test("変換中は範囲の印を描かない", () => {
    const s = { ...initialSinkState("朝の駅"), selection: 1, anchor: 1, composing: true, compText: "あ" };
    expect(sinkDisplayState(s)).toMatchObject({ selection: 2, anchor: 2 });
  });
});

/**
 * iPad のキーボードのトラックパッド（空白の長押し・指2本）は、受け口の中のカーソル・選択だけを動かす
 * （2026-11-30 作者「シフト長押しカーソル移動すると挙動がおかしい」「右傍線モード」）。受け口は「見えない字・カーソル・見えない字」
 */
describe("受け口の中のカーソルの動き", () => {
  test("前・うしろへ1つ動いたら、原稿のカーソルも1字", () => {
    expect(sinkMoveFor(SINK_IDLE, 0, 0)).toEqual({ extend: false, step: -1 });
    expect(sinkMoveFor(SINK_IDLE, 2, 2)).toEqual({ extend: false, step: 1 });
  });
  test("見えない字が選ばれたら、原稿の範囲をその向きへ1字のばす", () => {
    expect(sinkMoveFor(SINK_IDLE, 0, 1)).toEqual({ extend: true, step: -1 });
    expect(sinkMoveFor(SINK_IDLE, 1, 2)).toEqual({ extend: true, step: 1 });
  });
  test("元の位置・中身が元の形でないとき（打っている途中）は何もしない", () => {
    expect(sinkMoveFor(SINK_IDLE, 1, 1)).toBeUndefined();
    expect(sinkMoveFor(`${SINK_SENTINEL}今${SINK_TAIL}`, 0, 0)).toBeUndefined();
    expect(sinkMoveFor(SINK_IDLE, 0, 2)).toBeUndefined();
  });
});
