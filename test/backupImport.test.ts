import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { readBackup, type Backup } from "../src/platform/backupImport";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { listWorkFiles, zipWork } from "../src/platform/workZip";
import type { ZipSource } from "../src/platform/workZipRead";

/** ［バックアップ取込］の見分けと読み取り（D0404。記録 451章）。中身は全部作り物。投稿サイトの形は、統合の試験から写した */
type Files = Record<string, string | Uint8Array>;
const utf8 = (text: string) => new TextEncoder().encode(text);
const bytesOf = (files: Files) => Object.fromEntries(Object.entries(files).map(([name, value]) => [name, typeof value === "string" ? utf8(value) : value]));
const zip = (files: Files, level: 0 | 9 = 9) => zipSync(bytesOf(files), { level });
const source = (bytes: Uint8Array, name: string): ZipSource => ({ name, size: bytes.length, read: async (from, to) => bytes.slice(from, to) });
const read = (bytes: Uint8Array, name: string, limits?: { site: number; own: number }) => readBackup(source(bytes, name), limits);

/** 字から Shift_JIS のバイトへ（読む側の表を逆に引く） */
const sjis = (() => {
  const table = new Map<string, number[]>();
  const decoder = new TextDecoder("shift_jis");
  for (let a = 0; a < 0x80; a++) table.set(String.fromCharCode(a), [a]);
  for (let a = 0x81; a <= 0xea; a++) for (let b = 0x40; b <= 0xfc; b++) {
    const char = decoder.decode(new Uint8Array([a, b]));
    if (char.length === 1 && char !== "\ufffd" && !table.has(char)) table.set(char, [a, b]);
  }
  return (text: string) => new Uint8Array([...text].flatMap((char) => table.get(char)!));
})();

const WORK: Files = {
  ".aiwriter/config.json": JSON.stringify({ workTitle: "港の灯", manuscriptDir: "本文", settingsDir: "設定", createdAt: "2026-12-01T00:00:00.000Z" }),
  ".gitignore": "exports/\n",
  "本文/第1話 手紙.txt": "手紙が届いた。\n",
  "本文/第2話 灯台の朝.txt": "朝になった。\n",
  "設定/plot.md": "# 筋\n",
  "設定/人物/灯子.json": "{}",
  "設定/icons/灯子.png": new Uint8Array([1, 2, 3]),
};
const inFolder = (files: Files, folder = "港の灯") => Object.fromEntries(Object.entries(files).map(([path, value]) => [`${folder}/${path}`, value]));
const ABOUT = ["【タイトル】", "星を拾う", "", "【作者名】", "作り物", "", "【紹介文（1行）】", "星を拾う話。", "", "【セルフレイティング】", "- 残酷描写有り", "", "【イメージカラー】", "#828282", ""].join("\n");
const story = (n: number) => `【タイトル】\n第${n}話　夜${n}\n\n【本文（1行）】\n${"星が落ちた。".repeat(n)}\n`;
const KAKUYOMU: Files = { "about.txt": ABOUT, "episode_0001.txt": story(1), "episode_0002.txt": story(2), "episode_0004.txt": story(4) };
const episode = (n: number, title: string, chapter?: string) =>
  [`------------------------- エピソード${n}開始 -------------------------`, ...(chapter ? [`【第${n}章】`, chapter, ""] : []), "【エピソードタイトル】", title, "", "【本文】", `　${title}の文。`, ""].join("\n");
const NAROU = ["【ユーザ情報】", "ユーザID: 1", "", "【Nコード】", "N0000AA", "", "【タイトル】", "坂の上の家", "", "【あらすじ】", "家の話。", "", episode(1, "１話　坂", "上り"), episode(2, "２話　門"), episode(3, "３話　庭", "下り")].join("\n");
const ALPHAPOLIS = ["第一章『谷』", "１話　朝", "", "　朝の文。", "", "２話　昼", "", "　昼の文。", "", "４話　夜", "", "　夜の文。", "", "４話　夜", "", "　夜の文。", ""].join("\r\n");

