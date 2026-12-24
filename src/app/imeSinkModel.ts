import { collapseTo, rangeOf, renderPaneHtml, type PaneState } from "./editContextModel";
import type { TermSpan } from "./termHighlight";

/**
 * **見えない受け口の形（B の iOS 向け）の中身**（作者の答え 2026-11-07「iPhone にも足す」）。
 *
 * iOS の WKWebView には EditContext が無い見込みなので、B（右傍線）は前の試作の「見えない縦書きの受け口」
 * （`確認用コピー/縦書きの変換中の線の試作.html` の B2）の形で作る：
 *
 * - IME の入力は、カーソルの位置に重ねた**透明な textarea**（受け口）で受ける。ふつうの入力欄なので、
 *   どの端末でも日本語入力がそのまま動く
 * - 字と変換中の線はページが描く。変換中の字は `compositionupdate` の `data` で分かるので、
 *   本文のカーソルの位置に挟んで描き、**全体に1本の線**を引く（線の向きは CSS。縦書きは右）
 * - **文節ごとの太い線・細い線は分からない**（受け口には `textformatupdate` が届かない）。作者に伝えてある
 * - 確定（`compositionend`）か、変換を通らない字（`input`）で、受け口の中身を本文へ移し、受け口を空にする
 *
 * 描き方は EditContext の形（`editContextModel.ts`）の `renderPaneHtml` をそのまま使う。
 * 変換中の字を本文に挟んだ仮の本文を作り、その範囲に線の区切りを1つ置く。
 */

export interface SinkState {
  /** 確定した本文 */
  text: string;
  /** カーソルの位置（UTF-16 の単位）。範囲を選んでいるときは、動く側の端 */
  selection: number;
  /** 範囲の動かない側の端（範囲が無ければ `selection` と同じ。`editContextModel.ts` の `PaneState` と同じ） */
  anchor: number;
  composing: boolean;
  /** 変換中の字（受け口の中で IME が組み立てている字） */
  compText: string;
}

export function initialSinkState(text: string): SinkState {
  return { text, selection: text.length, anchor: text.length, composing: false, compText: "" };
}

/** 描くための仮の本文（変換中の字を挟み、その範囲に線を1本） */
export function sinkDisplayState(state: SinkState): PaneState {
  if (!state.composing || state.compText === "") {
    return { text: state.text, selection: state.selection, anchor: state.composing ? state.selection : state.anchor, composing: false, formats: [] };
  }
  const at = state.selection;
  const end = at + state.compText.length;
  return {
    text: state.text.slice(0, at) + state.compText + state.text.slice(at),
    selection: end,
    anchor: end,
    composing: true,
    formats: [{ start: at, end, style: "solid", thickness: "thin" }],
  };
}

export function renderSinkHtml(state: SinkState, terms: readonly TermSpan[] = [], tcy: readonly { start: number; end: number }[] = []): string {
  return renderPaneHtml(sinkDisplayState(state), terms, tcy);
}

/** 受け口の中身（確定した字）を本文のカーソルの位置へ移す。範囲を選んでいれば、範囲と置き換える */
export function commitSinkValue(state: SinkState, value: string): SinkState {
  if (value === "") return { ...state, composing: false, compText: "" };
  const { start, end } = rangeOf(state);
  const text = state.text.slice(0, start) + value + state.text.slice(end);
  const at = start + value.length;
  return { text, selection: at, anchor: at, composing: false, compText: "" };
}

/** 確定の合図を待たずに本文へ移した、変換中の字（`takeComposition`） */
export interface TakenComposition {
  at: number;
  text: string;
}

/** 変換中の字を、確定の合図を待たずに本文へ移す（話を離れるとき。引継ぎ書 373章）。変換中の字が無ければ undefined */
export function takeComposition(state: SinkState): { state: SinkState; taken: TakenComposition } | undefined {
  if (!state.composing || state.compText === "") return undefined;
  return { state: commitSinkValue(state, state.compText), taken: { at: rangeOf(state).start, text: state.compText } };
}

