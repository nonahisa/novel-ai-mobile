import { revealCaret, watchVisibleBand } from "./caretVisible";
import { isLineKey, lineKeyMove } from "./caretKeys";
import { caretFromPoint, readCharBoxes } from "./tapCaret";
import { collapseTo, editAtCaret, rangeOf, selectRange, snapOutOfRuns, verticalRuns, type Orientation } from "./editContextModel";
import type { EditContextPane, TermFinder } from "./editContextPane";
import { termsKeeper } from "./composingTerms";
import { tcyRuns } from "../shared";
import {
  SINK_CARET,
  sinkCaret,
  sinkIdle,
  sinkLinePlace,
  sinkLinesHome,
  sinkLinesIdle,
  sinkMoveFor,
  sinkDragStep,
  sinkMovingEnd,
  sinkRangeFromTouch,
  sinkLinesStep,
  clampSinkSelection,
  type SinkLinesDrag,
  stepUnits,
  commitHeldInput,
  commitSinkValue,
  dropRangeForComposition,
  type HeldInput,
  initialSinkState,
  pageEditFor,
  readSinkValue,
  rebaseHeld,
  renderSinkHtml,
  shiftPastHeld,
  shiftRangePastHeld,
  settleTaken,
  sinkDisplayState,
  takeComposition,
  type SinkState,
  type TakenComposition,
} from "./imeSinkModel";

/**
 * B（右傍線）の「見えない受け口」の形。iOS（EditContext が無い）で使う。Android でも選べる（比べるため）。
 * 中身の決まりは `imeSinkModel.ts`。
 *
 * - 描く所（`.sink-view`）と、カーソルの位置に重ねる透明な textarea（`.ime-sink`）を同じ箱に置く
 * - 受け口は 16px より大きい字にする（iOS は 16px 未満の欄に焦点が入ると画面を拡大するため）
 * - 受け口は**ほぼ透明**（opacity 0.01）。iOS が自分で描く変換中の色・下線、選択のつまみを見せないため。
 *   ［受け口を見せる］で薄い赤にでき、位置が合っているかを確かめられる
 * - **字を押したら、`click` の処理の中で、何よりも先に同期で受け口へ焦点を移す**。そのあとでカーソルと受け口を動かす。
 *   iOS は、人の操作（タッチの終わり・click）のうちに同期で `focus()` しないとキーボードを出さない。
 *   はじめは `pointerdown` で既定の動きを止めてから焦点を移していて、iOS ではキーボードが出なかった
 *   （2026-11-07 Mac の iOS シミュレーター。動いた受け口そのものを押すと出た）
 * - 受け口にはいつも見えない字を2つ（頭 `SINK_SENTINEL`・おしり `SINK_TAIL`）入れ、カーソルはそのあいだに置く。
 *   頭が消えたことで「後ろへ消す」を読み、受け口の中でカーソルが動いたら原稿のカーソルを動かす（iPad のトラックパッド）
 *   （iOS は受け口が空だと ⌫ の知らせを出さないため）。改行と前へ消すは `beforeinput` で受ける
 */
/**
 * 受け口の形（`mountImeSinkPane` の `trial`）。既定は "maptouch"（動きを写す・押しは受け口。0.2.45〜。引継ぎ書 242章）。
 * 0.2.42 で既定にした "map"（押しを素通し）は、iPad で長押しが始まるたびに受け口の頭へ置かれ、前へ8字ずつ跳んだ（240〜242章）。
 * ほかは試しの画面と、隠しの仕切り `novelai.debug.sinkTrial` で選ぶ（比べるため。"hold" は 0.2.31〜0.2.44 の「戻すだけ」）
 */
export type SinkTrial = "map" | "maptouch" | "hold" | "pad" | "padbox" | "lines" | "linesmap";
/** 受け口の形の隠しの仕切り（試しの画面の切り替えと同じ鍵。原稿の画面もこれを読む） */
export const SINK_TRIAL_KEY = "novelai.debug.sinkTrial";
export function readSinkTrial(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): SinkTrial {
  try {
    const value = storage?.getItem(SINK_TRIAL_KEY);
    return value === "map" || value === "hold" || value === "pad" || value === "padbox" || value === "lines" || value === "linesmap" ? value : "maptouch";
  } catch {
    return "maptouch";
  }
}
/** 試しで真ん中の左右に置く、幅のある見えない字の数 */
export const SINK_TRIAL_PAD = 8;

/**
 * 受け口の選びが端へ飛んだあと、範囲を写さない時間。最後の知らせからこれだけ空けば、指を離したと読む。
 * 指を離さないまま、0.5 秒止まって受け口を真ん中へ戻したあとの動き（記録で 0.65 秒）より長くする
 */
const JUMP_QUIET_MS = 1000;

/** 離してから click を待つ時間。iOS の click より長く、空白キーの長押しが動き出す（0.5 秒ほど）より短く */
const TAP_END_MS = 300;

