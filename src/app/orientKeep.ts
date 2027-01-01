/**
 * **縦書き⇔横書きを切り替えても、同じ字の所を見せる**（2026-11-30 作者「モバイル版で縦書きと横書きに切り替える際、
 * 位置がおかしくなりました。縦書きと横書きで同じ場所にフォーカスしてください」。引継ぎ書 229章）。
 *
 * 原稿の欄（#msEditor）は、縦書きでは横へ、横書きでは縦へ送る。切り替えると送りの量がそのまま残り、
 * カーソルの字が見えない所へ行っていた。そこで、切り替える前に「目じるしの字」を決め、切り替えたあとにその字を見せる：
 *
 * - カーソルが見えていたら、カーソルの字が目じるし。切り替えたあとも見えていれば送らず、見えなければ欄の真ん中へ送る
 * - カーソルが見えていなければ（読むために送っていた）、見えている頭の字が目じるし。切り替えたあとも頭に見せる
 *
 * カーソル・範囲・焦点・本文には触らない（送りだけを変える）。
 */

import { matchMirrorFont } from "./mirrorFont";

export type Orientation = "vertical" | "horizontal";

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 目じるし：本文の位置と、カーソルか見えている頭の字か */
export interface KeepAnchor {
  offset: number;
  place: "caret" | "start";
}

/** 字が欄の見える所より前（-1）・中（0）・後ろ（1）のどこか。縦書き（右から左へ進む）は横、横書きは縦で見る */
export function sideOf(rect: Rect, box: Rect, orientation: Orientation): -1 | 0 | 1 {
  if (orientation === "vertical") {
    if (rect.left >= box.right - 1) return -1;
    if (rect.right <= box.left + 1) return 1;
    return 0;
  }
  if (rect.bottom <= box.top + 1) return -1;
  if (rect.top >= box.bottom - 1) return 1;
  return 0;
}

/**
 * 前から並んだ `count` 個の字のうち、見える所に入る最初の字（前にある字が無くなる所）。
 * `sideAt` は前から順に -1 … 0 … 1 と並ぶので、半分ずつ探す。見える字が無ければ undefined
 */
export function firstShown(count: number, sideAt: (index: number) => -1 | 0 | 1): number | undefined {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sideAt(mid) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo < count && sideAt(lo) === 0 ? lo : undefined;
}

/** 四角の真ん中の点（端で切れた列・行が、半分より見えているかを見るため） */
function middleOf(rect: Rect): Rect {
  const x = (rect.left + rect.right) / 2;
  const y = (rect.top + rect.bottom) / 2;
  return { left: x, right: x, top: y, bottom: y };
}

/**
 * 目じるしの字を見せるための送りの量（`scrollLeft`・`scrollTop` に足す）。
 * カーソルは、見えていれば送らず、見えなければ（半分より切れていても）欄の真ん中へ。頭の字は、欄の頭（縦書きは右の端、横書きは上の端）へ
 */
export function keepScrollDelta(rect: Rect, box: Rect, orientation: Orientation, place: KeepAnchor["place"]): { dx: number; dy: number } {
  if (place === "caret") {
    // 端で列（行）が半分より切れていたら、見えていないのと同じに扱う（2026-12-19 Mac：閉じたあと、カーソルの列が端で切れて見えなかった）
    if (sideOf(middleOf(rect), box, orientation) === 0) return { dx: 0, dy: 0 };
    return orientation === "vertical"
      ? { dx: (rect.left + rect.right) / 2 - (box.left + box.right) / 2, dy: 0 }
      : { dx: 0, dy: (rect.top + rect.bottom) / 2 - (box.top + box.bottom) / 2 };
  }
  return orientation === "vertical" ? { dx: rect.right - box.right, dy: 0 } : { dx: 0, dy: rect.top - box.top };
}

/** 欄の見える所（枠と送り棒を除く。画面の窓の頭からの位置） */
export function contentBox(el: HTMLElement): Rect {
  const r = el.getBoundingClientRect();
  const left = r.left + el.clientLeft;
  const top = r.top + el.clientTop;
  return { left, top, right: left + el.clientWidth, bottom: top + el.clientHeight };
}

/**
 * 欄の見える所を、見えている範囲（`visualViewport`。iPad はキーボードの分だけ縮み、欄は縮まない）で切る。
 * 切ると低くなりすぎるとき（48px 未満）は切らない（2026-11-30 Mac：カーソルの行がキーボードの裏に隠れた）
 */
