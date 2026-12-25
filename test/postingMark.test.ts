import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { markPosted, readPostingMark } from "../src/platform/postingMark";
import { mergeSettingsTexts } from "../src/platform/settingsMerge";
import { postingNotationTextHash, postingTitleHash } from "../src/shared";

/**
 * ［…］→［投稿の印］：投稿の台帳（`設定/投稿状態.json`）へ「投稿しました」の印を付ける（2026-11-28 作者の答え
 * 「付ける（ぶつかったら両方の印を残す）」。本体の `postingKit.ts` の `withPost` と同じ記録）。作品は作り物（`_確認用`）だけ
 */
const enc = (text: string) => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const ROOT = "灯台守_確認用";
const LEDGER = `${ROOT}/設定/投稿状態.json`;
const EP1 = `${ROOT}/本文/第1話 手紙.txt`;
const BODY1 = "姉から手紙が届いた。\n// 付箋：ここは後で直す\nあいうえお\n";
const KAKUYOMU = { site: "kakuyomu", newEpisodeUrl: "https://kakuyomu.jp/my/works/1177354054/episodes/new" };
const NAROU = { site: "narou", newEpisodeUrl: "https://syosetu.com/usernovelmanage/ziwaiinput/ncode/123/" };

async function storeWith(ledger?: string, episodes: Record<string, string> = { [EP1]: BODY1 }): Promise<MemoryFileStore> {
  const store = new MemoryFileStore();
  store.putExternally(`${ROOT}/.aiwriter/config.json`, enc(JSON.stringify({ workTitle: "灯台守の手紙_確認用" })));
  for (const [path, text] of Object.entries(episodes)) store.putExternally(path, enc(text));
  if (ledger !== undefined) store.putExternally(LEDGER, enc(ledger));
  return store;
}

const ledgerOf = (value: Record<string, unknown>) => `${JSON.stringify({ schemaVersion: "1", sites: [KAKUYOMU, NAROU], posts: [], rankings: [], ...value }, null, 2)}\n`;
const readLedger = async (store: MemoryFileStore) => JSON.parse(dec(await store.readFile(LEDGER))) as Record<string, unknown>;
const NOW = new Date("2026-11-28T00:30:00+09:00");

describe("台帳から、この話をどのサイトへ出したかを読む", () => {
  it("台帳が無い・投稿先が登録されていなければ、印は出さない（台帳も作らない）", async () => {
    expect(await readPostingMark(await storeWith(), ROOT, EP1)).toEqual({ kind: "none" });
    expect(await readPostingMark(await storeWith(ledgerOf({ sites: [] })), ROOT, EP1)).toEqual({ kind: "none" });
  });

  it("登録したサイトごとに、この話を出したかを返す", async () => {
    const store = await storeWith(ledgerOf({ posts: [{ episodePath: "本文/第1話 手紙.txt", site: "narou", postedAt: "2026-11-01T00:00:00.000Z" }] }));
    expect(await readPostingMark(store, ROOT, EP1)).toEqual({
      kind: "ready",
      sites: [
        { site: "kakuyomu", posted: false },
        { site: "narou", posted: true },
      ],
    });
  });

  it("壊れた台帳・この版の知らない新しい形の台帳では、印を付けない", async () => {
    expect((await readPostingMark(await storeWith("{ 壊れた"), ROOT, EP1)).kind).toBe("blocked");
    expect((await readPostingMark(await storeWith(ledgerOf({ schemaVersion: "99" })), ROOT, EP1)).kind).toBe("blocked");
  });

  it("合本（1ファイルに何話も）は、カーソルの行が無ければ印を出さず、付けもしない（ファイルまるごとの印は全話を投稿済みにしてしまう）", async () => {
    // 本体の合本の試し（collectedNavigation.test.ts）と同じ区切り
    const collected = ["----- エピソード1開始 -----", "【本文】", "　一話目", "----- エピソード2開始 -----", "【本文】", "　二話目"].join("\n");
    const path = `${ROOT}/本文/合本.txt`;
    const text = ledgerOf({});
    const store = await storeWith(text, { [path]: collected });
    expect((await readPostingMark(store, ROOT, path)).kind).toBe("blocked");
    expect((await markPosted({ store, workRoot: ROOT, episodePath: path, site: "kakuyomu", now: NOW })).ok).toBe(false);
    expect(dec(await store.readFile(LEDGER))).toBe(text);
  });

  it("競合の印（<<<<<<<）が残っている話には印を付けない", async () => {
    const store = await storeWith(ledgerOf({}), { [EP1]: "<<<<<<< こちら\nあ\n=======\nい\n>>>>>>> あちら\n" });
    expect((await readPostingMark(store, ROOT, EP1)).kind).toBe("blocked");
  });
});

