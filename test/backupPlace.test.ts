import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { readBackup, type OwnBackup, type SiteBackup } from "../src/platform/backupImport";
import { addBackup, planBackupPlace } from "../src/platform/backupPlace";
import { MemoryGitFsBackend, type GitFsBackend } from "../src/platform/gitFs";
import { createLocalWork } from "../src/platform/localWork";
import { scanWorkFolder } from "../src/platform/workScan";
import { GitFsFileStore } from "./support/gitFsFileStore";

/** ［バックアップ取込］で読んだ物を、作品として端末に置く（D0404。記録 451章）。中身は全部作り物 */
type Files = Record<string, string | Uint8Array>;
const utf8 = (text: string) => new TextEncoder().encode(text);
const zip = (files: Files) => zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, typeof value === "string" ? utf8(value) : value])));
async function read(bytes: Uint8Array, name: string) {
  const found = await readBackup({ name, size: bytes.length, read: async (from, to) => bytes.slice(from, to) });
  if (found.kind === "none") throw new Error(found.reason);
  return found;
}
const CONFIG = JSON.stringify({ schemaVersion: "0.1", workTitle: "港の灯", manuscriptDir: "本文", settingsDir: "設定", createdAt: "2026-12-01T00:00:00.000Z", 知らない欄: { あ: 1 } });
const WORK: Files = {
  ".aiwriter/config.json": CONFIG,
  ".gitignore": "exports/\n",
  "本文/第1話 手紙.txt": "手紙が届いた。\r\n",
  "本文/第2話 がけの灯.txt": "朝になった。\n",
  "設定/plot.md": "# 港の灯\n\n## 筋\n",
  "設定/章立て.json": JSON.stringify({ schemaVersion: "0.1", chapters: [{ name: "序", startEpisodePath: "本文/第1話 手紙.txt" }] }),
  "設定/icons/灯子.png": new Uint8Array([1, 2, 3]),
};
const own = (files: Files = WORK) => read(zip(Object.fromEntries(Object.entries(files).map(([path, value]) => [`港の灯/${path}`, value]))), "港の灯.zip");
const ABOUT = ["【タイトル】", "星を拾う", "", "【作者名】", "作り物", "", "【紹介文（1行）】", "星を拾う話。", "", "【セルフレイティング】", "- 残酷描写有り", "", "【イメージカラー】", "#828282", ""].join("\n");
const story = (n: number) => `【タイトル】\n第${n}話　夜${n}\n\n【本文（1行）】\n${"星が落ちた。".repeat(n)}\n`;
const KAKUYOMU: Files = { "about.txt": ABOUT, "episode_0001.txt": story(1), "episode_0002.txt": story(2) };
const episode = (n: number, title: string, chapter?: string) =>
  [`------------------------- エピソード${n}開始 -------------------------`, ...(chapter ? [`【第${n}章】`, chapter, ""] : []), "【エピソードタイトル】", title, "", "【本文】", `　${title}の文。`, ""].join("\n");
const narou = (chapters: (string | undefined)[]) =>
  ["【ユーザ情報】", "ユーザID: 1", "", "【Nコード】", "N0000AA", "", "【タイトル】", "坂の上の家", "", "【あらすじ】", "家の話。", "", ...chapters.map((chapter, index) => episode(index + 1, `${index + 1}話　坂${index + 1}`, chapter))].join("\n");

function setup() {
  const backend: GitFsBackend = new MemoryGitFsBackend(1_000);
  return { backend, store: new GitFsFileStore(backend) };
}
async function contents(backend: GitFsBackend, dir: string): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  const walk = async (path: string): Promise<void> => {
    for (const name of await backend.readdir(path)) {
      const one = `${path}/${name}`;
      if ((await backend.stat(one))?.type === "dir") await walk(one);
      else out[one.slice(dir.length + 1)] = await backend.readFile(one);
    }
  };
  await walk(dir);
  return out;
}
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

