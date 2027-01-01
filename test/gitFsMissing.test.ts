import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { CapacitorGitFsBackend, createGitFs, MemoryGitFsBackend, type DeviceFsApi } from "../src/platform/gitFs";
import { collectChanges } from "../src/platform/workPush";

/**
 * git の置き場の口：「無い」と「在るのに調べられない」を分ける（2026-12-23）。調べの失敗を「無い」と答えると、
 * 在る話が「消した話」に数えられ、送ると GitHub の側でも消える。端末の部品は偽物
 */
const MISSING = Object.assign(new Error("'stat' failed because file does not exist."), { code: "OS-PLUG-FILE-0008" });
const BROKEN = Object.assign(new Error("Unable to do the operation."), { code: "OS-PLUG-FILE-0013" });
const entry = (name: string) => ({ name, type: "file" as const, size: 7, mtime: 9, uri: "" });
const device = (over: Partial<Record<"stat" | "readdir" | "readFile", (options: { path: string }) => Promise<unknown>>>) =>
  new CapacitorGitFsBackend("works", undefined, over as unknown as DeviceFsApi);

describe("調べ（stat）", () => {
  test("「無い」の印なら、無い（一覧は見に行かない）", async () => {
    expect(await device({ stat: () => Promise.reject(MISSING) }).stat("/a/b.txt")).toBeUndefined();
  });
  test("ほかの失敗なら親の一覧で決める：在れば一覧の欄で答え（名前の形は問わない）、無ければ無い", async () => {
    const at = (name: string) => device({ stat: () => Promise.reject(BROKEN), readdir: async () => ({ files: [entry(name.normalize("NFD"))] }) });
    expect(await at("がくや.txt").stat("/a/がくや.txt")).toEqual({ type: "file", size: 7, mtimeMs: 9 });
    expect(await at("ほか.txt").stat("/a/がくや.txt")).toBeUndefined();
  });
  test("一覧も読めない・一覧が空なら、もとの失敗を投げる（Android は開けなかったフォルダーも空で返す）", async () => {
    await expect(device({ stat: () => Promise.reject(BROKEN), readdir: () => Promise.reject(new Error("x")) }).stat("/a/b.txt")).rejects.toBe(BROKEN);
    await expect(device({ stat: () => Promise.reject(BROKEN), readdir: async () => ({ files: [] }) }).stat("/a/b.txt")).rejects.toBe(BROKEN);
  });
  test("親の一覧が「無い」と返ったら親を調べる：親も無ければ無い。親が在れば決めずに投げる（iOS は途中で中の1つが消えるとこう返す）", async () => {
    const parent = (answer: () => Promise<unknown>) => device({ stat: ({ path }) => (path === "works/a/b.txt" ? Promise.reject(BROKEN) : answer()), readdir: () => Promise.reject(MISSING) });
    expect(await parent(() => Promise.reject(MISSING)).stat("/a/b.txt")).toBeUndefined();
    await expect(parent(async () => ({ type: "directory", size: 0, mtime: 0 })).stat("/a/b.txt")).rejects.toBe(BROKEN);
  });
  test("こちらに無い話（親のフォルダーも無い）を読むと ENOENT（受信の下調べが「無い」と分かる。引継ぎ書 392章）", async () => {
    const backend = device({ readFile: () => Promise.reject(MISSING), stat: () => Promise.reject(MISSING), readdir: () => Promise.reject(MISSING) });
    await expect(backend.readFile("/a/新しい章/第3話.txt")).rejects.toMatchObject({ code: "ENOENT" });
  });
  test("読めなかったとき、調べもできなければ、読みの失敗をそのまま投げる（ENOENT にしない）", async () => {
    const readError = new Error("読み込めない");
    const backend = device({ readFile: () => Promise.reject(readError), stat: () => Promise.reject(BROKEN), readdir: () => Promise.reject(BROKEN) });
    await expect(backend.readFile("/a/b.txt")).rejects.toBe(readError);
  });
});

describe("送る変更を集める", () => {
  async function repo() {
    const backend = new MemoryGitFsBackend();
    const fs = createGitFs(backend);
    await backend.mkdir("/a");
    await git.init({ fs, dir: "/a", defaultBranch: "main" });
    await backend.writeFile("/a/1.txt", new TextEncoder().encode("本文"));
    await git.add({ fs, dir: "/a", filepath: "1.txt" });
    await git.commit({ fs, dir: "/a", message: "x", author: { name: "a", email: "a@example.invalid" } });
    return { backend, fs };
  }
  test("本当に消した話は、消した話として集める", async () => {
    const { backend, fs } = await repo();
    await backend.unlink("/a/1.txt");
    expect(await collectChanges(fs, "/a")).toEqual([{ path: "1.txt", deleted: true }]);
  });
  test("保存の名前の変更の隙に一瞬だけ無い話は、消した話にしない", async () => {
    const { backend, fs } = await repo();
    const stat = backend.stat.bind(backend);
    // 先に1度数え、名指しされた話を最後に確かめる回（変更を集める所の調べ）だけを隙に当てる
    let asked = 0;
    let gap = Infinity;
    backend.stat = async (path) => (path === "/a/1.txt" && ++asked === gap ? undefined : stat(path));
    await collectChanges(fs, "/a", ["1.txt"]);
    [gap, asked] = [asked, 0];
    expect(await collectChanges(fs, "/a", ["1.txt"])).toEqual([]);
    expect(asked).toBeGreaterThan(gap);
  });
  test("何話も消しても、待つのは1回だけ", async () => {
    const { backend, fs } = await repo();
    const names = Array.from({ length: 12 }, (_, i) => `n${i}.txt`);
    for (const name of names) {
      await backend.writeFile(`/a/${name}`, new TextEncoder().encode(name));
      await git.add({ fs, dir: "/a", filepath: name });
    }
    await git.commit({ fs, dir: "/a", message: "y", author: { name: "a", email: "a@example.invalid" } });
    for (const name of names) await backend.unlink(`/a/${name}`);
    const started = Date.now();
    expect((await collectChanges(fs, "/a")).filter((change) => "deleted" in change)).toHaveLength(12);
    expect(Date.now() - started).toBeLessThan(1500);
  });
  test("在るのに調べられない話は、消した話にせず、止める（アプリが書いた道として名指しされていても）", async () => {
    const { backend, fs } = await repo();
    const stat = backend.stat.bind(backend);
    backend.stat = async (path) => (path === "/a/1.txt" ? Promise.reject(BROKEN) : stat(path));
    await expect(collectChanges(fs, "/a")).rejects.toBe(BROKEN);
    await expect(collectChanges(fs, "/a", ["1.txt"])).rejects.toBe(BROKEN);
  });
});