test("このアプリの［書き出す（ZIP）］：話・設定資料・書き出した日を読み、入れる物を返す", async () => {
  const store = new MemoryFileStore();
  for (const [path, value] of Object.entries(bytesOf({ ...WORK, ".novelai-recovery/a.bak": "x", ".aiwriter/cache/a": "x" }))) store.putExternally(`minato/${path}`, value);
  const parts: Uint8Array[] = [];
  const now = new Date(2026, 11, 30, 14, 20, 4);
  for await (const part of zipWork((path) => store.readFile(`minato/${path}`), "港の灯", (await listWorkFiles(store, "minato", 0)).files, now)) parts.push(part);
  const found = await read(new Uint8Array(Buffer.concat(parts)), "港の灯_20261230-142004.zip");
  expect(found).toMatchObject({ kind: "own", title: "港の灯", when: now.getTime(), stories: 2, materials: 3 });
  expect([...(found as Extract<Backup, { kind: "own" }>).files.keys()].sort()).toEqual(Object.keys(WORK).sort());
});

test("作品のフォルダーをパソコンで固めた物：同期の記録・退避・作業用の物は、入れる物に含めない", async () => {
  const extra = { ".git/config": "[remote]", ".git/hooks/x": "x", ".novelai-recovery/a.bak": "x", ".aiwriter/cache/deep/a": "x", "本文/.novelai-recovery/b.bak": "x", "本文/.tmp-1": "x", ".GIT/config": "x", "設定/.git/config": "x", ".vscode/tasks.json": "x", "設定/a.exe": "x" };
  const found = await read(zip({ ...inFolder({ ...WORK, ...extra }), "__MACOSX/港の灯/._a": "x", "Thumbs.db": "x", "港の灯/desktop.ini": "x" }), "港の灯.zip");
  expect(found).toMatchObject({ kind: "own", stories: 2 });
  expect([...(found as Extract<Backup, { kind: "own" }>).files.keys()].sort()).toEqual(Object.keys(WORK).sort());
});

test("1つのファイルに全話が入った作品は、中の話を数える。作品情報のファイルは話に数えず、捨てない", async () => {
  const found = await read(zip(inFolder({ ".aiwriter/config.json": "{}", "本文/N0000AA.txt": NAROU, "本文/about.txt": ABOUT })), "a.zip");
  expect(found).toMatchObject({ kind: "own", title: "港の灯", stories: 3 });
  expect((found as Extract<Backup, { kind: "own" }>).files.has("本文/about.txt")).toBe(true);
});

test("カクヨム：話ごとのファイル。抜けた番号を言い、作品情報も入れる物に残す", async () => {
  const found = await read(zip({ ...KAKUYOMU, "表紙.png": new Uint8Array([1]) }), "星を拾う_20260919.zip");
  expect(found).toMatchObject({ kind: "site", site: "kakuyomu", title: "星を拾う", stories: 3, collected: false, chapters: 0, missing: [3], repeated: [], skipped: ["表紙.png"] });
  expect((found as Extract<Backup, { kind: "site" }>).inspection.files.map(({ name }) => name)).toContain("about.txt");
});

test.each([
  ["ZIP", zip({ "N0000AA.txt": NAROU }), "N0000AA.zip"],
  ["ZIP（Shift_JIS）", zip({ "N0000AA.txt": sjis(NAROU) }), "N0000AA.zip"],
  ["展開したテキスト", utf8(NAROU), "坂.txt"],
  ["展開したテキスト（Shift_JIS）", sjis(NAROU), "坂.txt"],
  ["名前の終わりが無い ZIP", zip({ "N0000AA.txt": NAROU }), "document"],
])("小説家になろう（%s）：1つのファイルの中の話と章を数える", async (_name, bytes, name) => {
  const found = await read(bytes, name);
  expect(found).toMatchObject({ kind: "site", site: "narou", title: "坂の上の家", stories: 3, collected: true, chapters: 2, missing: [], repeated: [] });
  expect(new TextDecoder().decode((found as Extract<Backup, { kind: "site" }>).inspection.files[0]!.bytes)).toContain("２話　門の文。");
});

