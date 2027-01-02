import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, it } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { noteDeleted } from "../src/platform/deletedPaths";
import { keptDeletedHere, listDeleted, wasSynced, planRestore, restoreDeleted, restoredText } from "../src/platform/restoreDeleted";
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
  it("アプリで自分で削除した「別に残した内容」だけを見分ける。一覧からは消さない", async () => {
    const { drop, put, where } = await setup();
    const own = "甲/本文/第1話.conflict-2027-01-02-0859.txt";
    const lost = "甲/本文/第2話.conflict-2027-01-02-0859.txt";
    for (const path of [own, lost]) {
      await put(path, `${path}\n`);
      await git.add({ fs: where.fs, dir: "/書庫", filepath: path });
    }
    expect(await wasSynced(where, "本文/第1話.conflict-2027-01-02-0859.txt")).toBe(false);
    await git.commit({ fs: where.fs, dir: "/書庫", message: "写し", author });
    expect(await wasSynced(where, "本文/第1話.conflict-2027-01-02-0859.txt")).toBe(true);
    for (const path of [own, lost, "甲/本文/第2話.txt"]) await drop(path);
    for (const path of [own, "甲/本文/第2話.txt"]) await noteDeleted(where.fs, "/書庫", path);
    const gone = await listDeleted(where);
    expect(gone).toEqual([own, lost, "甲/本文/第2話.txt"].sort());
    expect([...(await keptDeletedHere(where, gone))]).toEqual([own]);
  });
  it("git で持っていない作品の物は、同期していない", async () => {
    const { where } = await setup();
    expect(await wasSynced({ ...where, root: "端末だけの作品" }, "本文/第1話.txt")).toBe(false);
  });
  it("在るか調べられなければ投げる", async () => {
    const { drop, store, where } = await setup();
    await drop("甲/本文/第2話.txt");
    store.readFile = async () => Promise.reject(new Error("読み込めない（作り物）"));
    await expect(listDeleted(where)).rejects.toThrow("読み込めない");
  });
});

describe("端末に残った新しい中身が先", () => {
  it("［あとで］・書けなかった・読めなかった話は、前の中身で戻さない。ほかは戻す", () => {
    const full = (n: number) => `書庫/甲/本文/第${n}話.txt`;
    const paths = [1, 2, 3, 4, 5].map((n) => `甲/本文/第${n}話.txt`);
    const rescued = { restored: [full(1)], unsure: [full(2), full(3), full(4)], failed: [full(3)], again: true };
    expect(planRestore("書庫", paths, rescued, new Set([full(2)]))).toEqual({ back: [paths[0]], later: [paths[1]], stuck: [paths[2], paths[3]], wanted: [paths[4]] });
    // 調べが済んで、［戻さない］と答えた・合う中身が無かった話は、前の中身で戻してよい
    expect(planRestore("書庫", paths.slice(1, 2), { restored: [], unsure: [full(2)] }, new Set()).wanted).toEqual([paths[1]]);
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

describe("戻したあとの1行", () => {
  it("送っていない変更が無ければ「送信していない」と言わない（札は「送り済み」。引継ぎ書 392章）", () => {
    expect(restoredText({ restored: 2, failed: 0, later: 0, stuck: 0 }, false)).toBe("2件を戻しました");
    expect(restoredText({ restored: 1, failed: 1, later: 0, stuck: 0 }, true)).toBe("1件を戻しました。1件は戻せませんでした。未送信の変更があります");
  });
});