test("このアプリの書き出し：1バイトも変えずに、この端末だけの作品として置く。章立ても元のまま", async () => {
  const env = setup();
  const steps: number[] = [];
  const added = await addBackup({ ...env, backup: await own(), onProgress: (done, all) => steps.push(done / all) });
  expect(added).toEqual({ root: "港の灯", title: "港の灯", numbered: false, stories: 2, chapters: 1 });
  expect(await contents(env.backend, "/港の灯")).toEqual(Object.fromEntries(Object.entries(WORK).map(([path, value]) => [path, typeof value === "string" ? utf8(value) : value])));
  expect(steps.at(-1)).toBe(1);
  expect(await env.backend.readdir("/")).toEqual(["港の灯"]);
});

test("同じ名前の作品があれば「○ 2」「○ 3」として足し、今の作品は1バイトも変えない。替わるのは題とプロットの見出しだけ", async () => {
  const env = setup();
  await createLocalWork({ ...env, title: "港の灯" });
  await env.backend.writeFile("/港の灯/本文/001.txt", utf8("今の話。\n"));
  const before = await contents(env.backend, "/港の灯");
  for (const n of [2, 3]) {
    expect(await addBackup({ ...env, backup: await own() })).toMatchObject({ root: `港の灯 ${n}`, title: `港の灯 ${n}`, numbered: true, stories: 2 });
    const after = await contents(env.backend, `/港の灯 ${n}`);
    expect(Object.keys(after).sort()).toEqual(Object.keys(WORK).sort());
    expect(JSON.parse(text(after[".aiwriter/config.json"]))).toEqual({ ...JSON.parse(CONFIG), workTitle: `港の灯 ${n}` });
    expect(text(after["設定/plot.md"])).toBe(`# 港の灯 ${n}\n\n## 筋\n`);
    for (const path of Object.keys(WORK).filter((one) => !/config|plot/.test(one))) expect(after[path], path).toEqual(typeof WORK[path] === "string" ? utf8(WORK[path] as string) : WORK[path]);
  }
  expect(await contents(env.backend, "/港の灯")).toEqual(before);
});

test("名前が重なるのは、題・フォルダー・大文字と小文字・濁点の書き方・書庫の中の作品。長い題でも番号が消えない", async () => {
  const env = setup();
  const config = (title: string) => utf8(JSON.stringify({ workTitle: title }));
  await env.store.createDirectory("minato/.aiwriter");
  await env.backend.writeFile("/minato/.aiwriter/config.json", config("がけの灯"));
  await env.store.createDirectory("書庫/a/.aiwriter");
  await env.backend.writeFile("/書庫/a/.aiwriter/config.json", config("山の道"));
  const long = "が".repeat(60);
  await env.backend.mkdir(`/${"が".repeat(33)}`);
  const plan = (title: string) => planBackupPlace(env.backend, env.store, title);
  expect(await plan("がけの灯".normalize("NFD"))).toMatchObject({ root: "がけの灯 2", numbered: true });
  expect(await plan("Minato")).toMatchObject({ root: "Minato 2", title: "Minato 2" });
  expect(await plan("山の道")).toMatchObject({ root: "山の道 2" });
  expect(await plan("別の題/上")).toEqual({ root: "別の題／上", title: "別の題/上", numbered: false });
  expect(await plan(long)).toEqual({ root: `${"が".repeat(33)} 2`, title: `${long} 2`, numbered: true });
});

test("設定に題が無い書き出し・設定ファイルの無い書き出しでも、画面に出した題の作品になる", async () => {
  for (const config of ["{}", undefined]) {
    const env = setup();
    const { ".aiwriter/config.json": _old, ...rest } = WORK;
    const added = await addBackup({ ...env, backup: await own({ ...rest, ".aiwriter/locks/locks.jsonl": "", ...(config ? { ".aiwriter/config.json": config } : {}) }) });
    expect(added).toMatchObject({ root: "港の灯", title: "港の灯", stories: 2 });
    expect((await scanWorkFolder(env.store, "港の灯")).title).toBe("港の灯");
  }
});

test("カクヨム：話ごとのファイルを 本文 に置き、作品情報も残す。空の第1話は作らない", async () => {
  const env = setup();
  const added = await addBackup({ ...env, backup: await read(zip(KAKUYOMU), "星.zip") });
  expect(added).toEqual({ root: "星を拾う", title: "星を拾う", numbered: false, stories: 2, chapters: 0 });
  const files = await contents(env.backend, "/星を拾う");
  expect(Object.keys(files).sort()).toEqual([".aiwriter/config.json", ".gitignore", "本文/about.txt", "本文/episode_0001.txt", "本文/episode_0002.txt"].sort());
  expect(text(files["本文/episode_0002.txt"])).toBe(story(2));
});

