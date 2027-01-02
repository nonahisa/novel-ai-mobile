import iconv from "iconv-lite";
import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { readBackup, type SiteBackup } from "../src/platform/backupImport";
import { addBackup } from "../src/platform/backupPlace";
import { splitBackup } from "../src/platform/backupSplit";
import { MemoryGitFsBackend, type GitFsBackend } from "../src/platform/gitFs";
import { scanWorkFolder } from "../src/platform/workScan";
import { GitFsFileStore } from "./support/gitFsFileStore";

/** 全話が1つのファイルのバックアップを、話ごとに分ける（D0417。記録 453章）。中身は全部作り物 */
const utf8 = (text: string) => new TextEncoder().encode(text);
const sjis = (text: string) => new Uint8Array(iconv.encode(text, "shift_jis"));
const HEAD = "【ユーザ情報】\nユーザID: 1\n\n【Nコード】\nN0000AA\n\n【タイトル】\n坂の上の家\n\n【あらすじ】\n家の話。\n\n";
const episode = (n: number, title: string, chapter?: string) =>
  `------------------------- エピソード${n}開始 -------------------------\n${chapter ? `【第${n}章】\n${chapter}\n\n` : ""}【エピソードタイトル】\n${title}\n\n【前書き】\n前${n}。\n\n【本文】\n　${n}の文。\n\n\n【後書き】\n後${n}。\n`;
const STORIES = [episode(1, "１話　坂", "上り"), episode(2, "２話　門"), episode(3, "３話　がけの庭", "下り")];
const NAROU = HEAD + STORIES.join("");
const ALPHAPOLIS = ["第一章『谷』", "１話　朝", "", "　朝の文。", "", "２話　昼", "", "　昼の文。", ""].join("\r\n");
const read = async (bytes: Uint8Array, name = "坂.txt") => (await readBackup({ name, size: bytes.length, read: async (from, to) => bytes.slice(from, to) })) as SiteBackup;
const one = (bytes: Uint8Array, name = "坂.txt") => [{ name, bytes, isWorkInfo: false }];
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
function setup() {
  const backend: GitFsBackend = new MemoryGitFsBackend(1_000);
  return { backend, store: new GitFsFileStore(backend) };
}

test.each<[string, Uint8Array]>([
  ["UTF-8・LF", utf8(NAROU)],
  ["UTF-8・CRLF", utf8(NAROU.replace(/\n/g, "\r\n"))],
  ["Shift_JIS・CRLF", sjis(NAROU.replace(/\n/g, "\r\n"))],
  ["終わりに改行が無い", utf8(NAROU.trimEnd())],
  ["終わりに空行が続く", utf8(`${NAROU}\n\n\n`)],
])("つなぎ直すと、元のファイルと1バイトも違わない：%s", (_name, bytes) => {
  const split = splitBackup(one(bytes))!;
  expect(split.files.map(({ name }) => name)).toEqual(["episode_0001_坂.txt", "episode_0002_門.txt", "episode_0003_がけの庭.txt"]);
  expect(join(split.info!.bytes, ...split.files.map((file) => file.bytes))).toEqual(bytes);
  expect(split).toMatchObject({ unnumbered: 0, chapters: 2, info: { name: "about.txt" } });
});

test("BOM の付いたファイルは、どの話にも付ける。BOM のほかは元と同じ", () => {
  const split = splitBackup(one(join(new Uint8Array([0xef, 0xbb, 0xbf]), utf8(NAROU))))!;
  const all = [split.info!, ...split.files].map(({ bytes }) => bytes);
  for (const bytes of all) expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(join(...all.map((bytes) => bytes.subarray(3)))).toEqual(utf8(NAROU));
});

test.each<[string, Parameters<typeof splitBackup>[0]]>([
  ["改行の書き方が混ざっている", one(utf8(HEAD + STORIES[0]!.replace(/\n/g, "\r\n") + STORIES[1]!))],
  ["競合の印が残っている", one(utf8(NAROU.replace("　2の文。", "<<<<<<< a\n甲\n=======\n乙\n>>>>>>> b")))],
  ["最初の話の前に、作品情報でない文がある", one(utf8(`はじめに書いた文。\n${STORIES.join("")}`))],
  ["作品情報のファイルが別にある", [...one(utf8(NAROU)), { name: "about.txt", bytes: utf8("【あらすじ】\nあ\n"), isWorkInfo: true }]],
  ["話のファイルが2つある", [...one(utf8(NAROU)), ...one(utf8("別の話。"), "別.txt")]],
  ["1話だけ", one(utf8(HEAD + STORIES[0]))],
  ["区切りが無い", one(utf8("ただの話。\n"))],
])("分けない：%s", (_name, files) => expect(splitBackup(files)).toBeUndefined());

