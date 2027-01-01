import { describe, expect, test } from "vitest";
import { unfoldAddedSites } from "../src/shared";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { renameEpisodeWithLedgers } from "../src/platform/episodeRename";
import { markPosted, markRevised, readPostingMark } from "../src/platform/postingMark";
import { mergePostingLedgers, sameLedger } from "../src/platform/postingLedgerMerge";
import { readPostingPage, readPostingSites } from "../src/platform/postingSites";
import { readUnpostedEpisodes } from "../src/platform/postingUnposted";
import { scanWorkFolder } from "../src/platform/workScan";
import { exportCopy, exportTargets } from "../src/app/exportCopy";

/**
 * **ネオページ（統合 1.38.0 で足した投稿先）の入った投稿の記録**（引継ぎ書 406章）。ファイルでは `addedSites` に分けて置き、形式は "2"。
 * 読み書き・話の名前の変更・2台の合わせで、ほかの投稿先と同じに扱い、ファイルの形は統合と同じに戻す
 */
type Json = Record<string, unknown>;
const ROOT = "灯台守_確認用";
const LEDGER = `${ROOT}/設定/投稿状態.json`;
const K = { site: "kakuyomu", newEpisodeUrl: "https://kakuyomu.jp/my/works/1177354054/episodes/new" };
const NEO = { site: "neopage", newEpisodeUrl: "https://www.neopage.com/author/editor-book?bid=12345678901234567&cid=" };
const post = (site: string, n: number, more: Json = {}): Json => ({ episodePath: `本文/第${n}話.txt`, site, postedAt: `2026-12-0${n}T00:00:00.000Z`, ...more });
const file = (posts: Json[], more: Json = {}, sites: unknown[] = [K, NEO]) => `${JSON.stringify(unfoldAddedSites({ schemaVersion: "1", sites, posts, rankings: [], ...more }), null, 2)}\n`;
const utf8 = (s: string) => new TextEncoder().encode(s);

function work(ledger: string): MemoryFileStore {
  const store = new MemoryFileStore();
  const files: Record<string, string> = { [`${ROOT}/.aiwriter/config.json`]: '{"workTitle":"灯台守"}', [LEDGER]: ledger };
  for (const n of [1, 2, 3]) files[`${ROOT}/本文/第${n}話.txt`] = `第${n}話の朝。\n`;
  for (const [path, text] of Object.entries(files)) store.putExternally(path, utf8(text));
  return store;
}
const read = (store: MemoryFileStore): Json & { addedSites?: Json & { posts?: Json[] }; posts: Json[] } => JSON.parse(new TextDecoder().decode(store.peek(LEDGER)!));
const at = (n: number) => `${ROOT}/本文/第${n}話.txt`;
const storage = { getItem: () => null, setItem: () => undefined };

