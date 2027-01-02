import { beforeEach, expect, test } from "vitest";
import { journalPathFor, restoreDecision, decodeJournal, encodeJournal } from "../src/app/draftJournal";
import { knownJournalPaths } from "../src/app/orphanDrafts";
import { renameEpisodeWithLedgers } from "../src/platform/episodeRename";
import { FileNotFoundError } from "../src/platform/fileStore";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { checkStories, countLost, hideLost, listLost, putBack, settleAfterPush } from "../src/platform/storyRoll";
import { storyNameFromPath } from "../src/platform/storyName";
import { formatChapterLabel } from "../src/shared";
import { listSaves, restoreSave } from "../src/platform/storySaves";
import { readTextFile, writeTextFilePreservingFormat } from "../src/platform/textFile";
import { listWorkFiles } from "../src/platform/workZip";
import { scanWorkFolder } from "../src/platform/workScan";

/** 「この端末だけ」の作品で、無くなった話に気づき、端末に残る保存から戻す（記録 446章）。作品は作り物だけ */
const ROOT = "港の灯_確認用";
const utf8 = (text: string) => new TextEncoder().encode(text);
const at = (path: string) => `${ROOT}/${path}`;
const THIRD = "本文/第3話 桟橋.txt";
let store: MemoryFileStore;
const check = async (git = false, now?: number) => (await checkStories(store, await scanWorkFolder(store, ROOT), git, now)).map(({ path }) => path);
const textOf = (path: string) => {
  const bytes = store.peek(at(path));
  return bytes && new TextDecoder().decode(bytes);
};
async function save(path: string, text: string): Promise<void> {
  const before = await readTextFile(store, at(path));
  expect((await writeTextFilePreservingFormat(store, at(path), text, before, before.hash)).ok).toBe(true);
}
const lostOf = async (path = THIRD) => (await listLost(store, ROOT)).find((one) => one.path === path)!;

beforeEach(() => {
  store = new MemoryFileStore();
  store.putExternally(at(".aiwriter/config.json"), utf8(JSON.stringify({ workTitle: "港の灯", createdAt: "2026-12-01T00:00:00.000Z" })));
  for (const [path, text] of [["本文/第1話 手紙.txt", "手紙が届いた。\n"], ["本文/第2話 灯台の朝.txt", "朝になった。\n"], [THIRD, "桟橋の板は、朝になると鳴る。\n"]] as const) store.putExternally(at(path), utf8(text));
});

test("在った話が無くなったら気づく。控えは ZIP に入らない", async () => {
  expect(await check()).toEqual([]);
  await store.deleteFile(at(THIRD));
  expect(await check()).toEqual([THIRD]);
  // 何度見ても、知らせは消えない
  expect(await check()).toEqual([THIRD]);
  expect(await lostOf()).toMatchObject({ chars: 14, name: "第3話　桟橋" });
  expect((await listWorkFiles(store, ROOT, 0)).files.some((path) => path.includes("stories.json"))).toBe(false);
});

test("調べられないだけの話・読めない控えでは、無いと言わない。控えも潰さない", async () => {
  await check();
  const read = store.readFile.bind(store);
  store.readFile = (path) => (path.endsWith("桟橋.txt") ? Promise.reject(new Error("読めない")) : read(path));
  const scanned = await scanWorkFolder(store, ROOT);
  expect(await checkStories(store, { ...scanned, episodes: [] }, false)).toEqual([]);
  store.readFile = read;
  await store.deleteFile(at(THIRD));
  const roll = at(".novelai-recovery/stories.json");
  const kept = store.peek(roll)!;
  store.putExternally(roll, utf8("{こわれた"));
  await expect(check()).rejects.toThrow();
  expect(new TextDecoder().decode(store.peek(roll))).toBe("{こわれた");
  store.putExternally(roll, kept);
  expect(await check()).toEqual([THIRD]);
});

