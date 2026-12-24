import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, it } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { listDeleted, restoreDeleted } from "../src/platform/restoreDeleted";
import { noteTouched } from "../src/platform/touchedPaths";
import { author } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";

/** 無くなった話を、前に同期した中身で戻す（引継ぎ書 366章）。作品は作り物 */
const utf8 = (text: string) => new TextEncoder().encode(text);
async function setup(root = "書庫/甲") {
  const backend = new MemoryGitFsBackend(1_000);
  const fs = createGitFs(backend);
  const store = new GitFsFileStore(backend);
  const files: Record<string, string> = { "甲/本文/第1話.txt": "一\r\n", "甲/本文/第2話.txt": "二\n", "甲/設定/plot.md": "筋\n", "乙/本文/第1話.txt": "乙の一\n" };
  await backend.mkdir("/書庫");
  await git.init({ fs, dir: "/書庫", defaultBranch: "main" });
  const put = async (path: string, text: string) => {
    await store.createDirectory(`書庫/${path.slice(0, path.lastIndexOf("/"))}`);
    await backend.writeFile(`/書庫/${path}`, utf8(text));
  };
  for (const [path, text] of Object.entries(files)) {
    await put(path, text);
    await git.add({ fs, dir: "/書庫", filepath: path });
  }
  await git.commit({ fs, dir: "/書庫", message: "はじめ", author });
  const read = (path: string) => store.readFile(`書庫/${path}`).then((bytes) => new TextDecoder().decode(bytes), () => undefined);
  return { backend, store, put, read, drop: (path: string) => backend.unlink(`/書庫/${path}`), where: { store, fs, root } };
}

describe("無くなった物を数える", () => {
  it("その作品の中だけを見る。書庫で呼べば全部の作品", async () => {
    const { drop, where } = await setup();
    await drop("甲/本文/第2話.txt");
    await drop("乙/本文/第1話.txt");
    expect(await listDeleted(where)).toEqual(["甲/本文/第2話.txt"]);
    expect(await listDeleted({ ...where, root: "書庫" })).toEqual(["乙/本文/第1話.txt", "甲/本文/第2話.txt"]);
  });
  it("名前を替えただけの話は数えない。［両方残す］の別ファイルが同じ中身で在っても、無くなった話は数える", async () => {
    const { drop, put, where } = await setup();
    await drop("甲/本文/第2話.txt");
    await put("甲/本文/第2話.conflict-2026-12-24-0800.txt", "二\n");
    expect(await listDeleted(where)).toEqual(["甲/本文/第2話.txt"]);
    await put("甲/本文/第2話 灯台.txt", "二\n");
    await noteTouched(where.fs, "/書庫", "甲/本文/第2話 灯台.txt"); // アプリの名前替えは、新しい名前も控えに書く
    expect(await listDeleted(where)).toEqual([]);
  });
  it("在るか調べられなければ投げる", async () => {
    const { drop, store, where } = await setup();
    await drop("甲/本文/第2話.txt");
    store.readFile = async () => Promise.reject(new Error("読めない（作り物）"));
    await expect(listDeleted(where)).rejects.toThrow("読めない");
  });
});

describe("戻す", () => {
  it("渡した話だけを、改行も同じ中身で戻す。いま在る話には触れない", async () => {
    const { drop, put, read, where } = await setup();
    await drop("甲/本文/第1話.txt");
    await drop("甲/設定/plot.md");
    await put("甲/本文/第2話.txt", "書き直した二\n");
    const noted: string[] = [];
    expect(await restoreDeleted(where, ["甲/本文/第1話.txt"], async (path) => void noted.push(path))).toEqual({ restored: ["甲/本文/第1話.txt"], failed: [] });
    expect(noted).toEqual(["書庫/甲/本文/第1話.txt"]);
    expect(await read("甲/本文/第1話.txt")).toBe("一\r\n");
    expect(await read("甲/本文/第2話.txt")).toBe("書き直した二\n");
    expect(await read("甲/設定/plot.md")).toBeUndefined();
    expect(await listDeleted(where)).toEqual(["甲/設定/plot.md"]);
  });
  it("在る話を渡しても、上書きせず failed にする", async () => {
    const { put, read, where } = await setup();
    await put("甲/本文/第2話.txt", "書き直した二\n");
    expect(await restoreDeleted(where, ["甲/本文/第2話.txt"])).toEqual({ restored: [], failed: ["甲/本文/第2話.txt"] });
    expect(await read("甲/本文/第2話.txt")).toBe("書き直した二\n");
  });
});