test("章立て：ファイルの頭から始まる章は作る。1つのファイルの途中から始まる章があれば、1つも作らず訳を返す", async () => {
  const one = setup();
  expect(await addBackup({ ...one, backup: await read(utf8(narou(["上り", undefined])), "坂.txt") })).toMatchObject({ title: "坂の上の家", stories: 2, chapters: 1 });
  const [episodeFile] = (await one.backend.readdir("/坂の上の家/本文"));
  expect((await scanWorkFolder(one.store, "坂の上の家")).chapters).toEqual([{ name: "上り", startEpisodePath: `本文/${episodeFile}` }]);
  const two = setup();
  expect(await addBackup({ ...two, backup: await read(utf8(narou(["上り", undefined, "下り"])), "坂.txt") })).toMatchObject({ stories: 3, chapters: 0, noChapters: "inside" });
  expect(await two.backend.stat("/坂の上の家/設定/章立て.json")).toBeUndefined();
});

test("端末では同じファイルになる名前・長すぎる名前の話も、どちらも残す", async () => {
  const env = setup();
  const long = "夜".repeat(80);
  const added = await addBackup({ ...env, backup: await read(zip({ "about.txt": ABOUT, "Ep.txt": story(1), "ep.txt": story(2), [`${long}甲.txt`]: story(3), [`${long}乙.txt`]: story(4) }), "星.zip") });
  expect(added.stories).toBe(4);
  const files = await contents(env.backend, "/星を拾う");
  const names = Object.keys(files).filter((path) => path.startsWith("本文/") && !path.endsWith("about.txt"));
  expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(4);
  for (const name of names) expect(utf8(name.slice(3).normalize("NFD")).length).toBeLessThanOrEqual(255);
  expect(names.map((name) => text(files[name])).sort()).toEqual([1, 2, 3, 4].map(story).sort());
});

test.each<[string, (env: ReturnType<typeof setup>, backup: OwnBackup | SiteBackup) => void]>([
  ["途中で書けなくなった", ({ store }) => {
    const write = store.writeFile.bind(store);
    store.writeFile = async (path, bytes, options) => (path.includes("第2話") ? Promise.reject(new Error("空きが無い（作り物）")) : write(path, bytes, options));
  }],
  ["ZIP の中身が、読んだあとに変わった", (_env, backup) => {
    const { zip: inner } = backup as OwnBackup;
    const from = inner.source.read;
    let reads = 0;
    inner.source.read = async (a, b) => (++reads > 6 ? new Uint8Array(b - a) : from(a, b));
  }],
  ["名前を替えられなかった", ({ backend }) => { backend.renameDirectory = async () => Promise.reject(new Error("替えられない（作り物）")); }],
])("%s：投げて、作りかけを残さない。今の作品も変わらない", async (_name, spoil) => {
  const env = setup();
  await createLocalWork({ ...env, title: "港の灯" });
  const before = await contents(env.backend, "");
  const backup = await own();
  spoil(env, backup);
  await expect(addBackup({ ...env, backup })).rejects.toThrow();
  expect(await contents(env.backend, "")).toEqual(before);
});

test("サイト不明の ZIP：フォルダーの形のまま `本文/` に置く。投稿の記録は作らない（D0411）", async () => {
  const env = setup();
  const backup = await read(zip({ "原稿/第1話.txt": "一つめ。\n", "原稿/第2話.txt": "二つめ。\n", "表紙.png": new Uint8Array([1]) }), "山の道.zip");
  expect(await addBackup({ ...env, backup })).toMatchObject({ root: "山の道", title: "山の道", stories: 2, chapters: 0 });
  const after = await contents(env.backend, "/山の道");
  expect(Object.keys(after).filter((path) => path.startsWith("本文/"))).toEqual(["本文/原稿/第1話.txt", "本文/原稿/第2話.txt"]);
  expect(Object.keys(after).some((path) => path.includes("投稿状態"))).toBe(false);
});
