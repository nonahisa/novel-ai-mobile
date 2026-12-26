import { expect, test } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { toStorePath } from "../src/platform/paths";
import { scanWorkFolder } from "../src/platform/workScan";

/** 名前の `#`・`?`・`%41` を URI の印と取ると、一覧で押した話と違う話を開いて書く（引継ぎ書 393章） */
test("作品・本文フォルダー・章のフォルダー・話の名前に `#`・`?`・`%41` があっても、どの話も自分の場所を指す", async () => {
  const store = new MemoryFileStore();
  const root = "灯台?守#2_確認用";
  const paths = ["第1章/001.txt", "第1章#改稿/001.txt", "第1章?/001.txt", "第9話 #2.txt", "第9話 #3.txt", "第8話 %41.txt", "第8話 A.txt"].map((name) => `${root}/原稿#1/${name}`);
  store.putExternally(`${root}/.aiwriter/config.json`, new TextEncoder().encode(JSON.stringify({ manuscriptDir: "原稿#1" })));
  for (const path of paths) store.putExternally(path, new TextEncoder().encode(`${path}\n`));
  // 本文フォルダーの外（`#` から後ろを捨てると、こちらを読む）
  store.putExternally(`${root}/原稿/別.txt`, new TextEncoder().encode("別\n"));
  const work = await scanWorkFolder(store, root);
  expect(work.episodes.map((episode) => toStorePath(episode.filePath)).sort()).toEqual([...paths].sort());
  expect(work.episodes.map((episode) => episode.fileName).sort()).toEqual(paths.map((path) => path.split("/").pop()).sort());
  expect(work.episodes.every((episode) => episode.ext === ".txt")).toBe(true);
});
