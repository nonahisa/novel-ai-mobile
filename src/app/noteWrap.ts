import { memoLineMask, type MemoMarkers } from "../shared";
import type { TextEdit } from "./manuscriptTools";
import { noteRules } from "./noteShape";

/**
 * **選んだ字に太字・取り消し線を付ける・外す、リンクにする**（note の記事。記録 429章）。
 *
 * 統合の `applyNoteFormat` は、選んだ範囲をそのまま囲む。スマホの2度押しは行の終わりの改行まで選ぶので、`**` が行をまたぎ、
 * 次の行の箇条書きまで外れた。ここでは
 * - 行ごとに付ける（太字は行をまたげない）。行の頭の記号（見出し・箇条書き・引用・番号）と、選んだ所の端の空白・改行は外に置く
 * - 選んだ字が全部付いていれば外し、1字でも付いていなければ付ける。途中まで付いている所は、1つにつなげる
 * - もう片方の記号と交わる所は、分けて付ける
 * - 書き換えたあとに統合の見分けで読み直し、思ったとおりにならない行は変えない（作者の書いた `*` の隣・ルビの途中など）
 */
type Kind = "nb" | "ns";
type Sel = { start: number; end: number };
interface Row {
  line: string;
  at: number;
  /** 見えている字か（行の頭の記号と、隠した記号は偽） */
  seen: boolean[];
  ranges: { start: number; end: number; open: number; close: number; kind: string }[];
}
export type WrapResult = { edit: TextEdit } | { refused: "here" | "lines" | "crossing" } | undefined;

const MARK: Record<Kind, string> = { nb: "**", ns: "~~" };
const SPACE = /\s/;
/** 太字・取り消し線を見ない行 */
const CLOSED = new Set(["fence", "code", "memo", "rule", "toc", "image"]);

type Info = ReturnType<typeof noteRules.noteLineInfos>[number];

function rowOf(line: string, at: number, info: Info, mode: string): Row {
  const { head, ranges } = noteRules.noteLineLayout(line, info, mode);
  const closed = CLOSED.has(info.kind) || info.url !== undefined;
  const seen = Array.from({ length: line.length }, (_, i) => !closed && i >= head);
  for (const range of ranges) {
    seen.fill(false, range.start, range.start + range.open);
    seen.fill(false, range.end - range.close, range.end);
  }
  return { line, at, seen, ranges: [...ranges] };
}
const infosOf = (lines: readonly string[], markers?: MemoMarkers): Info[] => noteRules.noteLineInfos(lines, memoLineMask(lines, markers));
function rowsOf(text: string, mode: string, markers?: MemoMarkers): Row[] {
  const lines = text.split("\n");
  const infos = infosOf(lines, markers);
  let at = 0;
  return lines.map((line, n) => {
    const row = rowOf(line, at, infos[n]!, mode);
    at += line.length + 1;
    return row;
  });
}

/** 選んだ範囲の、見えている字の番号（行の中。端の空白を除く） */
function picked(row: Row, sel: Sel): number[] {
  const out: number[] = [];
  for (let i = Math.max(0, sel.start - row.at); i < Math.min(row.line.length, sel.end - row.at); i++) if (row.seen[i]) out.push(i);
  while (out.length && SPACE.test(row.line[out[0]!]!)) out.shift();
  while (out.length && SPACE.test(row.line[out[out.length - 1]!]!)) out.pop();
  return out;
}

/** 選んだ範囲を、見えている字のある所までに縮める（改行・端の空白・行の頭の記号を除く）。字が無ければ undefined */
export function visibleSelection(text: string, sel: Sel, mode: string, markers?: MemoMarkers): (Sel & { lines: number }) | undefined {
  let out: (Sel & { lines: number }) | undefined;
  for (const row of rowsOf(text, mode, markers)) {
    const chars = picked(row, sel);
    if (!chars.length) continue;
    const end = row.at + chars[chars.length - 1]! + 1;
    out = { start: out?.start ?? row.at + chars[0]!, end, lines: (out?.lines ?? 0) + 1 };
  }
  return out;
}

const has = (row: Row, i: number, kind: Kind) => row.ranges.some((range) => range.kind === kind && i >= range.start + range.open && i < range.end - range.close);
/** 見えている字と、その字に付いている書式 */
const signature = (row: Row, want?: { kind: Kind; on: Set<number> }): string => {
  const out: string[] = [];
  for (let i = 0; i < row.line.length; i++) {
    if (!row.seen[i]) continue;
    const on = (kind: Kind) => (want?.kind === kind ? want.on.has(i) : has(row, i, kind));
    // 空白は、付いていても付いていなくても同じに見る（端の空白は記号の外へ出す）
    out.push(SPACE.test(row.line[i]!) ? row.line[i]! : `${row.line[i]}${on("nb") ? "b" : ""}${on("ns") ? "s" : ""}`);
  }
  return out.join("|");
};

