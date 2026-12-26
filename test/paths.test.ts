import { describe, expect, test } from "vitest";
import * as path from "../src/platform/paths";

/**
 * モバイル版のファイルの場所（`src/platform/paths.ts`）。
 *
 * 組み立ては本体の `pathText.ts` をそのまま使うので、ここでは
 * **モバイル版の場所の形（`novelai-device:/works/...`）で本体の部品が正しく答えるか**と、
 * 置き場の相対パスとの往復を見る。テストは Windows で走るので、`\` が混ざらないことも見る。
 */

const work = path.fromStorePath("作品_確認用");

describe("モバイル版の場所の組み立て（本体の pathText を通す）", () => {
  test("join は `/` で繋ぐ（Windows で走らせても `\\` にならない）", () => {
    expect(path.join(work, "原稿", "第1話.txt")).toBe("novelai-device:/works/作品_確認用/原稿/第1話.txt");
  });

  test("dirname・basename・extname が日本語の名前で効く", () => {
    const file = path.join(work, "原稿", "第1話.txt");
    expect(path.dirname(file)).toBe("novelai-device:/works/作品_確認用/原稿");
    expect(path.basename(file)).toBe("第1話.txt");
    expect(path.extname(file)).toBe(".txt");
  });

  test("作品の中か外かを、前方一致で取り違えない", () => {
    const other = path.fromStorePath("作品_確認用2");
    expect(path.isPathInside(work, path.join(work, "原稿", "第1話.txt"))).toBe(true);
    expect(path.isPathInside(work, path.join(other, "原稿", "第1話.txt"))).toBe(false);
    expect(path.isPathInside(work, path.join(work, "..下書き", "メモ.txt"))).toBe(true);
  });
});

describe("名前の `#`・`?`・`%` は字のまま（URI の印と取らない。引継ぎ書 393章）", () => {
  const plain = path.join(work, "本文", "第1章");
  const revised = path.join(work, "本文", "第1章#改稿");
  test("フォルダーの名前にあっても、隣のフォルダーへ化けない", () => {
    expect(path.join(revised, "001.txt")).toBe("novelai-device:/works/作品_確認用/本文/第1章#改稿/001.txt");
    expect(path.dirname(path.join(revised, "001.txt"))).toBe(revised);
    expect(path.toStorePath(path.join(path.fromStorePath("50%25の作品?#1"), "本文", "a.txt"))).toBe("50%25の作品?#1/本文/a.txt");
    expect(path.isPathInside(plain, path.join(revised, "001.txt"))).toBe(false);
    expect(path.isPathInside(revised, path.join(revised, "001.txt"))).toBe(true);
    expect(path.relative(work, path.join(revised, "001.txt"))).toBe("本文/第1章#改稿/001.txt");
  });
  test("ファイルの名前と拡張子を切らない", () => {
    const file = path.join(work, "第9話 #2?.txt");
    expect(path.basename(file)).toBe("第9話 #2?.txt");
    expect(path.basename(file, ".txt")).toBe("第9話 #2?");
    expect(path.extname(file)).toBe(".txt");
  });
  test("比べるときも、別の名前は別の場所", () => {
    expect(path.isSamePath(path.join(work, "第8話 %41.txt"), path.join(work, "第8話 A.txt"))).toBe(false);
    expect(path.isSamePath(path.join(work, "a#1.txt"), path.join(work, "a#2.txt"))).toBe(false);
    expect(path.isSamePath(path.join(work, "a#1.txt"), path.join(work, "a#1.txt"))).toBe(true);
  });
  test("端末の場所でなければ、本体の答えのまま", () => {
    expect(path.join("vscode-vfs://github/a/b?q#f", "c")).toBe("vscode-vfs://github/a/b/c");
    expect(path.basename("第9話 #2.txt")).toBe("第9話 #2.txt");
  });
});

describe("置き場の相対パスとの往復", () => {
  test("往復して同じものに戻る", () => {
    const store = "作品_確認用/原稿/第1話.txt";
    expect(path.toStorePath(path.fromStorePath(store))).toBe(store);
    expect(path.toStorePath(path.fromStorePath(""))).toBe("");
  });

  test("名前の `%` は字のまま（符号として解くと、別の話を読み書きする。引継ぎ書 393章）", () => {
    for (const name of ["第1話 %41.txt", "第2話 100%.txt", "第3話 50%20代.txt", "第4話 %E3%81%82.txt", "第5話 %2F.txt"]) {
      const store = `作品_確認用/本文/${name}`;
      expect(path.toStorePath(path.fromStorePath(store))).toBe(store);
      expect(path.toStorePath(path.join(work, "本文", name))).toBe(store);
    }
  });

  test("置き場の外は読み書きしない（`undefined`）", () => {
    expect(path.toStorePath("C:\\novels\\第1話.txt")).toBeUndefined();
    expect(path.toStorePath("vscode-vfs://github/nonahisa/mynovel/第1話.txt")).toBeUndefined();
    expect(path.toStorePath("novelai-device:/works/../秘密.txt")).toBeUndefined();
    expect(path.toStorePath("novelai-device:/worksplus/第1話.txt")).toBeUndefined();
  });

  test("置き場の外を指す相対パスからは、場所を作らない", () => {
    expect(() => path.fromStorePath("../秘密.txt")).toThrow();
  });
});