/** 本文へ移したあとで、遅れて確定の合図が来た：同じ字なら足さない。違う字（漢字に替えた など）なら、移した字と置き換える */
export function settleTaken(state: SinkState, taken: TakenComposition, data: string): SinkState {
  const end = taken.at + taken.text.length;
  if (data === "" || data === taken.text || state.text.slice(taken.at, end) !== taken.text) return state;
  const shift = (at: number) => (at >= end ? at + data.length - taken.text.length : Math.min(at, taken.at + data.length));
  return { ...state, text: state.text.slice(0, taken.at) + data + state.text.slice(end), selection: shift(state.selection), anchor: shift(state.anchor) };
}

/** 少し待ってから本文へ入れる字（`imeSinkPane.ts` の空白1字）と、**打ったときの場所**（範囲を選んでいたら、その範囲） */
export interface HeldInput {
  text: string;
  start: number;
  end: number;
}

/**
 * 待っていた字を入れたあとの、本文の位置 `at`。待っていた字より後ろの位置は、入れたぶんだけずれる。
 * 打った場所ちょうどは字のうしろへ（打ったあとのカーソルの所）。`rangeEnd`（範囲の末）なら手前に残す（範囲に空白を含めない）
 */
export function shiftPastHeld(held: HeldInput, at: number, rangeEnd = false): number {
  if (at < held.start || (rangeEnd && at === held.start)) return at;
  if (at >= held.end) return at + held.text.length - (held.end - held.start);
  return held.start + held.text.length;
}

/** 範囲（`anchor`・`focus`）を、待っていた字を入れたあとの位置へずらす */
export function shiftRangePastHeld(held: HeldInput, anchor: number, focus: number): { anchor: number; focus: number } {
  return { anchor: shiftPastHeld(held, anchor, anchor > focus), focus: shiftPastHeld(held, focus, focus > anchor) };
}

/**
 * **待っていた字を、打ったときの場所へ入れる**。いまの選びは、入れたぶんだけずらす。
 * いまの選びへ入れてはいけない：待っているあいだに長押しで語を選ぶと、その語が空白に替わって消えた
 * （0.2.52〜0.9.15。2026-12-11 CI で見つけた。引継ぎ書 308章）
 */
export function commitHeldInput(state: SinkState, held: HeldInput): SinkState {
  const { anchor, focus } = shiftRangePastHeld(held, state.anchor, state.selection);
  return { ...state, text: state.text.slice(0, held.start) + held.text + state.text.slice(held.end), anchor, selection: focus };
}

