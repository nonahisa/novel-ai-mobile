import { caretFromPoint, type CharBox } from "./tapCaret";

/**
 * **右の線の欄で、つないだキーボードの「行をまたぐ」キーを受ける**（引継ぎ書 394章）。
 * 字をこの画面が描くので、ブラウザーはカーソルを動かしてくれない。字の進む向きの矢印は欄の側が受け、ここは残りを受ける：
 *
 * - 列をまたぐ矢印（縦書きは ← で次の列・→ で前の列、横書きは ↓・↑）：続けて押すあいだ、はじめの高さを覚えておく
 * - Home・End：いまの列の頭・末（Ctrl・⌘ と一緒なら本文の頭・末）
 * - PageUp・PageDown：見えている幅（高さ）の9割ぶん、列をまたいで動く
 *
 * DOM に触らない（字の四隅と欄の大きさを渡す）。ここで受けないキーは `undefined`
 */
export interface CaretKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}
export interface CaretKeyView {
  boxes: readonly CharBox[];
  /** カーソルの位置（範囲なら動く側の端） */
  at: number;
  length: number;
  vertical: boolean;
  /** 見えている大きさ（列の並ぶ向き。縦書きは幅） */
  page: number;
  /** 続けて押しているあいだ保つ高さ（字の進む向きの座標） */
  goal?: number;
}
export interface CaretMove {
  to: number;
  goal?: number;
}

/** 受けるキーか（字の四隅を読むのは重いので、先に見る） */
export function isLineKey(e: CaretKey, vertical: boolean): boolean {
  if (e.altKey) return false;
  if (e.key === "Home" || e.key === "End") return true;
  if (e.ctrlKey || e.metaKey) return false;
  return e.key === "PageUp" || e.key === "PageDown" || (vertical ? e.key === "ArrowLeft" || e.key === "ArrowRight" : e.key === "ArrowUp" || e.key === "ArrowDown");
}

export function lineKeyMove(e: CaretKey, view: CaretKeyView): CaretMove | undefined {
  const { boxes, at, length, vertical } = view;
  if (!isLineKey(e, vertical)) return undefined;
  if ((e.key === "Home" || e.key === "End") && (e.ctrlKey || e.metaKey)) return { to: e.key === "Home" ? 0 : length };
  // カーソルの居る列は、うしろの字の列（本文の末なら、前の字の列）
  const next = boxes.find((c) => c.i <= at && at < c.i + c.n);
  const here = next ?? boxes[boxes.length - 1];
  if (!here) return undefined;
  const middle = (c: CharBox) => (vertical ? (c.left + c.right) / 2 : (c.top + c.bottom) / 2);
  const width = (c: CharBox) => (vertical ? c.right - c.left : c.bottom - c.top);
  // 改行の字は大きさ0で返る端末がある。列の幅は、大きさのある字から取る
  const size = width(here) || Math.max(...boxes.map(width));
  // 改行で終わる本文の末は、字の無い列に居る（最後の字の1つ先の列）。最後の字の列と取ると、→ で列を1つ飛ばす
  const empty = !next && here.newline;
  const across = middle(here) + (empty ? (vertical ? -size : size) : 0);
  const point = (p: number, along: number) => (vertical ? caretFromPoint(boxes, p, along, true) : caretFromPoint(boxes, along, p, false));
  if (e.key === "Home" || e.key === "End") {
    if (empty) return { to: at };
    const to = point(across, e.key === "Home" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY);
    return to === undefined ? undefined : { to };
  }
  const along = view.goal ?? (empty ? Math.min(...boxes.map((c) => (vertical ? c.top : c.left))) : vertical ? (next ? here.top : here.bottom) : next ? here.left : here.right);
  // 前へ進むと、縦書きでは左へ・横書きでは下へ
  const forward = e.key === "PageDown" || e.key === (vertical ? "ArrowLeft" : "ArrowDown");
  const sign = forward === vertical ? -1 : 1;
  let target: number;
  if (e.key.startsWith("Page")) target = across + sign * view.page * 0.9;
  else {
    // いまの列から半分より離れた字のうち、いちばん近い列
    let near: number | undefined;
    for (const c of boxes) {
      const gap = (middle(c) - across) * sign;
      if (gap > size / 2 && (near === undefined || gap < near)) near = gap;
    }
    // 端の列では、本文の頭・末へ（ほかの欄と同じ）
    if (near === undefined) return { to: forward ? length : 0, goal: along };
    target = across + sign * near;
  }
  let to = point(target, along);
  // 折り返す列の末は、次の列の頭と同じ位置になる。そのまま置くと次の列に居ることになり、続けて押すと1列おきに飛ぶ
  const after = boxes.find((c) => c.i === to);
  const before = boxes.find((c) => c.i + c.n === to);
  if (after && before && !before.newline && Math.abs(middle(before) - target) < Math.abs(middle(after) - target)) to = before.i;
  return to === undefined ? undefined : { to, goal: along };
}