test("名前の変更に付いていく。前の名前の保存からも戻せる", async () => {
  await save(THIRD, "桟橋の板は、朝になると鳴る。船が来た。\n");
  await check();
  const stale = await scanWorkFolder(store, ROOT);
  const renamed = await renameEpisodeWithLedgers({ store, root: ROOT, path: at(THIRD), rename: { name: "第3話 夜の桟橋" } });
  expect(renamed.ok).toBe(true);
  // 名前を変える前に読み始めた一覧が、あとから届いても
  expect(await checkStories(store, stale, false)).toEqual([]);
  expect(await check()).toEqual([]);
  const now = "本文/第3話 夜の桟橋.txt";
  await store.deleteFile(at(now));
  expect(await check()).toEqual([now]);
  const story = await lostOf(now);
  const { saves } = await listSaves(store, ROOT, story);
  expect(saves.map(({ head }) => head)).toEqual(["桟橋の板は、朝になると鳴る。"]);
  expect(await restoreSave(store, ROOT, story, saves[0]!)).toBe("restored");
  expect(textOf(now)).toBe("桟橋の板は、朝になると鳴る。\n");
  expect(await check()).toEqual([]);
});

test("非表示にした話は知らせない。同じ名前の話がまた出来たら、ふつうの話に戻る", async () => {
  await check();
  await store.deleteFile(at(THIRD));
  await hideLost(store, ROOT, THIRD);
  expect(await check()).toEqual([]);
  store.putExternally(at(THIRD), utf8("書き直した。\n"));
  expect(await check()).toEqual([]);
  await store.deleteFile(at(THIRD));
  expect(await check()).toEqual([THIRD]);
});

test("在るのを見ただけでは、控えを書き直さない", async () => {
  await check(false, 1_000_000);
  let writes = 0;
  const write = store.writeFile.bind(store);
  store.writeFile = (...args) => (writes++, write(...args));
  await check(false, 1_060_000);
  expect(writes).toBe(0);
  await check(false, 2_000_000);
  expect(writes).toBe(1);
});

test("GitHub の作品は控えない。連携しても、初めて送るまでは見張り、送ったら見つからない話だけを残す", async () => {
  expect(await check(true)).toEqual([]);
  expect(store.peek(at(".novelai-recovery/stories.json"))).toBeUndefined();
  await check();
  await store.deleteFile(at(THIRD));
  expect(await check(true)).toEqual([THIRD]);
  await settleAfterPush(store, ROOT);
  // ほかの端末で消した話を受信しても、見つからないとは言わない
  await store.deleteFile(at("本文/第2話 灯台の朝.txt"));
  expect(await check(true)).toEqual([THIRD]);
  await hideLost(store, ROOT, THIRD);
  expect(await check(true)).toEqual([]);
});

test("保存は新しい順。空の物・同じ中身の物は出さない。戻しても保存は残り、今ある話は上書きしない", async () => {
  await save(THIRD, "");
  await save(THIRD, "桟橋の板は、朝になると鳴る。船が来た。\n");
  await save(THIRD, "桟橋の板は、朝になると鳴る。\n");
  await save(THIRD, "消える前の字。\n");
  await check();
  await store.deleteFile(at(THIRD));
  const story = (await check(), await lostOf());
  const { saves, unreadable } = await listSaves(store, ROOT, story);
  expect(unreadable).toBe(false);
  expect(saves.map(({ chars }) => chars)).toEqual([14, 19]);
  const before = (await store.listFiles(at("本文/.novelai-recovery"))).length;
  await restoreSave(store, ROOT, story, saves[1]!);
  expect(textOf(THIRD)).toBe("桟橋の板は、朝になると鳴る。船が来た。\n");
  expect((await store.listFiles(at("本文/.novelai-recovery"))).length).toBe(before);
  expect(await restoreSave(store, ROOT, story, saves[0]!)).toBe("exists");
  expect(textOf(THIRD)).toBe("桟橋の板は、朝になると鳴る。船が来た。\n");
});

test("Shift_JIS の保存は、元のバイトのまま戻す", async () => {
  const sjis = Uint8Array.from([0x8a, 0x43, 0x81, 0x42, 0x0d, 0x0a]); // 海。
  store.putExternally(at(THIRD), sjis);
  await save(THIRD, "海と空。\n");
  await check();
  await store.deleteFile(at(THIRD));
  const story = await lostOf();
  await restoreSave(store, ROOT, story, (await listSaves(store, ROOT, story)).saves[0]!);
  expect(store.peek(at(THIRD))).toEqual(sjis);
});