test("アルファポリス：題はファイルの名前から。中身まで同じ話は1つにまとめ、「2つある」とは言わない", async () => {
  expect(await read(utf8(ALPHAPOLIS), "谷の三日 (2).txt")).toMatchObject({ kind: "site", site: "alphapolis", title: "谷の三日", stories: 3, collected: true, chapters: 1, missing: [3], repeated: [], dropped: ["４話　夜"] });
  expect(await read(utf8(ALPHAPOLIS.replace(/　夜の文。\r\n$/, "　別の夜。\r\n")), "谷.txt")).toMatchObject({ stories: 4, repeated: [4], dropped: [] });
});

test("どのサイトの物か分からない ZIP：サイト不明として読む（D0411）", async () => {
  const found = await read(zip({ "原稿/第1話.txt": "一つめ。", "原稿/第2話.txt": "二つめ。", "表紙.png": new Uint8Array([1]) }), "山の道.zip");
  expect(found).toMatchObject({ kind: "site", site: null, title: "山の道", stories: 2, skipped: ["表紙.png"], replaced: 0 });
});

test("Shift_JIS の本文の「?」の数を返す。ほかの文字コードなら数えない", async () => {
  expect(await read(zip({ "第1話.txt": sjis("何か?え?") }), "a.zip")).toMatchObject({ site: null, replaced: 2 });
  expect(await read(zip({ "第1話.txt": "何か?え?" }), "a.zip")).toMatchObject({ site: null, replaced: 0 });
});

test.each<[string, Uint8Array, string, string]>([
  ["写真だけ", zip({ "a.jpg": new Uint8Array([1, 2]) }), "写真.zip", "other"],
  ["ただの文章", utf8("買う物\nりんご\n"), "メモ.txt", "other"],
  ["字でない物", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]), "a.jpg", "other"],
  ["空", new Uint8Array(), "a.txt", "other"],
  ["空の ZIP", zip({}), "a.zip", "other"],
  ["大文字と小文字だけが違う名前が2つ", zip(inFolder({ ...WORK, "設定/Plot.md": "x" })), "a.zip", "sameNames"],
  ["作品の設定が破損", zip(inFolder({ ...WORK, ".aiwriter/config.json": "{" })), "a.zip", "brokenSettings"],
  ["作品の外を指す設定", zip(inFolder({ ...WORK, ".aiwriter/config.json": JSON.stringify({ manuscriptDir: "../外" }) })), "a.zip", "brokenSettings"],
  ["作品が2つ", zip({ ...inFolder(WORK), ...inFolder(WORK, "山の道") }), "a.zip", "workFolder"],
  ["書庫の中の作品", zip(inFolder(inFolder(WORK), "書庫")), "a.zip", "workFolder"],
  ["リポジトリ", zip({ "a/.git/config": "x", "a/README.md": "x" }), "a.zip", "workFolder"],
])("取り込まない：%s", async (_name, bytes, name, reason) => {
  expect(await read(bytes, name)).toEqual({ kind: "none", reason });
});

test("大きすぎる物は、開く前に断る（一部だけ入れない）", async () => {
  const small = { site: 2_000, own: 2_000 };
  expect(await read(zip({ ...KAKUYOMU, "絵.png": new Uint8Array(5_000) }), "a.zip", small)).toEqual({ kind: "none", reason: "tooLarge" });
  expect(await read(utf8(NAROU.repeat(5)), "a.txt", small)).toEqual({ kind: "none", reason: "tooLarge" });
  expect(await read(zip(inFolder({ ...WORK, "設定/icons/大.png": new Uint8Array(5_000) })), "a.zip", small)).toEqual({ kind: "none", reason: "tooLarge" });
});

