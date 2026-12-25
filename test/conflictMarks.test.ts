import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { openEpisode } from "../src/app/episodeSession";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { readTextFile, writeTextFilePreservingFormat } from "../src/platform/textFile";
import { scanWorkFolder } from "../src/platform/workScan";
import { containsConflictMarkers, decodeBytes } from "../src/shared";

/**
 * git は、2台で別々の名前に変えた話を合わせると、競合の印を8文字以上で書く（git 2.51 で起こした物の写し。統合の知らせ 2026-12-25。
 * 引継ぎ書 385章）。7文字ちょうどだけを探す見張りをすり抜け、2台の文が混ざった原稿がふつうの話に見えていた
 */
const MIXED = "4行目の文です。\n<<<<<<<< HEAD:本文/第1話甲.txt\n5行目を甲が直した。\n========\n5行目を乙が直した。\n>>>>>>>> b:本文/第1話乙.txt\n6行目の文です。\n";
const utf8 = (text: string) => new TextEncoder().encode(text);

describe("競合の印の見分け", () => {
  test("8文字以上の印・diff3 の印・印の行だけが残った物も見つける", () => {
    for (const text of [MIXED, MIXED.replace(/<{8}/, "<".repeat(9)).replace(/>{8}/, ">".repeat(9)), "一\n<<<<<<<< HEAD\n二\n", "一\n>>>>>>>> b\n", "一\n|||||||| 1a2b3c\n二\n", "一\n||||||| 1a2b3c\n", "<<<<<<< HEAD\n", "一\n=======\n二\n"]) {
      expect(containsConflictMarkers(text), text).toBe(true);
      expect(decodeBytes(utf8(text)).hasConflictMarkers, text).toBe(true);
      expect(decodeBytes(utf8(text.replace(/\n/g, "\r\n"))).hasConflictMarkers, text).toBe(true);
    }
  });
  test("場面の区切りの長い線・行の途中・全角・短い記号は、印とみなさない（話が開けなくなる）", () => {
    for (const text of ["一\n==========\n二\n", "一\n========\n二\n", "一\n<<<<<<<<遠い声\n", "　<<<<<<<< HEAD\n", "＜＜＜＜＜＜＜＜\n", "<<<<<< 六つ\n", ">>> 引用\n", "|||||| 六つ\n"]) {
      expect(containsConflictMarkers(text), text).toBe(false);
      expect(decodeBytes(utf8(text)).hasConflictMarkers, text).toBe(false);
    }
  });
  test("部品の見分け（7文字ちょうど）を、じかに使わない", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".ts") ? [join(dir, entry.name)] : []));
    const direct = files("src").filter((file) => !file.endsWith("conflictMarks.ts") && /^(?!.*import type).*(?:core\/textDecode|core\/mergeGuard)"/m.test(readFileSync(file, "utf8")));
    expect(direct).toEqual([]);
  });
});
test("8文字の印が混ざった話：競合として数え、開かず、書かない", async () => {
  const store = new MemoryFileStore();
  const path = "灯台_確認用/本文/第1話甲.txt";
  store.putExternally(path, utf8(MIXED));
  store.putExternally("灯台_確認用/本文/第2話.txt", utf8("船が出た。\n"));
  const work = await scanWorkFolder(store, "灯台_確認用");
  expect(work.episodes.map((episode) => [episode.fileName, episode.hasConflictMarkers]).sort()).toEqual([["第1話甲.txt", true], ["第2話.txt", false]]);
  expect(await openEpisode(store, path, { visibility: { visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined } })).toEqual({ ok: false, reason: "conflict_markers" });
  const now = await readTextFile(store, path);
  expect(await writeTextFilePreservingFormat(store, path, "直した。\n", now, now.hash)).toMatchObject({ ok: false, reason: "conflict_markers" });
  const clean = "灯台_確認用/本文/第2話.txt";
  const second = await readTextFile(store, clean);
  expect(await writeTextFilePreservingFormat(store, clean, MIXED, second, second.hash)).toMatchObject({ ok: false, reason: "conflict_markers" });
});