export function clipToBand(box: Rect, band: { top: number; height: number } | undefined): Rect {
  if (!band) return box;
  const top = Math.max(box.top, band.top);
  const bottom = Math.min(box.bottom, band.top + band.height);
  return bottom - top < 48 ? box : { ...box, top, bottom };
}

function visibleBox(el: HTMLElement): Rect {
  const vv = window.visualViewport;
  return clipToBand(contentBox(el), vv ? { top: vv.offsetTop, height: vv.height } : undefined);
}

const orientationOf = (el: HTMLElement): Orientation => (el.classList.contains("vertical") ? "vertical" : "horizontal");

/**
 * 欄（textarea・字をこの画面が描く欄の両方）で、目じるしを決めて、向きを替えたあとに見せる。
 * `rectAt(offset)` は本文の位置の字の四角（画面の窓の頭から）、`caret` はカーソルの位置、`count` は本文の長さ
 */
export interface KeepMeasure {
  caret(): number;
  length(): number;
  /** 本文の位置 `offset` の前に置いた印の四角。測り終えたら `done` を呼ぶ */
  open(): { rectAt(offset: number): Rect; done(): void };
}

export function readKeepAnchor(el: HTMLElement, measure: KeepMeasure): KeepAnchor | undefined {
  const box = visibleBox(el);
  const orientation = orientationOf(el);
  const probe = measure.open();
  try {
    const caret = measure.caret();
    if (sideOf(probe.rectAt(caret), box, orientation) === 0) return { offset: caret, place: "caret" };
    const first = firstShown(measure.length() + 1, (i) => sideOf(probe.rectAt(i), box, orientation));
    return first === undefined ? undefined : { offset: first, place: "start" };
  } finally {
    probe.done();
  }
}

/**
 * 見えている頭の字だけを目じるしにする（カーソルを離れて読んでいる所。2026-12-20）。
 * 測り方は {@link readingMeasureOf} で、見せるとき（`showKeepAnchor`）も同じ物を使う
 */
export function readReadingAnchor(el: HTMLElement, measure: KeepMeasure, kept?: KeepAnchor): KeepAnchor | undefined {
  const box = visibleBox(el);
  const orientation = orientationOf(el);
  const probe = measure.open();
  try {
    // 覚えた字がまだ見えていれば、そのまま（大きさが変わるたびに列の頭の字へ覚え直すと、少しずつ前へずれる）
    if (kept && kept.offset <= measure.length() && sideOf(probe.rectAt(kept.offset), box, orientation) === 0) return kept;
    // 端で半分より切れている列（行）は数えない（その字を頭に出すと、読んでいた所が1列ずれる）
    const first = firstShown(measure.length() + 1, (i) => sideOf(middleOf(probe.rectAt(i)), box, orientation));
    return first === undefined ? undefined : { offset: first, place: "start" };
  } finally {
    probe.done();
  }
}

/** 目じるしを見せる。送った量を返す（記録のため。`caretTrace.ts`） */
export function showKeepAnchor(el: HTMLElement, measure: KeepMeasure, anchor: KeepAnchor | undefined): { dx: number; dy: number } {
  if (!anchor) return { dx: 0, dy: 0 };
  const probe = measure.open();
  let delta: { dx: number; dy: number };
  try {
    delta = keepScrollDelta(probe.rectAt(Math.min(anchor.offset, measure.length())), visibleBox(el), orientationOf(el), anchor.place);
  } finally {
    probe.done();
  }
  if (delta.dx) el.scrollLeft += delta.dx;
  if (delta.dy) el.scrollTop += delta.dy;
  return delta;
}

/**
 * **本文を入れ替えても、見ている所を動かさない**（受付の台帳 T0098。外の変更と合わせたときに、画面がカーソルの所へ飛んだ）。
 * 入れ替える前に呼び、返る関数を、入れ替えてカーソルを置いたあとに呼ぶ。`across` は、前の本文の位置を新しい本文の位置へ移す。
 * カーソルが見えていればカーソルの字、見えていなければ見えている頭の字を、画面の同じ所に見せる。送りのほかには触らない
 */
