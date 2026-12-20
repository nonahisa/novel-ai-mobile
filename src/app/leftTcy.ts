import { tcyRuns, type TcyRun } from "../shared";
import type { TermSpan } from "./termHighlight";

/**
 * **左の欄（既定）の縦書きで、半角の1〜2字を立てる（縦中横）**（0.9.41。2026-12-14 作者の頼み・12-19「案２だけど
 * ３時がちょっと重なってます」・12-20「小：細いすき間」。引継ぎ書 330章。試作 `docs/試作/縦中横の案2.html`）。
 *
 * 左の欄で見えている字は、textarea の裏の色の層（`episodeScreen.ts` の mountTermBackdrop）が描いている。textarea の字は寝た
 * ままなので、**並びの長さと折り返しを textarea と同じに保つ**。違うと、カーソルと選びが字からずれる：
 *
 * - 立てた字は行の中にふつうに置き、前後の余白（`margin-inline`）で、寝かせた長さにそろえる（絶対位置は iOS で崩れる）
 * - 1字だけの立てた字は、寝かせた場所より長くて前後の字に触れる。前後に間を足すと並びが変わるので、まわりの字の**描く位置だけ**を
 *   よけさせる（`position: relative`）。隣と 0.1em 空け、離れるほど小さくして、4字目で元へ戻す
 * - ブラウザーは立てた字を1つの物として折り返すので、禁則や列の端の判じ方が textarea と少し違う（2026-12-20 に測った。76通りの高さの
 *   うち15通りほどで列がずれた）。立てた字のある段落だけ、寝た字のままの写しで折り返しの位置を測り、その位置で列を切る（`<br>`）
 * - 「3月5日」のように続くときは、「月」が両側から押されて動けない。続きをひとまとまりに見て、真ん中から外へ順に広げる
 */

/**
 * 立てた1字と隣の字の間に足す間（字の大きさに対する割合。作者の答え「小」）。数字の分。寝た幅が数字より狭い字（「!」など）は、
 * 場所からのはみ出しが大きいので、その分を足す（{@link AwayOf}。2026-12-20 Mac：「あ!い」の「あ」と「!」が触れた）
 */
export const AWAY_EM = 0.1;
/** まとまりの端の字が動いてよい量（カーソルとのずれの上限） */
export const AWAY_MAX_EM = 0.35;
/**
 * 段落の頭（字下げのすぐ後ろを含む）から始まるまとまりの、上へ・下へ動いてよい量。上へ広げると、頭の字が隣の段落より高くなり、
 * 字下げが浅く見える（2026-12-20 Mac：「　1年2月3日4時…」の「1」が約10px 高かった）
 */
export const HEAD_UP_EM = AWAY_EM / 2;
export const HEAD_DOWN_EM = 0.45;
/** まとまりの外で、元の位置へ戻していく1字あたりの量（ほかのまとまりの、間を空けた所では戻さない。空けた間が縮む） */
const BACK_EM = AWAY_EM / 3;
/** 「、」の後ろなど、もともと半字ぶん空いている所で戻してよい量（両側のまとまりが使っても、空きの中に収まる） */
const BACK_OPEN_EM = 0.2;

/** 半角の字（寝ている並び）と改行。よけさせず、ここでまとまりを切る */
const HARD = /[!-~｡-ﾟ\n]/;
/** 後ろの半分が空いている字（この後ろの立てた字とは触れない） */
const OPEN_AFTER = /[\s　、。，．」』）】〕〉》｝］]/;
/** 前の半分が空いている字（この前の立てた字とは触れない） */
const OPEN_BEFORE = /[\s　「『（【〔〈《｛［]/;

/** 立てた1字のまわりに足す間（em）。字ごと */
export type AwayOf = (text: string) => number;