test("訊くのは、2話以上が1つのファイルの物だけ。分けられない物は、そう分かる", async () => {
  expect((await read(utf8(NAROU))).split).toMatchObject({ chapters: 2 });
  expect((await read(utf8(ALPHAPOLIS), "谷.txt")).split).toMatchObject({ chapters: 1, unnumbered: 0 });
  expect(await read(utf8(HEAD + STORIES[0]))).not.toHaveProperty("split");
  expect(await read(zipSync({ "第1話.txt": utf8("あ"), "第2話.txt": utf8("い") }), "a.zip")).not.toHaveProperty("split");
  expect((await read(utf8(HEAD + STORIES[0]!.replace(/\n/g, "\r\n") + STORIES[1]!))).split).toBeNull();
});

test("分けて置く：話ごとのファイル・作品情報・章立て。作品情報は話に数えない", async () => {
  const env = setup();
  const backup = await read(utf8(NAROU));
  expect(await addBackup({ ...env, backup, split: true })).toEqual({ root: "坂の上の家", title: "坂の上の家", numbered: false, stories: 3, chapters: 2 });
  expect((await env.backend.readdir("/坂の上の家/本文")).sort()).toEqual(["about.txt", "episode_0001_坂.txt", "episode_0002_門.txt", "episode_0003_がけの庭.txt"]);
  const work = await scanWorkFolder(env.store, "坂の上の家");
  expect(work.episodes.map(({ chapterStart }) => chapterStart)).toEqual([1, 2, 3]);
  expect(work.chapters).toEqual([
    { name: "上り", startEpisodePath: "本文/episode_0001_坂.txt" },
    { name: "下り", startEpisodePath: "本文/episode_0003_がけの庭.txt" },
  ]);
});

test("アルファポリスも分けて置ける。同じ題の話が2つあっても、どちらも残す。長い題は詰め、章立てはその名前を指す", async () => {
  const env = setup();
  expect(await addBackup({ ...env, backup: await read(utf8(ALPHAPOLIS), "谷.txt"), split: true })).toMatchObject({ stories: 2, chapters: 1 });
  const long = `${"夜".repeat(90)}`;
  const text = HEAD + episode(1, `１話　${long}`, "上り") + episode(2, "２話　門") + episode(3, "２話　門");
  expect(await addBackup({ ...env, backup: await read(utf8(text)), split: true })).toMatchObject({ root: "坂の上の家", stories: 3, chapters: 1 });
  const names = (await env.backend.readdir("/坂の上の家/本文")).filter((name) => name !== "about.txt");
  expect(names).toHaveLength(3);
  const [chapter] = (await scanWorkFolder(env.store, "坂の上の家")).chapters;
  expect(names).toContain(chapter!.startEpisodePath.slice("本文/".length));
});

test("分けないほうを選べば、1つのファイルのまま。元の中身も変えない", async () => {
  const env = setup();
  expect(await addBackup({ ...env, backup: await read(utf8(NAROU)), split: false })).toMatchObject({ stories: 3, chapters: 0, noChapters: "inside" });
  const names = await env.backend.readdir("/坂の上の家/本文");
  expect(names).toHaveLength(1);
  expect(await env.backend.readFile(`/坂の上の家/本文/${names[0]}`)).toEqual(utf8(NAROU));
});

test("分けている途中で書けなくなったら、何も残さない", async () => {
  const env = setup();
  const write = env.store.writeFile.bind(env.store);
  env.store.writeFile = async (path, bytes, options) => (path.includes("0002") ? Promise.reject(new Error("空きが無い（作り物）")) : write(path, bytes, options));
  await expect(addBackup({ ...env, backup: await read(utf8(NAROU)), split: true })).rejects.toThrow();
  expect(await env.backend.readdir("/")).toEqual([]);
});
