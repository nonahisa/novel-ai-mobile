import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { markRevised, mergePostingLedgerTexts, readRevisionNeeds } from "../src/platform/postingMark";
import { postingNotationTextHash, postingTitleHash } from "../src/shared";
import { readRevisedEpisodes } from "../src/platform/postingUnposted";
import { scanWorkFolder } from "../src/platform/workScan";
import { revisedEpisodeLabel } from "../src/app/workListView";

/**
 * **出し直しの記録**（2026-12-06 作者の答え「大：投稿キットの流れまで」。本体の設計書 6.68.7・`withRevision`）。
 * 投稿したあとに直した話を見分け（本体の `sitesNeedingRevision`）、出し直したら `revisions` に1件足す（`posts` には触らない）。
 * 作品は作り物（`_確認用`）だけ
 */
const enc = (text: string) => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const ROOT = "灯台守_確認用";
const LEDGER = `${ROOT}/設定/投稿状態.json`;
const EP1 = `${ROOT}/本文/第1話 手紙.txt`;
const OLD = "姉から手紙が届いた。\n";
const NEW = "姉から手紙が届いた。霧が出た。\n";
const KAKUYOMU = { site: "kakuyomu", newEpisodeUrl: "https://kakuyomu.jp/my/works/1177354054/episodes/new" };
const NAROU = { site: "narou", newEpisodeUrl: "https://syosetu.com/usernovelmanage/ziwaiinput/ncode/123/" };
const NOW = new Date("2026-12-06T09:00:00+09:00");
const posted = (body: string, site = "kakuyomu") => ({
  episodePath: "本文/第1話 手紙.txt",
  site,
  postedAt: "2026-11-01T00:00:00.000Z",
  bodyHash: postingNotationTextHash("手紙", body),
  titleHash: postingTitleHash("手紙"),
});
const ledgerOf = (value: Record<string, unknown>) => `${JSON.stringify({ schemaVersion: "1", sites: [KAKUYOMU, NAROU], posts: [], rankings: [], ...value }, null, 2)}\n`;

async function storeWith(ledger: string, episodes: Record<string, string> = { [EP1]: NEW }): Promise<MemoryFileStore> {
  const store = new MemoryFileStore();
  store.putExternally(`${ROOT}/.aiwriter/config.json`, enc(JSON.stringify({ workTitle: "灯台守の手紙_確認用" })));
  for (const [path, text] of Object.entries(episodes)) store.putExternally(path, enc(text));
  store.putExternally(LEDGER, enc(ledger));
  return store;
}
const readLedger = async (store: MemoryFileStore) => JSON.parse(dec(await store.readFile(LEDGER))) as Record<string, unknown>;

describe("投稿のあとに直した話を見分ける", () => {
  it("出したときの本文の印と今の本文が違うサイトだけ「直した」。出していないサイトは入れない", async () => {
    const store = await storeWith(ledgerOf({ posts: [posted(OLD)] }));
    const read = await readRevisionNeeds(store, ROOT, EP1);
    expect(read).toMatchObject({ kind: "ready", changed: ["kakuyomu"] });
    // 出し直しで開くページ：話の番号が無いので、カクヨムの作品の管理画面（本体の revisionPageUrl）
    expect(read.kind === "ready" ? read.pages?.kakuyomu : undefined).toMatch(/^https:\/\/kakuyomu\.jp\/my\/works\/1177354054/);
  });

  it("直していなければ空。台帳が無い・投稿先が無ければ none", async () => {
    expect(await readRevisionNeeds(await storeWith(ledgerOf({ posts: [posted(NEW)] })), ROOT, EP1)).toEqual({ kind: "ready", changed: [] });
    expect((await readRevisionNeeds(await storeWith(ledgerOf({ sites: [] })), ROOT, EP1)).kind).toBe("none");
  });
});

