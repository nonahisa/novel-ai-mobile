import git from "isomorphic-git";
import { describe, expect, it, vi } from "vitest";
import { createFailureLog } from "../src/platform/failureLog";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { noteTouched, readTouched } from "../src/platform/touchedPaths";
import { checkRemovable } from "../src/platform/workRemove";
import { scanWorkFolder } from "../src/platform/workScan";
import { readWorkKindOf, writePlotBasics } from "../src/platform/workSettings";
import { listConflicts } from "../src/platform/workSyncRun";
import { createWritingRecorder } from "../src/platform/writingStatsRecord";
import { placeMisattributed } from "../src/platform/materialEnrich";
import { renameEpisodeWithLedgers } from "../src/platform/episodeRename";
import { author } from "./support/fakeGitHub";

/** 「在るのに読めない」を「無い」とみなして、書く・消す・外せると言う所（2026-12-24 のレビュー。引継ぎ書 364章）。作品は作り物 */
const utf8 = (text: string) => new TextEncoder().encode(text);
const BROKEN = new Error("読み込めない（作り物）");
const storeOf = (files: Record<string, string>) => {
  const store = new MemoryFileStore();
  for (const [path, body] of Object.entries({ ".aiwriter/config.json": "{}", ...files })) store.putExternally(`作品/${path}`, utf8(body));
  return store;
};
/** この道だけ、読めなくする */
const failRead = (store: MemoryFileStore, end: string) => {
  const readFile = store.readFile.bind(store);
  store.readFile = async (path) => (path.endsWith(end) ? Promise.reject(BROKEN) : readFile(path));
  return () => void (store.readFile = readFile);
};

describe("字数の記録", () => {
  it("読めない話が1つでもあれば、基準も記録も書かない。読めるようになれば、打った分だけを数える", async () => {
    const store = storeOf({ "本文/第1話.txt": "あ".repeat(3000), "本文/第2話.txt": "い" });
    const recorder = createWritingRecorder({ store, deviceId: async () => "device-1", now: () => new Date(2026, 11, 24, 12) });
    await recorder.rebaseline("作品");
    const restore = failRead(store, "第1話.txt");
    expect((await scanWorkFolder(store, "作品")).unreadable).toBe(1);
    await recorder.rebaseline("作品");
    expect(await recorder.record("作品")).toBe(0);
    restore();
    store.putExternally("作品/本文/第1話.txt", utf8("あ".repeat(3001)));
    // 取り込みのあとの置き直しが残っていれば、1回目は基準を置くだけ
    const counted = [await recorder.record("作品")];
    store.putExternally("作品/本文/第1話.txt", utf8("あ".repeat(3003)));
    counted.push(await recorder.record("作品"));
    expect(Math.max(...counted)).toBeLessThanOrEqual(2);
    expect(Math.min(...counted)).toBeGreaterThanOrEqual(0);
  });
});

describe("登録の解除", () => {
  const work = async (ignore: string, extra: Record<string, string>) => {
    const backend = new MemoryGitFsBackend(1_000);
    const fs = createGitFs(backend);
    const dir = "/works/作品";
    await fs.promises.mkdir("/works");
    await fs.promises.mkdir(dir);
    await git.init({ fs, dir, defaultBranch: "main" });
    const files: Record<string, string> = { ".gitignore": ignore, "本文/第1話.txt": "一" };
    for (const [path, body] of Object.entries({ ...files, ...extra })) {
      const folder = path.split("/").slice(0, -1);
      folder.forEach((_, i) => folder.slice(0, i + 1).join("/"));
      for (let i = 1; i <= folder.length; i++) await fs.promises.mkdir(`${dir}/${folder.slice(0, i).join("/")}`).catch(() => undefined);
      await fs.promises.writeFile(`${dir}/${path}`, utf8(body));
    }
    for (const path of Object.keys(files)) await git.add({ fs, dir, filepath: path });
    await git.commit({ fs, dir, message: "はじめ", author });
    return fs;
  };
  it("送らない決まりのファイルに作者の物があれば、名前を出して外さない。作り直せる作業用の物だけなら外せる", async () => {
    const store = storeOf({ "本文/第1話.txt": "一" });
    const mine = await checkRemovable(store, await work("設定/メモ.md\n", { "設定/メモ.md": "手で書いた" }), "作品", "/works");
    expect(mine).toMatchObject({ ok: false, reason: expect.stringContaining("設定/メモ.md") });
    // まだ送っていないだけの新しいファイルは、送れば残る。ここでは断らず、「先に送ってください」の側で言う
    const unsent = await checkRemovable(store, await work("", { "設定/メモ.md": "まだ送っていない" }), "作品", "/works");
    expect(unsent).toMatchObject({ ok: false, unsentOnly: true });
    const cache = await work(".aiwriter/cache/\n.novelai-recovery/\n", { ".aiwriter/cache/a.json": "{}", "本文/.novelai-recovery/第1話.bak": "前" });
    expect(await checkRemovable(store, cache, "作品", "/works")).toEqual({ ok: true });
  });
});

