import { fitPane, revealCaret, watchVisibleBand } from "./caretVisible";
import { editStaysNearSelection } from "./composedText";
import type { TermFinder } from "./editContextPane";
import type { TextEdit } from "./manuscriptTools";
import { type NoteLineShape, noteRules, noteShapes, settleCaret } from "./noteShape";
import { emptyPairAt } from "./noteTools";
import { setPaneMeasure } from "./orientKeep";
import { createPaneHighlights } from "./paneHighlights";
import { nextWord } from "./undoHistory";
import { memoLineMask, type MemoMarkers } from "../shared";

/**
 * **note の記事を、見出しや太字の見た目のまま書く欄**（受付 T0104・D0322・D0326。記録 425章）。
 * 原稿エディターの欄の形（`episodeScreen.ts` の `WritingPane`）に合わせる。小説の見たまま（`composedPane.ts`）とは別の面
 *
 * 原稿を守る線：
 * - 本文の字は、記号も含めて全部 DOM にある。行は1つの要素で、見た目は class だけで付ける。隠す記号は、幅0のフォントで描く
 *   （`display: none` は、Android の ⌫ や変換の取り消しで記号ごと消えた。`docs/noteの記事の調べ.md` 6章）
 * - 組み直すたびに DOM から読み戻し、本文と1字でも違えば、飾らずに記号のまま出す
 * - 変換中は触らない。確定のあとに、字から組み直す
 * - 打った字が思わぬ所まで変えたら、打つ前に戻し、記号のまま出す（`editStaysNearSelection`）
 * - 取り消しの手は原稿エディターの側だけが持つ
 */
export interface NotePaneDeps {
  /** `word`：変換のあいだの変わり目なら、その変換の番号（`undoHistory.ts` の `nextWord`） */
  onChange(text: string, kind: "type" | "other", word?: number): void;
  onHistoryKey(which: "undo" | "redo"): void;
  /** 守りで止めたときなどの1行 */
  onNotice(message: string): void;
  mode: string;
  /** 作品のメモの印（メモの行は飾らない）。読めなければ既定の組 */
  markers?: MemoMarkers;
  /** 変換中に道具を押したあと、欄へ焦点を戻さない（iOS は戻すと、次に打った字が入らなかった。記録 387章） */
  keepBlurred?: boolean;
}

type Sel = { start: number; end: number };

/** 変換を終わらせたあと、同じ字がもう1度届いたら捨てる時間 */
const LATE_MS = 1500;

/** `next` が、`text` のどこかに `data` がもう1度だけ入った形か（変換の字が2重に届いた） */
export function isDoubled(text: string, next: string, data: string): boolean {
  if (data === "" || next.length !== text.length + data.length) return false;
  let same = 0;
  while (same < text.length && text[same] === next[same]) same++;
  for (let at = Math.max(0, same - data.length); at <= same; at++) if (text.slice(0, at) + data + text.slice(at) === next) return true;
  return false;
}

/** 要素の中の本文の字。行の要素のあいだは改行。空の行の支えの `<br>` は数えない */
export function readNoteDom(root: Node): string {
  let out = "";
  let started = false;
  const walk = (parent: Node) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === 3) {
        out += child.nodeValue ?? "";
        started = true;
      } else if (child.nodeName === "BR") {
        // 行の終わりの <br> は、空の行を保つための支え
        if (child.nextSibling) out += "\n";
        started = true;
      } else if (child.nodeName === "DIV" || child.nodeName === "P") {
        if (started) out += "\n";
        started = true;
        walk(child);
      } else walk(child);
    }
  };
  walk(root);
  return out;
}

