import { KEEP_WORD_SCHEMA_VERSION, detectJsonFileFormat, formatJsonForFile, parseKeepWordSet } from "../shared";

/**
 * **同期でぶつかった指摘対象外の記録（`設定/keep_words.json`）を、語で足し合わせる**（2026-12-24）。呼ぶのは `syncConflict.ts`。
 * 原稿の合わせには使わない。どちらかを選ぶ形だと、もう片方で足した語が入らなかった。
 *
 * 決まりは統合の `core/settingsConflictRule.ts` の `decideAllowedFacts`（矛盾検知の［これは意図的］の控え）と同じ。統合も同じ決まりで
 * この記録を合わせるので、**同じ入力で同じ結果になるように、例を `test/fixtures/keepWordMergeCases.json` で共有する**。
 * 守ることは2つ：**外した語を黙って戻さない・足した語を黙って消さない**。どちらになるかを言えないものは決めずに作者が選ぶ。
 *
 * - 両側の足しは両方残す・片側の外しは外す。並びは、分かれる前の順 → こちらで足した分 → あちらで足した分
 * - 片側が外して片側が書き換えた・同じ語の中身が両側で違い、足した日の新しいほうを決められない → 訊く
 * - 分かれる前の記録が在るのに読めない → 訊く（無いのとは違う。片側にしか無い語が、足したのか外したのか決められない）
 * - 並びだけの違いは、違いに数えない（2台が別々に合わせると並びが逆になり、書き直すと中身が行き来する）
 * - 語の無い項目・同じ語の2件目・知らない欄は、消さずに残す
 *
 * 統合の控えと違うのは比べ方だけ：字だけの語・理由と日付の空や前後の空白・字でない値は、違いに数えない（パソコン版は、書き直すとその形に替える）
 */
export type KeepWordDecision = { side: "ours" | "theirs" } | { side: "merged"; text: string } | { side: "conflict" };

type Fields = Record<string, unknown>;

interface Side {
  raw: Fields;
  /** 効いている語 → 生の項目 */
  words: Map<string, unknown>;
  /** 読み飛ばした項目（語の無い項目・同じ語の2件目）。生のまま */
  skipped: unknown[];
}

const CONFLICT = { side: "conflict" } as const;
const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

/** 比べるための字。欄の並びの違いを、値の違いと読まない */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) => (isRecord(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1))) : inner)) ?? "";
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

const wordOf = (entry: unknown): string => {
  const word = typeof entry === "string" ? entry : isRecord(entry) ? entry.word : undefined;
  return typeof word === "string" ? word.trim() : "";
};

/** 語の中身を比べる形。パソコン版が書き直したときに変わる分（字だけの語・理由と日付の前後の空白・字でない値）は、違いに数えない */
function shapeOf(entry: unknown): unknown {
  if (entry === undefined) return undefined;
  const fields: Fields = { ...(isRecord(entry) ? entry : {}), word: wordOf(entry) };
  for (const key of ["note", "addedAt"]) {
    const value = typeof fields[key] === "string" ? fields[key].trim() : "";
    if (value) fields[key] = value;
    else delete fields[key];
  }
  return fields;
}
const sameWord = (a: unknown, b: unknown): boolean => same(shapeOf(a), shapeOf(b));

/** 読む。読めない・形が違う・知らない新しい形なら undefined（直さない） */
function read(text: string): Side | undefined {
  try {
    const raw: unknown = JSON.parse(text);
    if (!isRecord(raw)) return undefined;
    const version = raw.schemaVersion;
    if (version !== undefined && (typeof version !== "number" || version > KEEP_WORD_SCHEMA_VERSION)) return undefined;
    // 読めるかどうかの線引きは、アプリが読むときと同じ関数に任せる
    parseKeepWordSet(raw);
    const words = new Map<string, unknown>();
    const skipped: unknown[] = [];
    for (const entry of raw.words as unknown[]) {
      const word = wordOf(entry);
      if (!word || words.has(word)) skipped.push(entry);
      else words.set(word, entry);
    }
    return { raw, words, skipped };
  } catch {
    return undefined;
  }
}

/** 並びを問わず、同じ中身か */
function sameSide(a: Side, b: Side): boolean {
  const shape = (side: Side) => [{ ...side.raw, words: null }, [...side.words.values()].map((entry) => stable(shapeOf(entry))).sort(), side.skipped.map(stable).sort()];
  return same(shape(a), shape(b));
}

