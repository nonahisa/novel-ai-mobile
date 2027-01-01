import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { parseCollectedFile } from "../src/shared";
import { readPostingPage, readPostingSites } from "../src/platform/postingSites";
import { forgetLineChecked, isLineChecked, rememberLineChecked } from "../src/platform/postingLine";

/**
 * ［…］→ 書き出しのあとに、そのサイトの投稿ページを開く（本体の設計書 6.68.6。台帳は読むだけ）。
 * 作品は作り物（`_確認用`）だけ
 */
const enc = (text: string) => new TextEncoder().encode(text);
const ROOT = "灯台守_確認用";
const LEDGER = `${ROOT}/設定/投稿状態.json`;

async function storeWith(ledger?: string): Promise<MemoryFileStore> {
  const store = new MemoryFileStore();
  store.putExternally(`${ROOT}/.aiwriter/config.json`, enc(JSON.stringify({ workTitle: "灯台守の手紙_確認用" })));
  if (ledger !== undefined) store.putExternally(LEDGER, enc(ledger));
  return store;
}

const ledgerOf = (value: Record<string, unknown>) => JSON.stringify({ schemaVersion: "1", sites: [], posts: [], ...value });

describe("投稿の台帳から、貼り付け先の並びと投稿ページを引く", () => {
  it("台帳が無ければ、登録は空・ページは開かない", async () => {
    const sites = await readPostingSites(await storeWith(), ROOT);
    expect(sites.registered).toEqual([]);
    expect(sites.pageUrl("kakuyomu")).toBeUndefined();
  });

  it("台帳の投稿ページの URL を使い、登録したサイトを返す", async () => {
    const store = await storeWith(
      ledgerOf({ sites: [{ site: "narou", newEpisodeUrl: "https://syosetu.com/usernovelmanage/ziwaiinput/ncode/123/" }, { site: "kakuyomu", newEpisodeUrl: "https://kakuyomu.jp/my/works/1177354054/episodes/new" }] })
    );
    const sites = await readPostingSites(store, ROOT);
    expect(sites.registered).toEqual(["narou", "kakuyomu"]);
    expect(sites.pageUrl("kakuyomu")).toBe("https://kakuyomu.jp/my/works/1177354054/episodes/new");
    expect(sites.pageUrl("narou")).toBe("https://syosetu.com/usernovelmanage/ziwaiinput/ncode/123/");
    // 記法だけの書き出し先（別記法・HTML）にはサイトが無い
    expect(sites.pageUrl(undefined)).toBeUndefined();
  });

  it("そのサイトのドメインでない URL・javascript: は開かない（推測もしない）", async () => {
    const store = await storeWith(
      ledgerOf({ sites: [{ site: "kakuyomu", newEpisodeUrl: "javascript:alert(1)" }, { site: "note", newEpisodeUrl: "https://example.com/new" }] })
    );
    const sites = await readPostingSites(store, ROOT);
    expect(sites.pageUrl("kakuyomu")).toBeUndefined();
    expect(sites.pageUrl("note")).toBeUndefined();
  });

  it("URL が無くても、作品情報の作品ID から形の確かなサイト（カクヨム）だけ組み立てる", async () => {
    const store = await storeWith(ledgerOf({ siteProfiles: [{ site: "kakuyomu", workId: "1177354054" }, { site: "narou", workId: "n1234ab" }] }));
    const sites = await readPostingSites(store, ROOT);
    expect(sites.pageUrl("kakuyomu")).toBe("https://kakuyomu.jp/my/works/1177354054/episodes/new");
    expect(sites.pageUrl("narou")).toBeUndefined();
  });

  it("台帳が壊れていても止めない（並びは既定・ページは開かない）", async () => {
    const sites = await readPostingSites(await storeWith("{ 壊れた"), ROOT);
    expect(sites.registered).toEqual([]);
    expect(sites.pageUrl("kakuyomu")).toBeUndefined();
  });
});