export function holdView(el: HTMLElement): ((across: (offset: number) => number) => void) | undefined {
  const caretMeasure = keepMeasureOf(el);
  if (!caretMeasure) return undefined;
  const atCaret = caretSide(el, caretMeasure) === 0;
  const pick = atCaret ? keepMeasureOf : readingMeasureOf;
  const rectOf = (offset?: number): Rect | undefined => {
    const measure = pick(el);
    if (!measure) return undefined;
    const probe = measure.open();
    try {
      return probe.rectAt(Math.min(offset ?? measure.caret(), measure.length()));
    } finally {
      probe.done();
    }
  };
  const anchor = atCaret ? undefined : readReadingAnchor(el, readingMeasureOf(el)!);
  if (!atCaret && !anchor) return undefined;
  const before = rectOf(anchor?.offset);
  const vertical = orientationOf(el) === "vertical";
  return (across) => {
    const after = rectOf(anchor && across(anchor.offset));
    if (!before || !after) return;
    if (vertical) el.scrollLeft += after.right - before.right;
    else el.scrollTop += after.top - before.top;
  };
}

/** カーソルの字が欄の見える所より前（-1）・中（0）・後ろ（1）のどこか（送らない）。`half` なら、半分より切れていれば外とみなす */
export function caretSide(el: HTMLElement, measure: KeepMeasure, half = false): -1 | 0 | 1 {
  const probe = measure.open();
  try {
    const rect = probe.rectAt(measure.caret());
    return sideOf(half ? middleOf(rect) : rect, visibleBox(el), orientationOf(el));
  } finally {
    probe.done();
  }
}

/** 自分の測り方を渡した欄（note の記事の面。`notePane.ts`） */
const paneMeasures = new WeakMap<HTMLElement, KeepMeasure>();
export const setPaneMeasure = (el: HTMLElement, measure: KeepMeasure): void => void paneMeasures.set(el, measure);
export const hasPaneMeasure = (el: HTMLElement): boolean => paneMeasures.has(el);

/** 欄の種類に合う測り方（左傍線は textarea の写し、右傍線は字の span）。どちらでもなければ undefined */
export function keepMeasureOf(el: HTMLElement): KeepMeasure | undefined {
  if (el instanceof HTMLTextAreaElement) return textareaMeasure(el);
  return paneMeasures.get(el) ?? (el.querySelector("[data-i]") ? paneMeasure(el) : undefined);
}

/** 読んでいる所の測り方。左傍線は字そのものの四角で測る（印を挟まないので、並べるのは1回で済み、列の頭の字が前の列の終わりと取り違わない） */
export function readingMeasureOf(el: HTMLElement): KeepMeasure | undefined {
  if (el instanceof HTMLTextAreaElement) return textareaGlyphMeasure(el);
  return paneMeasures.get(el) ?? (el.querySelector("[data-i]") ? paneMeasure(el) : undefined);
}

/**
 * 目じるしを決めてから向きを替え（`flip`）、欄の中を送って目じるしを見せ、そのあとで `after` を呼ぶ。
 * 右傍線は `after` で描き直す。描き直しはカーソルが見える所へページを送る（`revealCaret`）ので、
 * 欄の中を送る前に描き直すと、欄の外にあるカーソルに合わせてページが大きく送られてしまう。
 *
 * 変換中でもすぐ送る（変換中の字・カーソルには触らない）。向きを替えること自体が、送りより大きな変わり目なので、
 * 送りだけを後回しにはしない。iOS で変換中の字が保たれるかは Mac のシミュレーターで見る（引継ぎ書 229章）
 */
export function switchKeeping(el: HTMLElement, measure: KeepMeasure, flip: () => void, after?: () => void): void {
  const anchor = readKeepAnchor(el, measure);
  flip();
  showKeepAnchor(el, measure, anchor?.place === "caret" ? { offset: measure.caret(), place: "caret" } : anchor);
  after?.();
}

/**
 * textarea の字の位置は読めないので、同じ見た目の写しを置いて測る（`textareaCaret.ts` と同じ考え）。
 * 写しは送り棒の出方も textarea と同じにする（送り棒の分だけ折り返しが変わるため）
 */
function mirrorOf(area: HTMLTextAreaElement): HTMLElement {
  const mirror = document.createElement("div");
  const style = getComputedStyle(area);
  for (const name of Array.from(style)) mirror.style.setProperty(name, style.getPropertyValue(name));
  const r = area.getBoundingClientRect();
  Object.assign(mirror.style, {
    position: "fixed",
    left: `${r.left}px`,
    top: `${r.top}px`,
    margin: "0",
    visibility: "hidden",
    pointerEvents: "none",
    whiteSpace: "pre-wrap",
  });
  mirror.setAttribute("aria-hidden", "true");
  document.body.appendChild(mirror);
  matchMirrorFont(mirror, area);
  return mirror;
}