describe("読む・印を付ける", () => {
  test("字で書いた形式2（統合の書く形）を読み、「未投稿」をネオページでも数える", async () => {
    const store = work(`{"schemaVersion":"2","sites":[${JSON.stringify(K)}],"posts":[${JSON.stringify(post("kakuyomu", 1))}],"rankings":[],"addedSites":{"sites":[${JSON.stringify(NEO)}],"posts":[${JSON.stringify(post("neopage", 2))}]}}`);
    const left = await readUnpostedEpisodes(store, await scanWorkFolder(store, ROOT));
    expect(left.registered).toBe(2);
    expect(left.episodes.get(at(1))).toEqual(["neopage"]);
    expect(left.episodes.get(at(2))).toEqual(["kakuyomu"]);
  });

  test("登録した投稿先に並び、投稿ページと印が出る", async () => {
    const store = work(file([post("kakuyomu", 1), post("neopage", 1)]));
    expect((await readPostingSites(store, ROOT)).registered).toEqual(["kakuyomu", "neopage"]);
    expect(await readPostingMark(store, ROOT, at(1))).toEqual({ kind: "ready", sites: [{ site: "kakuyomu", posted: true }, { site: "neopage", posted: true }] });
    expect(await readPostingPage(store, ROOT, at(2), "neopage", "本文", 1, async () => false, storage)).toEqual({ kind: "new", url: NEO.newEpisodeUrl });
    expect(await readPostingPage(store, ROOT, at(1), "neopage", "本文", 1, async () => false, storage)).toMatchObject({ kind: "posted" });
  });

  test("ネオページの印は addedSites へ、カクヨムの印はいままでの所へ書く。ほかの記録と知らない欄は変わらない", async () => {
    const before = file([post("kakuyomu", 1, { 先の欄: 1 }), post("neopage", 1, { 先の欄: 2 })], { 先の欄: "残る", nothingPostedYet: undefined });
    const store = work(before);
    expect(await markPosted({ store, workRoot: ROOT, episodePath: at(2), site: "neopage", now: new Date("2027-01-01T00:00:00Z") })).toMatchObject({ ok: true });
    const one = read(store);
    expect(one).toMatchObject({ schemaVersion: "2", sites: [K], posts: [post("kakuyomu", 1, { 先の欄: 1 })], 先の欄: "残る" });
    expect(one.addedSites!.posts).toEqual([post("neopage", 1, { 先の欄: 2 }), expect.objectContaining({ site: "neopage", episodePath: "本文/第2話.txt" })]);
    expect(await markPosted({ store, workRoot: ROOT, episodePath: at(2), site: "kakuyomu" })).toMatchObject({ ok: true });
    expect(read(store).posts.map((one) => [one.site, one.episodePath])).toEqual([["kakuyomu", "本文/第1話.txt"], ["kakuyomu", "本文/第2話.txt"]]);
    expect(read(store).addedSites!.posts).toHaveLength(2);
    expect(await markRevised({ store, workRoot: ROOT, episodePath: at(1), site: "neopage" })).toMatchObject({ ok: true });
    expect(read(store)).not.toHaveProperty("revisions");
    expect(read(store).addedSites!.revisions).toHaveLength(1);
  });

  test("ネオページの無い台帳は、形式1のまま。もっと新しい形式（3）には書かない", async () => {
    const plain = work(file([post("kakuyomu", 1)], {}, [K]));
    expect(await markPosted({ store: plain, workRoot: ROOT, episodePath: at(2), site: "kakuyomu" })).toMatchObject({ ok: true });
    expect(read(plain)).toMatchObject({ schemaVersion: "1" });
    expect(read(plain)).not.toHaveProperty("addedSites");
    const newer = file([post("kakuyomu", 1)]).replace('"schemaVersion": "2"', '"schemaVersion": "3"');
    const store = work(newer);
    expect((await markPosted({ store, workRoot: ROOT, episodePath: at(2), site: "kakuyomu" })).message).toContain("データ形式が新しくなっています");
    expect(new TextDecoder().decode(store.peek(LEDGER)!)).toBe(newer);
  });

  test("「まだ1話も出していない」の答えは、ネオページの印が入ったら、ネオページの分だけ落とす", async () => {
    const store = work(file([], { nothingPostedYet: { answeredAt: "2026-12-01T00:00:00.000Z", sites: ["kakuyomu", "neopage"] } }));
    expect(await markPosted({ store, workRoot: ROOT, episodePath: at(1), site: "neopage" })).toMatchObject({ ok: true });
    expect(read(store).nothingPostedYet).toMatchObject({ sites: ["kakuyomu"] });
    expect(read(store).addedSites).not.toHaveProperty("nothingPostedYet");
  });

  test("書き出しの貼り付け先に「ネオページ」があり、ルビでない丸括弧をルビにされない形で写す", () => {
    const target = exportTargets(["neopage"]).find((one) => one.site === "neopage")!;
    expect(target.label).toContain("ネオページ");
    const { text } = exportCopy("灯台(とうだい)の｜霧笛《むてき》。", { start: 0, end: 0 }, target);
    expect(text).toContain("｜霧笛《むてき》");
    expect(text).not.toContain("灯台(とうだい)");
  });
});

describe("話の名前の変更", () => {
  test("壊れた記録では、名前も記録も変えない（一覧の形が違う・話の道が無い）", async () => {
    const row = post("neopage", 2);
    for (const broken of [
      { schemaVersion: "2", sites: [K], posts: {}, addedSites: { sites: [NEO], posts: [row] }, revisions: [{ episodePath: "本文/第2話.txt", site: "kakuyomu", revisedAt: "2026-12-09T00:00:00.000Z" }] },
      { schemaVersion: "2", sites: [K], posts: [], addedSites: { sites: [NEO], posts: [{ site: "neopage", postedAt: row.postedAt }] } },
    ]) {
      const store = work(JSON.stringify(broken));
      expect(await renameEpisodeWithLedgers({ store, root: ROOT, path: at(2), rename: { subtitle: "朝" } })).toMatchObject({ ok: false });
      expect(store.peek(at(2))).toBeDefined();
      expect(read(store)).toEqual(broken);
    }
  });

  test("台帳の道の濁点が分かれた形（NFD。Mac）でも、印が付いてくる", async () => {
    const store = work(file([post("kakuyomu", 2, { episodePath: "本文/第2話 がいとう.txt".normalize("NFD") })]));
    store.putExternally(`${ROOT}/本文/第2話 がいとう.txt`, utf8("街灯。\n"));
    const result = await renameEpisodeWithLedgers({ store, root: ROOT, path: `${ROOT}/本文/第2話 がいとう.txt`, rename: { subtitle: "朝" } });
    expect(result).toMatchObject({ ok: true });
    expect(store.peek(`${ROOT}/${String(read(store).posts[0]!.episodePath)}`)).toBeDefined();
  });

  test("ネオページの印と出し直しの印も、新しい名前へ付け替える", async () => {
    const store = work(file([post("kakuyomu", 1), post("neopage", 2)], { revisions: [{ episodePath: "本文/第2話.txt", site: "neopage", revisedAt: "2026-12-09T00:00:00.000Z" }] }));
    expect(await renameEpisodeWithLedgers({ store, root: ROOT, path: at(2), rename: { subtitle: "朝" } })).toMatchObject({ ok: true, notes: [] });
    const name = [...["本文/第2話_朝.txt", "本文/第2話 朝.txt"]].find((one) => store.peek(`${ROOT}/${one}`));
    expect(name).toBeDefined();
    expect(read(store)).toMatchObject({ schemaVersion: "2", posts: [post("kakuyomu", 1)], addedSites: { sites: [NEO], posts: [{ episodePath: name }], revisions: [{ episodePath: name }] } });
  });

  test("部品の知らない投稿先の記録があれば、名前を変えない（付け替えられない印を残さない）", async () => {
    const value = JSON.parse(file([post("kakuyomu", 1)])) as Json;
    const text = JSON.stringify({ ...value, addedSites: { ...(value.addedSites as Json), posts: [post("mirai", 2)] } });
    const store = work(text);
    const result = await renameEpisodeWithLedgers({ store, root: ROOT, path: at(2), rename: { subtitle: "朝" } });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("知らない投稿先") });
    expect(store.peek(at(2))).toBeDefined();
    expect(new TextDecoder().decode(store.peek(LEDGER)!)).toBe(text);
    // 印は付けられる。知らない投稿先の記録は、そのまま残る
    expect(await markPosted({ store, workRoot: ROOT, episodePath: at(2), site: "neopage" })).toMatchObject({ ok: true });
    expect(read(store).addedSites!.posts).toEqual([expect.objectContaining({ site: "neopage" }), post("mirai", 2)]);
  });
});

