import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { fetchIncrementally } from "../src/platform/fetchIncremental";
import { FakeGitHub, memoryFs } from "./support/fakeGitHub";

/**
 * **2回目からの受信は、手元の版より新しい分だけを取る**（2026-12-05 母艦の決め A。引継ぎ書 262章）。
 *
 * 受信は深さ1の取得で、GitHub に新しい版が無くても書庫ほぼ丸ごと（iPad の novels で約 4.4MB）を毎回取り直し、新しい版のたびに
 * 丸ごとの pack が1つずつ増えていた（11/29・12/4・12/5 の3個）。開き直すたびに同じ pack を書き直してもいた。
 *
 * - GitHub の枝の版を先に聞き（API。小さい）、手元にもうあれば取りに行かない
 * - 手元の版の子孫なら（GitHub の compare が ahead）、深さを付けずに取る（新しい分だけが届く）
 * - 歴史を書き換えて送られた（force-push）・関係が分からない・聞けないときは、前と同じく深さ1
 *
 * 偽の GitHub の取得は、深さ1なら木を丸ごと、深さなしなら手元の版から届く中身を除いて送る（`FakeGitHub.serveFetch`）。
 * 作品は作り物（`_確認用`）だけ
 */

const DIR = "/works/書庫_確認用";
const WORKS = 18;

async function setup() {
  const gh = new FakeGitHub();
  const files: Record<string, string> = {};
  for (let n = 1; n <= WORKS; n++) {
    files[`作品${n}_確認用/.aiwriter/config.json`] = JSON.stringify({ workTitle: `作品${n}_確認用` });
    files[`作品${n}_確認用/本文/第1話.txt`] = `第${n}作の一話。\n`;
    files[`作品${n}_確認用/設定/人物.json`] = "{}\n";
  }
  await gh.init(files);
  const fs = memoryFs();
  await fs.promises.mkdir("/works");
  await fs.promises.mkdir(DIR);
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  // 取り寄せ（初回は深さ1で丸ごと）
  await gh.serveFetch(fs, DIR, 1);
  await git.writeRef({ fs, dir: DIR, ref: "refs/heads/main", value: gh.head, force: true });
  await git.checkout({ fs, dir: DIR, ref: "main", force: true });
  gh.fetches.length = 0;
  const fetchNow = () =>
    fetchIncrementally({
      fs,
      dir: DIR,
      owner: "sakka",
      repo: "novels",
      branch: "main",
      token: "tkn",
      fetcher: gh.fetch,
      apiBase: "https://api.test",
      gitFetch: (depth) => gh.serveFetch(fs, DIR, depth),
    });
  const remoteRef = () => git.resolveRef({ fs, dir: DIR, ref: "refs/remotes/origin/main" });
  return { gh, fs, fetchNow, remoteRef };
}

