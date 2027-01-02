import { expect, test, type Page } from "@playwright/test";
import { zipSync } from "fflate";
import { openWithWorks } from "./support/fakeWorks";

/**
 * **［作品］の［＋］→ バックアップ取込**（D0404・D0410・D0411。記録 451章）。中身は作り物だけ。
 * 端末の、ファイルを選ぶ画面と、作品として置く所は試せない（置く所は `test/backupPlace.test.ts` とエミュレーター）
 */
const ROOT = "港の灯_確認用";
const WORK: Record<string, string> = {
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: ROOT, createdAt: "2026-12-01T00:00:00.000Z" }),
  [`${ROOT}/本文/第1話 手紙.txt`]: "手紙が届いた。\n",
  [`${ROOT}/設定/plot.md`]: "# 筋\n",
};
const zipOf = (files: Record<string, string>): Buffer => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)])), { mtime: new Date(2026, 11, 30, 14, 20) }));
const pick = (page: Page, name: string, buffer: Buffer) => page.locator("#backupFile").setInputFiles({ name, mimeType: "application/zip", buffer });

test("入口を押すとファイルを選ぶ画面が開き、中身を見せる。開き直すと作品の一覧へ戻る", async ({ page }) => {
  await openWithWorks(page, "#/works", WORK);
  await page.locator("#addWork").click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator(".dialog-choices button", { hasText: "バックアップ取込" }).click();
  await (await chooser).setFiles({ name: `${ROOT}.zip`, mimeType: "application/zip", buffer: zipOf(WORK) });
  await expect(page.locator(".appbar-title")).toHaveText("バックアップ取込");
  const slot = page.locator("#backupSlot");
  await expect(slot).toContainText("このアプリの書き出し");
  await expect(slot).toContainText("2026年12月30日");
  await expect(slot).toContainText(`別の作品「${ROOT} 2」として追加します。今の作品は変更しません。`);
  await expect(page.locator("[data-add-backup]")).toBeVisible();
  await page.reload();
  await expect(page.locator(".work-card")).toHaveCount(1);
  await expect(page).toHaveURL(/#\/works$/);
});

test("取り込めない物には訳を出し、別のファイルを選び直せる。サイトの分からない ZIP は「サイト不明」で追加できる", async ({ page }) => {
  await openWithWorks(page, "#/works", WORK);
  await pick(page, "写真.zip", zipOf({ "a.jpg": "x" }));
  const slot = page.locator("#backupSlot");
  await expect(slot).toContainText("「写真.zip」は、取り込めるバックアップではありません。");
  await expect(page.locator("[data-add-backup]")).toHaveCount(0);
  const chooser = page.waitForEvent("filechooser");
  await page.locator("[data-pick-backup]").click();
  await (await chooser).setFiles({ name: "途中.zip", mimeType: "application/zip", buffer: zipOf(WORK).subarray(0, 200) });
  await expect(slot).toContainText("途中までしか保存されていないか、破損しています");
  await pick(page, "山の道.zip", zipOf({ "第1話.txt": "一つめ。", "第2話.txt": "二つめ。" }));
  await expect(slot).toContainText("サイト不明");
  await expect(slot).toContainText("2話");
  await expect(page.locator("[data-add-backup]")).toBeVisible();
  // 幅からはみ出さない
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator(".appbar-back").click();
  await expect(page.locator(".work-card")).toHaveCount(1);
});

test("全話が1つのファイルのバックアップ：話ごとに分けるかを訊き、選び替えられる（D0417）", async ({ page }) => {
  await openWithWorks(page, "#/works", WORK);
  const episode = (n: number) => `------------------------- エピソード${n}開始 -------------------------\n【第${n}章】\n章${n}\n\n【エピソードタイトル】\n${n}話　題${n}\n\n【本文】\n文${n}。\n`;
  await pick(page, "N0000AA.zip", zipOf({ "N0000AA.txt": `【Nコード】\nN0000AA\n\n【タイトル】\n坂の家_確認用\n\n【あらすじ】\n家。\n\n${episode(1)}${episode(2)}` }));
  const slot = page.locator("#backupSlot");
  await expect(slot).toContainText("話ごとに分けて取り込みますか？");
  await expect(slot).toContainText("章立ても追加します（2章）");
  await expect(slot.locator("input[value=split]")).toBeChecked();
  await slot.locator("label", { hasText: "1つのファイルのまま" }).click();
  await expect(slot.locator("input[value=whole]")).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
