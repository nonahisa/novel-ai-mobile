import { followCaretInside, noteCaretColumn, revealCaret, watchVisibleBand } from "./caretVisible";
import { termsKeeper } from "./composingTerms";
import { tcyRuns } from "../shared";
import { isLineKey, lineKeyMove } from "./caretKeys";
import { caretFromPoint, readCharBoxes } from "./tapCaret";
import type { TermSpan } from "./termHighlight";
import {
  applyTextUpdate,
  collapseTo,
  editAtCaret,
  rangeOf,
  selectRange,
  snapOutOfRuns,
  verticalRuns,
  initialPaneState,
  renderPaneHtml,
  type CompositionFormat,
  type Orientation,
  type PaneState,
} from "./editContextModel";

/**
 * B（右傍線）の入力欄。EditContext で IME を受け、字と変換中の線をページが描く。
 * 中身の決まりは `editContextModel.ts`。前の試作（`確認用コピー/縦書きの変換中の線の試作.html` の B）を移した。
 *
 * スマホのソフトキーボードは、削除や改行を `textupdate` で送ってくることも、`keydown` で送ってくることもある
 * （見立て）。両方を受ける。字を押したら、その前後の近いほうへカーソルを置く。
 */

/* EditContext の型（TypeScript の DOM の型に無い版のため、使う所だけ） */
interface EditContextLike extends EventTarget {
  updateText(start: number, end: number, text: string): void;
  updateSelection(start: number, end: number): void;
  updateControlBounds(rect: DOMRect): void;
  updateSelectionBounds(rect: DOMRect): void;
  updateCharacterBounds(start: number, rects: DOMRect[]): void;
}
interface TextUpdateEventLike extends Event {
  updateRangeStart: number;
  updateRangeEnd: number;
  text: string;
  selectionStart: number;
}
interface TextFormatLike {
  rangeStart: number;
  rangeEnd: number;
  underlineStyle: string;
  underlineThickness: string;
}
type EditContextCtor = new (init: { text: string; selectionStart: number; selectionEnd: number }) => EditContextLike;

/** 本文から用語の位置を探す関数（`termHighlight.ts` の `findTermSpans` を索引に結んだもの） */
export type TermFinder = (text: string) => TermSpan[];

export interface EditContextPane {
  getText(): string;
  setText(text: string): void;
  /** 選んでいる範囲（前から後ろへ）。範囲が無ければ始まりと終わりはカーソルの位置（原稿エディターの道具帯で使う） */
  getSelection(): { start: number; end: number };
  /** 範囲を選ぶ（`anchor` は動かない側の端、`focus` は動く側の端。同じならカーソル） */
  setSelection(anchor: number, focus: number): void;
  /** 変換中か（変換中は範囲の長押し・つまみを止める） */
  isComposing(): boolean;
  /** 少し待ってから入れる字があれば、いま入れる（受け口の空白1字。`imeSinkPane.ts`） */
  settleHeld?(): void;
  /** 変換中の字も挟んだ本文（裏に回ったときの控え） */
  draftText?(): string;
  /** 変換中の字を、確定の合図を待たずに本文へ移す（話を離れるとき） */
  takeComposition?(): void;
  /** 本文を替え、カーソルを `caret` に置く（道具帯・取り消し） */
  setTextAt(text: string, caret: number): void;
  setOrientation(orientation: Orientation): void;
  /** 用語の探し方を替える（語を打ち直したとき）。描き直す */
  setTerms(find: TermFinder): void;
  focus(): void;
  destroy(): void;
}