/** 本文が外から替わった（貼り付け・元に戻す・取り込み）とき、待っている字の場所を、替わった所の前後で合わせ直す */
export function rebaseHeld(held: HeldInput, before: string, after: string): HeldInput {
  if (before === after) return held;
  const most = Math.min(before.length, after.length);
  let head = 0;
  while (head < most && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const changedEnd = before.length - tail;
  if (held.end <= head) return held;
  if (held.start >= changedEnd) return { ...held, start: held.start + after.length - before.length, end: held.end + after.length - before.length };
  // 打った場所そのものが替わった：替わった所のうしろへ。範囲とは置き換えない（新しい本文の字を消さない）
  return { ...held, start: after.length - tail, end: after.length - tail };
}

/**
 * 変換が始まったとき、選んでいる範囲を本文から外す（変換中の字は範囲と置き換わる）。範囲が無ければそのまま。
 * 受け口の中身には触らない（iOS は変換中に受け口を書き換えると、変換中の字を確定してしまう）
 */
export function dropRangeForComposition(state: SinkState): SinkState {
  const { start, end } = rangeOf(state);
  if (start === end) return state;
  return collapseTo({ ...state, text: state.text.slice(0, start) + state.text.slice(end) }, start);
}

/**
 * **受け口にいつも入れておく見えない字**（幅のない空白 U+200B）。
 *
 * iOS の WebView は、受け口が空のとき、消すキー（⌫）を押しても何の知らせも出さない
 * （keydown も beforeinput も来ない。2026-11-07 Mac の iOS シミュレーター）。そこで受け口に
 * この字を1つ置いておき、**それが消えたことで「後ろへ消す」を読む**。本文には入れない。
 */
export const SINK_SENTINEL = "\u200B";
/**
 * \u53D7\u3051\u53E3\u306E**\u304A\u3057\u308A**\u306E\u898B\u3048\u306A\u3044\u5B57\uFF08WORD JOINER U+2060\u3002\u982D\u3068\u306F\u5225\u306E\u5B57\u306B\u3057\u3066\u3001\u3069\u3061\u3089\u304C\u6D88\u3048\u305F\u304B\u3092\u8AAD\u307F\u5206\u3051\u308B\uFF09\u3002
 * \u5E45\u306E\u306A\u3044\u975E\u63A5\u5408\u5B50 U+200C \u306F\u524D\u306E\u5B57\u306B\u304F\u3063\u3064\u304F\u5B57\uFF08\u66F8\u8A18\u7D20\u306E Extend\uFF09\u3067\u3001\u5909\u63DB\u4E2D\u306E\u5B57\u306E\u7BC4\u56F2\u306B\u5165\u308A\u3001\u78BA\u5B9A\u3067\u4E00\u7DD2\u306B\u7F6E\u304D\u63DB\u308F\u3063\u305F
 * \uFF08\u30D1\u30BD\u30B3\u30F3\u306E Chromium\u3002\u300C\u624B\u7D19\u300D\u3092\u9078\u3093\u3067\u300C\u6587\u300D\u306B\u5909\u63DB\u3059\u308B\u3068\u300C\u304C\u300D\u307E\u3067\u6D88\u3048\u305F\uFF09\u3002U+2060 \u306F1\u5B57\u3067\u72EC\u308A\u7ACB\u3061\u3059\u308B
 * iPad \u306E\u30AD\u30FC\u30DC\u30FC\u30C9\u306E\u30C8\u30E9\u30C3\u30AF\u30D1\u30C3\u30C9\uFF08\u7A7A\u767D\u306E\u9577\u62BC\u3057\u30FB\u63072\u672C\uFF09\u306F\u53D7\u3051\u53E3\u306E\u4E2D\u306E\u30AB\u30FC\u30BD\u30EB\u3060\u3051\u3092\u52D5\u304B\u3059\u306E\u3067\u3001
 * \u524D\u306B\u3082\u3046\u3057\u308D\u306B\u30821\u3064\u52D5\u3051\u308B\u4F59\u5730\u3092\u7F6E\u304F\uFF082026-11-30 \u4F5C\u8005\u300C\u30B7\u30D5\u30C8\u9577\u62BC\u3057\u30AB\u30FC\u30BD\u30EB\u79FB\u52D5\u3059\u308B\u3068\u6319\u52D5\u304C\u304A\u304B\u3057\u3044\u300D\u300C\u306A\u304A\u53F3\u508D\u7DDA\u30E2\u30FC\u30C9\u3067\u3059\u300D\uFF09
 */
export const SINK_TAIL = "\u2060";
/** \u4F55\u3082\u6253\u3063\u3066\u3044\u306A\u3044\u3068\u304D\u306E\u53D7\u3051\u53E3\u306E\u4E2D\u8EAB\u3002\u30AB\u30FC\u30BD\u30EB\u306F2\u3064\u306E\u898B\u3048\u306A\u3044\u5B57\u306E\u3042\u3044\u3060\uFF08`SINK_CARET`\uFF09 */
export const SINK_IDLE = SINK_SENTINEL + SINK_TAIL;
export const SINK_CARET = 1;

/**
 * **幅のある見えない字**（点字の空白 U+2800。試し。2026-12-01 作者の答え「作り直す」。引継ぎ書 238章）。
 * 頭とおしりの見えない字には幅が無く、受け口の中のどの位置も同じ点に重なる。そのため iPad のトラックパッドは
 * 指の距離ではなく動かした回数で位置を変えた（228章）。幅のある字を並べたとき、指の距離で動くかを試しの画面で測る。
 * 打って入ることはない字なので、本文へは入れない（`stripSink` で除く）
 */
export const SINK_PAD = "\u2800";
/** 何も打っていないときの受け口の中身（`pad` は真ん中の左右に置く幅のある字の数。0 ならいままでの形） */
export function sinkIdle(pad: number): string {
  return SINK_SENTINEL + SINK_PAD.repeat(pad * 2) + SINK_TAIL;
}
/** そのときの受け口のカーソル（真ん中） */
export function sinkCaret(pad: number): number {
  return 1 + pad;
}

/**
 * \u53D7\u3051\u53E3\u306E\u4E2D\u306E\u30AB\u30FC\u30BD\u30EB\u30FB\u9078\u629E\u304C\u3001\u5143\u306E\u4F4D\u7F6E\uFF08\u898B\u3048\u306A\u3044\u5B57\u306E\u3042\u3044\u3060\uFF09\u304B\u3089\u52D5\u3044\u305F\u306E\u3092\u3001\u539F\u7A3F\u306E\u30AB\u30FC\u30BD\u30EB\u306E\u52D5\u304D\u306B\u8AAD\u307F\u66FF\u3048\u308B\u3002
 * \u4E2D\u8EAB\u304C\u5143\u306E\u5F62\u3067\u306A\u3044\uFF08\u6253\u3063\u3066\u3044\u308B\u9014\u4E2D\uFF09\u30FB\u5143\u306E\u4F4D\u7F6E\u306E\u307E\u307E\u30FB\u4E21\u65B9\u306E\u898B\u3048\u306A\u3044\u5B57\u306B\u307E\u305F\u304C\u308B\u3068\u304D\u306F\u8AAD\u307E\u306A\u3044
 */
export function sinkMoveFor(value: string, start: number, end: number): { extend: boolean; step: -1 | 1 } | undefined {
  if (value !== SINK_IDLE) return undefined;
  if (start === 0 && end === 0) return { extend: false, step: -1 };
  if (start === 2 && end === 2) return { extend: false, step: 1 };
  if (start === 0 && end === 1) return { extend: true, step: -1 };
  if (start === 1 && end === 2) return { extend: true, step: 1 };
  return undefined;
}

/**
 * **3行の受け口**（試し。2026-12-03 作者の答え「作り直す」。引継ぎ書 245章）。
 * 受け口が1行だと、行をまたぐ向きでも速く前へ動かしても、iPad は選びを受け口の端へ置き、見分けられなかった（243・244章）。
 * 上の行・真ん中の行・下の行に幅のある見えない字を `pad * 2` 字ずつ並べる。カーソルは真ん中の行の真ん中
 */
export function sinkLinesIdle(pad: number): string {
  const line = SINK_PAD.repeat(pad * 2);
  return SINK_SENTINEL + line + "\n" + line + "\n" + line + SINK_TAIL;
}
export function sinkLinesHome(pad: number): number {
  return 1 + pad * 2 + 1 + pad;
}
/** 受け口の位置を、何行目の何字目かに読む（行の頭は 0。頭の見えない字の前は -1） */
export function sinkLinePlace(value: string, at: number): { line: number; column: number } {
  let line = 0;
  let start = 1;
  for (let i = 0; i < Math.min(at, value.length); i++) {
    if (value[i] === "\n") {
      line++;
      start = i + 1;
    }
  }
  return { line, column: at - start };
}

/**
 * **受け口の選び → 原稿のカーソル・範囲**（右傍線の空白キーの長押し。2026-12-01 作者の答え「作り直す」。引継ぎ書 239章）。
 *
 * 受け口に幅のある見えない字を並べ、箱を字の大きさにすると、iPad のトラックパッドは指の距離に合わせて受け口の中の
 * 選びを動かす（Mac の記録：真ん中 9 から、ゆっくり右 11・13・14、戻る 12・10・9）。動きは「動き始めの位置からの差」で
 * 写す（動くたびに足し上げない。受け口も動くたびには戻さない。0.2.30 は戻していたので、動かした回数で進んだ）。
 * `step` は原稿の字で数えて進む関数（サロゲートペア・縦中横の並びを1字に数える `stepUnits`）
 */
export function sinkDragTarget(
  home: number,
  start: number,
  end: number,
  direction: "forward" | "backward" | "none" | string,
  base: number,
  step: (from: number, count: number) => number = (from, count) => from + count
): { anchor: number; focus: number } {
  const focusAt = direction === "backward" ? start : end;
  const anchorAt = direction === "backward" ? end : start;
  return { anchor: step(base, anchorAt - home), focus: step(base, focusAt - home) };
}

/** 写している動き（`sinkDragStep`）：真ん中・中身の字数・動き始めの原稿のカーソルと範囲の動かない端・受け口の直前の選びの位置 */
export interface SinkDrag {
  home: number;
  length: number;
  base: number;
  anchor: number;
  last: number;
}

/**
 * **受け口の選び1回分を、写すか・写さないかを決める**（0.2.46〜。2026-12-01 Mac の 0.2.45 の結果。引継ぎ書 243章）。
 *
 * - **行をまたぐ向き**：受け口は1行なので、iPad は選びを受け口の端（0 か 中身の字数）へいきなり置く（縦の右・横の下で前へ8字跳んだ）。
 *   真ん中から端へいきなり飛んだ選びは写さない。端の近く（3字以内）から着いたときだけ、端の字（頭とおしりの見えない字の内側）まで写す。
 *   速く動かして一度で端へ着いたときも写さない（区別できないため。跳ぶよりよい）
 * - **指2本（シフト）**：シフトを押した瞬間に、iPad は受け口の真ん中の前後1字を選ぶ（記録 8-9・9-10）。それは範囲にしない。
 *   範囲の動かない端は、指を置いた時の原稿のカーソル（または選んでいた範囲の動かない端）。受け口の中の動かない端は使わない
 *   （使うと、押した所の1字前から選ばれた）。動く端は、真ん中から遠いほうの端
 */
export function sinkDragStep(
  drag: SinkDrag,
  start: number,
  end: number,
  direction: string,
  step: (from: number, count: number) => number = (from, count) => from + count
): { kind: "ignore" } | { kind: "move"; anchor: number; focus: number } {
  const { home, length, base, last } = drag;
  const moving = sinkMovingEnd(drag, start, end, direction);
  // 縮めた所（1・字数−1）も端と同じに見る。iPad が端（18）へ飛ばした選びはこちらが 17 へ縮めるので、次の知らせ（8-17）で
  // 17 が「動いた端」に読まれ、真ん中から8字飛んだ後ろ側（原稿 12-21）を写していた（2026-12-17 Mac の 0.9.31 の記録。引継ぎ書 333章）
  if ((moving <= 1 || moving >= length - 1) && Math.abs(last - moving) > 3) return { kind: "ignore" };
  const inside = Math.min(Math.max(moving, 1), Math.max(1, length - 1));
  const focus = step(base, inside - home);
  if (start === end) return { kind: "move", anchor: focus, focus };
  // シフトを押した瞬間の、真ん中の前後1字は範囲にしない
  if (end - start <= 1 && start >= home - 1 && end <= home + 1) return { kind: "move", anchor: drag.anchor, focus: base };
  return { kind: "move", anchor: drag.anchor, focus };
}

/**
 * **受け口の範囲が、指2本で選んだものと読めるか**（2026-12-12 Mac の 0.9.18 の記録。引継ぎ書 314章）。
 *
 * 指2本の範囲は、指を置いた所（真ん中）か、直前に写した所から始まる（記録 8-9・9-10・8-13・9-14）。どちらの端もそこに無い範囲
 * （12-17・1-3・1-17）は、iPad が受け口の端へ選びを飛ばしているあいだに勝手に置いたもので、写すと、選んだ語が行の末や頭の側まで
 * 広がり、打つと文がまとめて消えた
 */
/**
 * **受け口の範囲の、指で動かしている端**（2026-12-12 Mac の 0.9.19 の記録。引継ぎ書 319章）。
 *
 * 片方の端だけが直前に写した所（`last`。iPad は1回に2〜3字ずつ動かすので、3字まで）に続いていれば、そちらが動いている端。縦書きで頭のほうへ選ぶと、iPad は範囲のおしりを受け口の
 * 端（18）へ置き、6-17・3-17 のような範囲が来る。「真ん中から遠い端」で決めると 17 を写して後ろ側を選んでいた。
 * 真ん中のそばの端は、指を置いた所（動かない端）なので数えない（選び始めは、動かない端も直前に写した所の隣にある）。
 * 両方とも続く・どちらも続かないときは、今までどおり向き（backward なら頭）か、真ん中から遠い端
 */
export function sinkMovingEnd(drag: Pick<SinkDrag, "home" | "last">, start: number, end: number, direction: string): number {
  if (start === end) return end;
  const { home, last } = drag;
  const follows = (at: number) => Math.abs(at - last) <= 3 && Math.abs(at - home) > 1;
  if (follows(start) !== follows(end)) return follows(start) ? start : end;
  return direction === "backward" ? start : end - home >= home - start ? end : start;
}

export function sinkRangeFromTouch(drag: Pick<SinkDrag, "home" | "last">, start: number, end: number): boolean {
  return [drag.home, drag.last].some((at) => Math.abs(start - at) <= 1 || Math.abs(end - at) <= 1);
}

/** 3行の受け口で写している動き：`origin` は `base`（原稿の位置）に当たる受け口の位置（動き始めは真ん中。端へ飛んだら取り直す） */
export interface SinkLinesDrag extends SinkDrag {
  origin: number;
}

/**
 * **3行の受け口の選び1回分を、原稿のカーソル・範囲へ写す**（候補 "linesmap"。2026-12-03 Mac の 0.2.48 の記録。引継ぎ書 246章）。
 *
 * iPad のトラックパッドは、受け口の中で指の動いた先にいちばん近い位置を選ぶ（行の中は 2〜3字ずつ。行の末・頭では止まる。
 * 行をまたぐ向きでは、隣の行のほぼ同じ字）。そこで：
 * - 動いた先の「何行目の何字目」と `origin` の行・字の差を読み、行の差は原稿の隣の行へ（`lineStep`）、字の差は字で（`step`）写す
 * - 速い動きは行の末（34）・頭（18）で止まるので、前へも後ろへも 8字まで写る（1行の受け口では前へは動かなかった）
 * - 受け口の端（0・中身の字数）は写さず、縮めた所（1・字数−1）を基準に取り直す（`rebase`。原稿の位置は呼ぶ側で、写していた所にする）
 * - 直前の位置から隣でない行へ飛んだ選び（縦の記録 42 → 8）は写さない
 * - 指2本：シフトの瞬間の真ん中の前後1字は範囲にしない。範囲の動かない端は動き始めの原稿の端（`sinkDragStep` と同じ）
 */
export function sinkLinesStep(
  drag: SinkLinesDrag,
  value: string,
  start: number,
  end: number,
  direction: string,
  step: (from: number, count: number) => number = (from, count) => from + count,
  lineStep: (from: number, lines: number) => number = (from) => from
): { kind: "ignore"; rebase?: number } | { kind: "move"; anchor: number; focus: number; moved: number } {
  const { home, length, base, origin, last } = drag;
  const moved = sinkMovingEnd(drag, start, end, direction);
  if (moved <= 0) return { kind: "ignore", rebase: 1 };
  if (moved >= length) return { kind: "ignore", rebase: Math.max(1, length - 1) };
  const at = sinkLinePlace(value, moved);
  if (Math.abs(at.line - sinkLinePlace(value, last).line) > 1) return { kind: "ignore" };
  const from = sinkLinePlace(value, origin);
  const lines = at.line - from.line;
  const focus = step(lines === 0 ? base : lineStep(base, lines), at.column - from.column);
  if (start === end) return { kind: "move", anchor: focus, focus, moved };
  if (end - start <= 1 && start >= home - 1 && end <= home + 1) return { kind: "move", anchor: drag.anchor, focus: base, moved };
  return { kind: "move", anchor: drag.anchor, focus, moved };
}

/**
 * **頭の字・おしりの字を、受け口の選びに入れない**。入れたまま打つと、頭やおしりの字が打った字に置き換わり、
 * 「後ろへ消す」「前へ消す」と読まれて原稿の字が消える（2026-12-01 Mac：指2本のあと選び 17-18 のまま「あい」を打つと、
 * 原稿の「た」が消えた）。縮めるべきなら縮めた選びを、そのままでよければ undefined を返す
 */
export function clampSinkSelection(start: number, end: number, length: number): { start: number; end: number } | undefined {
  const lo = 1;
  const hi = Math.max(lo, length - 1);
  const s = Math.min(Math.max(start, lo), hi);
  const e = Math.min(Math.max(end, lo), hi);
  return s === start && e === end ? undefined : { start: s, end: Math.max(s, e) };
}

/** 原稿の字で数えて `count` 字進む（負なら戻る）。サロゲートペアと縦中横の並びは1字。本文の端で止まる */
export function stepUnits(text: string, from: number, count: number, runs: readonly { start: number; end: number }[] = []): number {
  let at = Math.min(Math.max(from, 0), text.length);
  const dir = count < 0 ? -1 : 1;
  for (let n = 0; n < Math.abs(count); n++) {
    if (dir > 0) {
      if (at >= text.length) break;
      const run = runs.find((r) => r.start === at);
      at = run ? run.end : at + (isHigh(text.charCodeAt(at)) && at + 1 < text.length ? 2 : 1);
    } else {
      if (at <= 0) break;
      const run = runs.find((r) => r.end === at);
      at = run ? run.start : at - (isLow(text.charCodeAt(at - 1)) && at >= 2 ? 2 : 1);
    }
  }
  return at;
}
const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * 受け口の今の中身から、まだ本文に当てていないことを読む（変換していないときの `input` と、確定のあと）。
 *
 * `consumed` は、受け口の中の字のうち**もう本文へ移した数**。確定（`compositionend`）の字はその場で
 * `data` から本文へ移し、受け口は変換が止まってから空にする（`imeSinkPane.ts`）。そのあいだ受け口には
 * 移した字が残っているので、それを二度入れないために数えておく。
 *
 * - 頭の見えない字が消えていれば「後ろへ消す」が1回。おしりの見えない字（`SINK_TAIL`）が消えていれば「前へ消す」が1回
 * - 移した字より短くなっていれば、減った数だけ「後ろへ消す」（移したあと、空にする前に ⌫ を押した）
 * - 移した字のうしろの字は、確定した字として本文へ入れる
 */
export function readSinkValue(
  value: string,
  consumed = 0,
  /** 3行の受け口（試し）。受け口の改行は行の区切りなので本文へ入れない（打った改行はページが受け持ち、受け口には入らない） */
  lines = false
): { backspaces: number; forwards: number; inserted: string } {
  const sentinelGone = !value.startsWith(SINK_SENTINEL);
  // 両方とも消えた（空）ときは、いままでどおり「後ろへ消す」1回だけと読む
  const tailGone = value !== "" && !value.endsWith(SINK_TAIL);
  const body = lines ? stripSink(value).split("\n").join("") : stripSink(value);
  const shrunk = Math.max(0, consumed - body.length);
  return { backspaces: shrunk + (sentinelGone ? 1 : 0), forwards: tailGone ? 1 : 0, inserted: body.slice(consumed) };
}

/** 受け口の中身から見えない字（頭とおしり）を除く */
function stripSink(value: string): string {
  return value.split(SINK_SENTINEL).join("").split(SINK_TAIL).join("").split(SINK_PAD).join("");
}

/**
 * 受け口の `beforeinput` のうち、ページが受け持つもの（変換していないとき）。
 * 改行と、受け口に見えない字しか無いときの「前へ消す」。
 * 「後ろへ消す」はここで扱わない（iOS では来ないので、見えない字が消えたことで読む。`readSinkValue`）
 */
export function pageEditFor(
  inputType: string,
  sinkValue: string,
  composing: boolean,
  /** 幅のある字を並べた受け口（試し）。⌫ で消えるのは幅のある字で頭の字は残るので、「後ろへ消す」もここで受け持つ */
  padded = false,
  /** 3行の受け口（試し）。受け口の改行は行の区切りなので、見えない字と同じに数えない */
  lines = false
): "backspace" | "delete" | "newline" | undefined {
  if (composing) return undefined;
  if (inputType === "insertLineBreak" || inputType === "insertParagraph") return "newline";
  const rest = lines ? stripSink(sinkValue).split("\n").join("") : stripSink(sinkValue);
  if (inputType === "deleteContentForward" && rest === "") return "delete";
  if (padded && inputType === "deleteContentBackward" && rest === "") return "backspace";
  return undefined;
}