test("保存していない書きかけも選べる。古い保存を戻しても、書きかけは消えず、開くと訊かれる", async () => {
  await save(THIRD, "桟橋の板は、朝になると鳴る。船が来た。\n");
  await check();
  const journal = journalPathFor(at(THIRD));
  const typed = "桟橋の板は、朝になると鳴る。船が来た。灯りが見えた。\n";
  store.putExternally(journal, utf8(encodeJournal(typed, "桟橋の板は、朝になると鳴る。船が来た。\n")));
  await store.deleteFile(at(THIRD));
  const story = await lostOf();
  // ［保存していない書きかけ］の一覧からは消させない
  expect((await knownJournalPaths(store)).has(journal)).toBe(true);
  const { saves } = await listSaves(store, ROOT, story);
  expect(saves.map(({ draft }) => draft)).toEqual([true, undefined]);
  await restoreSave(store, ROOT, story, saves[1]!);
  const entry = decodeJournal(new TextDecoder().decode(store.peek(journal)!));
  expect(entry.text).toBe(typed);
  expect(restoreDecision(entry, textOf(THIRD)!)).toBe("ask");
  await store.deleteFile(at(THIRD));
  await restoreSave(store, ROOT, story, saves[0]!);
  expect(textOf(THIRD)).toBe(typed);
});

test("読めない保存があれば「残っていない」と言わない。本文のフォルダーごと無くても、戻せる", async () => {
  await save(THIRD, "船が来た。\n");
  await check();
  await store.deleteFile(at(THIRD));
  const story = await lostOf();
  const read = store.readFile.bind(store);
  store.readFile = (path) => (path.endsWith(".bak") ? Promise.reject(new Error("読めない")) : read(path));
  expect(await listSaves(store, ROOT, story)).toMatchObject({ saves: [], unreadable: true });
  store.readFile = read;

  const bare = new MemoryFileStore();
  bare.putExternally(at(".aiwriter/config.json"), utf8("{}"));
  expect(await listSaves(bare, ROOT, story)).toEqual({ saves: [], unreadable: false });
  await expect(bare.listFiles(at("本文"))).rejects.toBeInstanceOf(FileNotFoundError);
  expect(await putBack(bare, ROOT, THIRD, utf8("戻した。\n"))).toBe("restored");
});

test("見つからない話は、話の一覧に見えていた名前で呼ぶ。番号だけのファイルも「第2話」", async () => {
  store.putExternally(at("本文/004.txt"), utf8("四話。\n"));
  expect(await check()).toEqual([]);
  const row = (await scanWorkFolder(store, ROOT)).episodes.find((one) => one.filePath.endsWith("/004.txt"))!;
  await store.deleteFile(at("本文/004.txt"));
  const name = (await lostOf("本文/004.txt")).name!;
  expect(name).toBe("第4話");
  expect(formatChapterLabel(row)).toBe(name);
  // 名前を控える前の記録・名前を変えたあとは、ファイルの名前から作る
  expect(storyNameFromPath("本文/004.txt")).toBe("第4話");
  expect(storyNameFromPath("本文/第3話 桟橋.txt")).toBe("第3話　桟橋");
  expect(storyNameFromPath("本文/覚え書き.txt")).toBe("覚え書き");
});

test("作品の一覧の印：無くなった話の数。話の中身は読まない。調べられないフォルダー・非表示の話は数えない", async () => {
  expect(await countLost(store, ROOT)).toBe(0);
  await check();
  await store.deleteFile(at(THIRD));
  const read: string[] = [];
  const spied = new Proxy(store, {
    get: (target, key) => {
      const value = Reflect.get(target, key) as unknown;
      if (typeof value !== "function") return value;
      return key === "readFile" ? (path: string) => (read.push(path), target.readFile(path)) : value.bind(target);
    },
  });
  expect(await countLost(spied, ROOT)).toBe(1);
  expect(read.filter((path) => path.includes("/本文/"))).toEqual([at(THIRD)]);
  const blind = new Proxy(store, { get: (target, key) => (key === "listFiles" ? () => Promise.reject(new Error("読めない")) : (Reflect.get(target, key) as () => unknown).bind?.(target)) });
  expect(await countLost(blind, ROOT)).toBe(0);
  await hideLost(store, ROOT, THIRD);
  expect(await countLost(store, ROOT)).toBe(0);
});