/**
 * textarea は本文が改行で終わると、終わりの空の行も1列として並べるが、写しの div は並べない。足さないと写しのほうが1列短く、
 * 送りが端まで来ているときに写しだけ送りが足りず、1列ずれて測る（2026-12-20。回して欄が広がり、送りが端で止まった形で見つけた）
 */
const lastLineOf = (text: string) => (text.endsWith("\n") ? "\u200b" : "");

const textareaCaretAt = (area: HTMLTextAreaElement) => (area.selectionDirection === "backward" ? area.selectionStart : area.selectionEnd);

/** 写しの字そのものの四角。改行は四角が無いので、次の字（後ろに無ければ前の字）で代える */
function textareaGlyphMeasure(area: HTMLTextAreaElement): KeepMeasure {
  return {
    caret: () => textareaCaretAt(area),
    length: () => area.value.length,
    open() {
      const mirror = mirrorOf(area);
      const text = area.value;
      const node = document.createTextNode(text);
      mirror.replaceChildren(node, lastLineOf(text));
      mirror.scrollTop = area.scrollTop;
      mirror.scrollLeft = area.scrollLeft;
      const range = document.createRange();
      return {
        rectAt(offset) {
          let at = offset;
          while (at < text.length && text[at] === "\n") at += 1;
          if (at >= text.length) {
            at = text.length - 1;
            while (at > 0 && text[at] === "\n") at -= 1;
          }
          if (at < 0) return mirror.getBoundingClientRect();
          // 2つで1字の後ろの半分なら、字の頭から測る
          const code = text.charCodeAt(at);
          if (code >= 0xdc00 && code <= 0xdfff && at > 0) at -= 1;
          const lead = text.charCodeAt(at);
          range.setStart(node, at);
          range.setEnd(node, Math.min(text.length, at + (lead >= 0xd800 && lead <= 0xdbff ? 2 : 1)));
          return range.getBoundingClientRect();
        },
        done: () => mirror.remove(),
      };
    },
  };
}

export function textareaMeasure(area: HTMLTextAreaElement): KeepMeasure {
  return {
    caret: () => textareaCaretAt(area),
    length: () => area.value.length,
    open() {
      const mirror = mirrorOf(area);
      const text = area.value;
      const marker = document.createElement("span");
      marker.textContent = "​";
      return {
        rectAt(offset) {
          mirror.replaceChildren(text.slice(0, offset), marker, text.slice(offset), lastLineOf(text));
          mirror.scrollTop = area.scrollTop;
          mirror.scrollLeft = area.scrollLeft;
          return marker.getBoundingClientRect();
        },
        done: () => mirror.remove(),
      };
    },
  };
}

/**
 * 字をこの画面が描く欄（右傍線）。字は `[data-i]` の span、カーソルは `.caret`。
 * 本文の位置は span の並び（`data-i` の頭の位置）から探す（サロゲートペア・塊は1つの span）
 */
export function paneMeasure(el: HTMLElement): KeepMeasure {
  // 描いた本文（変換中の字を挟んだ仮の本文）の位置で数える。カーソルは印の次の字、無ければ終わり
  const length = () => {
    const spans = el.querySelectorAll<HTMLElement>("[data-i]");
    const last = spans[spans.length - 1];
    return last ? Number(last.dataset.i) + Number(last.dataset.n ?? 1) : 0;
  };
  const caret = () => {
    const next = el.querySelector<HTMLElement>(".caret")?.nextElementSibling as HTMLElement | null | undefined;
    return next?.dataset.i !== undefined ? Number(next.dataset.i) : length();
  };
  return {
    caret,
    length,
    open() {
      const spans = Array.from(el.querySelectorAll<HTMLElement>("[data-i]"));
      const caretEl = el.querySelector<HTMLElement>(".caret");
      const at = caret();
      return {
        rectAt(offset) {
          if (caretEl && offset === at) return caretEl.getBoundingClientRect();
          // offset を含む span（頭の位置が offset 以下で、いちばん後ろのもの）
          let lo = 0;
          let hi = spans.length - 1;
          let found = -1;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (Number(spans[mid]!.dataset.i) <= offset) {
              found = mid;
              lo = mid + 1;
            } else hi = mid - 1;
          }
          const span = spans[found] ?? spans[0];
          if (!span) return el.getBoundingClientRect();
          return span.getBoundingClientRect();
        },
        done: () => undefined,
      };
    },
  };
}