describe("2台の合わせ", () => {
  test("行き先の分からない話の印からは、番号と一緒に、確かめた印も外す", () => {
    const sure = post("neopage", 2, { siteEpisodeId: "22", siteEpisodeIdChecked: "22" });
    const text = mergePostingLedgers({ path: "設定/投稿状態.json", base: file([]), ours: file([sure]), theirs: file([post("kakuyomu", 1)]), follow: (path) => (path.includes("第2話") ? undefined : path) })!;
    expect(text).toContain('"neopage"');
    expect(text).not.toContain("siteEpisodeId");
  });

  const stay = (path: string) => path;
  const merge = (base: string | undefined, ours: string, theirs: string, follow: (path: string) => string | undefined | null = stay) =>
    mergePostingLedgers({ path: "設定/投稿状態.json", ...(base === undefined ? {} : { base }), ours, theirs, follow });
  const before = file([post("kakuyomu", 1)], {}, [K]);

  test("スマホで印を付け、パソコンでネオページを足した：選ばずに、両方が残る（逆の向きも）", () => {
    const phone = file([post("kakuyomu", 1), post("kakuyomu", 2)], {}, [K]);
    const pc = file([post("kakuyomu", 1), post("neopage", 1)]);
    for (const [ours, theirs] of [[phone, pc], [pc, phone]] as const) {
      const merged = JSON.parse(merge(before, ours, theirs)!) as Json;
      expect(merged).toMatchObject({ schemaVersion: "2", sites: [K], posts: [post("kakuyomu", 1), post("kakuyomu", 2)], addedSites: { sites: [NEO], posts: [post("neopage", 1)] } });
    }
  });

  test("両側でネオページの印を足した：両方が残り、話が動いた先へ移る", () => {
    const base = file([post("neopage", 1)]);
    const merged = JSON.parse(merge(base, file([post("neopage", 1), post("neopage", 2)]), file([post("neopage", 1), post("kakuyomu", 1)]), (path) => (path.includes("第2話") ? "本文/第3話.txt" : path))!) as Json;
    expect(merged).toMatchObject({ posts: [post("kakuyomu", 1)], addedSites: { posts: [post("neopage", 1), post("neopage", 2, { episodePath: "本文/第3話.txt" })] } });
  });

  test("もう一度合わせても変わらない。もっと新しい形式は合わせずに作者へ回す", () => {
    const pc = file([post("kakuyomu", 1), post("neopage", 1)]);
    const phone = file([post("kakuyomu", 1), post("kakuyomu", 2)], {}, [K]);
    const merged = merge(before, phone, pc)!;
    expect(sameLedger(merge(pc, merged, pc)!, merged)).toBe(true);
    expect(merge(before, phone, pc.replace('"schemaVersion": "2"', '"schemaVersion": "3"'))).toBeUndefined();
  });

  test("知らない投稿先の記録は、合わせても残る", () => {
    const value = JSON.parse(file([post("kakuyomu", 1), post("neopage", 1)])) as Json;
    const theirs = JSON.stringify({ ...value, addedSites: { ...(value.addedSites as Json), posts: [post("neopage", 1), post("mirai", 2)] } });
    const merged = JSON.parse(merge(before, file([post("kakuyomu", 1), post("kakuyomu", 2)], {}, [K]), theirs)!) as Json;
    expect(merged).toMatchObject({ posts: [post("kakuyomu", 1), post("kakuyomu", 2)], addedSites: { posts: [post("neopage", 1), post("mirai", 2)] } });
  });
});
