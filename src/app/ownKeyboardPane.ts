import { tcyRuns } from "../shared";
import { beforeCloser, closersFor, insideEmptyPair, stepsOver } from "./bracketPairs";
import { followCaretInside, noteCaretColumn, revealCaret } from "./caretVisible";
import { termsKeeper } from "./composingTerms";
import { collapseTo, editAtCaret, initialPaneState, rangeOf, renderPaneHtml, selectRange, snapOutOfRuns, verticalRuns, type Orientation, type PaneState } from "./editContextModel";
import type { EditContextPane, TermFinder } from "./editContextPane";
import { finishRomaji } from "./kanaKeys";
import { isLineKey, lineKeyMove } from "./caretKeys";
import { caretFromPoint, charFromPoint, readCharBoxes } from "./tapCaret";

/**
 * **自前のキーボードで打つ欄**（設計書 5.8・引継ぎ書 293章）。字・カーソル・変換中の線は、右の線の欄（`editContextPane.ts`）と同じく
 * この画面が描く。違うのは字の来る所だけ：端末の日本語入力を使わず、`ownKeyboard.ts` の鍵盤が {@link OwnKeyboardPane} の口へ入れる。
 *
 * - 欄は書き込めない要素（`contenteditable` でも入力欄でもない）なので、焦点が当たっても端末のキーボードは出ない
 * - 打っている途中のかな（確定前）は本文の中に置いて線を引く。右の線の欄の変換中と同じ見え方で、本文の字としてはもう入っている
 *   （書きかけの控え・自動保存が拾うので、確定前にアプリが落ちても字を失わない）
 * - カーソルを動かす・範囲を選ぶ・欄から離れるときは、途中のかなをその場で確定する
 */
export interface OwnKeyboardPane extends EditContextPane {
  /** 打っている途中のかな（無ければ空）。変換した字を見せていても、打ったかなのほう */
  composition(): string;
  /** 途中の字の前の本文 */
  before(): string;
  /** 途中のかなの代わりに見せる字（ライブ変換・選んでいる候補）。続けて打つと、このうしろに足される。`keep` が偽なら、見せるだけ */
  show(text: string, keep?: boolean): void;
  /** いま見せている字（途中でなければ空） */
  shown(): string;
  /** 途中のかなを替える。途中でなければカーソルの所（選んでいれば範囲を置き換えて）から始める。空にすると途中をやめる */
  compose(text: string): void;
  /** 途中のかなを確定する。`text` を渡せばその字にして（片仮名など） */
  commit(text?: string): void;
  /** 字をそのまま入れる（記号・英字・空白）。途中のかなは先に確定する */
  insert(text: string): void;
  /** 途中でないときの1字消し・改行・カーソルの移動 */
  backspace(): void;
  newline(): void;
  move(step: -1 | 1): void;
  /** 欄の大きさが変わったあと、カーソルの行を見える所へ送る */
  reveal(): void;
  /** カーソルの前の `length` 字を消す */
  erase(length: number): void;
  /** [from, to) を替える。カーソルは、同じ字の所に残す */
  replace(from: number, to: number, text: string): void;
  /** 直している文節に印を付ける（本文の位置）。無ければ外す */
  mark(range: { start: number; end: number } | undefined): void;
  /** 字を軽く押したとき。途中の字を押したときは、真を返せばカーソルを動かさず、確定もしない */
  onTap(listener: (at: number) => boolean): void;
  /** 途中のかなが変わった・欄に焦点が来たときに呼ぶ所 */
  onState(listener: () => void): void;
}

/** 軽く押したとみなす長さと、指のぶれ */
const TAP_MS = 350;
const TAP_MOVE = 10;

