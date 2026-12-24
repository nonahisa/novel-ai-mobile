import { describe, expect, it, test } from "vitest";
import {
  SINK_CARET,
  SINK_IDLE,
  SINK_PAD,
  SINK_SENTINEL,
  sinkCaret,
  sinkIdle,
  SINK_TAIL,
  sinkMoveFor,
  commitHeldInput,
  commitSinkValue,
  rebaseHeld,
  dropRangeForComposition,
  initialSinkState,
  pageEditFor,
  readSinkValue,
  renderSinkHtml,
  sinkDisplayState,
  settleTaken,
  takeComposition,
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

describe("幅のある見えない字を並べた受け口（試し。引継ぎ書 238章）", () => {
  it("中身は頭の字・幅のある字（左右に同じ数）・おしりの字。カーソルは真ん中", () => {
    expect(sinkIdle(0)).toBe(SINK_IDLE);
    expect(sinkCaret(0)).toBe(SINK_CARET);
    expect(sinkIdle(2)).toBe(SINK_SENTINEL + SINK_PAD.repeat(4) + SINK_TAIL);
    expect(sinkCaret(2)).toBe(3);
  });
  it("打った字は、幅のある字のどこに入っても、確定した字として読む（幅のある字は本文に入れない）", () => {
    const idle = sinkIdle(2);
    expect(readSinkValue(idle.slice(0, 1) + "あ" + idle.slice(1))).toEqual({ backspaces: 0, forwards: 0, inserted: "あ" });
    expect(readSinkValue(idle.slice(0, 3) + "あ" + idle.slice(3))).toEqual({ backspaces: 0, forwards: 0, inserted: "あ" });
  });
  it("頭の字が消えれば後ろへ消す、おしりの字が消えれば前へ消す（幅のある字の数によらない）", () => {
    const idle = sinkIdle(2);
    expect(readSinkValue(idle.slice(1))).toEqual({ backspaces: 1, forwards: 0, inserted: "" });
    expect(readSinkValue(idle.slice(0, -1))).toEqual({ backspaces: 0, forwards: 1, inserted: "" });
  });
});

describe("幅のある字の受け口の「後ろへ消す」（試し）", () => {
  it("幅のある字があるときは、⌫ の beforeinput をページが受け持つ（消えるのは幅のある字で、頭の字は残るため）", () => {
    expect(pageEditFor("deleteContentBackward", sinkIdle(2), false, true)).toBe("backspace");
  });
  it("いままでの形では受け持たない（頭の字が消えたことで読む）", () => {
    expect(pageEditFor("deleteContentBackward", SINK_IDLE, false)).toBeUndefined();
  });
  it("変換中・打った字が残っているときは受け持たない", () => {
    expect(pageEditFor("deleteContentBackward", sinkIdle(2), true, true)).toBeUndefined();
    expect(pageEditFor("deleteContentBackward", SINK_SENTINEL + "あ" + SINK_PAD + SINK_TAIL, false, true)).toBeUndefined();
  });
});

describe("少し待ってから入れる空白（打ったときの場所へ入れる。引継ぎ書 308章）", () => {
  const TEXT = "姉から手紙が届いた。灯台の階段";
  const held = { text: "　", start: 5, end: 5 };
  const at = (anchor: number, selection: number) => ({ ...initialSinkState(TEXT), anchor, selection });
  it("カーソルが打った所のままなら、空白のうしろへ進む", () => {
    expect(commitHeldInput(at(5, 5), held)).toMatchObject({ text: "姉から手紙　が届いた。灯台の階段", anchor: 6, selection: 6 });
  });
  it("待っているあいだに後ろの語を選んでも、語は消えず、選びは同じ語のまま", () => {
    const done = commitHeldInput(at(10, 12), held);
    expect(done.text).toBe("姉から手紙　が届いた。灯台の階段");
    expect(done.text.slice(done.anchor, done.selection)).toBe("灯台");
  });
  it("打った所のすぐ前・すぐ後ろの語を選んでも、空白を範囲に含めない（逆向きに選んだときも）", () => {
    const before = commitHeldInput(at(3, 5), held);
    expect(before.text.slice(before.anchor, before.selection)).toBe("手紙");
    const back = commitHeldInput(at(5, 3), held);
    expect(back.text.slice(back.selection, back.anchor)).toBe("手紙");
    const after = commitHeldInput(at(5, 6), held);
    expect(after.text.slice(after.anchor, after.selection)).toBe("が");
  });
  it("範囲を選んで打った空白は、いままでどおりその範囲と置き換わる", () => {
    expect(commitHeldInput(at(3, 5), { text: "　", start: 3, end: 5 })).toMatchObject({ text: "姉から　が届いた。灯台の階段", anchor: 4, selection: 4 });
  });
  it("待っているあいだに本文が外から替わったら、場所を合わせ直す", () => {
    // 前が増えた・うしろが増えた・打った所に貼った（空白は貼った字の前。打った順）
    expect(rebaseHeld(held, TEXT, "朝、" + TEXT)).toMatchObject({ start: 7, end: 7 });
    expect(rebaseHeld(held, TEXT, TEXT + "。")).toMatchObject({ start: 5, end: 5 });
    expect(rebaseHeld(held, TEXT, "姉から手紙とペンが届いた。灯台の階段")).toMatchObject({ start: 5, end: 5 });
    // 打った所を含む範囲が別の字になった：新しい字は消さない
    expect(rebaseHeld({ text: "　", start: 3, end: 5 }, TEXT, "姉から電報が届いた。灯台の階段")).toMatchObject({ start: 5, end: 5 });
    expect(rebaseHeld(held, TEXT, "短い")).toMatchObject({ start: 2, end: 2 });
  });
});

test("合図を待たずに本文へ移した変換中の字：遅れて来た確定が同じなら足さず、違えば置き換える。消した・書き換えたあとなら触れない", () => {
  const before = { ...initialSinkState("海へ。"), selection: 1, anchor: 1, composing: true, compText: "あいう" };
  const { state, taken } = takeComposition(before)!;
  expect([state.text, state.selection, state.composing]).toEqual(["海あいうへ。", 4, false]);
  expect(settleTaken(state, taken, "あいう")).toBe(state);
  expect(settleTaken(state, taken, "")).toBe(state);
  const kanji = settleTaken(state, taken, "愛鵜");
  expect([kanji.text, kanji.selection, kanji.anchor]).toEqual(["海愛鵜へ。", 3, 3]);
  const edited = { ...state, text: "海へ。", selection: 1, anchor: 1 };
  expect(settleTaken(edited, taken, "愛鵜")).toBe(edited);
  // 範囲を選んでいたら、その範囲と置き換わる
  expect(takeComposition({ ...before, selection: 2, anchor: 0 })!.state.text).toBe("あいう。");
  expect(takeComposition({ ...before, composing: false })).toBeUndefined();
});
