import { memoLineMask, type MemoMarkers } from "../shared";
import { makeNoteLineRules, NOTE_LINE_PATTERNS } from "../platform/noteLinesBuilt";

/**
 * **note の記事の見た目**（D0322・D0326 の案2。記録 425章）。本文の行を、統合の決まり（`core/noteLines.ts`）で見分け、
 * 行の class と、行の中の字の並び（太字・取り消し線・隠す記号）にする。字は1字も足さず、減らさない
 */
export const noteRules = makeNoteLineRules();

/** 続く字のまとまり。`cls` は "" ふつう・"nmk" 隠す記号・"nb" 太字・"ns" 取り消し線（重なれば空白で並べる） */
export interface NoteRun {
  cls: string;
  text: string;
}
export interface NoteLineShape {
  cls: string;
  /** 番号つきの、見せる番号（書いてある字のまま） */
  num: string;
  /** 箇条書き・番号つきの段（いちばん外が 0） */
  depth: number;
  runs: NoteRun[];
}

/** 記号のまま、薄く小さく見せる行（画像・表・URL） */
const RAW = [NOTE_LINE_PATTERNS.tableRow, NOTE_LINE_PATTERNS.imageLine, NOTE_LINE_PATTERNS.urlLine].map((source) => new RegExp(source));

export function noteShapes(lines: readonly string[], mode: string, markers?: MemoMarkers, empty?: { line: number; at: number }): NoteLineShape[] {
  const infos = noteRules.noteLineInfos(lines, memoLineMask(lines, markers));
  const blank = (n: number) => lines[n]?.trim() === "";
  /** 続きの行の持ち主が番号つきか（字の頭をそろえるため） */
  let inNumber = false;
  return lines.map((line, n) => {
    const info = infos[n]!;
    if (info.kind !== "cont") inNumber = info.kind === "num";
    const { head, ranges } = noteRules.noteLineLayout(line, info, mode);
    const marks: string[] = Array.from({ length: line.length }, (_, i) => (i < head ? "nmk" : ""));
    for (const range of ranges) {
      for (let i = range.start; i < range.end; i++) {
        if (i < range.start + range.open || i >= range.end - range.close) marks[i] = "nmk";
        else if (marks[i] !== "nmk") marks[i] = marks[i] ? `${marks[i]} ${range.kind}` : range.kind;
      }
    }
    // 何も選ばずに［太字］を押したあとの、中身の無い対。打つ前から隠す
    if (empty?.line === n) marks.fill("nmk", empty.at - 2, empty.at + 2);
    const runs: NoteRun[] = [];
    for (let i = 0; i < line.length; i++) {
      const last = runs[runs.length - 1];
      if (last && last.cls === marks[i]) last.text += line[i];
      else runs.push({ cls: marks[i]!, text: line[i]! });
    }
    const names = ["nl", `nl-${info.kind}`];
    if (inNumber) names.push("nl-innum");
    if (info.kind === "text" && RAW.some((pattern) => pattern.test(line))) names.push("nl-raw");
    // 段落の切れ目の空行は低く見せる。空行が続くときの2つ目からと、いま書き足す終わりの行は、ふつうの高さのまま
    if (info.kind === "text" && blank(n) && n > 0 && !blank(n - 1) && n < lines.length - 1) names.push("nl-gap");
    return { cls: names.join(" "), num: info.num, depth: info.depth ?? 0, runs };
  });
}

/** 隠す記号の範囲（行の中の位置。続くものは1つにする） */
export function hiddenSpans(shape: NoteLineShape): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  let at = 0;
  for (const run of shape.runs) {
    if (run.cls === "nmk") spans.push({ start: at, end: at + run.text.length });
    at += run.text.length;
  }
  return spans;
}

/**
 * カーソルが隠した記号の中に来たときの、置き直す先（行の中の位置）。記号の中でなければそのまま。
 * 行の頭の記号の中なら、見えている字の頭へ。文の中の記号は、進んでいた向きの端へ
 */
export function settleCaret(shape: NoteLineShape, at: number, backward: boolean): number {
  for (const span of hiddenSpans(shape)) {
    if (span.start === 0 && shape.cls.match(/nl-(h2|h3|quote|bullet|num|cont)/) && at < span.end) return span.end;
    if (at > span.start && at < span.end) return backward ? span.start : span.end;
  }
  return at;
}