export function mountOwnKeyboardPane(element: HTMLElement, text: string, orientation: Orientation, onChange: (text: string) => void): OwnKeyboardPane {
  let state: PaneState = initialPaneState(text);
  /** 途中のかなの始まり。終わりはいつもカーソル（`state.selection`） */
  let start: number | undefined;
  /** 打ったかな（ローマ字の打ちかけも）。欄に見せている字とは、変換していれば違う */
  let kana = "";
  /** この途中のかなで見せた変換（読み → 字）。続けて打つ・消すあいだ、頭の合う分をそのまま使い、かなへ戻ってちらつかないようにする */
  const converted = new Map<string, string>();
  const withConverted = (reading: string): string => {
    for (let n = reading.length; n > 0; n -= 1) {
      const head = converted.get(reading.slice(0, n));
      if (head !== undefined) return head + reading.slice(n);
    }
    return reading;
  };
  let marked: { start: number; end: number } | undefined;
  let tap: ((at: number) => boolean) | undefined;
  let press: { at: number; x: number; y: number; time: number } | undefined;
  let findTerms: TermFinder = () => [];
  const keeper = termsKeeper(() => (body) => findTerms(body));
  const listeners: (() => void)[] = [];
  const tell = () => listeners.forEach((listener) => listener());
  const tcyOf = (body: string) => (element.classList.contains("vertical") ? tcyRuns(body) : []);

  element.tabIndex = 0;
  element.setAttribute("role", "textbox");
  element.setAttribute("aria-multiline", "true");
  element.classList.add("ec-pane");
  element.dataset.keyboard = "own";

  const setOrientation = (next: Orientation) => {
    element.classList.toggle("vertical", next === "vertical");
    element.classList.toggle("horizontal", next === "horizontal");
  };
  setOrientation(orientation);

  const paintMark = () => {
    for (const span of element.querySelectorAll<HTMLElement>("[data-i]")) {
      const i = Number(span.dataset.i);
      span.classList.toggle("clause", marked !== undefined && i >= marked.start && i < marked.end);
    }
  };
  const render = () => {
    const composing = start !== undefined;
    state = { ...state, composing, formats: composing ? [{ start: start!, end: state.selection, style: "solid", thickness: "thin" }] : [] };
    element.innerHTML = renderPaneHtml(state, keeper.terms(state.text, composing), element.classList.contains("vertical") ? verticalRuns(state.text) : []);
    if (marked) paintMark();
    if (document.activeElement === element) revealCaret(element.querySelector(".caret"), element);
  };
  /** [from, to) を替えてカーソルをそのうしろへ */
  const splice = (from: number, to: number, inserted: string) => {
    const next = state.text.slice(0, from) + inserted + state.text.slice(to);
    const changed = next !== state.text;
    state = collapseTo({ ...state, text: next }, from + inserted.length);
    return changed;
  };
  const settle = (changed: boolean) => {
    render();
    followCaretInside(element);
    if (changed) onChange(state.text);
    tell();
  };
  const compose = (next: string) => {
    if (start === undefined) {
      if (next === "") return;
      converted.clear();
    }
    kana = next;
    const range = start === undefined ? rangeOf(state) : { start, end: state.selection };
    start = range.start;
    const changed = splice(range.start, range.end, withConverted(next));
    if (next === "") start = undefined;
    settle(changed);
  };
  const show = (text: string, keep = true) => {
    if (start === undefined) return;
    if (keep) converted.set(kana, text);
    else converted.clear();
    if (state.text.slice(start, state.selection) === text) return;
    settle(splice(start, state.selection, text));
  };
  /** 入れた字 [from, カーソル) のうしろに、要る閉じ括弧を足す（カーソルは間に残す） */
  const closeBrackets = (from: number): boolean => {
    const at = state.selection;
    const closers = closersFor(state.text, from, at);
    if (closers === "") return false;
    splice(at, at, closers);
    state = collapseTo(state, at);
    return true;
  };
  const commit = (as?: string) => {
    if (start === undefined) return;
    const from = start;
    start = undefined;
    // 末に残ったローマ字の n は「ん」にして確定する
    const changed = splice(from, state.selection, as ?? finishRomaji(state.text.slice(from, state.selection)));
    settle(closeBrackets(from) || changed);
  };
  const edit = (kind: "newline" | "backspace") => {
    const { start: from, end } = rangeOf(state);
    if (from === end && kind === "backspace" && insideEmptyPair(state.text, from)) return settle(splice(from - 1, from + 1, ""));
    if (from === end && kind === "newline" && beforeCloser(state.text, from)) state = collapseTo(state, from + 1);
    const done = editAtCaret(state, kind);
    if (!done) return;
    state = done.state;
    settle(true);
  };
  const moveCaret = (to: number, byTap = false) => {
    commit();
    state = collapseTo(state, snapOutOfRuns(tcyOf(state.text), to, to - state.selection));
    render();
    if (byTap) noteCaretColumn(element);
    else followCaretInside(element);
    tell();
  };
  /** 1字ぶん動く（𠮷 のような2つで1字の所の中では止まらない） */
  const step = (by: -1 | 1) => {
    const { start: from, end } = rangeOf(state);
    if (from !== end) return moveCaret(by < 0 ? from : end);
    const at = state.selection;
    const pair = by < 0 ? /[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(state.text.slice(0, at)) : /^[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(state.text.slice(at));
    moveCaret(at + by * (pair ? 2 : 1));
  };

  const onPointerDown = (e: PointerEvent) => {
    element.focus({ preventScroll: true });
    const boxes = readCharBoxes(element);
    const hit = charFromPoint(boxes, e.clientX, e.clientY);
    press = undefined;
    if (hit !== undefined) {
      if (start !== undefined && hit >= start && hit < state.selection && tap?.(hit)) return;
      press = { at: hit, x: e.clientX, y: e.clientY, time: e.timeStamp };
    }
    const to = caretFromPoint(boxes, e.clientX, e.clientY, element.classList.contains("vertical"));
    if (to !== undefined) moveCaret(to, true);
    else tell();
  };
  /** 送る指・長押しの指でなく、軽く押して離したときだけ知らせる */
  const onPointerUp = (e: PointerEvent) => {
    const from = press;
    press = undefined;
    if (!from || start !== undefined || e.timeStamp - from.time > TAP_MS || Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_MOVE) return;
    const range = rangeOf(state);
    if (range.start === range.end) tap?.(from.at);
  };
  /** 列をまたぐ矢印を続けて押すあいだ保つ高さ（`caretKeys.ts`）。カーソルがその位置に居るときだけ使う */
  let goal: { at: number; value: number } | undefined;
  /** つないだキーボード（iPad の外付けなど）。かなは打てないので、移動と削除・改行だけを受ける */
  const onKeyDown = (e: KeyboardEvent) => {
    const vertical = element.classList.contains("vertical");
    if (isLineKey(e, vertical)) {
      const page = vertical ? element.clientWidth : element.clientHeight;
      const move = lineKeyMove(e, { boxes: readCharBoxes(element), at: state.selection, length: state.text.length, vertical, page, ...(goal?.at === state.selection ? { goal: goal.value } : {}) });
      if (!move) return;
      moveCaret(move.to);
      goal = move.goal === undefined ? undefined : { at: state.selection, value: move.goal };
      e.preventDefault();
      return;
    }
    if (e.key === "Backspace") {
      if (start !== undefined) compose([...kana].slice(0, -1).join(""));
      else edit("backspace");
    } else if (e.key === "Enter") {
      if (start !== undefined) commit();
      else edit("newline");
    } else if (e.key === (vertical ? "ArrowUp" : "ArrowLeft")) step(-1);
    else if (e.key === (vertical ? "ArrowDown" : "ArrowRight")) step(1);
    else return;
    e.preventDefault();
  };
  const onBlur = () => commit();
  const reveal = () => {
    if (document.activeElement === element) revealCaret(element.querySelector(".caret"), element);
  };
  const onFocus = () => {
    reveal();
    tell();
  };
  element.addEventListener("pointerdown", onPointerDown);
  element.addEventListener("pointerup", onPointerUp);
  element.addEventListener("keydown", onKeyDown);
  element.addEventListener("blur", onBlur);
  element.addEventListener("focus", onFocus);
  render();

  /** 本文を外から替える（道具帯・取り消し・同期）。途中のかなは、替わった本文の中の字としてそのまま残る */
  const replaceAll = (next: string, caret: number) => {
    start = undefined;
    state = collapseTo(initialPaneState(next), caret);
    render();
    tell();
  };

  return {
    getText: () => state.text,
    setText: (next) => replaceAll(next, next.length),
    getSelection: () => rangeOf(state),
    setSelection(anchor, focus) {
      commit();
      const runs = tcyOf(state.text);
      state = selectRange(state, snapOutOfRuns(runs, anchor, 0), snapOutOfRuns(runs, focus, focus - state.selection));
      render();
      tell();
    },
    isComposing: () => start !== undefined,
    setTextAt: (next, caret) => replaceAll(next, Math.max(0, Math.min(caret, next.length))),
    setOrientation(next) {
      setOrientation(next);
      render();
    },
    setTerms(find) {
      findTerms = find;
      keeper.reset();
      render();
    },
    focus: () => element.focus({ preventScroll: true }),
    composition: () => (start === undefined ? "" : kana),
    before: () => state.text.slice(0, start ?? rangeOf(state).start),
    show,
    shown: () => (start === undefined ? "" : state.text.slice(start, state.selection)),
    compose,
    commit,
    insert(inserted) {
      commit();
      const { start: from, end } = rangeOf(state);
      if (from === end && stepsOver(state.text, from, inserted)) return moveCaret(from + 1);
      const changed = splice(from, end, inserted);
      settle(closeBrackets(from) || changed);
    },
    backspace: () => edit("backspace"),
    newline: () => edit("newline"),
    move: step,
    erase(length) {
      commit();
      const at = state.selection;
      settle(splice(Math.max(0, at - length), at, ""));
    },
    replace(from, to, text) {
      const caret = state.selection;
      const changed = splice(from, to, text);
      state = collapseTo(state, caret <= from ? caret : caret >= to ? caret + text.length - (to - from) : from + text.length);
      settle(changed);
    },
    mark(range) {
      if (!marked && !range) return;
      marked = range;
      paintMark();
    },
    onTap: (listener) => void (tap = listener),
    reveal,
    onState: (listener) => void listeners.push(listener),
    destroy() {
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("pointerup", onPointerUp);
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("blur", onBlur);
      element.removeEventListener("focus", onFocus);
      listeners.length = 0;
      element.innerHTML = "";
    },
  };
}