describe("競合の調べ", () => {
  it("git の記録を読めない回は「競合なし」と言わずに投げる（書く前の守り）。まだ受信していない作品は「なし」", async () => {
    const backend = new MemoryGitFsBackend(1_000);
    const fs = createGitFs(backend);
    await fs.promises.mkdir("/作品");
    await git.init({ fs, dir: "/作品", defaultBranch: "main" });
    await fs.promises.writeFile("/作品/a.txt", utf8("一"));
    await git.add({ fs, dir: "/作品", filepath: "a.txt" });
    await git.commit({ fs, dir: "/作品", message: "はじめ", author });
    expect(await listConflicts(fs, "作品", "", true)).toEqual([]);
    await fs.promises.mkdir("/端末だけ");
    expect(await listConflicts(fs, "端末だけ", "", true)).toEqual([]);
    backend.readFile = async () => Promise.reject(BROKEN);
    await expect(listConflicts(fs, "作品", "", true)).rejects.toThrow();
    expect(await listConflicts(fs, "作品")).toEqual([]);
  });
});

describe("書き足す記録", () => {
  it("送っていない話の控え：在るのに読めない回は書かない。壊れているだけなら新しく始める", async () => {
    const backend = new MemoryGitFsBackend();
    const fs = createGitFs(backend);
    for (const dir of ["/作品", "/作品/.git"]) await fs.promises.mkdir(dir);
    await noteTouched(fs, "/作品", "本文/第1話.txt");
    const readFile = backend.readFile.bind(backend);
    backend.readFile = async () => Promise.reject(BROKEN);
    await expect(noteTouched(fs, "/作品", "本文/第2話.txt")).rejects.toThrow();
    backend.readFile = readFile;
    expect(await readTouched(fs, "/作品")).toEqual(["本文/第1話.txt"]);
    await noteTouched(fs, "/作品", "本文/第2話.txt");
    expect(await readTouched(fs, "/作品")).toEqual(["本文/第1話.txt", "本文/第2話.txt"]);
  });
  it("障害の記録：在るのに読めない回は書かない", async () => {
    const write = vi.fn(async () => undefined);
    await createFailureLog({ read: async () => Promise.reject(BROKEN), write }).note("保存", new Error("失敗"));
    expect(write).not.toHaveBeenCalled();
    await createFailureLog({ read: async () => undefined, write }).note("保存", new Error("失敗"));
    expect(write).toHaveBeenCalledTimes(1);
  });
});

describe("はじいた記述を入れる", () => {
  const entry = { belongsTo: "守人", field: "appearance", value: "髭が白い", evidence: "港の守人は髭が白い" } as never;
  const place = async (files: Record<string, string>, fail?: string) => {
    const store = storeOf(files);
    if (fail) failRead(store, fail);
    const result = await placeMisattributed(store, "作品/設定", entry, "2026-12-24T00:00:00.000Z");
    const made = (await store.listFiles("作品/設定/characters")).filter((name) => name.includes("守人") && name !== "char_009_守人.json");
    return { ok: result.ok, made: made.length };
  };
  it("その人物かもしれない資料を読めないときは、もう1件起こさない。関わりの無い壊れた資料では止めない", async () => {
    expect(await place({ "設定/characters/char_009.json": '{ こわれ "name": "守人"' })).toEqual({ ok: false, made: 0 });
    expect(await place({ "設定/characters/char_009_守人.json": "{ こわれ" })).toEqual({ ok: false, made: 0 });
    expect(await place({ "設定/characters/char_009.json": "{}" }, "char_009.json")).toEqual({ ok: false, made: 0 });
    expect(await place({ "設定/characters/char_009.json": "{ こわれている" })).toEqual({ ok: true, made: 1 });
  });
});

describe("話の名前替え", () => {
  it("写したあとの読み直しに失敗したら、新しいほうを片づける（同じ話を2つ残さない）", async () => {
    const store = storeOf({ "本文/第1話 手紙.txt": "一" });
    failRead(store, "灯台.txt");
    await renameEpisodeWithLedgers({ store, root: "作品", path: "作品/本文/第1話 手紙.txt", rename: { subtitle: "灯台" } }).catch(() => undefined);
    expect(await store.listFiles("作品/本文")).toEqual(["第1話 手紙.txt"]);
  });
});

describe("作品の種類", () => {
  const plot = "# 題\n\n## 形式\n\n脚本\n";
  const kindIn = async (store: MemoryFileStore) => (JSON.parse(new TextDecoder().decode(await store.readFile("作品/.aiwriter/config.json"))) as { kind?: string }).kind;
  it("知らない種類が書いてある作品では、形式を変えても種類を書き換えない。書いてなければ、今までどおり脚本と書き留める", async () => {
    const newer = storeOf({ ".aiwriter/config.json": '{"kind":"新しい種類"}', "設定/plot.md": plot });
    expect(await readWorkKindOf(newer, "作品")).toMatchObject({ configured: false, uncertain: true });
    await writePlotBasics(newer, "作品", "長編", undefined);
    expect(await kindIn(newer)).toBe("新しい種類");
    const old = storeOf({ "設定/plot.md": plot });
    await writePlotBasics(old, "作品", "長編", undefined);
    expect(await kindIn(old)).toBe("script");
  });
});
