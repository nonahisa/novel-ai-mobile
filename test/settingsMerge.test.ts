import { readFileSync } from "node:fs";
import { describe, expect, it, test } from "vitest";
import { mergeSettingsTexts } from "../src/platform/settingsMerge";

/**
 * 同期でぶつかった設定資料の合わせ。**例は、入れてある統合の部品の中の物をそのまま読む**（2つの製品で同じ答えか。決まりは共通設計書 2.8）。
 * 部品の版を上げて答えが変われば、ここで分かる
 */
interface Case {
  name: string;
  path?: string;
  base?: unknown;
  baseUnreadable?: boolean;
  ours: unknown;
  theirs: unknown;
  side: "ours" | "theirs" | "merged" | "conflict";
  value?: unknown;
  swap?: boolean;
}
const load = (name: string) => JSON.parse(readFileSync(`node_modules/novel-ai-assistant/test/fixtures/${name}.json`, "utf8")) as { groups?: { name: string; cases: Case[] }[]; cases?: Case[] };
const fileText = (value: unknown) => (typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
/** 配列の並びを問わずに比べる形 */
const unordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(unordered).map((one) => JSON.stringify(one)).sort();
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, unordered(inner)]));
};
const settle = (one: Case, path: string) => {
  const text = mergeSettingsTexts({
    path: `書庫/${path}`,
    ...(one.base === undefined ? {} : { base: fileText(one.base) }),
    ...(one.baseUnreadable ? { baseUnreadable: true } : {}),
    ours: fileText(one.ours),
    theirs: fileText(one.theirs),
  });
  return text === undefined ? undefined : unordered(JSON.parse(text));
};
const expected = (one: Case) => (one.side === "conflict" ? undefined : unordered(one.value ?? (one.side === "ours" ? one.ours : one.theirs)));

for (const [file, fallback] of [
  ["settingsRecordMergeCases", ""],
  ["workConfigMergeCases", ".aiwriter/config.json"],
] as const) {
  const { groups, cases } = load(file);
  describe.each(groups ?? [{ name: "作品の設定", cases: cases! }])("$name", ({ cases }) => {
    test.each(cases)("$name", (one) => {
      const path = one.path ?? fallback;
      const result = settle(one, path);
      if (one.side === "conflict") expect(result).toBeUndefined();
      else expect(result).toBeDefined();
      if (one.value !== undefined || one.side !== "merged") expect(result).toEqual(expected(one));
      if (one.swap === false) return;
      expect(settle({ ...one, ours: one.theirs, theirs: one.ours }, path)).toEqual(result);
    });
  });
}

/** 件の一覧（指摘対象外・表記の決めごと・異字同訓の通す字）。例の `words`・`entries` は、合わせたあとの一覧 */
interface ListCase extends Case {
  words?: unknown[];
  entries?: unknown[];
}
const lists = [
  { file: "keep_words.json", listField: "words", cases: load("keepWordMergeCases").cases! as ListCase[] },
  ...(load("keyedListMergeCases") as unknown as { lists: { file: string; listField: string; cases: ListCase[] }[] }).lists,
];
describe.each(lists)("$file", ({ file, listField, cases }) => {
  test.each(cases)("$name", (one) => {
    const path = `設定/${file}`;
    const result = settle(one, path);
    if (one.side === "conflict") expect(result).toBeUndefined();
    else if (one.side === "merged") expect(result).toMatchObject({ [listField]: unordered(one.words ?? one.entries) });
    else expect(result).toEqual(unordered(JSON.parse(fileText(one[one.side]))));
    if (!one.swap) return;
    // 字だけの語（手書き）は、理由と日付が空の語と同じ
    const full = (item: unknown) => (typeof item === "string" && !item.startsWith("{") ? JSON.stringify({ addedAt: "", note: "", word: JSON.parse(item) as string }) : item);
    const listOf = (value: unknown) => ((value as Record<string, unknown[]> | undefined)?.[listField] ?? []).map(full).sort();
    expect(listOf(settle({ ...one, ours: one.theirs, theirs: one.ours }, path))).toEqual(listOf(result));
  });
});

describe("モバイル版の選び", () => {
  const word = (words: unknown[]) => fileText({ schemaVersion: 1, words });
  it("並びだけの違いは、あちらの並びを使う（送っていない変更を作らない）", () => {
    const [a, b] = [{ word: "はよ", note: "", addedAt: "2026-12-01" }, { word: "ほな", note: "", addedAt: "2026-12-02" }];
    expect(mergeSettingsTexts({ path: "設定/keep_words.json", base: word([]), ours: word([a, b]), theirs: word([b, a]) })).toBe(word([b, a]));
  });
  it("並びに意味のある物（年表・章立て・ハッシュタグ）の、こちらだけの並べ替えは捨てない", () => {
    const pretty = (value: unknown) => `${JSON.stringify(value, null, 4)}\n`; // あちらは字下げだけが違う
    const timeline = (timepoints: unknown[]) => ({ schemaVersion: "0.1", timepoints, episodes: [], updatedAt: "2026-12-01T00:00:00.000Z" });
    const [spring, summer] = [{ id: "tp_001", label: "春" }, { id: "tp_002", label: "夏" }];
    const config = (tags: string[]) => ({ schemaVersion: "0.1", workTitle: "坂の局", manuscriptDir: "本文", settingsDir: "設定", createdAt: "2026-12-01T00:00:00.000Z", announce: { hashtags: tags } });
    for (const [path, before, after] of [
      ["設定/timeline.json", timeline([spring, summer]), timeline([summer, spring])],
      [".aiwriter/config.json", config(["小説", "創作"]), config(["創作", "小説"])],
    ] as const) {
      expect(mergeSettingsTexts({ path, base: fileText(before), ours: fileText(after), theirs: pretty(before) }), path).toBe(fileText(after));
      expect(mergeSettingsTexts({ path, base: fileText(before), ours: pretty(before), theirs: fileText(after) }), path).toBe(fileText(after));
    }
  });
  it("こちらの側が合わせた結果と同じなら、こちらのまま", () => {
    const person = { schemaVersion: "0.1", id: "char_001", name: "ミナト", authorNotes: "", autoGenerated: true, appearedChapters: [1], updatedAt: "2026-12-01T00:00:00.000Z" };
    const ours = { ...person, authorNotes: "第3話で明かす", appearedChapters: [1, 2], updatedAt: "2026-12-09T00:00:00.000Z" };
    expect(mergeSettingsTexts({ path: "設定/characters/char_001.json", base: fileText(person), ours: fileText(ours), theirs: fileText({ ...person, appearedChapters: [1, 2], updatedAt: "2026-12-05T00:00:00.000Z" }) })).toBe(fileText(ours));
  });
});
