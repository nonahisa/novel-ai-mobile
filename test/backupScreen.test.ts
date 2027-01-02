import { expect, test } from "vitest";
import { addedText, notBackupText, renderBackup, renderNotBackup } from "../src/app/backupScreen";
import type { OwnBackup, SiteBackup } from "../src/platform/backupImport";

/** ［バックアップ取込］の画面の字（D0410・D0411。記録 451章） */
const textOf = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
const site = (more: Partial<SiteBackup>) => ({ kind: "site", site: "kakuyomu", title: "港の灯", stories: 42, chars: 128_400, collected: false, chapters: 0, missing: [], repeated: [], dropped: [], skipped: [], replaced: 0, ...more }) as SiteBackup;
const place = { root: "港の灯", title: "港の灯", numbered: false };

test("このアプリの書き出し", () => {
  const html = renderBackup({ kind: "own", title: "港の灯", when: new Date(2026, 11, 30, 14, 20).getTime(), stories: 4, materials: 12 } as OwnBackup, place, new Date(2027, 0, 2));
  expect(textOf(html)).toBe("|港の灯|種類|このアプリの書き出し|話|4話|設定資料|12件|書き出した日|2026年12月30日 14:20|保存先|この端末だけ|作品を追加|");
});

test("投稿サイトの物：章のことは言わない。番号の抜けと重なりは、追加を止めずに言う", () => {
  const html = textOf(renderBackup(site({ site: "narou", collected: true, chapters: 3, missing: [12], repeated: [20] }), place));
  expect(html).toContain("小説家になろうのバックアップ");
  expect(html).toContain("42話（1つのファイルに全話）");
  expect(html).toContain("128,400字");
  expect(html).toContain("第12話がありません。第20話が2つ以上あります。このまま追加できます。");
  expect(html).not.toContain("章");
});

test("どのサイトの物か分からなければ「サイト不明」と出し、追加できる（D0411）", () => {
  const html = renderBackup(site({ site: null }), place);
  expect(textOf(html)).toContain("種類|サイト不明|");
  expect(html).toContain("data-add-backup");
});

test("同じ名前の作品があれば、別の名前で足すことを言う。抜けた番号が多ければ頭だけ", () => {
  expect(textOf(renderBackup(site({}), { root: "港の灯 2", title: "港の灯 2", numbered: true }))).toContain("「港の灯」は、すでに端末にあります。別の作品「港の灯 2」として追加します。今の作品は変更しません。");
  expect(textOf(renderBackup(site({ missing: [1, 2, 3, 4, 5, 6, 7] }), place))).toContain("第1話・第2話・第3話・第4話・第5話ほか2話がありません。");
});

test("まとめた話・入れない物・置き換わった字を言う。題の記号はそのまま字として出す", () => {
  const html = renderBackup(site({ title: "<b>灯</b>", dropped: ["第4話"], skipped: ["表紙.png"], replaced: 3 }), place);
  expect(html).toContain("&lt;b&gt;灯&lt;/b&gt;");
  for (const part of ["1つにまとめます", "話ではないファイル1件", "「?」は3個"]) expect(html).toContain(part);
});

test("取り込めないとき：訳と、取り込める物を出し、追加のボタンは出さない", () => {
  const html = renderNotBackup(notBackupText("other", "写真.zip"));
  expect(textOf(html)).toContain("「写真.zip」は、取り込めるバックアップではありません。");
  expect(html).toContain("data-pick-backup");
  expect(html).not.toContain("data-add-backup");
});

test("追加したあとの知らせ：1つのファイルに全話の章のことは言わず、決められなかった章立てだけを言う", () => {
  const added = { ...place, stories: 3, chapters: 0 };
  expect(addedText({ ...added, noChapters: "inside" })).toBe("「港の灯」を追加しました");
  expect(addedText({ ...added, noChapters: "unmatched" })).toBe("「港の灯」を追加しました。章立ては追加できませんでした");
});

test("全話が1つのファイルの物だけ、話ごとに分けるかを訊く。初めは分けるほう（D0417）", () => {
  const split = { chapters: 3, unnumbered: 2 } as SiteBackup["split"];
  const html = renderBackup(site({ collected: true, split }), place);
  expect(textOf(html)).toContain("話ごとに分けて取り込みますか？|話ごとに分ける|章立ても追加します（3章）。2話は話数を読み取れないため、並び順の番号を付けます|1つのファイルのまま|作品を追加|");
  expect(html).toContain(`value="split" checked`);
  expect(renderBackup(site({}), place)).not.toContain("backupSplit");
  const cannot = renderBackup(site({ collected: true, split: null }), place);
  expect(cannot).not.toContain("backupSplit");
  expect(cannot).toContain("話ごとに分けられない形のため、1つのファイルのまま追加します。");
});
