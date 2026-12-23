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
const device = (over: Partial<Record<"stat" | "readdir" | "readFile", () => Promise<unknown>>>) =>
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
  test("一覧も読めなければ、もとの失敗を投げる。親のフォルダーごと無いなら、無い", async () => {
    await expect(device({ stat: () => Promise.reject(BROKEN), readdir: () => Promise.reject(new Error("x")) }).stat("/a/b.txt")).rejects.toBe(BROKEN);
    expect(await device({ stat: () => Promise.reject(BROKEN), readdir: () => Promise.reject(MISSING) }).stat("/a/b.txt")).toBeUndefined();
  });
  test("読めなかったとき、調べもできなければ、読みの失敗をそのまま投げる（ENOENT にしない）", async () => {
    const readError = new Error("読めない");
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
  test("在るのに調べられない話は、消した話にせず、止める（アプリが書いた道として名指しされていても）", async () => {
    const { backend, fs } = await repo();
    const stat = backend.stat.bind(backend);
    backend.stat = async (path) => (path === "/a/1.txt" ? Promise.reject(BROKEN) : stat(path));
    await expect(collectChanges(fs, "/a")).rejects.toBe(BROKEN);
    await expect(collectChanges(fs, "/a", ["1.txt"])).rejects.toBe(BROKEN);
  });
});