export function mountImeSinkPane(
  element: HTMLElement,
  text: string,
  orientation: Orientation,
  onChange: (text: string) => void,
  log: (line: string) => void = () => undefined,
  /**
   * 受け口の形（2026-12-01 作者の答え「作り直す」。引継ぎ書 238・239章）：
   * - "hold"：見えない字2つ・1px の箱。中で動いたら元へ戻すだけ（0.2.31〜0.2.41・0.2.43〜0.2.44 の既定）
   * - "map"：幅のある見えない字を並べ、箱を字の大きさにし、中の選びの動きを原稿のカーソル・範囲へ写す。
   *   0.2.42 で既定にしたが、iPad で離すたびに前へ16字跳んだ（引継ぎ書 240章）。直すまで隠しの仕切りでだけ
   * - "maptouch"（既定）："map" と同じだが、押しを受け口で受ける（素通しにしない）。押した点から原稿の字を読んで置く。
   *   素通しにすると iPad が受け口の中の位置を取れず、長押しが始まるたびに頭（0）へ置いた（2026-12-01 Mac の記録。242章）
   * - "pad"：幅のある見えない字を並べ、中で動いても戻さず、動きを記録に書くだけ（測る試し）
   * - "padbox"："pad" に加えて、受け口の箱を字の大きさにする（測る試し）
   * - "lines"：3行の受け口。中で動いても戻さず、何行目の何字目かを記録に書くだけ（測る試し。引継ぎ書 245章）
   * - "linesmap"：3行の受け口で、動きを写す・押しは受け口（候補。行をまたぐ向きと速い動きを写す。引継ぎ書 246章）
   */
  trial: SinkTrial = "maptouch"
): EditContextPane & { setShowSink(show: boolean): void } {
  let state: SinkState = initialSinkState(text);
  /** 受け口の何も打っていないときの中身と、そのときのカーソル */
  const pad = trial === "hold" ? 0 : SINK_TRIAL_PAD;
  /** 3行の受け口（試し。引継ぎ書 245章）。上・真ん中・下の行に幅のある見えない字を並べ、カーソルは真ん中の行の真ん中 */
  const lines = trial === "lines" || trial === "linesmap";
  const idle = lines ? sinkLinesIdle(pad) : sinkIdle(pad);
  const sinkHome = lines ? sinkLinesHome(pad) : sinkCaret(pad);
  const mapping = trial === "map" || trial === "maptouch" || trial === "linesmap";
  /** 押しを受け口で受け、押した点から原稿の字を読んで置く形（"maptouch"・"linesmap"） */
  const touchMapped = trial === "maptouch" || trial === "linesmap";
  if (trial !== "hold")
    log(`受け口の形：${trial === "map" ? "動きを写す" : trial === "maptouch" ? "動きを写す・押しを受け口で受ける" : trial === "pad" ? "幅のある字" : trial === "lines" ? "3行の受け口" : trial === "linesmap" ? "3行の受け口で動きを写す・押しを受け口で受ける" : "幅のある字・広い箱"}（左右に ${pad}字ずつ）`);
  /** 受け口の上の押し（"maptouch"）。押しているあいだは、受け口の選びの動きを写さない（iOS が押した所へ置くため） */
  let tapping = false;
  /** 離したのに click が来ないとき（長押しで選んだ など）に、`tapping` を下ろす時計 */
  let tapEndTimer = 0;
  /** いま写している動き（動き始めの原稿のカーソル）。止まって少しすると終える（`settleDrag`） */
  let drag: SinkLinesDrag | undefined;
  /** こちらが受け口の選びを縮めたときの知らせ（1回）は、指の動きとして写さない */
  let ignoreNext = false;
  let settleTimer = 0;
  /**
   * 受け口の選びが端へ飛んだ・真ん中から始まらない範囲が来た（`sinkRangeFromTouch`）。指を離すまで、**範囲は写さない**。
   * 飛んでいるあいだの範囲は、動く端が真ん中を通ることもあり、1回ごとには見分けられない。選んだ語が広がって、打つと文が消えるより、
   * 選びが動かないほうへ倒す（引継ぎ書 314章）
   */
  let jumped = false;
  /** 受け口の選びが真ん中から動いた、最後の知らせの時刻 */
  let lastAwayAt = 0;
  let findTerms: TermFinder = () => [];
  /** 用語を本文の全部から探した回数（試しと e2e で見る） */
  const countScan: TermFinder = (text) => {
    element.dataset.termScans = String(Number(element.dataset.termScans ?? 0) + 1);
    return findTerms(text);
  };
  const keeper = termsKeeper(() => countScan);
  /** 縦中横にする字の並び（縦書きのときだけ。本体の `tcyRuns`。引継ぎ書 237章） */
  const tcyOf = (text: string) => (element.classList.contains("vertical") ? tcyRuns(text) : []);
  element.classList.add("ec-pane", "sink-pane");
  element.innerHTML = `<div class="sink-view"></div><textarea class="ime-sink" lang="ja" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="原稿の入力"></textarea>`;
  const view = element.querySelector<HTMLElement>(".sink-view")!;
  const sink = element.querySelector<HTMLTextAreaElement>(".ime-sink")!;
  sink.classList.toggle("wide", trial === "padbox" || mapping || lines);
  sink.classList.toggle("touch", touchMapped || trial === "padbox" || lines);
  sink.classList.toggle("lines", lines);

  const setOrientation = (next: Orientation) => {
    element.classList.toggle("vertical", next === "vertical");
    element.classList.toggle("horizontal", next === "horizontal");
  };
  setOrientation(orientation);

  /**
   * 受け口をカーソルの位置へ（変換中は動かさない。動かすと IME の窓や帯が跳ぶ）。
   * `force` は向きを替えたとき：変換中でも置き直す。前の向きの位置に残すと、iOS がその受け口を見せようとして、
   * 打つたびに欄を頭へ送り、横→縦では字の無い所へ送って真っ白にした（2026-11-30 Mac の iPad mini シミュレーター 0.2.34）
   */
  const placeSink = (force = false) => {
    if (state.composing && !force) return;
    // 写しているあいだは受け口の箱を動かさない（iPad が指の動きを受け口の中で数えているので、箱が動くと位置が跳ぶ見込み）
    if (drag && !force) return;
    const caret = view.querySelector(".caret");
    if (!caret) return;
    const c = caret.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight) || 34;
    const x0 = box.left + element.clientLeft - element.scrollLeft;
    const y0 = box.top + element.clientTop - element.scrollTop;
    const before = `${sink.style.left},${sink.style.top}`;
    if (element.classList.contains("vertical")) {
      // 縦書きの受け口の1列目（右端の列）を、カーソルの列に重ねる
      const width = sink.offsetWidth || lineHeight;
      // 3行の受け口は、真ん中の行（右から2列目）をカーソルの列に重ねる
      sink.style.left = `${c.left + c.width / 2 + lineHeight / 2 - width - x0 + (lines ? lineHeight : 0)}px`;
      // 受け口は縦に 16em ある（`.ime-sink.wide`）。頭をカーソルに置くと、いっぱいの列の末では欄の下へはみ出して縦のあふれを作り、
      // iOS が焦点の受け口を見せようと欄を縦に送って、列の頭が枠の上に切れた（2026-12-14 作者の iPad・Mac のシミュレーターで3回とも。
      // 引継ぎ書 329章）。欄の下の端を越えないところまで上げる（欄より高い受け口は頭をそろえる）。
      // 縦書きの欄は縦に送らないので、基準は送り 0 の位置。いまの scrollTop を基準にすると、横→縦で横書きのときの送りが残っている間に
      // 受け口がその送りの中に置かれ、送りが 0 へ戻らなかった（e2e/orientKeep.e2e.ts の横→縦で見つけた）
      const height = sink.offsetHeight;
      sink.style.top = `${Math.max(0, Math.min(c.top - y0, element.clientHeight - height))}px`;
    } else {
      sink.style.left = `${c.left - x0}px`;
      // 3行の受け口は、真ん中の行（上から2行目）をカーソルの行に重ねる
      sink.style.top = `${c.top + c.height / 2 - lineHeight / 2 - y0 - (lines ? lineHeight : 0)}px`;
    }
    const after = `${sink.style.left},${sink.style.top}`;
    if (mapping && before !== after) log(`受け口の箱を置く ${after}${force ? "（向き）" : ""}`);
  };
  /**
   * **変換しているあいだは、ページを送らない**（確定してから送る）。
   * 押してすぐ打ち始めると、キーボードが出てくる途中で見える範囲が縮み、変換中の字を描くたびにカーソルが
   * 見える範囲の外になって、ページを送っていた。iOS は変換中にページが送られると、変換中の字（「ｋｙ」）を
   * そのまま確定してしまう見込み（2026-11-07 Mac H1：押して1秒たってから打てば崩れなかった）
   */
  const revealWhenSafe = () => {
    // 変換中なら何もしない。確定（compositionend）の描き直しでここへ来るので、そのときに送る
    if (document.activeElement !== sink || state.composing) return;
    revealCaret(view.querySelector(".caret"), element);
  };
  const render = () => {
    // 描くのは変換中の字を挟んだ仮の本文なので、用語もその本文で探す
    // 変換中は用語を探し直さず、前に探した位置をずらすだけ（`composingTerms.ts`）
    const shown = sinkDisplayState(state).text;
    view.innerHTML = renderSinkHtml(state, keeper.terms(shown, state.composing), element.classList.contains("vertical") ? verticalRuns(shown) : []);
    placeSink();
    revealWhenSafe();
  };
  const changed = () => {
    render();
    onChange(state.text);
  };
  /**
   * 受け口の中の字のうち、もう本文へ移した数（`readSinkValue`）。
   * **変換しているあいだは受け口の中身に触らない**（iOS は、変換中に中身や選択を書き換えると、変換中の字を
   * そのまま確定してしまう。2026-11-07 Mac：押してすぐ「kyou⏎⏎」と速く打つと、確定のあとに受け口を
   * 空にするのが次の字の変換の途中に当たり、「ｋｙ」が全角の英字で確定し、そのあと変換中の字が残った）
   */
  let consumed = 0;
  /** 変換が終わってから、受け口を読み直して戻すまで（`commit`） */
  let composeEnding = false;
  /** 受け口を何も打っていない形（`idle`）に戻し、カーソルを真ん中（`sinkHome`）へ。試しでなければ見えない字2つとそのあいだ */
  /** 確定の合図を待たずに本文へ移した字。遅れて来る合図で、2度入れない */
  let taken: (TakenComposition & { inSink: boolean }) | undefined;
  const resetSink = () => {
    // 移した字の合図を待つあいだは触らない（iOS は中身を書き換えると、変換中の字を確定してもう一度入れる）
    if (taken) return;
    // 受け口を戻すときは、写している動きも終える（打った・押した・止まった）
    if (mapping && (sink.value !== idle || sink.selectionStart !== sinkHome || sink.selectionEnd !== sinkHome))
      log(`受け口を戻す（中身 ${sink.value.length}字・選び ${sink.selectionStart}-${sink.selectionEnd} → ${sinkHome}・${Math.round(performance.now())}ms）`);
    drag = undefined;
    window.clearTimeout(settleTimer);
    // 同じなら書かない（焦点が入った直後に中身や選択を書き換えると、キーボードがつなぎ直し、
    // その間に打った字が変換に入らない。2026-11-07 エミュレーター：押してすぐ打つと「k」だけ英字で入った）
    if (sink.value !== idle) sink.value = idle;
    consumed = 0;
    if (sink.selectionStart !== sinkHome || sink.selectionEnd !== sinkHome) sink.setSelectionRange(sinkHome, sinkHome);
  };
  /**
   * **打った空白1字は、少しだけ待ってから本文へ入れる**（動きを写す形のときだけ。2026-12-01 Mac の 0.2.46 の結果。引継ぎ書 244章）。
   * 横書きで本文を押した直後に指2本（シフト＋空白キー）を使うと、iPad は空白キーの押しを全角の空白1字として打ってから
   * トラックパッドに替わり、原稿に空白が1字余計に入った。0.45 秒のうちに空白キーでの動きが始まったら、その空白は入れない。
   * ほかの字を打つ・消す・押す・キーを押すなどがあれば、その前に入れる（打った順を守る）。
   * **入れるのは、いまの選びではなく、打ったときの場所**（`commitHeldInput`）。いまの選びへ入れていたので、待っているあいだに
   * 長押しで語を選ぶと、その語が空白に替わって消えた（引継ぎ書 308章）
   */
  let pendingSpace: (HeldInput & { timer: number }) | undefined;
  const flushSpace = () => {
    if (!pendingSpace) return;
    window.clearTimeout(pendingSpace.timer);
    const held = pendingSpace;
    pendingSpace = undefined;
    state = commitHeldInput(state, held);
    log(`確定「${held.text}」（待っていた空白）`);
    changed();
  };
  const dropSpace = () => {
    if (!pendingSpace) return;
    window.clearTimeout(pendingSpace.timer);
    pendingSpace = undefined;
    log("空白キーでの動きが始まったので、直前の空白1字は入れない");
  };
  /** 受け口に残っている、まだ数えていない字 */
  const uncounted = () => readSinkValue(sink.value, consumed, lines).inserted;
  /** 合図が来ないまま次の字へ進む：移した字は数え終えたことにする */
  const dropTaken = (deleting = false) => {
    if (!taken) return;
    // 受け口に残っている字は、もう本文に在る。⌫ で1字減っていたら、減った分も数える（`commit` が本文から1字消す）。
    // ほかの減り方は、端末が受け口を空にしたとみなして数えない（次に打った字や本文を消さない）
    if (uncounted().startsWith(taken.text) || (deleting && taken.inSink && uncounted().length === taken.text.length - 1)) consumed += taken.text.length;
    taken = undefined;
  };
  /** 受け口の中身を読んで、まだ当てていないことを本文に当て、受け口を空にする（変換していないときだけ） */
  const commit = () => {
    composeEnding = false;
    if (state.composing || taken) return;
    const { backspaces, forwards, inserted } = readSinkValue(sink.value, consumed, lines);
    resetSink();
    flushSpace();
    if (mapping && backspaces === 0 && forwards === 0 && (inserted === " " || inserted === "　")) {
      pendingSpace = { text: inserted, ...rangeOf(state), timer: window.setTimeout(flushSpace, 450) };
      log(`空白「${inserted}」を少し待つ（空白キーでの動きが始まったら入れない）`);
      return;
    }
    for (let n = 0; n < backspaces; n++) {
      const done = editAtCaret({ text: state.text, selection: state.selection, anchor: state.anchor, composing: false, formats: [] }, "backspace");
      if (done) state = { ...state, text: done.state.text, selection: done.state.selection, anchor: done.state.anchor };
      log("後ろへ消す（受け口の字が減った）");
    }
    for (let n = 0; n < forwards; n++) {
      const done = editAtCaret({ text: state.text, selection: state.selection, anchor: state.anchor, composing: false, formats: [] }, "delete");
      if (done) state = { ...state, text: done.state.text, selection: done.state.selection, anchor: done.state.anchor };
      log("前へ消す（受け口のおしりの字が減った）");
    }
    state = commitSinkValue(state, inserted);
    if (inserted) log(`確定「${inserted}」（受け口）`);
    changed();
  };

  sink.addEventListener("compositionstart", () => {
    dropTaken();
    flushSpace();
    // 打ち始めたら写している動きを終える。残すと、変換中の字を ⌫ で消したあとの受け口の位置（端へ飛んで縮めた 1 など）を
    // 写し、原稿のカーソルが8字前へ跳んだ（2026-12-03 Mac の 0.2.48 の記録 44 → 36。引継ぎ書 246章）
    if (drag) {
      drag = undefined;
      window.clearTimeout(settleTimer);
      log("打ち始めたので、写している動きを終える");
    }
    // 範囲を選んでいれば、変換中の字は範囲と置き換わる（範囲を本文から外す。受け口には触らない）
    const before = state.text;
    state = { ...dropRangeForComposition(state), composing: true, compText: "" };
    log("変換の始まり（受け口）");
    if (state.text !== before) {
      log("選んだ範囲を外して変換する");
      changed();
    }
  });
  sink.addEventListener("compositionupdate", (e) => {
    if (trial !== "hold") log(`変換中の字「${e.data ?? ""}」（受け口の中身 ${sink.value.length}字・選び ${sink.selectionStart}-${sink.selectionEnd}）`);
    if (taken) return;
    state = { ...state, compText: e.data ?? "" };
    render();
  });
  sink.addEventListener("compositionend", (e) => {
    // 確定の字は、その場で data から本文へ移す。受け口を空にするのは、次の変換が始まっていないときだけ
    // （端末によって compositionend と input の順が違うので、少し待ってから受け口の残りを読む）
    const data = e.data ?? "";
    state = taken ? settleTaken(state, taken, data) : commitSinkValue({ ...state, composing: false, compText: "" }, data);
    if (!taken) consumed += data.length;
    else {
      // 移した字の合図：受け口に残っている分だけを、本文へ移した数に足す
      const moved = [data, taken.text].find((text) => text !== "" && uncounted().startsWith(text));
      consumed += moved?.length ?? 0;
    }
    taken = undefined;
    if (data) log(`確定「${data}」（受け口）`);
    // 描き直しの中で、待たせていたカーソル送りもする（変換が終わったので）
    changed();
    // 受け口を読み直して戻すまでの選びの知らせ（変換中の字が消えた後の位置）は、指の動きとして写さない
    composeEnding = true;
    window.setTimeout(commit, 0);
  });
  sink.addEventListener("input", (e) => {
    if (state.composing || (e as InputEvent).isComposing) return;
    // 確定の合図より先に来る、変換の字の知らせは数えない（合図のほうで見る）
    if (taken && /Composition/.test((e as InputEvent).inputType)) return;
    dropTaken(((e as InputEvent).inputType ?? "").startsWith("delete"));
    commit();
  });
  sink.addEventListener("beforeinput", (e) => {
    flushSpace();
    if (trial !== "hold") log(`入力の前 ${e.inputType}「${e.data ?? ""}」${e.isComposing ? "（変換中）" : ""}（選び ${sink.selectionStart}-${sink.selectionEnd}）`);
    const kind = pageEditFor(e.inputType, sink.value, state.composing || e.isComposing, pad > 0, lines);
    if (!kind) return;
    e.preventDefault();
    resetSink();
    const done = editAtCaret({ text: state.text, selection: state.selection, anchor: state.anchor, composing: false, formats: [] }, kind);
    if (!done) return;
    state = { ...state, text: done.state.text, selection: done.state.selection, anchor: done.state.anchor };
    changed();
  });
  const moveCaret = (to: number) => {
    state = collapseTo(state, snapOutOfRuns(tcyOf(state.text), to, to - state.selection));
    render();
  };
  /** 範囲を選ぶ（`anchor` は動かない側の端）。縦中横の字の中では止まらない */
  const setRange = (anchor: number, focus: number) => {
    const runs = tcyOf(state.text);
    state = selectRange(state, snapOutOfRuns(runs, anchor, 0), snapOutOfRuns(runs, focus, focus - state.selection));
    render();
  };
  /** 列をまたぐ矢印を続けて押すあいだ保つ高さ（`caretKeys.ts`）。カーソルがその位置に居るときだけ使う */
  let goal: { at: number; value: number } | undefined;
  sink.addEventListener("keydown", (e) => {
    // シフトは指2本の始めにも押されるので、待っている空白を入れない（ほかのキーなら入れてから）
    if (e.key !== "Shift") flushSpace();
    if (trial !== "hold") log(`キー ${e.key}${e.shiftKey ? "（Shift）" : ""}${e.isComposing ? "（変換中）" : ""}・${Math.round(performance.now())}ms`);
    if (e.isComposing || e.keyCode === 229 || sink.value !== idle) return;
    const vertical = element.classList.contains("vertical");
    // キーの知らせが来るのは、つないだキーボードだけ（指2本・空白の長押しは受け口の選びの知らせで来る）
    if (isLineKey(e, vertical)) {
      const page = vertical ? element.clientWidth : element.clientHeight;
      const move = lineKeyMove(e, { boxes: readCharBoxes(view), at: state.selection, length: state.text.length, vertical, page, ...(goal?.at === state.selection ? { goal: goal.value } : {}) });
      if (!move) return;
      if (e.shiftKey) setRange(state.anchor, move.to);
      else moveCaret(move.to);
      goal = move.goal === undefined ? undefined : { at: state.selection, value: move.goal };
      e.preventDefault();
      return;
    }
    const step = e.key === (vertical ? "ArrowUp" : "ArrowLeft") ? -1 : e.key === (vertical ? "ArrowDown" : "ArrowRight") ? 1 : 0;
    if (step === 0) return;
    // Shift を押しながらなら範囲をのばす（ハードのキーボード）。押さずに範囲があれば、範囲のその側の端へ
    if (e.shiftKey) setRange(state.anchor, state.selection + step);
    else if (state.anchor !== state.selection) moveCaret(step < 0 ? rangeOf(state).start : rangeOf(state).end);
    else moveCaret(state.selection + step);
    e.preventDefault();
  });
  /**
   * **受け口の中のカーソル・選択が動いた**（iPad のキーボードのトラックパッド：空白の長押し・指2本。矢印のキーの知らせは来ない）。
   * 受け口を元の位置（見えない字のあいだ）へ戻すだけにし、原稿のカーソルは動かさない。
   * 0.2.29 までは読んでおらず、見えない字の前へ出たあとに打つと原稿の字が1字消えた
   * （2026-11-30 作者「シフト長押しカーソル移動すると挙動がおかしいです。範囲選択になりました」「なお右傍線モードです」）。
   * 0.2.30 では原稿のカーソル・範囲へ写したが、Mac の iPad mini シミュレーターで、進む字数が指の距離ではなく動かした回数で決まり、
   * 向きも揃わなかった（下へ動かしても前へ戻る）。受け口は 1px の箱で、見えない字には幅が無く、どの位置も同じ点に重なるため。
   * 写すには受け口の作り直しが要る（引継ぎ書 228章）。それまでは戻すだけ
   */
  const onSinkSelection = () => {
    if (document.activeElement !== sink) return;
    if (mapping) return mapSinkSelection();
    // 試し：動きをすべて記録に書くだけ（戻さない。iPad で、指の距離で位置が変わるかを測る）
    if (trial !== "hold") {
      const time = Math.round(performance.now());
      // 3行の受け口は、何行目の何字目かも書く（行をまたぐ向き・速い動きで、iPad がどこへ置くかを測る）
      const place = lines ? `・${sinkLinePlace(sink.value, sink.selectionStart).line}行目 ${sinkLinePlace(sink.value, sink.selectionStart).column}字目〜${sinkLinePlace(sink.value, sink.selectionEnd).line}行目 ${sinkLinePlace(sink.value, sink.selectionEnd).column}字目` : "";
      log(`受け口の選び ${sink.selectionStart}-${sink.selectionEnd}（真ん中 ${sinkHome}${place}・中身 ${sink.value.length}字・${state.composing ? "変換中" : "打っていない"}・${time}ms）`);
      return;
    }
    if (state.composing) return;
    if (!sinkMoveFor(sink.value, sink.selectionStart, sink.selectionEnd)) return;
    sink.setSelectionRange(SINK_CARET, SINK_CARET);
    log("受け口のカーソルを元へ戻す（原稿のカーソルは動かさない）");
  };
  /**
   * **受け口の選びの動きを、原稿のカーソル・範囲へ写す**（既定の "map"。引継ぎ書 239章）。
   * - 動き始めの原稿のカーソルからの差で写す（`sinkDragTarget`。足し上げない）。字は原稿の字で数える（縦中横・サロゲートペア）
   * - 頭の字・おしりの字に掛かった選びは縮める（`clampSinkSelection`。掛かったまま打つと原稿の字が消えた）
   * - 変換中は写さない（中身にも選びにも触らない。iOS は変換中の字の中で動かす）
   * - 止まって 0.5 秒たったら、受け口を真ん中へ戻して終える。次の動きはそこから
   */
  /**
   * 原稿の `from` から、隣の行（縦書きは列）へ `count` 行ぶん動いた所（3行の受け口の行をまたぐ向き。246章）。
   * 描いた字の箱で、`from` の字から行の幅だけ動かした点に、いちばん近い字を読む（押した点の読みと同じ `caretFromPoint`）
   */
  const lineStepAt = (from: number, count: number): number => {
    const vertical = element.classList.contains("vertical");
    const boxes = readCharBoxes(view);
    const visible = boxes.filter((b) => b.right > b.left || b.bottom > b.top);
    const here = visible.find((b) => b.i === from) ?? [...visible].reverse().find((b) => b.i < from);
    if (!here) return from;
    const after = here.i < from;
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight) || 34;
    const x = vertical ? (here.left + here.right) / 2 - count * lineHeight : (after ? here.right : here.left) + 1;
    const y = vertical ? (after ? here.bottom : here.top) + 1 : (here.top + here.bottom) / 2 + count * lineHeight;
    return caretFromPoint(boxes, x, y, vertical) ?? from;
  };
  const mapSinkSelection = () => {
    const start = sink.selectionStart;
    const end = sink.selectionEnd;
    log(`受け口の選び ${start}-${end} ${sink.selectionDirection}（真ん中 ${sinkHome}・中身 ${sink.value.length}字${state.composing ? "・変換中" : ""}${tapping ? "・押している" : ""}・${Math.round(performance.now())}ms）`);
    const now = performance.now();
    if (now - lastAwayAt > JUMP_QUIET_MS) jumped = false;
    if (start !== sinkHome || end !== sinkHome) lastAwayAt = now;
    if (state.composing || taken || tapping || composeEnding) return;
    if (ignoreNext) {
      ignoreNext = false;
      return;
    }
    // 頭・おしりの見えない字に掛かった選びは、写すかどうかにかかわらず縮める（掛かったまま打つと原稿の字が消えた）
    const fixed = clampSinkSelection(start, end, sink.value.length);
    if (fixed) {
      log(`受け口の選びを縮める ${start}-${end} → ${fixed.start}-${fixed.end}`);
      ignoreNext = true;
      sink.setSelectionRange(fixed.start, fixed.end, sink.selectionDirection);
    }
    if (sink.value !== idle) return;
    if (!drag) {
      if (start === sinkHome && end === sinkHome) return;
      // 空白キーでの動きが始まった：直前の空白1字は、空白キーの押しが打ったもの（244章）
      dropSpace();
      drag = { home: sinkHome, length: sink.value.length, base: state.selection, anchor: state.anchor, last: sinkHome, origin: sinkHome };
      log(`動き始め（原稿 ${state.anchor}-${state.selection}）`);
    }
    const fromTouch = start === end || sinkRangeFromTouch(drag, start, end);
    if (!fromTouch) jumped = true;
    if (start !== end && jumped) {
      log(`写さない：受け口 ${start}-${end}（${fromTouch ? "端へ飛んだあとの範囲" : "真ん中から始まらない範囲"}）`);
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(settleDrag, 500);
      return;
    }
    const runs = tcyOf(state.text);
    const stepChars = (from: number, count: number) => stepUnits(state.text, from, count, runs);
    const result: { kind: "ignore"; rebase?: number } | { kind: "move"; anchor: number; focus: number; moved?: number } = lines
      ? sinkLinesStep(drag, sink.value, start, end, sink.selectionDirection, stepChars, lineStepAt)
      : sinkDragStep(drag, start, end, sink.selectionDirection, stepChars);
    if (result.kind === "ignore") {
      // 行をまたぐ向き（受け口の端へいきなり飛んだ）。写さない（243章）。3行の受け口では、隣でない行へ飛んだときも
      const rebase = result.rebase;
      if (rebase !== undefined) {
        // 3行の受け口の端：縮めた所を基準に取り直す。原稿の位置は、いま写している所（246章）
        drag.origin = rebase;
        drag.last = rebase;
        drag.base = state.selection;
        log(`写さない：受け口 ${start}-${end}（受け口の端。${rebase} から数え直す）`);
      } else {
        // 指2本で一度に端まで選んだ（9-18）ときは、端の近くまで戻れば写す。1点の選びが飛んだときは、そのあとの範囲を信じない
        if (start === end) jumped = true;
        log(`写さない：受け口 ${start}-${end}（${lines ? "隣でない行へ飛んだ" : "端へいきなり飛んだ"}）`);
      }
    } else if (result.moved !== undefined) {
      const moved = result.moved;
      drag.last = moved;
      log(`写す：受け口 ${start}-${end}（${sinkLinePlace(sink.value, moved).line}行目 ${sinkLinePlace(sink.value, moved).column}字目） → 原稿 ${result.anchor}-${result.focus}`);
      if (result.anchor === result.focus) moveCaret(result.focus);
      else setRange(result.anchor, result.focus);
    } else {
      drag.last = sinkMovingEnd(drag, start, end, sink.selectionDirection);
      log(`写す：受け口 ${start}-${end} → 原稿 ${result.anchor}-${result.focus}`);
      if (result.anchor === result.focus) moveCaret(result.focus);
      else setRange(result.anchor, result.focus);
    }
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settleDrag, 500);
  };
  const settleDrag = () => {
    if (!drag || state.composing || sink.value !== idle) return;
    drag = undefined;
    resetSink();
    placeSink();
    log("受け口を真ん中へ戻した（原稿のカーソルはそのまま）");
  };
  document.addEventListener("selectionchange", onSinkSelection);
  /** 字を押して焦点を移している最中（焦点の知らせの中では、カーソルを送らない） */
  let focusingFromTap = false;
  sink.addEventListener("focus", () => {
    element.classList.add("has-focus");
    if (!state.composing) resetSink();
    if (!focusingFromTap) revealWhenSafe();
  });
  /**
   * キーボードが出て見える範囲が縮んだら、カーソルを見える所へ送る（iOS では欄がキーボードの下に隠れた）。
   * **変換中なら確定まで待つ**（押してすぐ打ち始めると、キーボードが出きる前に変換が始まる。そこでページを
   * 送ると変換が切れるおそれがある）
   */
  const stopWatching = watchVisibleBand(() => {
    if (document.activeElement !== sink) return;
    placeSink();
    revealWhenSafe();
  });
  sink.addEventListener("blur", () => element.classList.remove("has-focus"));

  /** 押した点から、カーソルを置く位置を読む（字の無い所なら、いちばん近い列のその位置。`tapCaret.ts`） */
  const caretAt = (e: MouseEvent): number | undefined =>
    caretFromPoint(readCharBoxes(view), e.clientX, e.clientY, element.classList.contains("vertical"));
  /**
   * 押した位置は、押し始め（pointerdown）で読んでおく。焦点を移すとキーボードが出始めて欄の位置が変わるので、
   * そのあとで読むと、押した字とずれる（2026-11-07 Mac：「猫」のあたりを押したのに「輩」のうしろに入った）
   */
  let pendingCaret: number | undefined;
  const onPointerDown = (e: PointerEvent) => {
    // "maptouch"：受け口の上の押しも、押した点の原稿の字へ置く（受け口の中の位置は写さない）
    const onSinkTouch = e.target === sink && touchMapped;
    if (onSinkTouch) {
      tapping = true;
      window.clearTimeout(tapEndTimer);
      log("受け口の上を押した");
    }
    // 押した字は、待っている空白を入れる前の描き方で読む（人が見て押したのはその字。引継ぎ書 246章）
    pendingCaret = (e.target === sink && !onSinkTouch) || state.composing ? undefined : caretAt(e);
    // 待っている空白は、押しているあいだは入れない（描き直さない）。押しの途中で画面が変わると、iOS は click を出さず、
    // 原稿のカーソルが動かなかった（2026-12-04 Mac の 0.2.51。縦横とも。引継ぎ書 249章）。離して click が来たら入れる
    if (pendingSpace) {
      window.clearTimeout(pendingSpace.timer);
      pendingSpace.timer = 0;
    }
  };
  /**
   * **click の来なかった押しを終える**。長押しで語を選ぶと、click は飲み込まれる（`rangeGestures.ts`）。印を下ろさないと、
   * 次に本文を押すまで、空白キーの長押しの動きを写さず、受け口の選びだけが端までずれる。ずれたまま打つと、見えない字が
   * 消えて「前へ消す」と読み、選んだ語の隣の字まで消えた（2026-12-12 Mac の 0.9.16。引継ぎ書 312章）。
   * 押しのあいだに端末が動かした受け口の選びも、真ん中へ戻す（変換中は触らない）
   */
  const endTap = () => {
    if (!tapping) return;
    tapping = false;
    if (!state.composing && !composeEnding) resetSink();
    log("押しを終える（click は来なかった）");
  };
  /** 離したのに click が来なかったとき（長押し・指が動いた）は、少し待ってから空白を入れる */
  const onPointerEnd = () => {
    if (tapping) {
      window.clearTimeout(tapEndTimer);
      tapEndTimer = window.setTimeout(endTap, TAP_END_MS);
    }
    if (!pendingSpace || pendingSpace.timer !== 0) return;
    pendingSpace.timer = window.setTimeout(flushSpace, 450);
  };
  /** 待っている空白を打った所へ入れ、押した字（入れる前の描き方で読んだ位置）を、入れたぶんだけ後ろへずらす */
  const flushSpaceBefore = (to: number | undefined): number | undefined => {
    if (!pendingSpace) return to;
    const held = pendingSpace;
    flushSpace();
    return to === undefined ? to : shiftPastHeld(held, to);
  };
  /** 本文を外から差し替えるとき（貼り付け・元に戻す・取り込み）、待っている空白の場所を新しい本文に合わせる */
  const rebasePending = (next: string) => {
    if (pendingSpace) pendingSpace = { ...rebaseHeld(pendingSpace, state.text, next), timer: pendingSpace.timer };
  };
  const onClick = (e: MouseEvent) => {
    if (e.target === sink && !touchMapped) return;
    tapping = false;
    jumped = false;
    window.clearTimeout(tapEndTimer);
    const to = flushSpaceBefore(pendingCaret);
    pendingCaret = undefined;
    if (document.activeElement !== sink) {
      /*
        **まだ焦点が無いとき（キーボードが出ていないとき）は、何よりも先に同期で焦点を移す**。
        先に字を描き直して受け口を動かしてから焦点を移すと、iOS は1回目の押しでキーボードを出さず、
        打った字も入らなかった（2026-11-07 Mac #19 I3。焦点を先にしていた #18 では出ていた）。
        焦点の知らせの中のカーソル送りは止める（まだ前のカーソルの所なので、本文の末へ送ってしまう）
      */
      focusingFromTap = true;
      sink.focus({ preventScroll: true });
      focusingFromTap = false;
      if (!state.composing && to !== undefined) moveCaret(to);
      return;
    }
    /*
      もう焦点があるとき（キーボードが出ているとき）は、焦点を移し直さない。カーソルと受け口を動かすだけ。
      受け口の中身と選択は、同じなら書かない（`resetSink`。書き換えると押してすぐ打った字が変換に入らない。
      2026-11-07 Mac H1）
    */
    if (!state.composing) {
      if (to !== undefined) moveCaret(to);
      resetSink();
    }
  };
  element.addEventListener("pointerdown", onPointerDown);
  // 離すのは文書で受ける：長押しで選ぶと指の下に末のつまみ（欄の外の層）が出て、欄では離したことが届かず、空白が待ったままになった
  document.addEventListener("pointerup", onPointerEnd, true);
  document.addEventListener("pointercancel", onPointerEnd, true);
  element.addEventListener("click", onClick);
  // 知らせの引数を force に渡さない（変換中は動かさない）
  const placeSinkSoft = () => placeSink();
  element.addEventListener("scroll", placeSinkSoft);
  window.addEventListener("resize", placeSinkSoft);
  resetSink();
  render();

  return {
    getText: () => state.text,
    setText(next: string) {
      resetSink();
      rebasePending(next);
      state = initialSinkState(next);
      render();
    },
    getSelection: () => rangeOf(state),
    setSelection(anchor, focus) {
      // 待っている空白は、選ぶ前に打った所へ入れる。選ぶ位置は入れる前の本文で数えてあるので、入れたぶんだけずらす
      if (!pendingSpace) return setRange(anchor, focus);
      const shifted = shiftRangePastHeld(pendingSpace, anchor, focus);
      flushSpace();
      setRange(shifted.anchor, shifted.focus);
    },
    isComposing: () => state.composing,
    settleHeld: flushSpace,
    draftText: () => sinkDisplayState(state).text,
    takeComposition() {
      const done = takeComposition(state);
      if (!done) return;
      state = done.state;
      taken = { ...done.taken, inSink: uncounted().startsWith(done.taken.text) };
      log(`確定「${taken.text}」（合図を待たない）`);
      changed();
    },
    setTextAt(next: string, caret: number) {
      resetSink();
      rebasePending(next);
      state = collapseTo(initialSinkState(next), caret);
      render();
    },
    setOrientation(next) {
      setOrientation(next);
      render();
      placeSink(true);
    },
    setTerms(find) {
      findTerms = find;
      keeper.reset();
      render();
    },
    setShowSink(show: boolean) {
      sink.classList.toggle("show", show);
    },
    focus: () => sink.focus({ preventScroll: true }),
    destroy() {
      flushSpace();
      window.clearTimeout(tapEndTimer);
      element.removeEventListener("click", onClick);
      element.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerEnd, true);
      document.removeEventListener("pointercancel", onPointerEnd, true);
      stopWatching();
      document.removeEventListener("selectionchange", onSinkSelection);
      element.removeEventListener("scroll", placeSinkSoft);
      window.removeEventListener("resize", placeSinkSoft);
      element.classList.remove("sink-pane", "has-focus");
      element.innerHTML = "";
    },
  };
}