/*
  合本の1話ずつの印（2026-12-06。実装の残り「段3」の残り「合本の1話ずつの印」）。本体の投稿キットは、合本から1話を選んで
  出し、台帳は話単位（`{ episodePath, chapter, order }`）で引く（設計書 6.68.2）。モバイル版は、原稿のカーソルがある話に付ける
  （書き出しの「合本ならカーソルの話」と同じ見方。本体の `collectedEpisodeIndexAt`）
*/
describe("合本の1話ずつの印", () => {
  const COLLECTED = `${ROOT}/本文/合本.txt`;
  const collectedText = [
    "----- エピソード1開始 -----",
    "【エピソードタイトル】",
    "第1話　手紙",
    "【本文】",
    "　姉から手紙が届いた。",
    "----- エピソード2開始 -----",
    "【エピソードタイトル】",
    "第2話　霧笛",
    "【本文】",
    "　霧笛が鳴った。",
    "----- エピソード3開始 -----",
    "【エピソードタイトル】",
    "幕間",
    "【本文】",
    "　灯台の階段。",
  ].join("\n");
  const store = (posts: unknown[] = []) => storeWith(ledgerOf({ posts }), { [COLLECTED]: collectedText });

  it("カーソルのある話について、どのサイトへ出したかを返す（ほかの話の印・ファイルまるごとの印と混ぜない）", async () => {
    const s = await store([{ episodePath: "本文/合本.txt", chapter: 1, order: 1, site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z" }]);
    expect(await readPostingMark(s, ROOT, COLLECTED, 5)).toEqual({
      kind: "ready",
      episodeLabel: "第1話　手紙",
      sites: [
        { site: "kakuyomu", posted: true },
        { site: "narou", posted: false },
      ],
    });
    expect(await readPostingMark(s, ROOT, COLLECTED, 10)).toMatchObject({ episodeLabel: "第2話　霧笛", sites: [{ site: "kakuyomu", posted: false }, { site: "narou", posted: false }] });
    // 話数の読めない話は並びで呼ぶ（別の話の話数を名乗らない。本体と同じ）
    expect(await readPostingMark(s, ROOT, COLLECTED, 15)).toMatchObject({ episodeLabel: "3番目　幕間" });
  });

  it("本体の投稿キットと同じ記録（話単位の鍵・その話の題と本文の印）を足し、ほかの話には付けない", async () => {
    const s = await store();
    const result = await markPosted({ store: s, workRoot: ROOT, episodePath: COLLECTED, site: "narou", now: NOW, caretLine: 10 });
    expect(result).toEqual({ ok: true, message: "第2話　霧笛に投稿の印を付けました" });
    expect((await readLedger(s)).posts).toEqual([
      {
        episodePath: "本文/合本.txt",
        chapter: 2,
        site: "narou",
        postedAt: NOW.toISOString(),
        bodyHash: postingNotationTextHash("霧笛", "　霧笛が鳴った。"),
        titleHash: postingTitleHash("霧笛"),
      },
    ]);
    // 同じ話・同じサイトにはもう付けない。ほかの話はまだ出していない
    expect((await markPosted({ store: s, workRoot: ROOT, episodePath: COLLECTED, site: "narou", now: NOW, caretLine: 10 })).ok).toBe(false);
    expect(await readPostingMark(s, ROOT, COLLECTED, 3)).toMatchObject({ sites: [{ site: "kakuyomu", posted: false }, { site: "narou", posted: false }] });
    // 記録の形は本体のまま：話数があれば話数だけ、読めなければ並び（order）だけ
    expect((await markPosted({ store: s, workRoot: ROOT, episodePath: COLLECTED, site: "kakuyomu", now: NOW, caretLine: 15 })).ok).toBe(true);
    expect(((await readLedger(s)).posts as Array<Record<string, unknown>>)[1]).toEqual(expect.objectContaining({ episodePath: "本文/合本.txt", order: 3, site: "kakuyomu" }));
    expect(((await readLedger(s)).posts as Array<Record<string, unknown>>)[1]).not.toHaveProperty("chapter");
  });

  it("パソコンでファイルまるごとに付けた印がある合本は、どの話も出した印があるものとして読む（本体の isPosted と同じ）", async () => {
    const s = await store([{ episodePath: "本文/合本.txt", site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z" }]);
    expect(await readPostingMark(s, ROOT, COLLECTED, 10)).toMatchObject({ sites: [{ site: "kakuyomu", posted: true }, { site: "narou", posted: false }] });
  });
});

describe("［投稿の印］で印を付ける", () => {
  it("本体と同じ記録（道・サイト・日時・本文の印・題の印）を posts に足し、ほかの欄は1字も変えない", async () => {
    const original = {
      schemaVersion: "1",
      sites: [KAKUYOMU, NAROU],
      siteProfiles: [{ site: "kakuyomu", workId: "1177354054" }],
      posts: [{ episodePath: "本文/第2話 霧笛.txt", site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z", siteEpisodeId: "99" }],
      rankings: [],
      readerStats: [{ site: "kakuyomu", unknownMetric: 1 }],
      futureField: { keep: "そのまま" },
    };
    const store = await storeWith(`${JSON.stringify(original, null, 2)}\n`);
    const touched: string[] = [];
    const result = await markPosted({ store, workRoot: ROOT, episodePath: EP1, site: "kakuyomu", now: NOW, beforeWrite: async (path) => void touched.push(path) });
    expect(result.ok).toBe(true);
    expect(touched).toEqual([LEDGER]);
    const after = await readLedger(store);
    expect({ ...after, posts: undefined }).toEqual({ ...original, posts: undefined });
    expect(after.posts).toEqual([
      original.posts[0],
      {
        episodePath: "本文/第1話 手紙.txt",
        site: "kakuyomu",
        postedAt: NOW.toISOString(),
        bodyHash: postingNotationTextHash("手紙", BODY1),
        titleHash: postingTitleHash("手紙"),
      },
    ]);
    // 2字下げの書き方のまま
    expect(dec(await store.readFile(LEDGER))).toContain('\n  "sites": [');
  });

  it("もうそのサイトへ出した話・登録していないサイトには、印を付けない（台帳は変えない）", async () => {
    const text = ledgerOf({ posts: [{ episodePath: "本文/第1話 手紙.txt", site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z" }] });
    const store = await storeWith(text);
    expect((await markPosted({ store, workRoot: ROOT, episodePath: EP1, site: "kakuyomu", now: NOW })).ok).toBe(false);
    expect((await markPosted({ store, workRoot: ROOT, episodePath: EP1, site: "alphapolis", now: NOW })).ok).toBe(false);
    expect(dec(await store.readFile(LEDGER))).toBe(text);
  });

  it("壊れた台帳は直さずに止める", async () => {
    const store = await storeWith("{ 壊れた");
    expect((await markPosted({ store, workRoot: ROOT, episodePath: EP1, site: "kakuyomu", now: NOW })).ok).toBe(false);
    expect(dec(await store.readFile(LEDGER))).toBe("{ 壊れた");
  });

  it("読んだあとで台帳が書き換わっていたら、上書きしない（同期や別の道が先に書いた）", async () => {
    const store = await storeWith(ledgerOf({}));
    const meanwhile = ledgerOf({ posts: [{ episodePath: "本文/第3話.txt", site: "narou", postedAt: "2026-11-27T00:00:00.000Z" }] });
    const result = await markPosted({
      store,
      workRoot: ROOT,
      episodePath: EP1,
      site: "kakuyomu",
      now: NOW,
      beforeWrite: async () => store.putExternally(LEDGER, enc(meanwhile)),
    });
    expect(result.ok).toBe(false);
    expect(dec(await store.readFile(LEDGER))).toBe(meanwhile);
  });
});

describe("同期でぶつかった台帳（統合の `core/ledgerListMerge.ts` と同じ決まり。引継ぎ書 379章）", () => {
  const post = (episodePath: string, site: string, day: string, extra: Record<string, unknown> = {}) => ({ episodePath, site, postedAt: `2026-11-${day}T00:00:00.000Z`, ...extra });
  const first = post("本文/2026-11-01_灯台.txt", "note", "01");
  const merge = (ours: object, theirs: object | string, base: object = { posts: [first] }) =>
    mergeSettingsTexts({ path: "設定/投稿状態.json", base: ledgerOf(base as never), ours: ledgerOf(ours as never), theirs: typeof theirs === "string" ? theirs : ledgerOf(theirs as never) });

  it("日付や題で呼ぶ話は、両方が足した印を残す。あちらの直しと、知らない欄も消さない", () => {
    const merged = JSON.parse(
      merge(
        { posts: [first, post("本文/2026-11-20_霧笛.txt", "note", "28")] },
        { posts: [{ ...first, siteEpisodeId: "11" }, post("本文/2026-11-10_港.txt", "note", "27")], futureField: "あちらで足した" }
      )!
    );
    expect(merged.posts).toHaveLength(3);
    expect(merged.posts).toEqual(expect.arrayContaining([{ ...first, siteEpisodeId: "11" }, post("本文/2026-11-20_霧笛.txt", "note", "28"), post("本文/2026-11-10_港.txt", "note", "27")]));
    expect(merged.futureField).toBe("あちらで足した");
  });

  it("話数で呼ぶ話は、両側が印を変えていたら合わせずに訊く（片方で話を差し込んでいると、印が別の話に付く・消える）", () => {
    const one = post("本文/第1話.txt", "kakuyomu", "01");
    const two = post("本文/第2話.txt", "kakuyomu", "02");
    const base = { posts: [one, two] };
    // あちら：第2話の前へ差し込み（旧2→3）。こちら：旧3話目・旧4話目に印
    const theirs = { posts: [one, { ...two, episodePath: "本文/第3話.txt" }] };
    for (const name of ["本文/第3話.txt", "本文/第4話.txt"]) expect(merge({ posts: [one, two, post(name, "kakuyomu", "05")] }, theirs, base)).toBeUndefined();
    // 両方が1話ずつ足しただけでも、ずれが無いとは言えない
    expect(merge({ posts: [one, two] }, { posts: [one, post("本文/第2話.txt", "narou", "03")] }, { posts: [one] })).toBeUndefined();
  });

  it("実際に投稿した日時が両側で違えば訊く。壊れていれば合わせない", () => {
    const late = (day: string) => ({ posts: [first, post("本文/2026-11-20_霧笛.txt", "note", day)] });
    expect(merge(late("27"), late("28"))).toBeUndefined();
    expect(merge({ posts: [first] }, "{ 壊れた")).toBeUndefined();
  });
});

describe("「まだ1話も出していない」と「もう出している」の答え", () => {
  it("印を付けたサイトの「まだ1話も出していない」を落とす。ほかのサイトの答えは残す", async () => {
    const store = await storeWith(ledgerOf({ sites: [KAKUYOMU, NAROU], nothingPostedYet: { answeredAt: "2026-11-01T00:00:00.000Z", sites: ["kakuyomu", "narou"], 先の欄: 1 } }));
    const mark = (site: "kakuyomu" | "narou") => markPosted({ store, workRoot: ROOT, episodePath: EP1, site, now: NOW });
    expect((await mark("kakuyomu")).ok).toBe(true);
    expect(JSON.parse(dec(await store.readFile(LEDGER))).nothingPostedYet).toEqual({ answeredAt: "2026-11-01T00:00:00.000Z", sites: ["narou"], 先の欄: 1 });
    expect((await mark("narou")).ok).toBe(true);
    expect(JSON.parse(dec(await store.readFile(LEDGER)))).not.toHaveProperty("nothingPostedYet");
  });
  it("「もう出している」で付けた印は、本文の印を持たず、次の話の根拠にしないと書く", async () => {
    const store = await storeWith(ledgerOf({}));
    expect((await markPosted({ store, workRoot: ROOT, episodePath: EP1, site: "kakuyomu", now: NOW, already: true })).ok).toBe(true);
    expect(JSON.parse(dec(await store.readFile(LEDGER))).posts).toEqual([
      { episodePath: "本文/第1話 手紙.txt", site: "kakuyomu", postedAt: NOW.toISOString(), importedBaseline: true, answeredAlone: true },
    ]);
  });
});