describe("写したあとに開く画面：公開済みの話に、新しい話の投稿ページを出さない（引継ぎ書 379章）", () => {
  const NEW = "https://kakuyomu.jp/my/works/1177354054/episodes/new";
  const post = (n: number, extra: Record<string, unknown> = {}) => ({ episodePath: `本文/第${n}話.txt`, site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z", ...extra });
  const read = async (n: number, posts: object[], extra: Record<string, unknown> = {}, text = "本文。\n") => {
    const store = await storeWith(ledgerOf({ sites: [{ site: "kakuyomu", newEpisodeUrl: NEW }], posts, ...extra }));
    for (let i = 1; i <= 5; i++) store.putExternally(`${ROOT}/本文/第${i}話.txt`, enc("本文。\n"));
    return readPostingPage(store, ROOT, `${ROOT}/本文/第${n}話.txt`, "kakuyomu", text, 1);
  };
  it("すぐ前の話を確かに出していて、後ろに記録が無いときだけ、訊かずに新しい話のページ", async () => {
    expect(await read(3, [post(1), post(2)])).toEqual({ kind: "new", url: NEW });
    expect(await read(1, [], { nothingPostedYet: { answeredAt: "2026-11-01T00:00:00.000Z", sites: ["kakuyomu"] } })).toEqual({ kind: "new", url: NEW });
  });
  it("前の話の名前に `%41` があっても、出した記録が見える（引継ぎ書 393章）", async () => {
    const store = await storeWith(
      ledgerOf({ sites: [{ site: "kakuyomu", newEpisodeUrl: "https://kakuyomu.jp/my/works/1177354054/episodes/new" }], posts: [{ episodePath: "本文/第1話 %41.txt", site: "kakuyomu", postedAt: "2026-12-01T00:00:00.000Z" }] })
    );
    for (const name of ["第1話 %41.txt", "第2話.txt"]) store.putExternally(`${ROOT}/本文/${name}`, enc("本文。\n"));
    expect((await readPostingPage(store, ROOT, `${ROOT}/本文/第2話.txt`, "kakuyomu", "本文。\n", 1))!.kind).toBe("new");
  });

  it("もう出した話は、直す画面（番号が分かれば話の編集画面）", async () => {
    const page = await read(2, [post(1), post(2, { siteEpisodeId: "1177354099", siteEpisodeIdChecked: "1177354099" })]);
    expect(page).toMatchObject({ kind: "posted", page: { kind: "episode" } });
    // 題と照らしていない番号では、話の編集画面を開かない（別の公開中の話かもしれない。引継ぎ書 406章）
    expect(await read(2, [post(1), post(2, { siteEpisodeId: "1177354099" })])).toMatchObject({ kind: "posted", page: { kind: "work" } });
    expect((await read(2, [post(1), post(2)]))!.kind).toBe("posted");
    expect(JSON.stringify(await read(2, [post(1), post(2)]))).not.toContain("episodes/new");
  });
  it("記録が0件・後ろの話だけ記録がある・間が抜けている・「もう出している」の次は、開く前に訊く", async () => {
    for (const posts of [[], [post(4)], [post(1)], [post(1), { ...post(2), importedBaseline: true, answeredAlone: true }]]) expect((await read(3, posts))!.kind).toBe("ask");
  });
  // 統合 1.34.0〜1.37.2 は、「どの話まで投稿済みか」で直しに来た話を選ぶと、正しい線と同じ形の間違った線を残した。同期で届く
  const line = (n: number) => ({ ...post(n), importedBaseline: true });
  it("まとめて付けた印しか無い・すぐ前の3話のどれかがその印なら、1回は訊く（引継ぎ書 402章）", async () => {
    for (const [n, posts] of [[3, [line(1), line(2)]], [4, [line(1), line(2), post(3)]], [5, [line(1), line(2), post(3), post(4)]]] as const) {
      expect(await read(n, [...posts]), `第${n}話`).toMatchObject({ kind: "ask", why: "oldLine" });
    }
    // 「まだ出していない」と答えて覚えた作品とサイトでは、もう訊かない。外した作品の覚えは消える
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    const store = await storeWith(ledgerOf({ sites: [{ site: "kakuyomu", newEpisodeUrl: NEW }], posts: [line(1), line(2)] }));
    for (let i = 1; i <= 3; i++) store.putExternally(`${ROOT}/本文/第${i}話.txt`, enc("本文。\n"));
    const kind = async () => (await readPostingPage(store, ROOT, `${ROOT}/本文/第3話.txt`, "kakuyomu", "本文。\n", 1, undefined, storage))!.kind;
    rememberLineChecked(storage, ROOT, "narou");
    rememberLineChecked(storage, "ほかの作品", "kakuyomu");
    expect(await kind()).toBe("ask");
    rememberLineChecked(storage, ROOT, "kakuyomu");
    expect(await kind()).toBe("new");
    forgetLineChecked(storage, ROOT);
    expect(await kind()).toBe("ask");
    expect(isLineChecked(storage, "ほかの作品", "kakuyomu")).toBe(true);
    // 印から3話より離れていれば、［投稿しました］の記録を信じる
    expect((await read(5, [line(1), post(2), post(3), post(4)]))!.kind).toBe("new");
  });
  it("読者の反応が、この話まで届いていれば訊く。バックアップの0の数は証拠にしない（引継ぎ書 402章）", async () => {
    const stats = (episode: number, extra: Record<string, unknown> = {}) => ({ site: "kakuyomu", scope: "episode", episode, readAt: "2026-12-01T00:00:00.000Z", source: "manual", metrics: { pv: 3 }, ...extra });
    expect(await read(3, [post(1), post(2)], { readerStats: [1, 2, 3].map((n) => stats(n)) })).toMatchObject({ kind: "ask", why: "readerStats" });
    expect((await read(3, [post(1), post(2)], { readerStats: [1, 2].map((n) => stats(n)) }))!.kind).toBe("new");
    expect((await read(3, [post(1), post(2)], { readerStats: [stats(1), stats(2), stats(3, { source: "backup", metrics: { pv: 0 } })] }))!.kind).toBe("new");
  });
  it("1ファイルに全話が入っていれば、カーソルの話で見る。行が分からなければ訊く", async () => {
    const collected = [1, 2, 3].flatMap((n) => [`------------------------- エピソード${n}開始 -------------------------`, "【エピソードタイトル】", `第${n}話　話${n}`, "", "【本文】", `本文${n}。`, ""]).join("\n");
    expect(parseCollectedFile(collected)).toHaveLength(3);
    const file = "本文/全話.txt";
    const record = (n: number) => ({ episodePath: file, chapter: n, order: n, site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z" });
    const store = await storeWith(ledgerOf({ sites: [{ site: "kakuyomu", newEpisodeUrl: NEW }], posts: [record(1)] }));
    store.putExternally(`${ROOT}/${file}`, enc(collected));
    const at = async (line?: number) => (await readPostingPage(store, ROOT, `${ROOT}/${file}`, "kakuyomu", collected, line))!.kind;
    expect([await at(6), await at(13), await at(20), await at()]).toEqual(["posted", "new", "ask", "ask"]);
  });
  it("取ってきてまだ取り込んでいない版が在れば、訊く（調べられないときも）", async () => {
    const store = await storeWith(ledgerOf({ sites: [{ site: "kakuyomu", newEpisodeUrl: NEW }], posts: [post(1), post(2)] }));
    for (let i = 1; i <= 3; i++) store.putExternally(`${ROOT}/本文/第${i}話.txt`, enc("本文。\n"));
    const kind = async (incoming?: () => Promise<boolean>) => (await readPostingPage(store, ROOT, `${ROOT}/本文/第3話.txt`, "kakuyomu", "本文。\n", 1, incoming))!.kind;
    expect(await kind(async () => false)).toBe("new");
    expect(await kind(async () => true)).toBe("ask");
    expect(await kind(async () => Promise.reject(new Error("読み込めない")))).toBe("ask");
  });
  it("台帳が無い・壊れている・開ける URL が無ければ、何も出さない", async () => {
    expect(await readPostingPage(await storeWith(), ROOT, `${ROOT}/本文/第1話.txt`, "kakuyomu", "あ")).toBeUndefined();
    expect(await readPostingPage(await storeWith("{ 壊れた"), ROOT, `${ROOT}/本文/第1話.txt`, "kakuyomu", "あ")).toBeUndefined();
    expect(await readPostingPage(await storeWith(ledgerOf({ sites: [{ site: "note" }] })), ROOT, `${ROOT}/本文/第1話.txt`, "note", "あ")).toBeUndefined();
  });
});