/** 位置ごとの、描く位置のよけ（em。負は前＝縦書きの上へ）。立てた字は頭の位置で引く。よけない字は入れない */
export function awayShifts(text: string, runs: readonly TcyRun[], awayOf: AwayOf = () => AWAY_EM): Map<number, number> {
  const shifts = new Map<number, number>();
  const runAt = new Map(runs.map((run) => [run.start, run]));
  let done = -1;
  for (const first of runs) {
    if (first.start < done) continue;
    // この立てた字を含む、半角の並びと改行で区切られた一続き
    let from = first.start;
    while (from > 0 && !HARD.test(text[from - 1]!)) from -= 1;
    const units: { at: number; one: string; char: string }[] = [];
    let i = from;
    while (i < text.length) {
      const run = runAt.get(i);
      if (run) {
        units.push({ at: i, one: run.end - run.start === 1 ? text[i]! : "", char: "" });
        i = run.end;
      } else if (HARD.test(text[i]!)) break;
      else units.push({ at: i, one: "", char: text[i]! }), (i += 1);
    }
    done = i;
    /** k 番目と k+1 番目の間に足す間（要らなければ 0） */
    const need = (k: number): number => {
      const a = units[k];
      const b = units[k + 1];
      if (!a || !b) return 0;
      return Math.max(a.one && !OPEN_BEFORE.test(b.char) ? awayOf(a.one) : 0, b.one && !OPEN_AFTER.test(a.char) ? awayOf(b.one) : 0);
    };
    /** k 番目と k+1 番目の間で、元の位置へ戻してよい量 */
    const back = (k: number): number => {
      if (need(k)) return 0;
      return OPEN_AFTER.test(units[k]!.char) || OPEN_BEFORE.test(units[k + 1]!.char) ? BACK_OPEN_EM : BACK_EM;
    };
    const offsets = new Array<number>(units.length).fill(0);
    for (let k = 0; k < units.length - 1; k += 1) {
      if (!need(k)) continue;
      let last = k;
      let total = need(k);
      while (need(last + 1)) total += need((last += 1));
      // k 〜 last+1 番目がひとまとまり。真ん中から外へ順に広げる
      const head = from === 0 || text[from - 1] === "\n" ? units.slice(0, k).every((unit) => /\s/.test(unit.char)) : false;
      const scale = Math.min(1, (head ? HEAD_UP_EM + HEAD_DOWN_EM : 2 * AWAY_MAX_EM) / total);
      const up = head ? Math.min(HEAD_UP_EM, (total * scale) / 2) : (total * scale) / 2;
      const down = total * scale - up;
      let sum = -up;
      for (let n = k; n <= last + 1; n += 1) {
        offsets[n]! += sum;
        sum += need(n) * scale;
      }
      for (let n = k - 1, rest = up; n >= 0; n -= 1) {
        rest -= back(n);
        if (rest < 0.001) break;
        offsets[n]! -= rest;
      }
      for (let n = last + 2, rest = down; n < units.length; n += 1) {
        rest -= back(n - 1);
        if (rest < 0.001) break;
        offsets[n]! += rest;
      }
      k = last;
    }
    units.forEach((unit, n) => {
      if (Math.abs(offsets[n]!) > 0.001) shifts.set(unit.at, offsets[n]!);
    });
  }
  return shifts;
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 立てた字の前後の余白（px）。寝かせた長さと立てた長さの差の半分 */
export type GapOf = (text: string) => number;

/**
 * 裏の層の1段落（改行を含まない）の中身。用語の色（`spans`。段落の頭からの位置）と、立てた字（`runs`）を重ねて描く。
 * 立てた字の途中で用語が始まる・終わるときは、立てた字ごと色を付ける（途中で切ると立てられない）。
 * 立てた字があるなら、ブラウザーに折り返させず、`breaks`（列の変わり目）で列を切る（層の `.columns`）
 */
export function paragraphHtml(text: string, spans: readonly TermSpan[], runs: readonly TcyRun[], gapOf: GapOf, breaks: readonly number[], awayOf?: AwayOf): string {
  const shifts = awayShifts(text, runs, awayOf);
  const runAt = new Map(runs.map((run) => [run.start, run]));
  const cuts = new Set(breaks);
  // 立てた字・よけた字・列の変わり目の位置（前から順）
  const order = [...new Set([...shifts.keys(), ...runAt.keys(), ...cuts])].sort((a, b) => a - b);
  let next = 0;
  const part = (from: number, to: number): string => {
    let html = "";
    let at = from;
    while (next < order.length && order[next]! < to) {
      const i = order[next]!;
      next += 1;
      if (i < at) continue;
      html += escapeHtml(text.slice(at, i));
      if (cuts.has(i)) html += "<br>";
      const run = runAt.get(i);
      const shift = shifts.get(i);
      const top = shift ? `top:${shift.toFixed(3)}em` : "";
      const end = run ? run.end : shift ? i + 1 : i;
      const body = escapeHtml(text.slice(i, end));
      if (run) html += `<span class="tcy${shift ? " away" : ""}" style="margin-inline:${gapOf(text.slice(i, end)).toFixed(2)}px${top ? `;${top}` : ""}">${body}</span>`;
      else if (shift) html += `<span class="away" style="${top}">${body}</span>`;
      at = end;
    }
    return html + escapeHtml(text.slice(at, to));
  };
  // 2字の立てた字の、真ん中の位置（ここで用語が始まる・終わるなら、立てた字ごとにする）
  const middle = new Map(runs.filter((run) => run.end - run.start === 2).map((run) => [run.start + 1, run]));
  let html = "";
  let at = 0;
  for (const span of spans) {
    const start = middle.get(span.start)?.start ?? span.start;
    const end = middle.get(span.end)?.end ?? span.end;
    if (start < at || end <= start) continue;
    html += part(at, start);
    html += `<span class="term-${span.kind}">${part(start, end)}</span>`;
    at = end;
  }
  return html + part(at, text.length);
}

/** 段落（改行で区切った1つずつ）と、その中の用語（段落の頭からの位置。改行をまたぐ用語は、段落ごとに切る） */
export function splitParagraphs(text: string, spans: readonly TermSpan[]): { text: string; spans: TermSpan[] }[] {
  let start = 0;
  let first = 0;
  return text.split("\n").map((line) => {
    const end = start + line.length;
    while (first < spans.length && spans[first]!.end <= start) first += 1;
    const mine: TermSpan[] = [];
    for (let k = first; k < spans.length && spans[k]!.start < end; k += 1) {
      const from = Math.max(0, spans[k]!.start - start);
      const to = Math.min(line.length, spans[k]!.end - start);
      if (to > from) mine.push({ ...spans[k]!, start: from, end: to });
    }
    start = end + 1;
    return { text: line, spans: mine };
  });
}

interface Drawn {
  text: string;
  terms: string;
  last: boolean;
  /** 立てた字があれば、描いたときの欄の形（高さ・書体）。無ければ "" */
  look: string;
}

/**
 * **裏の層を、段落ごとの箱で描く**（0.9.41）。変わった段落の箱だけを入れ替える（長い本文で1字打つたびに全部を並べ直すと重い。
 * 2026-12-20 に約8万字で測った）。段落はいつも列の頭から始まるので、箱に分けても並びは textarea と変わらない。
 * 箱の字は段落と改行（層の字をつなぐと本文と同じ）
 */
export interface BackdropPainter {
  paint(text: string, spans: readonly TermSpan[]): void;
  /** 書体を読み込み終えた（長さを測り直す） */
  forget(): void;
  /** 本文の位置 `offset` のカーソルを、よけさせた字と字の間に描くためのずらし（px。縦書きで下が正） */
  caretShift(text: string, offset: number): number;
}

export function createBackdropPainter(layer: HTMLElement, area: HTMLElement): BackdropPainter {
  const gaps = createTcyGaps(layer);
  let drawn: Drawn[] = [];
  let wasVertical: boolean | undefined;
  let fonts = 0;
  /** 欄のいまの形（高さ・書体）。変わったら測り直す */
  const lookNow = (): { look: string; size: number } => {
    const style = getComputedStyle(layer);
    return {
      look: [fonts, area.clientHeight, style.paddingTop, style.paddingBottom, style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight].join("|"),
      size: parseFloat(style.fontSize) || 16,
    };
  };
  /** 立てる字の余白と、1字のまわりに足す間。間は、寝た幅が数字より狭い分（場所からよけいにはみ出す分）だけ数字より広くする */
  const sizesOf = (texts: readonly string[], look: string, size: number): { gapOf: GapOf; awayOf: AwayOf } => {
    const gapOf = gaps.measure(texts.length ? [...texts, "0"] : texts, look);
    return { gapOf, awayOf: (one) => AWAY_EM + Math.max(0, gapOf("0") - gapOf(one)) / size };
  };
  return {
    paint(text, spans) {
      const vertical = layer.classList.contains("vertical");
      const { look, size } = lookNow();
      if (vertical !== wasVertical || layer.children.length !== drawn.length) {
        layer.replaceChildren();
        drawn = [];
      }
      wasVertical = vertical;
      const parts = splitParagraphs(text, spans);
      const terms = parts.map((part) => part.spans.map((span) => `${span.start}-${span.end}${span.kind}`).join());
      const same = (was: Drawn | undefined, n: number): boolean =>
        was !== undefined && was.text === parts[n]!.text && was.terms === terms[n] && was.last === (n === parts.length - 1) && (was.look === "" || was.look === look);
      // 前と後ろの同じ段落は残す。間の数が同じなら、間も違う箱だけを入れ替える
      let head = 0;
      while (head < parts.length && head < drawn.length && same(drawn[head], head)) head += 1;
      let tail = 0;
      while (tail < parts.length - head && tail < drawn.length - head && same(drawn[drawn.length - 1 - tail], parts.length - 1 - tail)) tail += 1;
      const inPlace = parts.length === drawn.length;
      const todo: { n: number; runs: TcyRun[] }[] = [];
      for (let n = head; n < parts.length - tail; n += 1) {
        if (inPlace && same(drawn[n], n)) continue;
        todo.push({ n, runs: vertical ? tcyRuns(parts[n]!.text) : [] });
      }
      const standing = todo.filter((item) => item.runs.length);
      const { gapOf, awayOf } = sizesOf(standing.flatMap(({ n, runs }) => runs.map((run) => parts[n]!.text.slice(run.start, run.end))), look, size);
      const breaks = measureColumns(layer, area, [...new Set(standing.map(({ n }) => parts[n]!.text))]);
      const fresh = todo.map(({ n, runs }) => {
        const box = document.createElement("div");
        const last = n === parts.length - 1;
        const line = parts[n]!.text;
        if (runs.length) box.className = "columns";
        // 終わりの改行のあとにも行があることを、textarea と同じに見せる（空の終わりの段落には幅の無い字を置く）
        box.innerHTML = paragraphHtml(line, parts[n]!.spans, runs, gapOf, breaks.get(line) ?? [], awayOf) + (last ? (line ? "" : "\u200b") : "\n");
        return { n, box, record: { text: line, terms: terms[n]!, last, look: runs.length ? look : "" } satisfies Drawn };
      });
      if (inPlace) {
        for (const { n, box, record } of fresh) {
          layer.children[n]!.replaceWith(box);
          drawn[n] = record;
        }
        return;
      }
      const gone = Array.from(layer.children).slice(head, drawn.length - tail);
      const after = layer.children[drawn.length - tail] ?? null;
      for (const box of gone) box.remove();
      const bundle = document.createDocumentFragment();
      for (const { box } of fresh) bundle.append(box);
      layer.insertBefore(bundle, after);
      drawn = [...drawn.slice(0, head), ...fresh.map((item) => item.record), ...drawn.slice(drawn.length - tail)];
    },
    forget() {
      fonts += 1;
    },
    caretShift(text, offset) {
      if (!layer.classList.contains("vertical")) return 0;
      const start = text.lastIndexOf("\n", offset - 1) + 1;
      const found = text.indexOf("\n", offset);
      const line = text.slice(start, found < 0 ? text.length : found);
      const runs = tcyRuns(line);
      if (!runs.length) return 0;
      const { look, size } = lookNow();
      const { gapOf, awayOf } = sizesOf(runs.map((run) => line.slice(run.start, run.end)), look, size);
      return caretShiftEm(line, offset - start, runs, awayOf, (one) => -gapOf(one) / size) * size;
    },
  };
}

/** 立てた字の箱（1em）の上下の、字の無い所の見積もり（em） */
const INK_MARGIN_EM = 0.14;

/**
 * 段落の位置 `at` のカーソルのずらし（em）：前の字の見えている終わりと、次の字の見えている頭の、真ん中。`over` は立てた1字の箱が
 * 場所から片側にはみ出す長さ（em）。立てた2字の途中はずらさない
 */
export function caretShiftEm(text: string, at: number, runs: readonly TcyRun[], awayOf: AwayOf, over: (one: string) => number): number {
  if (runs.some((run) => run.start < at && at < run.end)) return 0;
  const shifts = awayShifts(text, runs, awayOf);
  const spill = (run: TcyRun | undefined) => (run && run.end - run.start === 1 ? Math.max(0, over(text[run.start]!) - INK_MARGIN_EM) : 0);
  const prev = runs.find((run) => run.end === at);
  const next = runs.find((run) => run.start === at);
  const ends: number[] = [];
  if (at > 0) ends.push((shifts.get(prev ? prev.start : at - 1) ?? 0) + spill(prev));
  if (at < text.length) ends.push((shifts.get(at) ?? 0) - spill(next));
  return ends.length ? ends.reduce((a, b) => a + b, 0) / ends.length : 0;
}

/**
 * 寝かせた長さと立てた長さを測る（縦書きの裏の層と同じ字の形の箱を、画面の外に置いて測り、すぐ消す）。
 * 欄の形（`look`。書体・字の大きさ）が同じあいだは覚えておく
 */
function createTcyGaps(layer: HTMLElement): { measure(texts: readonly string[], look: string): GapOf } {
  const known = new Map<string, number>();
  let was = "";
  return {
    measure(texts, look) {
      if (look !== was) known.clear();
      was = look;
      const fresh = [...new Set(texts)].filter((text) => !known.has(text));
      if (fresh.length) {
        const box = emptyCopy(layer, "height:auto;padding:0");
        box.innerHTML = fresh.map((text) => `<div><span>${escapeHtml(text)}</span></div><div><span class="tcy">${escapeHtml(text)}</span></div>`).join("");
        layer.after(box);
        const boxes = box.querySelectorAll("span");
        fresh.forEach((text, n) => {
          known.set(text, (boxes[n * 2]!.getBoundingClientRect().height - boxes[n * 2 + 1]!.getBoundingClientRect().height) / 2);
        });
        box.remove();
      }
      return (text) => known.get(text) ?? 0;
    },
  };
}

/** 裏の層と同じ見た目の空の箱（画面の外・見えない） */
function emptyCopy(layer: HTMLElement, css: string): HTMLElement {
  const box = layer.cloneNode(false) as HTMLElement;
  box.removeAttribute("id");
  box.style.cssText = `position:fixed;left:-99999px;top:0;width:auto;min-height:0;overflow:hidden;visibility:hidden;${css}`;
  return box;
}

/**
 * 段落の折り返しの位置（2列目からの列の頭。段落の頭からの位置）を測る。textarea と同じ高さの写しに、寝た字のまま並べて読み、
 * すぐ消す。段落はいつも列の頭から始まるので、段落だけを並べればよい
 */
function measureColumns(layer: HTMLElement, area: HTMLElement, paragraphs: readonly string[]): Map<string, readonly number[]> {
  const found = new Map<string, readonly number[]>();
  if (!paragraphs.length) return found;
  const box = emptyCopy(layer, `height:${area.clientHeight}px`);
  for (const paragraph of paragraphs) {
    const div = document.createElement("div");
    div.textContent = paragraph;
    box.append(div);
  }
  layer.after(box);
  const range = document.createRange();
  paragraphs.forEach((paragraph, n) => found.set(paragraph, columnStarts(box.children[n]!.firstChild as Text, range)));
  box.remove();
  return found;
}

/** 縦書きの1つの字の並びで、2列目からの列の頭の位置（列は右から左へ進む。同じ列の字は横の位置が同じ） */
function columnStarts(node: Text, range: Range): number[] {
  const middleX = (i: number): number => {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const rect = range.getBoundingClientRect();
    return (rect.left + rect.right) / 2;
  };
  const length = node.length;
  const starts: number[] = [];
  if (!length) return starts;
  let column = middleX(0);
  const last = middleX(length - 1);
  let from = 0;
  while (column - last > 2) {
    // from は今の列、hi は後ろの列。境を半分ずつ探す
    let lo = from;
    let hi = length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (column - middleX(mid) > 2) hi = mid;
      else lo = mid;
    }
    starts.push(hi);
    from = hi;
    column = middleX(hi);
  }
  return starts;
}
