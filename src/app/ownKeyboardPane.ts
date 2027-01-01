import { tcyRuns } from "../shared";
import { revealCaret } from "./caretVisible";
import { termsKeeper } from "./composingTerms";
import { collapseTo, editAtCaret, initialPaneState, rangeOf, renderPaneHtml, selectRange, snapOutOfRuns, verticalRuns, type Orientation, type PaneState } from "./editContextModel";
import type { EditContextPane, TermFinder } from "./editContextPane";
import { finishRomaji } from "./kanaKeys";
import { isLineKey, lineKeyMove } from "./caretKeys";
import { caretFromPoint, readCharBoxes } from "./tapCaret";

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
  /** 打っている途中のかな（無ければ空） */
  composition(): string;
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
  /** 途中のかなが変わった・欄に焦点が来たときに呼ぶ所 */
  onState(listener: () => void): void;
}

export function mountOwnKeyboardPane(element: HTMLElement, text: string, orientation: Orientation, onChange: (text: string) => void): OwnKeyboardPane {
  let state: PaneState = initialPaneState(text);
  /** 途中のかなの始まり。終わりはいつもカーソル（`state.selection`） */
  let start: number | undefined;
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

  const render = () => {
    const composing = start !== undefined;
    state = { ...state, composing, formats: composing ? [{ start: start!, end: state.selection, style: "solid", thickness: "thin" }] : [] };
    element.innerHTML = renderPaneHtml(state, keeper.terms(state.text, composing), element.classList.contains("vertical") ? verticalRuns(state.text) : []);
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
    if (changed) onChange(state.text);
    tell();
  };
  const compose = (kana: string) => {
    if (start === undefined) {
      if (kana === "") return;
      const range = rangeOf(state);
      start = range.start;
      const changed = splice(range.start, range.end, kana);
      return settle(changed);
    }
    const from = start;
    const changed = splice(from, state.selection, kana);
    if (kana === "") start = undefined;
    settle(changed);
  };
  const commit = (as?: string) => {
    if (start === undefined) return;
    const from = start;
    start = undefined;
    // 末に残ったローマ字の n は「ん」にして確定する
    const changed = splice(from, state.selection, as ?? finishRomaji(state.text.slice(from, state.selection)));
    settle(changed);
  };
  const edit = (kind: "newline" | "backspace") => {
    const done = editAtCaret(state, kind);
    if (!done) return;
    state = done.state;
    settle(true);
  };
  const moveCaret = (to: number) => {
    commit();
    state = collapseTo(state, snapOutOfRuns(tcyOf(state.text), to, to - state.selection));
    render();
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
    const to = caretFromPoint(readCharBoxes(element), e.clientX, e.clientY, element.classList.contains("vertical"));
    if (to !== undefined) moveCaret(to);
    else tell();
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
      if (start !== undefined) compose([...state.text.slice(start, state.selection)].slice(0, -1).join(""));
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
    composition: () => (start === undefined ? "" : state.text.slice(start, state.selection)),
    compose,
    commit,
    insert(inserted) {
      commit();
      const { start: from, end } = rangeOf(state);
      settle(splice(from, end, inserted));
    },
    backspace: () => edit("backspace"),
    newline: () => edit("newline"),
    move: step,
    reveal,
    onState: (listener) => void listeners.push(listener),
    destroy() {
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("blur", onBlur);
      element.removeEventListener("focus", onFocus);
      listeners.length = 0;
      element.innerHTML = "";
    },
  };
}
