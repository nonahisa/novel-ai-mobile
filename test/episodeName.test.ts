import { describe, expect, test } from "vitest";
import { episodeScreenTitle } from "../src/app/episodeScreen";
import { pushMessage } from "../src/platform/workSyncRun";

/**
 * 話の題（ファイルの名前から拡張子を除く）。.md の話も .txt と同じに除く
 * （2026-12-04 Mac の 0.2.52：.md の話が開けなかった。開けるようにするのに合わせて、題にも .md を残さない。引継ぎ書 253章）
 */
describe("話の題", () => {
  test("原稿エディターの上のバー：.txt も .md も除く（大文字も）", () => {
    expect(episodeScreenTitle("灯台守_確認用/本文/第1話 手紙.txt")).toBe("第1話 手紙");
    expect(episodeScreenTitle("書庫_確認用/港_確認用/本文/第1話 ハイエルフ.md")).toBe("第1話 ハイエルフ");
    expect(episodeScreenTitle("灯台守_確認用/本文/第5話.MD")).toBe("第5話");
    expect(episodeScreenTitle("灯台守_確認用/本文/覚え.json")).toBe("覚え.json");
  });

  test("送る版の見出し：.md の話も題で", () => {
    expect(pushMessage(["書庫_確認用/港_確認用/本文/第1話 ハイエルフ.md", "灯台守_確認用/本文/第2話.txt"])).toBe("モバイル版で書いた：第1話 ハイエルフ・第2話");
  });
});
