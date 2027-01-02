import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { zipSync } from "fflate";
import { openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **「この端末だけ」の作品で、無くなった話に気づき、端末の保存か ZIP から戻す**（D0403・D0405。記録 446章）。作品は作り物（`_確認用`）だけ。
 * 端末の、ファイルを選ぶ画面は試せない（選んだあとから）
 */
const ROOT = "港の灯_確認用";
const THIRD = `${ROOT}/本文/第3話 桟橋.txt`;
const FOURTH = `${ROOT}/本文/第4話 霧笛.txt`;
const backup = (path: string, at: number) => `${ROOT}/本文/.novelai-recovery/${createHash("sha256").update(path, "utf8").digest("hex")}-${at}-00000001-11111111-1111-4111-8111-111111111111.bak`;
const roll = (...paths: string[]) => JSON.stringify({ version: 1, stories: Object.fromEntries(paths.map((path) => [path.slice(ROOT.length + 1), { at: Date.now() - 3_600_000, chars: 20 }])) });
const WORK: Record<string, string> = {
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "港の灯_確認用", createdAt: "2026-12-01T00:00:00.000Z" }),
  [`${ROOT}/本文/第1話 手紙.txt`]: "手紙が届いた。\n",
  [`${ROOT}/本文/第2話 灯台の朝.txt`]: "朝になった。\n",
};
const LOST = {
  ...WORK,
  [`${ROOT}/.novelai-recovery/stories.json`]: roll(THIRD),
  [backup(THIRD, 1_767_300_000_000)]: "桟橋の板は、朝になると鳴る。\n",
  [backup(THIRD, 1_767_200_000_000)]: "桟橋の板が鳴る。\n",
};
const open = (page: Page, files: Record<string, string>) => openWithWorks(page, `#/work/${encodeURIComponent(ROOT)}`, files);

/** 書き出した ZIP と同じ形（外のフォルダー1つ・無圧縮）。アプリが書いた物そのものは `test/workZipRead.test.ts` で読む */
const zipOf = (files: Record<string, string>): Buffer =>
  Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)])), { level: 0, mtime: new Date(2026, 11, 30, 14, 20) }));

test("無くなった話を知らせ、選んだ保存から復元する。復元したら、知らせは消える", async ({ page }) => {
  await open(page, LOST);
  const notice = page.locator(".lost-notice");
  await expect(notice).toContainText("話のファイルが1つ見つかりません。");
  await notice.getByRole("button", { name: "確認" }).click();
  await expect(page.locator(".appbar-title")).toHaveText("見つからない話");
  const saves = page.locator("[data-save]");
  await expect(saves).toHaveCount(2);
  await expect(saves.first()).toBeChecked();
  await saves.nth(1).check();
  await page.locator("[data-restore-save]").click();
  await expect(page.locator("#toast")).toContainText("「第3話　桟橋」を復元しました");
  await expect(page.locator(".ep-list .ep")).toHaveCount(3);
  await expect(page.locator(".lost-notice")).toHaveCount(0);
  expect(await readFakeFile(page, THIRD)).toBe("桟橋の板が鳴る。\n");
});

test("作品の一覧にも印が出る。復元すると消える", async ({ page }) => {
  await open(page, LOST);
  await expect(page.locator(".lost-notice")).toBeVisible();
  await page.evaluate(() => (location.hash = "#/works"));
  await expect(page.locator(".work-card [data-lost-flag]")).toHaveText("見つからない話：1");
  await page.evaluate((root) => (location.hash = `#/lost/${encodeURIComponent(root)}`), ROOT);
  await page.locator("[data-restore-save]").click();
  await expect(page.locator(".ep-list .ep")).toHaveCount(3);
  await page.evaluate(() => (location.hash = "#/works"));
  await expect(page.locator(".work-card")).toHaveCount(1);
  await expect(page.locator("[data-lost-flag]")).toHaveCount(0);
});

test("一覧で見た話が、あとで無くなったら知らせる。［削除した話として非表示］で知らせを止める", async ({ page }) => {
  await open(page, { ...WORK, [THIRD]: "桟橋の板が鳴る。\n" });
  await expect(page.locator(".ep-list .ep")).toHaveCount(3);
  await expect.poll(() => readFakeFile(page, `${ROOT}/.novelai-recovery/stories.json`)).toContain("第3話 桟橋");
  await page.evaluate(async (path) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("Disc", 1);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction(["FileStorage"], "readwrite");
    tx.objectStore("FileStorage").delete(`/DATA/works/${path}`);
    await new Promise<void>((resolve) => (tx.oncomplete = () => resolve()));
    db.close();
  }, THIRD);
  await page.reload();
  await page.locator(".lost-notice button").click();
  await expect(page.locator(".extract-empty")).toHaveText("残っていません");
  await page.locator("[data-hide-lost]").click();
  await page.locator('.dialog [data-answer="no"]').click();
  await expect(page.locator(".appbar-title")).toHaveText("見つからない話");
  await page.locator("[data-hide-lost]").click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator(".ep-list .ep")).toHaveCount(2);
  await page.reload();
  await expect(page.locator(".ep-list .ep")).toHaveCount(2);
  await expect(page.locator(".lost-notice")).toHaveCount(0);
});

test("書き出した ZIP から、見つからない話だけを復元する。今ある話は変えない。別の形の ZIP は断り、別の作品に見える ZIP は確かめる", async ({ page }) => {
  const zip = zipOf({ ...WORK, [`${ROOT}/本文/第2話 灯台の朝.txt`]: "前の朝。\n", [THIRD]: "桟橋。\n", [FOURTH]: "霧笛が鳴る。\n" });
  await open(page, { ...LOST, [`${ROOT}/.novelai-recovery/stories.json`]: roll(THIRD, FOURTH) });
  await page.locator(".lost-notice button").click();
  await expect(page.locator("[data-lost-story]")).toHaveCount(2);
  await page.locator("[data-lost-story]").first().click();
  await expect(page.locator("[data-open-zip]")).toBeVisible();
  const pick = (name: string, buffer: Buffer) => page.locator("#lostZip").setInputFiles({ name, mimeType: "application/zip", buffer });
  await pick("ほか.zip", Buffer.from("ZIP ではない"));
  await expect(page.locator("#toast")).toContainText("読み込めません");
  await pick("山の道.zip", zipOf({ ...WORK, [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "山の道_確認用", createdAt: "2026-11-01T00:00:00.000Z" }) }));
  await expect(page.locator(".dialog-message")).toContainText("「山の道_確認用」を書き出した ZIP です");
  await page.locator('.dialog [data-answer="no"]').click();
  await expect(page.locator(".appbar-title")).toHaveText("見つからない話");
  await pick("港の灯_確認用_20261230-142000.zip", zip);
  await expect(page.locator(".appbar-title")).toHaveText("ZIP から復元");
  await expect(page.locator("[data-zip-story]")).toHaveCount(2);
  await expect(page.locator(".extract-kinds small")).toHaveText(["同じ内容", "内容が違います"]);
  await page.locator("[data-zip-story]").nth(1).uncheck();
  await page.getByRole("button", { name: "1話を復元" }).click();
  await expect(page.locator("#toast")).toContainText("「第3話　桟橋」を復元しました");
  await expect(page.locator(".lost-notice")).toContainText("1つ見つかりません");
  expect(await readFakeFile(page, THIRD)).toBe("桟橋。\n");
  expect(await readFakeFile(page, FOURTH)).toBeUndefined();
  expect(await readFakeFile(page, `${ROOT}/本文/第2話 灯台の朝.txt`)).toBe("朝になった。\n");
});