describe("［出し直しの印］で記録を足す", () => {
  it("本体と同じ記録（道・サイト・日時・本文の印・題の印）を revisions に足し、posts は1字も変えない。そのあとは「直した」に出ない", async () => {
    const store = await storeWith(ledgerOf({ posts: [posted(OLD)] }));
    const before = await readLedger(store);
    const touched: string[] = [];
    const result = await markRevised({ store, workRoot: ROOT, episodePath: EP1, site: "kakuyomu", now: NOW, beforeWrite: async (path) => void touched.push(path) });
    expect(result).toEqual({ ok: true, message: "出し直しの印を付けました" });
    expect(touched).toEqual([LEDGER]);
    const after = await readLedger(store);
    expect(after.posts).toEqual(before.posts);
    expect(after.revisions).toEqual([
      { episodePath: "本文/第1話 手紙.txt", site: "kakuyomu", revisedAt: NOW.toISOString(), bodyHash: postingNotationTextHash("手紙", NEW), titleHash: postingTitleHash("手紙") },
    ]);
    expect(await readRevisionNeeds(store, ROOT, EP1)).toEqual({ kind: "ready", changed: [] });
  });

  it("出していないサイトには出し直しの印を付けない（台帳は変えない）", async () => {
    const text = ledgerOf({ posts: [posted(OLD)] });
    const store = await storeWith(text);
    expect((await markRevised({ store, workRoot: ROOT, episodePath: EP1, site: "narou", now: NOW })).ok).toBe(false);
    expect(dec(await store.readFile(LEDGER))).toBe(text);
  });

  it("合本はカーソルのある話だけを見分け、その話に付ける", async () => {
    const COLLECTED = `${ROOT}/本文/合本.txt`;
    const file = (second: string) =>
      ["----- エピソード1開始 -----", "【エピソードタイトル】", "第1話　手紙", "【本文】", "　姉から手紙が届いた。", "----- エピソード2開始 -----", "【エピソードタイトル】", "第2話　霧笛", "【本文】", second].join("\n");
    const post = (chapter: number, title: string, body: string) => ({
      episodePath: "本文/合本.txt",
      chapter,
      site: "kakuyomu",
      postedAt: "2026-11-01T00:00:00.000Z",
      bodyHash: postingNotationTextHash(title, body),
      titleHash: postingTitleHash(title),
    });
    const store = await storeWith(ledgerOf({ posts: [post(1, "手紙", "　姉から手紙が届いた。"), post(2, "霧笛", "　霧笛が鳴った。")] }), { [COLLECTED]: file("　霧笛が鳴った。灯がともった。") });
    expect(await readRevisionNeeds(store, ROOT, COLLECTED, 5)).toEqual({ kind: "ready", changed: [], episodeLabel: "第1話　手紙" });
    expect(await readRevisionNeeds(store, ROOT, COLLECTED, 10)).toMatchObject({ kind: "ready", changed: ["kakuyomu"], episodeLabel: "第2話　霧笛" });
    expect((await markRevised({ store, workRoot: ROOT, episodePath: COLLECTED, site: "kakuyomu", now: NOW, caretLine: 10 })).message).toBe("第2話　霧笛に出し直しの印を付けました");
    expect((await readLedger(store)).revisions).toEqual([expect.objectContaining({ episodePath: "本文/合本.txt", chapter: 2, site: "kakuyomu" })]);
  });
});

describe("同期でぶつかった台帳：出し直しの印も両方残す", () => {
  it("こちらが revisions に足しただけなら、あちらの台帳に足す", () => {
    const base = ledgerOf({ posts: [posted(OLD)] });
    const revision = { episodePath: "本文/第1話 手紙.txt", site: "kakuyomu", revisedAt: NOW.toISOString(), bodyHash: postingNotationTextHash("手紙", NEW) };
    const ours = ledgerOf({ posts: [posted(OLD)], revisions: [revision] });
    const theirsPost = { ...posted(OLD, "narou") };
    const theirs = ledgerOf({ posts: [posted(OLD), theirsPost] });
    const merged = JSON.parse(mergePostingLedgerTexts(base, ours, theirs)!);
    expect(merged.posts).toEqual([posted(OLD), theirsPost]);
    expect(merged.revisions).toEqual([revision]);
  });
});

describe("話の一覧の「直した」の印", () => {
  it("出したあとで直した話に、直したサイトを返す（印の無い記録の話・直していない話は出さない）", async () => {
    const EP2 = `${ROOT}/本文/第2話 霧笛.txt`;
    const store = await storeWith(
      ledgerOf({ posts: [posted(OLD), posted(OLD, "narou"), { episodePath: "本文/第2話 霧笛.txt", site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z" }] }),
      { [EP1]: NEW, [EP2]: "霧笛が鳴った。\n" }
    );
    const work = await scanWorkFolder(store, ROOT);
    const revised = await readRevisedEpisodes(store, work);
    expect([...revised.entries()]).toEqual([[EP1, ["kakuyomu", "narou"]]]);
    expect(revisedEpisodeLabel(["kakuyomu", "narou"])).toBe("直した：カクヨム・小説家になろう");
  });
});