describe("2回目からの受信は新しい分だけ（丸ごと取り直さない）", () => {
  test("GitHub に新しい版が無ければ、取りに行かない（同じ pack を書き直さない）", async () => {
    const { gh, fetchNow, remoteRef } = await setup();
    expect(await fetchNow()).toBe(gh.head);
    expect(gh.fetches).toEqual([]);
    expect(await remoteRef()).toBe(gh.head);
  });

  test("あちらで1話書き足した版は、深さを付けずに取り、新しい分だけが届く", async () => {
    const { gh, fetchNow, remoteRef } = await setup();
    const head = await gh.commitFiles({ "作品3_確認用/本文/第1話.txt": "第3作の一話。パソコンで書き足した。\n" });
    expect(await fetchNow()).toBe(head);
    expect(await remoteRef()).toBe(head);
    expect(gh.fetches.map((f) => f.depth)).toEqual([undefined]);
    // 版1つ・木3つ（根・作品3・本文）・中身1つ。前は深さ1で、18作品の木と中身を全部（70ほど）送っていた
    expect(gh.lastFetch!.sent).toBeLessThanOrEqual(5);
  });

  test("手元で取り込んでいない版が溜まっていても、手元の版から先だけを取る", async () => {
    const { gh, fetchNow } = await setup();
    await gh.commitFiles({ "作品1_確認用/本文/第1話.txt": "一。\n" });
    await fetchNow();
    const head = await gh.commitFiles({ "作品2_確認用/本文/第1話.txt": "二。\n" });
    expect(await fetchNow()).toBe(head);
    expect(gh.fetches.map((f) => f.depth)).toEqual([undefined, undefined]);
    expect(gh.lastFetch!.sent).toBeLessThanOrEqual(10);
  });

  test("歴史を書き換えて送られた（force-push）ときは、前と同じく深さ1で取る（歴史を全部取りに行かない）", async () => {
    const { gh, fetchNow, remoteRef } = await setup();
    const head = await gh.forcePush({ "作品1_確認用/本文/第1話.txt": "書き換えた。\n" });
    expect(await fetchNow()).toBe(head);
    expect(await remoteRef()).toBe(head);
    expect(gh.fetches.map((f) => f.depth)).toEqual([1]);
  });

  test("GitHub が 404 と答えたら（共通の元が無い・前の版がもう無い）「続きでない」、ほかの失敗なら答えない", async () => {
    for (const [status, expected] of [[404, ["diverged"]], [500, []], [403, []]] as const) {
      const { gh, fs } = await setup();
      await gh.commitFiles({ "作品1_確認用/本文/第1話.txt": "一。\n" });
      gh.failAt.compare = status;
      const seen: string[] = [];
      await fetchIncrementally({ fs, dir: DIR, owner: "sakka", repo: "novels", branch: "main", token: "tkn", fetcher: gh.fetch, apiBase: "https://api.test", gitFetch: (depth) => gh.serveFetch(fs, DIR, depth), onRelation: (one) => void seen.push(one) });
      expect(seen, String(status)).toEqual(expected);
    }
  });

  test("版どうしの関係を聞けない・枝の版を聞けないときも、前と同じく深さ1で取る", async () => {
    const { gh, fetchNow } = await setup();
    await gh.commitFiles({ "作品1_確認用/本文/第1話.txt": "一。\n" });
    gh.failAt.compare = 500;
    await fetchNow();
    expect(gh.fetches.map((f) => f.depth)).toEqual([1]);
    delete gh.failAt.compare;
    await gh.commitFiles({ "作品1_確認用/本文/第1話.txt": "二。\n" });
    gh.failAt.ref = 403;
    await fetchNow();
    expect(gh.fetches.map((f) => f.depth)).toEqual([1, 1]);
  });
});

/*
  送ったあとの取り込み（引継ぎ書 289章）。2026-12-09 夜、送った版が手元に入ったのは3分後の自動の受信だった。
  送る前に聞いた枝の版の答えを端末が覚えていて（GitHub は max-age=60）、取り込みの聞き直しに古い版が返った見込み
*/
describe("送ったばかりの版を取り込む（枝の版を聞き直さない）", () => {
  /** 枝の版を聞くと、いつも前の版を返す偽の通信（覚えた古い答え） */
  const staleRef = (gh: FakeGitHub, old: string): typeof gh.fetch => async (url, init) => {
    if (init.method === "GET" && decodeURIComponent(new URL(url).pathname).includes("/git/ref/")) {
      return { status: 200, json: async () => ({ object: { sha: old } }) };
    }
    return gh.fetch(url, init);
  };

  test("古い答えが返る通信でも、送った版を渡せば取りに行き、手元に入る", async () => {
    const { gh, fs } = await setup();
    const old = gh.head;
    const pushed = await gh.commitFiles({ "作品3_確認用/.aiwriter/locks.jsonl": "{}\n" });
    const fetchWith = (knownHead?: string) =>
      fetchIncrementally({
        fs,
        dir: DIR,
        owner: "sakka",
        repo: "novels",
        branch: "main",
        token: "tkn",
        fetcher: staleRef(gh, old),
        apiBase: "https://api.test",
        gitFetch: (depth) => gh.serveFetch(fs, DIR, depth),
        ...(knownHead ? { knownHead } : {}),
      });
    // 渡さないと、古い答えを信じて「もう持っている」と取りに行かない（前の不具合の形）
    expect(await fetchWith()).toBe(old);
    expect(gh.fetches).toEqual([]);
    // 送った版を渡すと、取りに行って手元に入る
    expect(await fetchWith(pushed)).toBe(pushed);
    expect(gh.fetches.length).toBe(1);
    expect((await git.readCommit({ fs, dir: DIR, oid: pushed })).oid).toBe(pushed);
  });

  test("GitHub への GET は端末に覚えさせない（cache: no-store）", async () => {
    const { gh, fs } = await setup();
    const seen: (string | undefined)[] = [];
    await fetchIncrementally({
      fs,
      dir: DIR,
      owner: "sakka",
      repo: "novels",
      branch: "main",
      token: "tkn",
      fetcher: (url, init) => {
        seen.push(init.cache);
        return gh.fetch(url, init);
      },
      apiBase: "https://api.test",
      gitFetch: (depth) => gh.serveFetch(fs, DIR, depth),
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((cache) => cache === "no-store")).toBe(true);
  });
});
