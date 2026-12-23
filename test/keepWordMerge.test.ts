import { describe, expect, it, test } from "vitest";
import { decideSettingsConflict } from "novel-ai-assistant/src/core/settingsConflictRule";
import { decideKeepWords, sameKeepWords } from "../src/platform/keepWordMerge";
import shared from "./fixtures/keepWordMergeCases.json";

/** 同期でぶつかった指摘対象外の記録の合わせ方。例は統合と共有する（決まりは統合の `decideAllowedFacts` と同じ） */
interface Case {
  name: string;
  base?: unknown;
  baseUnreadable?: boolean;
  ours: unknown;
  theirs: unknown;
  side: string;
  words?: unknown[];
  swap: boolean;
}
const fileOf = (value: unknown) => (typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
const inputOf = ({ base, baseUnreadable, ours, theirs }: Case) => ({ ...(base === undefined ? {} : { base: fileOf(base) }), ...(baseUnreadable ? { baseUnreadable } : {}), ours: fileOf(ours), theirs: fileOf(theirs) });
const wordsOf = (decision: ReturnType<typeof decideKeepWords>) => (decision.side === "merged" ? (JSON.parse(decision.text) as { words: unknown[] }).words : undefined);

describe("統合と共有する例", () => {
  test.each(shared.cases as Case[])("$name", (item) => {
    const input = inputOf(item);
    const decision = decideKeepWords(input);
    expect(decision.side).toBe(item.side);
    expect(wordsOf(decision)).toEqual(item.words);
    if (!item.swap) return;
    const swapped = decideKeepWords({ ...input, ours: input.theirs, theirs: input.ours });
    expect(swapped.side).toBe(item.side);
    const sorted = (list: unknown[] | undefined) => list?.map((entry) => JSON.stringify(entry)).sort();
    expect(sorted(wordsOf(swapped))).toEqual(sorted(item.words));
  });
});

const w = (word: string, note = "", addedAt = "2026-12-01") => ({ word, note, addedAt });
const text = (...words: unknown[]) => fileOf({ schemaVersion: 1, words });

it("改行と末尾の形は、こちらに合わせる。知らない欄は残す", () => {
  const crlf = (value: string) => value.replace(/\n/g, "\r\n");
  const [base, ours, theirs] = [text(), text(w("はよ")), text(w("ほな"))];
  const expected = text(w("はよ"), w("ほな"));
  expect(decideKeepWords({ base, ours, theirs: crlf(theirs) })).toEqual({ side: "merged", text: expected });
  expect(decideKeepWords({ base, ours: crlf(ours), theirs })).toEqual({ side: "merged", text: crlf(expected) });
  expect(decideKeepWords({ base, ours: ours.trimEnd(), theirs })).toEqual({ side: "merged", text: expected.trimEnd() });
});

it("統合の［これは意図的］の控えの合わせと、同じ入力で同じ答えになる（作り物の入力 4,000組）", () => {
  // 決まった種から作る（落ちたときに同じ組を作り直せる）
  let seed = 20261224;
  const pick = (count: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % count;
  };
  type Item = { memo: string } | { name: string; note: string; at: string };
  const item = (): Item => (pick(9) === 0 ? { memo: "手書き" } : { name: ["甲甲", "乙乙", "丙丙"][pick(3)]!, note: ["", "春", "秋"][pick(3)]!, at: ["2026-12-01", "2026-12-02", "きのう"][pick(3)]! });
  const some = () => Array.from({ length: pick(4) }, item);
  const vary = (list: Item[]) => [...list.filter(() => pick(3) > 0), ...(pick(2) ? some() : [])];
  const seen = { ours: 0, theirs: 0, merged: 0, conflict: 0 };
  for (let round = 0; round < 4000; round++) {
    const base = pick(6) === 0 ? undefined : some();
    const [ours, theirs] = [vary(base ?? []), vary(base ?? [])];
    const mine = (list: Item[]) => fileOf({ schemaVersion: 1, words: list.map((one) => ("memo" in one ? one : { word: one.name, note: one.note, addedAt: one.at })) });
    const facts = (list: Item[]) =>
      fileOf({ schemaVersion: 1, entries: list.map((one) => ("memo" in one ? one : { key: one.name, scope: "value", type: "設定", subject: "人", predicate: one.name, before: "黒", after: one.note || "空", beforeChapter: 1, afterChapter: 3, decidedAt: one.at })) });
    const got = decideKeepWords({ ...(base ? { base: mine(base) } : {}), ours: mine(ours), theirs: mine(theirs) });
    const wanted = decideSettingsConflict({ path: "設定/allowed_fact_contradictions.json", ...(base ? { base: facts(base) } : {}), ours: facts(ours), theirs: facts(theirs) });
    expect(got.side, JSON.stringify({ base, ours, theirs })).toBe(wanted.side);
    seen[got.side]++;
    if (got.side === "merged" && wanted.side === "merged") {
      const names = (JSON.parse(wanted.text) as { entries: { key?: string; memo?: string; after?: string }[] }).entries.map((one) => one.memo ?? `${one.key}${one.after === "空" ? "" : one.after}`);
      expect((JSON.parse(got.text) as { words: { word?: string; memo?: string; note?: string }[] }).words.map((one) => one.memo ?? `${one.word}${one.note}`)).toEqual(names);
    }
  }
  // どの答えも、ちゃんと出ている（見ていないのと同じ、を避ける）
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(100);
});

it("総当たり：足した語は消えず、外した語は戻らない。向きを替えても残る語は同じ。別々に合わせた2つは、もうぶつからない", () => {
  const all = [w("はよ"), w("ほな"), w("せや"), w("あかん")];
  const sets = Array.from({ length: 16 }, (_, bits) => all.filter((_, i) => bits & (1 << i)));
  const has = (list: readonly { word: string }[], word: string) => list.some((item) => item.word === word);
  const result = (base: typeof all | undefined, ours: typeof all, theirs: typeof all) => {
    const decision = decideKeepWords({ ...(base ? { base: text(...base) } : {}), ours: text(...ours), theirs: text(...theirs) });
    expect(decision.side).not.toBe("conflict");
    return decision.side === "merged" ? decision.text : text(...(decision.side === "ours" ? ours : theirs));
  };
  for (const base of [undefined, ...sets])
    for (const ours of sets)
      for (const theirs of sets) {
        const one = result(base, ours, theirs);
        const other = result(base, theirs, ours);
        expect(sameKeepWords(one, other)).toBe(true);
        expect(decideKeepWords({ ...(base ? { base: text(...base) } : {}), ours: one, theirs: other })).toEqual({ side: "ours" });
        const left = (JSON.parse(one) as { words: { word: string }[] }).words;
        for (const { word } of all) {
          const [b, o, t] = [has(base ?? [], word), has(ours, word), has(theirs, word)];
          expect(has(left, word)).toBe(b ? o && t : o || t);
        }
      }
});