export function mountNotePane(host: HTMLElement, deps: NotePaneDeps) {
  const element = document.createElement("div");
  element.className = "ms-editor ms-note horizontal";
  element.id = "msEditor";
  element.lang = "ja";
  element.contentEditable = "true";
  element.spellcheck = false;
  for (const [name, value] of Object.entries({ role: "textbox", "aria-multiline": "true", "aria-label": "原稿", autocapitalize: "off", autocorrect: "off" })) element.setAttribute(name, value);
  host.appendChild(element);

  const noteMemo = (rows: readonly string[]): boolean[] => memoLineMask(rows, deps.markers);
  let current = "";
  let lines: string[] = [""];
  let starts: number[] = [0];
  let shapes: NoteLineShape[] = [];
  /** 記号のまま出しているか（読み戻しが合わなかった・守りで止めた）。本文を入れ直したら、また飾る */
  let plain = false;
  let composing = false;
  /** いまの（確定の字を読み終えるまでは、いま済んだ）変換の番号 */
  let word: number | undefined;
  /** 変換中の字 */
  let marked = "";
  /** 変換中に道具を押した（iOS）：押した時点の本文・変換中の字・カーソル */
  let pressed: { text: string; data: string; caret: number } | undefined;
  /** 道具のために変換を終わらせ、欄を外しているあいだ：終わらせた字（遅れてもう1度届いたら入れない） */
  let sealed = "";
  /** その守りの終わり（1度捨てたら・この時刻を過ぎたら、同じ字でも打った字として受ける） */
  let sealedUntil = 0;
  let lastSel: Sel = { start: 0, end: 0 };
  /** 打つ前の本文と選び */
  let base: { text: string; sel: Sel } | undefined;
  /** 中身の無い太字・取り消し線の真ん中（何も選ばずにボタンを押したあと）。打てば消え、よそへ動けば記号ごと片づける */
  let emptyPair: number | undefined;
  /** ボタンで太字・取り消し線から抜けた所。Chromium は次の字を記号の手前（太字の中）へ入れるので、読み戻すときに外へ移す */
  let left: { text: string; from: number; to: number } | undefined;

  /* ── 本文 → DOM ── */
  const shapeOf = (text: string) => {
    if (emptyPair !== undefined && !emptyPairAt(text, emptyPair)) emptyPair = undefined;
    lines = text.split("\n");
    let at = 0;
    starts = lines.map((line) => {
      const start = at;
      at += line.length + 1;
      return start;
    });
    shapes = plain ? lines.map((line) => ({ cls: "nl", num: "", depth: 0, runs: line ? [{ cls: "", text: line }] : [] })) : noteShapes(lines, deps.mode, deps.markers, emptyPair === undefined ? undefined : { line: lineAt(emptyPair), at: emptyPair - starts[lineAt(emptyPair)]! });
  };
  /** いまの DOM の行が、組みたい形と同じか（同じなら触らない。打っている行の字の節を作り直さない） */
  const sameRuns = (el: Element, shape: NoteLineShape): boolean => {
    const nodes = Array.from(el.childNodes);
    if (shape.runs.length === 0) return nodes.length === 1 && nodes[0]!.nodeName === "BR";
    const seen: { cls: string; text: string }[] = [];
    for (const node of nodes) {
      const isText = node.nodeType === 3;
      if (!isText && !(node instanceof HTMLSpanElement && Array.from(node.childNodes).every((n) => n.nodeType === 3))) return false;
      const cls = isText ? "" : (node as HTMLElement).className;
      // ブラウザが付けた見た目（太字の形など）は持ち込まない
      if (!isText && (node as HTMLElement).attributes.length > 1) return false;
      const text = node.textContent ?? "";
      const last = seen[seen.length - 1];
      if (isText && text === "") continue;
      if (isText && last && last.cls === "") last.text += text;
      else seen.push({ cls, text });
    }
    return seen.length === shape.runs.length && seen.every((run, n) => run.cls === shape.runs[n]!.cls && run.text === shape.runs[n]!.text);
  };
  const fill = (el: HTMLElement, shape: NoteLineShape) => {
    el.replaceChildren(
      ...(shape.runs.length === 0
        ? [document.createElement("br")]
        : shape.runs.map((run) => {
            if (run.cls === "") return document.createTextNode(run.text);
            const span = document.createElement("span");
            span.className = run.cls;
            span.textContent = run.text;
            return span;
          }))
    );
  };
  /** 行の要素を本文に合わせる。字の節を作り直したら真 */
  const paint = (): boolean => {
    let touched = false;
    const isLine = (node: Node | undefined): node is HTMLElement => node instanceof HTMLDivElement;
    for (const node of Array.from(element.childNodes)) if (!isLine(node)) (node.remove(), (touched = true));
    const old = Array.from(element.children) as HTMLElement[];
    // 前と後ろから同じ行をそのまま使い、変わった所だけ作る（長い記事で、行を足すたびに後ろを全部作り直さない）
    let head = 0;
    while (head < old.length && head < shapes.length && sameRuns(old[head]!, shapes[head]!)) head++;
    let tail = 0;
    while (tail < old.length - head && tail < shapes.length - head && sameRuns(old[old.length - 1 - tail]!, shapes[shapes.length - 1 - tail]!)) tail++;
    const keep = Math.min(old.length, shapes.length) - head - tail;
    for (let n = head; n < head + keep; n++) {
      if (sameRuns(old[n]!, shapes[n]!)) continue;
      fill(old[n]!, shapes[n]!);
      touched = true;
    }
    for (let n = head + keep; n < old.length - tail; n++) (old[n]!.remove(), (touched = true));
    const after = old[old.length - tail] ?? null;
    for (let n = head + keep; n < shapes.length - tail; n++) {
      const el = document.createElement("div");
      fill(el, shapes[n]!);
      element.insertBefore(el, tail > 0 ? after : null);
      touched = true;
    }
    Array.from(element.children).forEach((el, n) => {
      const shape = shapes[n]!;
      if (el.className !== shape.cls) el.className = shape.cls;
      if ((el.getAttribute("data-num") ?? "") !== shape.num) shape.num ? el.setAttribute("data-num", shape.num) : el.removeAttribute("data-num");
      const depth = shape.depth ? `--depth: ${shape.depth}` : "";
      if ((el.getAttribute("style") ?? "") !== depth) depth ? el.setAttribute("style", depth) : el.removeAttribute("style");
    });
    return touched;
  };
  /** 本文を入れて組む。読み戻して1字でも違えば、飾らずに出す */
  const render = (text: string): boolean => {
    current = text;
    shapeOf(text);
    const touched = paint();
    if (readNoteDom(element) === text) return touched;
    plain = true;
    shapeOf(text);
    element.replaceChildren();
    paint();
    return true;
  };

  /* ── 位置 ── */
  const lineAt = (offset: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  /** 本文の位置の DOM の所。境目では、隠す記号の節でなく、見える字の節を選ぶ */
  const domPoint = (offset: number): { node: Node; index: number } => {
    const at = Math.min(Math.max(offset, 0), current.length);
    const n = lineAt(at);
    const el = element.children[n];
    if (!el) return { node: element, index: element.childNodes.length };
    let left = at - starts[n]!;
    let found: { node: Node; index: number; hidden: boolean } | undefined;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && left >= 0; node = walker.nextNode()) {
      const size = (node as Text).length;
      const hidden = node.parentElement?.className === "nmk";
      if (left <= size && (!found || found.hidden)) found = { node, index: left, hidden };
      left -= size;
    }
    return found ?? { node: el, index: 0 };
  };
  const offsetOf = (node: Node, index: number): number => {
    const range = document.createRange();
    if (node === element) {
      const before = Array.from(element.childNodes).slice(0, index);
      if (before.length === 0) return 0;
      const holder = document.createElement("div");
      holder.append(...before.map((child) => child.cloneNode(true)));
      return readNoteDom(holder).length + (index < element.childNodes.length ? 1 : 0);
    }
    range.setStart(element, 0);
    range.setEnd(node, index);
    const holder = document.createElement("div");
    holder.appendChild(range.cloneContents());
    return readNoteDom(holder).length;
  };
  const domSel = (): Sel | undefined => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return undefined;
    const range = selection.getRangeAt(0);
    if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return undefined;
    return { start: offsetOf(range.startContainer, range.startOffset), end: offsetOf(range.endContainer, range.endOffset) };
  };
  const rangeOf = (start: number, end: number): Range => {
    const head = domPoint(start);
    const tail = domPoint(end);
    const range = document.createRange();
    range.setStart(head.node, head.index);
    range.setEnd(tail.node, tail.index);
    return range;
  };
  const focused = () => document.activeElement === element;
  /** 道具のために欄を外しているあいだ（組み直しで動いた端末のカーソルは読まず、置き直しもしない。置くと欄に焦点が戻る） */
  const parted = () => sealed !== "" && !focused();
  const select = (start: number, end: number) => {
    lastSel = { start, end };
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(rangeOf(start, end));
  };
  const rectAt = (offset: number): DOMRect => {
    const at = Math.min(offset, current.length);
    const n = lineAt(at);
    const size = lines[n]!.length;
    const from = Math.min(at, starts[n]! + Math.max(0, size - 1));
    return size === 0 ? (element.children[n] ?? element).getBoundingClientRect() : rangeOf(from, from + 1).getBoundingClientRect();
  };
  setPaneMeasure(element, { caret: () => pane.selection().start, length: () => current.length, open: () => ({ rectAt, done: () => undefined }) });
  const reveal = () => requestAnimationFrame(() => focused() && revealCaret({ getBoundingClientRect: () => rectAt(lastSel.end) }, element));

  /* ── 打つ ── */
  const colors = createPaneHighlights(element, () => current, rangeOf);
  /** こちらで本文を変える（改行・消す・貼る） */
  const put = (edit: { text: string; start: number; end: number }) => {
    base = undefined;
    left = undefined;
    const changed = edit.text !== current;
    render(edit.text);
    select(edit.start, edit.end);
    if (changed) deps.onChange(current, "other");
    colors.paintTerms();
    reveal();
  };
  const cut = (sel: Sel, insert: string) => {
    const edit = plain ? null : noteRules.noteRangeEdit(current, sel.start, sel.end, insert === "" ? null : insert, noteMemo, deps.mode);
    put(edit ?? { text: current.slice(0, sel.start) + insert + current.slice(sel.end), start: sel.start + insert.length, end: sel.start + insert.length });
  };
  /** いま在る、ボタンで入れた中身の無い対の真ん中 */
  const pending = (): number | undefined => (emptyPair !== undefined && emptyPairAt(current, emptyPair) ? emptyPair : undefined);
  /** 中身の無い対を片づけた本文（カーソルは、対のあった所） */
  const dropEmptyPair = (): boolean => {
    const at = emptyPair;
    if (at === undefined) return false;
    emptyPair = undefined;
    if (!emptyPairAt(current, at)) return false;
    put({ text: current.slice(0, at - 2) + current.slice(at + 2), start: at - 2, end: at - 2 });
    return true;
  };
  /** 打ったあと：DOM から本文を読み、形が違っていれば組み直す */
  const readBack = (data?: string) => {
    let next = readNoteDom(element);
    // 道具のために変換を終わらせたあと、同じ字が遅れてもう1度届いた：入れない。違う字なら、消さずに受ける
    if (parted() && performance.now() < sealedUntil && isDoubled(current, next, sealed)) {
      sealedUntil = 0;
      const keep = lastSel;
      composing = false;
      committing = false;
      base = undefined;
      render(current);
      lastSel = keep;
      return;
    }
    const before = base;
    if (composing) {
      current = next;
      deps.onChange(current, "type", word);
      return;
    }
    base = undefined;
    const sel = domSel();
    let caret = sel?.end ?? lastSel.end;
    if (before && !editStaysNearSelection(before.text, next, [], before.sel)) {
      plain = true;
      render(before.text);
      select(before.sel.start, before.sel.start);
      deps.onNotice("意図しない箇所まで変わったため、入力前の状態に戻し、記号のまま表示しました");
      deps.onChange(current, "other");
      return;
    }
    // 変換のあいだに、ブラウザが隣の隠した記号まで消していたら、記号を戻す
    if (!plain && before && data !== undefined) {
      const { text, sel: from } = before;
      const start = from.start === from.end ? { text, start: from.start } : noteRules.noteRangeEdit(text, from.start, from.end, "", noteMemo, deps.mode, undefined, true);
      const fix = start && noteRules.noteComposedFix(start.text, start.start, data, next, noteMemo, deps.mode);
      if (fix) [next, caret] = [fix.text, fix.start];
    }
    const out = left && !plain ? noteRules.noteLeftFix(left.text, left.from, left.to, next) : null;
    left = undefined;
    if (out) [next, caret] = [out.text, out.start];
    const touched = render(next) || out !== null;
    if (touched && focused()) select(Math.min(caret, next.length), Math.min(caret, next.length));
    else lastSel = sel ?? lastSel;
    deps.onChange(current, "type", data === undefined ? undefined : word);
    colors.paintTerms();
  };
  const keyEdit = (key: "Enter" | "Break" | "Backspace" | "Delete", sel: Sel) => (plain ? null : noteRules.noteKeyEdit(key, current, sel.start, sel.end, noteMemo, deps.mode));

  const onBeforeInput = (e: InputEvent) => {
    if (e.isComposing || composing) return;
    flushCommit();
    settle();
    if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
      e.preventDefault();
      deps.onHistoryKey(e.inputType === "historyUndo" ? "undo" : "redo");
      return;
    }
    // 中身の無い太字の中で、打つほかのこと（⌫・改行・貼る）をしたら、先に記号を片づける。⌫ なら、それで終わり
    if (e.inputType !== "insertText" && e.cancelable && emptyPair !== undefined && domSel()?.start === emptyPair && dropEmptyPair() && e.inputType.startsWith("delete")) return e.preventDefault();
    // 欄の中の書式の打鍵（⌘B など）は、ブラウザに飾りを入れさせない
    if (e.inputType.startsWith("format")) return e.preventDefault();
    const sel = domSel();
    if (!sel) return;
    base = { text: current, sel };
    const take = (edit: () => void) => {
      if (!e.cancelable) return;
      e.preventDefault();
      edit();
    };
    if (e.inputType === "insertParagraph" || e.inputType === "insertLineBreak") {
      const edit = keyEdit(e.inputType === "insertParagraph" ? "Enter" : "Break", sel);
      return take(() => (edit?.refused ? deps.onNotice("この位置では、項目の中で改行できません") : edit ? put(edit) : cut(sel, "\n")));
    }
    if (e.inputType.startsWith("delete")) {
      const one = e.inputType === "deleteContentBackward" ? "Backspace" : e.inputType === "deleteContentForward" ? "Delete" : undefined;
      if (sel.start === sel.end && one) {
        const edit = keyEdit(one, sel);
        if (edit) return take(() => put(edit));
        // 行をつなぐのもこちらで（ブラウザに任せると、要素ごとまとめて字の見た目を書き込む）
        const at = one === "Backspace" ? sel.start - 1 : sel.start;
        if (current[at] === "\n") take(() => cut({ start: at, end: at + 1 }, ""));
        return;
      }
      const target = sel.start === sel.end ? e.getTargetRanges()[0] : undefined;
      const range = target ? { start: offsetOf(target.startContainer, target.startOffset), end: offsetOf(target.endContainer, target.endOffset) } : sel;
      return take(() => range.start < range.end && cut(range, ""));
    }
    if (e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop") {
      const data = (e.dataTransfer?.getData("text/plain") ?? e.data ?? "").replace(/\r\n?/g, "\n");
      return take(() => cut(sel, data));
    }
    // 選んだ所に打つ・改行を含む字（キーボードの貼り付け）は、こちらで入れる。1か所に打つ字はブラウザに任せる
    if (e.inputType === "insertText" && e.data && (sel.start !== sel.end || e.data.includes("\n"))) take(() => cut(sel, e.data!.replace(/\r\n?/g, "\n")));
  };
  /** 確定の合図のあと、本文を読むのを待っている。端末によっては、この間に最後の input が来る（読むのは待ったあとの1回だけ） */
  let committing = false;
  let committed = "";
  /** 待っている読み直しを、いま済ませる（確定のすぐあとに次の打鍵が来たとき） */
  const flushCommit = () => {
    if (!committing) return;
    committing = false;
    if (composing) return;
    readBack(committed);
    word = undefined;
  };
  const onInput = () => {
    if (!committing) readBack();
  };
  const onCompStart = () => {
    settle();
    base = { text: current, sel: domSel() ?? lastSel };
    composing = true;
    word = nextWord();
    marked = "";
  };
  const onCompUpdate = (e: CompositionEvent): void => {
    marked = e.data;
  };
  const onFocus = (): void => {
    sealed = "";
  };
  const onCompEnd = (e: CompositionEvent) => {
    composing = false;
    committing = true;
    committed = e.data;
    // 確定の字が入りきってから形を見る（端末によって compositionend と input の順が違う）
    window.setTimeout(flushCommit, 0);
  };

  /* ── カーソル ── */
  let touching = false;
  let settleTimer: number | undefined;
  /** 隠した記号の中に来たカーソルを、外へ置き直す */
  const settle = () => {
    window.clearTimeout(settleTimer);
    settleTimer = undefined;
    // 読み直すまでは、行の並びが打つ前のまま（古い並びで見ると、字の上のカーソルを記号の中と取り違える）
    if (composing || committing || plain || parted()) return;
    const sel = domSel();
    if (!sel) return;
    const was = lastSel;
    lastSel = sel;
    if (left && (sel.start !== left.to || sel.end !== left.to) && sel.start !== left.from) left = undefined;
    if (emptyPair !== undefined) {
      if (sel.start === emptyPair && sel.end === emptyPair) return;
      // よそへ動いた：中身の無い記号を片づけ、動いた先にカーソルを置く
      const at = emptyPair;
      const moved = (offset: number) => (offset >= at + 2 ? offset - 4 : Math.min(offset, at - 2));
      if (dropEmptyPair()) return select(moved(sel.start), moved(sel.end));
    }
    if (sel.start !== sel.end) return;
    const n = lineAt(sel.start);
    const shape = shapes[n];
    if (!shape) return;
    const at = sel.start - starts[n]!;
    const wanted = settleCaret(shape, at, was.start > sel.start);
    if (wanted === at) return;
    // 見えている行の頭から左へ進んだら、前の行の終わりへ（隠した記号の上で足踏みさせない）
    const leaving = was.start === was.end && was.start === starts[n]! + wanted && sel.start === was.start - 1 && n > 0;
    const to = leaving ? starts[n]! - 1 : starts[n]! + wanted;
    select(to, to);
  };
  const onSelectionChange = () => {
    if (composing || committing || parted()) return;
    const sel = domSel();
    if (!sel) return;
    if (!touching && settleTimer === undefined) return settle();
    // 指で動かしているあいだは触らない（長押しの選びと引っぱり合う）
    window.clearTimeout(settleTimer);
    if (!touching) settleTimer = window.setTimeout(settle, 150);
    else lastSel = sel;
  };
  const onTouchStart = () => (touching = true);
  const onTouchEnd = () => {
    touching = false;
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, 150);
  };

  const onCopy = (e: ClipboardEvent) => {
    const sel = domSel();
    if (!sel || sel.start === sel.end || !e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", current.slice(sel.start, sel.end));
    if (e.type === "cut") cut(sel, "");
  };
  const stopWatching = watchVisibleBand(() => {
    if (!focused() || composing) return;
    if (!(document.documentElement.dataset.compact === "on" && fitPane(element))) revealCaret({ getBoundingClientRect: () => rectAt(lastSel.end) }, element);
  });
  const listeners: [EventTarget, string, EventListener][] = [
    [element, "beforeinput", onBeforeInput as EventListener],
    [element, "input", onInput],
    [element, "compositionstart", onCompStart],
    [element, "compositionupdate", onCompUpdate as EventListener],
    [element, "compositionend", onCompEnd as EventListener],
    [element, "focus", onFocus],
    [element, "copy", onCopy as EventListener],
    [element, "cut", onCopy as EventListener],
    [element, "touchstart", onTouchStart],
    [element, "touchend", onTouchEnd],
    [element, "touchcancel", onTouchEnd],
    [document, "selectionchange", onSelectionChange],
  ];
  for (const [target, type, fn] of listeners) target.addEventListener(type, fn, { passive: type.startsWith("touch") });
  render("");

  const pane = {
    setText(text: string) {
      if (text === current) return;
      const sel = lastSel;
      plain = false;
      base = undefined;
      emptyPair = undefined;
      left = undefined;
      render(text);
      lastSel = { start: Math.min(sel.start, text.length), end: Math.min(sel.end, text.length) };
      colors.paintTerms();
    },
    value: () => current,
    selection: (): Sel => {
      const sel = (focused() ? domSel() : undefined) ?? lastSel;
      return { start: Math.min(sel.start, current.length), end: Math.min(sel.end, current.length) };
    },
    composing: () => composing,
    apply(edit: TextEdit) {
      // 変換中なら、先に確定させる（変換の途中の字を組み直すと、端末の変換が前の字を持ったまま続く）
      const was = composing;
      const had = focused();
      if (composing) element.blur();
      composing = false;
      committing = false;
      base = undefined;
      plain = false;
      // ボタンが入れた所だけ（在ったまま行の書式などを足したときは続ける）。字の形だけで見ると、作者の書いた `****` を消してしまう
      const ours = edit.emptyPair === true || (pending() !== undefined && pending() === pane.selection().start);
      emptyPair = ours && edit.selStart === edit.selEnd && emptyPairAt(edit.text, edit.selStart) ? edit.selStart : undefined;
      render(edit.text);
      left = edit.leftFrom === undefined ? undefined : { text: edit.text, from: edit.leftFrom, to: edit.selStart };
      const back = had && !(was && deps.keepBlurred);
      if (back) element.focus({ preventScroll: true });
      if (back) select(edit.selStart, edit.selEnd);
      else lastSel = { start: edit.selStart, end: edit.selEnd };
      deps.onChange(current, "other");
      colors.paintTerms();
      reveal();
    },
    /** いつも横書き */
    setOrientation: () => undefined,
    finishComposition() {
      if (focused()) element.blur();
    },
    takeComposition() {
      if (!composing && !committing) return;
      composing = false;
      committing = false;
      readBack();
    },
    tidyBeforeLeave: () => void dropEmptyPair(),
    /** 道具を押し始めた：変換中なら覚えておく（押し終わるまでに、端末が変換を切ることがある） */
    pressStart() {
      pressed = deps.keepBlurred && composing && marked !== "" ? { text: readNoteDom(element), data: marked, caret: domSel()?.end ?? lastSel.end } : undefined;
    },
    /**
     * 道具を押し終えた：変換中に押していたら、ここで変換を終わらせてから道具へ進む（iOS）。欄を外して端末の変換を切り、字は1度だけ残す。
     * 変換を続けたまま一覧を出すと、字が2重になり、次に打った字が入らなくなることがあった（記録 426章）
     */
    pressEnd() {
      const press = pressed;
      pressed = undefined;
      if (!press) return;
      const caret = domSel()?.end ?? press.caret;
      const data = composing ? marked : press.data;
      if (focused()) element.blur();
      const next = readNoteDom(element);
      composing = false;
      committing = false;
      if (isDoubled(press.text, next, press.data)) {
        base = undefined;
        render(press.text);
        lastSel = { start: press.caret, end: press.caret };
        deps.onChange(current, "type");
        colors.paintTerms();
      } else {
        readBack(data);
        lastSel = { start: Math.min(caret, current.length), end: Math.min(caret, current.length) };
      }
      sealed = press.data;
      sealedUntil = performance.now() + LATE_MS;
    },
    emptyPair: pending,
    /** ファイルと控えへ渡す本文：中身の無い対（`****`）は、打ち始めるまで書かない（閉じられても原稿に残さない） */
    stored: (text: string): string => (emptyPair !== undefined && emptyPairAt(text, emptyPair) ? text.slice(0, emptyPair - 2) + text.slice(emptyPair + 2) : text),
    refocus() {
      const { start, end } = lastSel;
      if (focused()) element.blur();
      element.focus({ preventScroll: true });
      select(start, end);
    },
    placeCaret(offset: number) {
      element.focus({ preventScroll: true });
      select(offset, offset);
      reveal();
    },
    restoreCaret(offset: number) {
      if (focused()) select(offset, offset);
      else lastSel = { start: offset, end: offset };
      const box = rectAt(offset);
      const frame = element.getBoundingClientRect();
      if (box.bottom > frame.bottom || box.top < frame.top) element.scrollTop += (box.top + box.bottom - frame.top - frame.bottom) / 2;
    },
    setTerms: (find: TermFinder) => colors.setTerms(find),
    markReading: (range: Sel | null) => colors.markReading(range),
    destroy() {
      for (const [target, type, fn] of listeners) target.removeEventListener(type, fn);
      window.clearTimeout(settleTimer);
      stopWatching();
      colors.destroy();
      element.remove();
    },
  };
  return pane;
}