test("破損・外を指す名前は、訳を言って断る。投稿サイトの話が1字だけ違っても見つける", async () => {
  await expect(read(zip({ ...KAKUYOMU, "../外.txt": "a" }), "a.zip")).rejects.toThrow("外を指す");
  await expect(read(zip(KAKUYOMU).slice(0, -30), "a.zip")).rejects.toThrow("読み込めません");
  await expect(read(utf8("ZIP ではない"), "a.zip")).rejects.toThrow("読み込めません");
  const bent = zip(KAKUYOMU, 0);
  const at = Buffer.from(bent).indexOf(Buffer.from("星が落ちた"));
  bent[at + 2] = bent[at + 2]! ^ 1;
  await expect(read(bent, "a.zip")).rejects.toThrow("破損しています");
});

test("4GB を超える物のための形は、統合の部品へ渡さない", async () => {
  const bytes = zip({ ...KAKUYOMU, "絵.png": new Uint8Array([1]) });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let last = -1;
  for (let at = 0; at < bytes.length - 4; at++) if (view.getUint32(at, true) === 0x02014b50) last = at;
  view.setUint32(last + 42, 0xffffffff, true);
  await expect(read(bytes, "a.zip")).rejects.toThrow("大きすぎて");
});

test("古い端末（開く口が無い）でも、圧縮した物を読む", async () => {
  const had = globalThis.DecompressionStream;
  Reflect.deleteProperty(globalThis, "DecompressionStream");
  try {
    expect(await read(zip(KAKUYOMU), "a.zip")).toMatchObject({ kind: "site", stories: 3 });
  } finally {
    globalThis.DecompressionStream = had;
  }
});

test("統合と同じ見本（test/fixtures/mobile-work.zip。統合の試験と同じ物）を、このアプリの書き出しとして読む", async () => {
  const bytes = new Uint8Array(readFileSync(new URL("./fixtures/mobile-work.zip", import.meta.url)));
  const found = await read(bytes, "mobile-work.zip");
  expect(found).toMatchObject({ kind: "own", title: "港の灯：第一部", stories: 2, materials: 3 });
  expect((found as Extract<Backup, { kind: "own" }>).files.size).toBe(8);
});

test("中身だけを固めた物（外のフォルダーが無い）も、このアプリの書き出しとして読む。題は設定から、無ければ ZIP の名前から", async () => {
  expect(await read(zip(WORK), "a.zip")).toMatchObject({ kind: "own", title: "港の灯", stories: 2, materials: 3 });
  expect(await read(zip({ ...WORK, ".aiwriter/config.json": "{}" }), "山の道_20261230-142004.zip")).toMatchObject({ kind: "own", title: "山の道", stories: 2 });
});

test.each([["Shift_JIS", sjis], ["印の無い UTF-8", utf8]])("名前が %s の ZIP も、元の名前で読む", async (_name, encode) => {
  // 同じ長さの英字の名前で固めてから、名前のバイトだけを入れ替える
  const path = encode("港の灯/本文/手紙.txt");
  const plain = "x".repeat(path.length);
  const settings = encode("港の灯/.aiwriter/config.json");
  const other = "y".repeat(settings.length);
  const bytes = Buffer.from(zip({ [plain]: "手紙。\n", [other]: "{}" }, 0));
  for (const [from, to] of [[plain, path], [other, settings]] as const) for (let at = bytes.indexOf(from); at >= 0; at = bytes.indexOf(from, at + 1)) bytes.set(to, at);
  const found = await read(new Uint8Array(bytes), "a.zip");
  expect(found).toMatchObject({ kind: "own", title: "港の灯", stories: 1 });
  expect([...(found as Extract<Backup, { kind: "own" }>).files.keys()]).toContain("本文/手紙.txt");
});