/** 1行を書き換える。`map` は、前の字の番号 → 後の番号 */
function rewrite(row: Row, chars: number[], kind: Kind, add: boolean): { line: string; map: number[]; on: Set<number> } {
  const first = chars[0]!;
  const last = chars[chars.length - 1]!;
  const visibleBetween = (from: number, to: number) => row.seen.slice(from, to).some(Boolean);
  const mine = row.ranges.filter((range) => range.kind === kind);
  // 選んだ所に重なる・すぐ隣で続いている対だけを作り直す（ほかの対の字は動かさない）
  const touched = mine.filter((range) => (range.start <= last && range.end > first) || (add && (range.end <= first ? !visibleBetween(range.end, first) : !visibleBetween(last + 1, range.start))));
  const others = row.ranges.filter((range) => range.kind !== kind);
  const target = new Set<number>();
  for (const range of touched) for (let i = range.start + range.open; i < range.end - range.close; i++) if (row.seen[i]) target.add(i);
  for (let i = first; i <= last; i++) if (row.seen[i]) add ? target.add(i) : target.delete(i);

  const open = new Set<number>();
  const close = new Set<number>();
  const place = (from: number, to: number): void => {
    while (from < to && (!row.seen[from] || SPACE.test(row.line[from]!))) from++;
    while (to > from && (!row.seen[to - 1] || SPACE.test(row.line[to - 1]!))) to--;
    if (from >= to) return;
    for (const other of others) {
      const inner = { start: other.start + other.open, end: other.end - other.close };
      if (to <= other.start || from >= other.end || (from >= inner.start && to <= inner.end)) continue;
      // 中身を全部含む：外側から囲む
      if (from <= inner.start && to >= inner.end) {
        [from, to] = [Math.min(from, other.start), Math.max(to, other.end)];
        continue;
      }
      // 途中で交わる：境目で分ける
      place(from, Math.min(to, other.start));
      place(Math.max(from, inner.start), Math.min(to, inner.end));
      place(Math.max(from, other.end), to);
      return;
    }
    open.add(from);
    close.add(to);
  };
  let from: number | undefined;
  let end = 0;
  for (let i = 0; i < row.line.length; i++) {
    if (!row.seen[i]) continue;
    if (target.has(i)) (from ??= i), (end = i + 1);
    else if (from !== undefined) place(from, end), (from = undefined);
  }
  if (from !== undefined) place(from, end);
  const rest = mine.filter((range) => !touched.includes(range));
  const dropped = new Set<number>();
  for (const range of touched) for (const at of [range.start, range.start + 1, range.end - 2, range.end - 1]) dropped.add(at);
  let line = "";
  const map: number[] = [];
  for (let i = 0; i <= row.line.length; i++) {
    if (close.has(i)) line += MARK[kind];
    if (open.has(i)) line += MARK[kind];
    map.push(line.length);
    if (i < row.line.length && !dropped.has(i)) line += row.line[i];
  }
  const on = new Set<number>(target);
  for (const range of rest) for (let i = range.start; i < range.end; i++) if (row.seen[i]) on.add(i);
  return { line, map, on };
}

/** 選んだ字に太字・取り消し線を付ける（全部付いていれば外す） */
export function wrapVisible(text: string, sel: Sel, action: "bold" | "strike", mode: string, markers?: MemoMarkers): WrapResult {
  const kind: Kind = action === "bold" ? "nb" : "ns";
  const rows = rowsOf(text, mode, markers);
  const parts = rows.map((row) => picked(row, sel));
  if (!parts.some((chars) => chars.length)) return undefined;
  const add = parts.some((chars, n) => chars.some((i) => !SPACE.test(rows[n]!.line[i]!) && !has(rows[n]!, i, kind)));
  const lines = rows.map((row) => row.line);
  const infos = infosOf(lines, markers);
  let start: number | undefined;
  let end = 0;
  let done = false;
  let at = 0;
  for (const [n, row] of rows.entries()) {
    const chars = parts[n]!;
    let map = (i: number) => i;
    const needs = chars.some((i) => !SPACE.test(row.line[i]!) && has(row, i, kind) !== add);
    if (needs) {
      const next = rewrite(row, chars, kind, add);
      lines[n] = next.line;
      // 読み直して、見えている字も書式も思ったとおりか。違えば、この行は変えない
      if (signature(rowOf(next.line, 0, { ...infos[n]! }, mode)) === signature(row, { kind, on: next.on })) (done = true), (map = (i) => next.map[i]!);
      else lines[n] = row.line;
    }
    if (chars.length) {
      start ??= at + map(chars[0]!);
      end = at + map(chars[chars.length - 1]!) + 1;
    }
    at += lines[n]!.length + 1;
  }
  // 行の種類（見出し・箇条書き・コードの囲みなど）が変わる書き換えはしない
  const after = infosOf(lines, markers);
  if (after.some((info, n) => info.kind !== infos[n]!.kind || info.head !== infos[n]!.head)) return { refused: "here" };
  return done ? { edit: { text: lines.join("\n"), selStart: start!, selEnd: end } } : { refused: "here" };
}

/** 選んだ字をリンクにする。行をまたぐ・太字などの境目をまたぐなら断る */
export function linkTarget(text: string, sel: Sel, mode: string, markers?: MemoMarkers): Sel | { refused: "lines" | "crossing" } | undefined {
  const at = visibleSelection(text, sel, mode, markers);
  if (!at) return undefined;
  if (at.lines > 1) return { refused: "lines" };
  const row = rowsOf(text, mode, markers).findLast((one) => one.at <= at.start)!;
  let [from, to] = [at.start - row.at, at.end - row.at];
  for (const range of row.ranges) {
    const inner = { start: range.start + range.open, end: range.end - range.close };
    if (to <= range.start || from >= range.end || (from >= inner.start && to <= inner.end)) continue;
    if (from <= inner.start && to >= inner.end) [from, to] = [Math.min(from, range.start), Math.max(to, range.end)];
    else return { refused: "crossing" };
  }
  return { start: row.at + from, end: row.at + to };
}
