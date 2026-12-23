import { KEEP_WORD_SCHEMA_VERSION, detectJsonFileFormat, formatJsonForFile, parseKeepWordSet } from "../shared";
import { ledgerShapeProblem } from "./ledgerShapeGate";

/**
 * **同期でぶつかった指摘対象外の記録（`設定/keep_words.json`）を、両側の足した・外したを当てて合わせる**（2026-12-24。母艦の決め。
 * 呼ぶのは `syncConflict.ts`。原稿の合わせには使わない）。どちらかを選ぶ形だと、もう片方で足した語が入らなかった。
 *
 * - 両側の足しは両方残す・片側だけの外しは外す・片側が外して片側が書き換えたら残す
 * - 同じ語を両側が違うように足した・書き換えたら、語は1つにして理由を両方残す（足した日は早いほう）
 * - 祖先が無い（両方の端末が初めて作った）ときは、外したとは数えない
 * - どれかが壊れている・新しい形・理由と日付のほかの欄が両側で違うように変わったら undefined（いつもどおり作者が選ぶ）
 * - 並びと改行の形はあちらに合わせ（字下げはほかの台帳と同じ2つ）、こちらだけの語を後ろへ足す。こちらから足す物が何も無ければ、あちらの字をそのまま返す
 */
type Fields = Record<string, unknown>;

interface Parsed {
  /** `words` のほかの欄 */
  rest: Fields;
  words: Map<string, { entry: unknown; fields: Fields }>;
}

/** 欄の並びが違っても同じ字にする */
const keyOf = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item
  ) ?? "";
const same = (a: unknown, b: unknown) => keyOf(a) === keyOf(b);

/** 比べる形。字だけの語と、理由・日付が空の語は同じ（パソコン版が書き直すと、字だけの語がその形になる） */
function fieldsOf(entry: unknown): Fields {
  if (typeof entry === "string") return { word: entry.trim() };
  const fields: Fields = { ...(entry as Fields), word: String((entry as Fields).word).trim() };
  for (const key of ["note", "addedAt"]) if (fields[key] === "") delete fields[key];
  return fields;
}

function parse(text: string): Parsed | undefined {
  try {
    if (ledgerShapeProblem("指摘対象外", text, KEEP_WORD_SCHEMA_VERSION)) return undefined;
    const raw = JSON.parse(text) as Fields;
    parseKeepWordSet(raw);
    const { words: list, ...rest } = raw;
    const words: Parsed["words"] = new Map();
    for (const entry of list as unknown[]) {
      const word = typeof entry === "string" ? entry : (entry as Fields).word;
      // 語の読めない項目がある記録は合わせない（黙って落とさない）
      if (typeof word !== "string" || !word.trim()) return undefined;
      if (!words.has(word.trim())) words.set(word.trim(), { entry, fields: fieldsOf(entry) });
    }
    return { rest, words };
  } catch {
    return undefined;
  }
}

/** 欄ごとに合わせる。両側が違うように変えた欄は `clash` が決める（決められなければ undefined で、全体をやめる） */
function mergeFields(base: Fields | undefined, ours: Fields, theirs: Fields, clash: (key: string, ours: unknown, theirs: unknown) => unknown): Fields | undefined {
  const merged: Fields = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    const [b, o, t] = [base?.[key], ours[key], theirs[key]];
    let value: unknown;
    // こちらが変えていなければあちら、あちらが変えていなければこちら（消していれば undefined で、欄を置かない）
    if (same(o, t) || same(o, b)) value = t;
    else if (same(t, b)) value = o;
    else {
      value = clash(key, o, t);
      if (value === undefined) return undefined;
    }
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

/** 理由は両方残し、足した日は早いほう。片側が消して片側が書き換えたなら、残っているほう */
function wordClash(key: string, ours: unknown, theirs: unknown): unknown {
  if (key !== "note" && key !== "addedAt") return undefined;
  if (ours === undefined || theirs === undefined) return ours ?? theirs;
  if (typeof ours !== "string" || typeof theirs !== "string") return undefined;
  if (key === "addedAt") return ours < theirs ? ours : theirs;
  return theirs.includes(ours) ? theirs : ours.includes(theirs) ? ours : `${theirs}／${ours}`;
}

export function mergeKeepWordTexts(baseText: string | undefined, oursText: string, theirsText: string): string | undefined {
  const base = baseText === undefined ? undefined : parse(baseText);
  const ours = parse(oursText);
  const theirs = parse(theirsText);
  if (!ours || !theirs || (baseText !== undefined && !base)) return undefined;
  const rest = mergeFields(base?.rest, ours.rest, theirs.rest, () => undefined);
  if (!rest) return undefined;

  const words: unknown[] = [];
  let changed = !same(rest, theirs.rest);
  for (const [word, their] of theirs.words) {
    const mine = ours.words.get(word);
    const before = base?.words.get(word);
    if (!mine) {
      // こちらが外した：あちらが書き換えていなければ外す
      if (before && same(before.fields, their.fields)) changed = true;
      else words.push(their.entry);
      continue;
    }
    const merged = mergeFields(before?.fields, mine.fields, their.fields, wordClash);
    if (!merged) return undefined;
    if (same(merged, their.fields)) words.push(their.entry);
    else {
      words.push(same(merged, mine.fields) ? mine.entry : merged);
      changed = true;
    }
  }
  for (const [word, mine] of ours.words) {
    if (theirs.words.has(word)) continue;
    const before = base?.words.get(word);
    // あちらが外した：こちらが書き換えていなければ外す
    if (before && same(before.fields, mine.fields)) continue;
    words.push(mine.entry);
    changed = true;
  }
  if (!changed) return theirsText;
  return formatJsonForFile({ ...rest, words }, detectJsonFileFormat(new TextEncoder().encode(theirsText)));
}