/** 入力欄を作る。`onChange` は本文が変わるたびに呼ぶ */
export function mountEditContextPane(
  element: HTMLElement,
  text: string,
  orientation: Orientation,
  onChange: (text: string) => void,
  log: (line: string) => void = () => undefined
): EditContextPane {
  const Ctor = (window as unknown as { EditContext: EditContextCtor }).EditContext;
  let state: PaneState = initialPaneState(text);
  let findTerms: TermFinder = () => [];
  /** 用語を本文の全部から探した回数（試しと e2e で見る） */
  const countScan: TermFinder = (text) => {
    element.dataset.termScans = String(Number(element.dataset.termScans ?? 0) + 1);
    return findTerms(text);
  };
  const keeper = termsKeeper(() => countScan);
  /** 縦中横にする字の並び（縦書きのときだけ。本体の `tcyRuns`。引継ぎ書 237章） */
  const tcyOf = (text: string) => (element.classList.contains("vertical") ? tcyRuns(text) : []);
  const ec = new Ctor({ text, selectionStart: state.selection, selectionEnd: state.selection });
  /** 選んでいる範囲を EditContext へ伝える（IME は範囲と置き換えて打つ） */
  const tellSelection = () => {
    const { start, end } = rangeOf(state);
    ec.updateSelection(start, end);
  };
  (element as unknown as { editContext: EditContextLike | null }).editContext = ec;
  element.tabIndex = 0;
  element.setAttribute("role", "textbox");
  element.setAttribute("aria-multiline", "true");
  element.classList.add("ec-pane");

  const setOrientation = (next: Orientation) => {
    element.classList.toggle("vertical", next === "vertical");
    element.classList.toggle("horizontal", next === "horizontal");
  };
  setOrientation(orientation);

  const reportBounds = () => {
    ec.updateControlBounds(element.getBoundingClientRect());
    const caret = element.querySelector(".caret");
    if (caret) ec.updateSelectionBounds(caret.getBoundingClientRect());
  };
  const render = () => {
    // 変換中の字も含めた今の本文で探す（確定する前から色が付く。位置がずれない）
    // 変換中は用語を探し直さず、前に探した位置をずらすだけ（`composingTerms.ts`）
    element.innerHTML = renderPaneHtml(state, keeper.terms(state.text, state.composing), element.classList.contains("vertical") ? verticalRuns(state.text) : []);
    reportBounds();
    // 変換中はページを送らない（見えない受け口と同じ。確定の描き直しで送る）
    if (document.activeElement === element && !state.composing) revealCaret(element.querySelector(".caret"), element);
  };
  // キーボードが出て見える範囲が縮んだら、カーソルを見える所へ送る
  const stopWatching = watchVisibleBand(() => {
    if (document.activeElement === element) {
      reportBounds();
      if (!state.composing) revealCaret(element.querySelector(".caret"), element);
    }
  });
  const changed = () => {
    render();
    // 変換中も、次の列へ出た字は確定を待たずに見せる（待つと、確定でまとめて動く。T0094）
    followCaretInside(element);
    onChange(state.text);
  };

  ec.addEventListener("textupdate", (event) => {
    const e = event as TextUpdateEventLike;
    state = applyTextUpdate(state, { start: e.updateRangeStart, end: e.updateRangeEnd, text: e.text, selection: e.selectionStart });
    changed();
  });
  ec.addEventListener("compositionstart", () => {
    state = { ...state, composing: true };
    log("B 変換の始まり");
  });
  ec.addEventListener("compositionend", () => {
    state = { ...state, composing: false, formats: [] };
    log("B 確定");
    render();
    followCaretInside(element);
  });
  ec.addEventListener("textformatupdate", (event) => {
    const formats = (event as unknown as { getTextFormats(): TextFormatLike[] }).getTextFormats();
    state = {
      ...state,
      formats: formats.map(
        (f): CompositionFormat => ({ start: f.rangeStart, end: f.rangeEnd, style: f.underlineStyle, thickness: f.underlineThickness })
      ),
    };
    log("B 線の形 " + state.formats.map((f) => `[${f.start}-${f.end} ${f.style}/${f.thickness}]`).join(" "));
    render();
  });
  // 候補の窓を変換中の字の横に出すため、字の場所を IME へ返す
  ec.addEventListener("characterboundsupdate", (event) => {
    const e = event as unknown as { rangeStart: number; rangeEnd: number };
    const rects: DOMRect[] = [];
    for (let i = e.rangeStart; i < e.rangeEnd; i++) {
      const span = element.querySelector(`[data-i="${i}"]`);
      // まとめて描いた字（縦中横・続くダッシュ）の2字目からは、その箱の位置を返す
      rects.push(span?.getBoundingClientRect() ?? rects.at(-1) ?? new DOMRect());
    }
    ec.updateCharacterBounds(e.rangeStart, rects);
  });

  /** EditContext は改行・削除をしないので、ページが受け持ち、EditContext へも伝える */
  const edit = (kind: "newline" | "backspace" | "delete") => {
    const done = editAtCaret(state, kind);
    if (!done) return;
    state = done.state;
    ec.updateText(done.start, done.end, done.inserted);
    tellSelection();
    changed();
  };
  const moveCaret = (to: number, byTap = false) => {
    state = collapseTo(state, snapOutOfRuns(tcyOf(state.text), to, to - state.selection));
    tellSelection();
    render();
    if (byTap) noteCaretColumn(element);
    else followCaretInside(element);
  };
  /** 範囲を選ぶ。縦中横の字の中では止まらない */
  const setRange = (anchor: number, focus: number) => {
    const runs = tcyOf(state.text);
    state = selectRange(state, snapOutOfRuns(runs, anchor, 0), snapOutOfRuns(runs, focus, focus - state.selection));
    tellSelection();
    render();
  };
  /** 列をまたぐ矢印を続けて押すあいだ保つ高さ（`caretKeys.ts`）。カーソルがその位置に居るときだけ使う */
  let goal: { at: number; value: number } | undefined;
  const onKeyDown = (e: KeyboardEvent) => {
    // 変換中のキーは IME のもの。EditContext の欄では、変換中でも `isComposing` が false のことがあるので、自前の印も見る（引継ぎ書 394章）
    if (state.composing || e.isComposing || e.keyCode === 229) return;
    const vertical = element.classList.contains("vertical");
    if (isLineKey(e, vertical)) {
      const page = vertical ? element.clientWidth : element.clientHeight;
      const move = lineKeyMove(e, { boxes: readCharBoxes(element), at: state.selection, length: state.text.length, vertical, page, ...(goal?.at === state.selection ? { goal: goal.value } : {}) });
      if (!move) return;
      if (e.shiftKey) setRange(state.anchor, move.to);
      else moveCaret(move.to);
      goal = move.goal === undefined ? undefined : { at: state.selection, value: move.goal };
      e.preventDefault();
      return;
    }
    if (e.key === "Backspace") edit("backspace");
    else if (e.key === "Delete") edit("delete");
    else if (e.key === "Enter") edit("newline");
    else if (e.key === (vertical ? "ArrowUp" : "ArrowLeft") || e.key === (vertical ? "ArrowDown" : "ArrowRight")) {
      const step = e.key === (vertical ? "ArrowUp" : "ArrowLeft") ? -1 : 1;
      // Shift を押しながらなら範囲をのばす。押さずに範囲があれば、範囲のその側の端へ
      if (e.shiftKey) setRange(state.anchor, state.selection + step);
      else if (state.anchor !== state.selection) moveCaret(step < 0 ? rangeOf(state).start : rangeOf(state).end);
      else moveCaret(state.selection + step);
    } else return;
    e.preventDefault();
  };
  const onPointerDown = (e: PointerEvent) => {
    // 字の無い所（列の下の端の先など）を押しても、いちばん近い列のその位置へ置く（`tapCaret.ts`）
    const to = caretFromPoint(readCharBoxes(element), e.clientX, e.clientY, element.classList.contains("vertical"));
    if (to !== undefined) moveCaret(to, true);
  };
  element.addEventListener("keydown", onKeyDown);
  element.addEventListener("pointerdown", onPointerDown);
  element.addEventListener("scroll", reportBounds);
  window.addEventListener("resize", reportBounds);
  render();

  return {
    getText: () => state.text,
    setText(next: string) {
      ec.updateText(0, state.text.length, next);
      state = initialPaneState(next);
      tellSelection();
      render();
    },
    getSelection: () => rangeOf(state),
    setSelection: (anchor, focus) => setRange(anchor, focus),
    isComposing: () => state.composing,
    setTextAt(next: string, caret: number) {
      ec.updateText(0, state.text.length, next);
      const at = Math.max(0, Math.min(caret, next.length));
      state = collapseTo(initialPaneState(next), at);
      tellSelection();
      render();
    },
    setOrientation(next) {
      setOrientation(next);
      render();
    },
    setTerms(find) {
      findTerms = find;
      keeper.reset();
      render();
    },
    // 送らずに当てる：ふつうに当てると、Chromium は欄を文の頭まで送る（離れた所を長押しすると、話の頭へ飛んだ。T0001）
    focus: () => element.focus({ preventScroll: true }),
    destroy() {
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("scroll", reportBounds);
      window.removeEventListener("resize", reportBounds);
      stopWatching();
      (element as unknown as { editContext: EditContextLike | null }).editContext = null;
      element.innerHTML = "";
    },
  };
}