function timeOf(entry: unknown): number | undefined {
  const at = isRecord(entry) && typeof entry.addedAt === "string" && entry.addedAt.trim() ? Date.parse(entry.addedAt.trim()) : Number.NaN;
  return Number.isNaN(at) ? undefined : at;
}

/** 同じ語の決め方。`value` が undefined なら外したまま。決められなければ undefined を返す */
function pickWord(b: unknown, o: unknown, t: unknown): { value: unknown } | undefined {
  if (sameWord(o, t) || sameWord(b, t)) return { value: o };
  if (sameWord(b, o)) return { value: t };
  // 片側が外して、片側が書き換えた
  if (o === undefined || t === undefined) return undefined;
  const [ours, theirs] = [timeOf(o), timeOf(t)];
  if (ours === undefined || theirs === undefined || ours === theirs) return undefined;
  return { value: ours > theirs ? o : t };
}

/** 読み飛ばした項目は、同じ中身の件数で見る。片側だけが増減したならその件数、両側とも変えたなら多いほう */
function mergeSkipped(base: readonly unknown[], ours: readonly unknown[], theirs: readonly unknown[]): unknown[] {
  const count = (items: readonly unknown[], text: string) => items.filter((item) => stable(item) === text).length;
  const merged: unknown[] = [];
  const seen = new Set<string>();
  for (const item of [...base, ...ours, ...theirs]) {
    const text = stable(item);
    if (seen.has(text)) continue;
    seen.add(text);
    const [b, o, t] = [count(base, text), count(ours, text), count(theirs, text)];
    for (let left = b === o ? t : b === t ? o : Math.max(o, t); left > 0; left--) merged.push(item);
  }
  return merged;
}

function mergeSides(base: Side | undefined, ours: Side, theirs: Side): Side | undefined {
  const words = new Map<string, unknown>();
  for (const word of new Set([...(base?.words.keys() ?? []), ...ours.words.keys(), ...theirs.words.keys()])) {
    const picked = pickWord(base?.words.get(word), ours.words.get(word), theirs.words.get(word));
    if (!picked) return undefined;
    if (picked.value !== undefined) words.set(word, picked.value);
  }
  const skipped = mergeSkipped(base?.skipped ?? [], ours.skipped, theirs.skipped);
  // 外した語の2件目が残ると、次に読んだとき1件目として効き直す
  if (skipped.some((entry) => wordOf(entry) !== "" && !words.has(wordOf(entry)))) return undefined;

  const raw: Fields = {};
  for (const key of new Set([...Object.keys(ours.raw), ...Object.keys(theirs.raw)])) {
    if (key === "words") {
      raw[key] = [...words.values(), ...skipped];
      continue;
    }
    const [b, o, t] = [base?.raw[key], ours.raw[key], theirs.raw[key]];
    if (!same(o, t) && !same(b, t) && !same(b, o)) return undefined;
    // 片側で消した欄は、消えたままにする
    const value = same(o, t) || same(b, t) ? o : t;
    if (value !== undefined) raw[key] = value;
  }
  return { raw, words, skipped };
}

/** `baseUnreadable` は、分かれる前の記録が在ると分かっているのに中身を取り出せなかった印（`base` は渡さない） */
export function decideKeepWords(input: { base?: string; baseUnreadable?: boolean; ours: string; theirs: string }): KeepWordDecision {
  const ours = read(input.ours);
  const theirs = read(input.theirs);
  if (!ours || !theirs) return CONFLICT;
  if (sameSide(ours, theirs)) return { side: "ours" };
  const base = input.base === undefined ? undefined : read(input.base);
  if (input.baseUnreadable === true || (input.base !== undefined && !base)) return CONFLICT;
  const merged = mergeSides(base, ours, theirs);
  if (!merged) return CONFLICT;
  if (sameSide(merged, ours)) return { side: "ours" };
  if (sameSide(merged, theirs)) return { side: "theirs" };
  return { side: "merged", text: formatJsonForFile(merged.raw, detectJsonFileFormat(new TextEncoder().encode(input.ours))) };
}

/** 並びを問わず、同じ中身の記録か（どちらかを読めなければ false） */
export function sameKeepWords(a: string, b: string): boolean {
  const [left, right] = [read(a), read(b)];
  return left !== undefined && right !== undefined && sameSide(left, right);
}
