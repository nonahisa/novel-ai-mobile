import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **話の長押し → 名前の変更**（作者の決定 D0210。`platform/episodeRename.ts`）。本文は1字も変えず、台帳と端末の中の記録を
 * 新しい名前に合わせる。作品は作り物（`_確認用`）だけ
 */
const DIR = "灯台守_確認用/本文";
const FROM = `${DIR}/第3話 霧笛.txt`;
const TO = `${DIR}/第3話 夜の霧笛.txt`;
const CHAPTERS = "灯台守_確認用/設定/章立て.json";

/** 行の `path` の話を長押しして、［名前の変更］を押す */
async function rename(page: Page, path: string): Promise<void> {
  const row = page.locator(`[data-episode="${path}"][data-root]`).first();
  await row.scrollIntoViewIfNeeded();
  // 札があとから足されて行が動くので、位置が落ち着いてから押す
  let box = (await row.boundingBox())!;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    const next = (await row.boundingBox())!;
    if (next.y === box.y && next.height === box.height) break;
    box = next;
  }
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.locator(".dialog-choices")).toBeVisible();
  await page.mouse.up();
  await page.locator(".dialog-choices button", { hasText: "名前の変更" }).click();
}

test("話の一覧で長押し → 名前の変更：一覧・ファイル・章立てが新しい名前になり、本文は変わらない", async ({ page }) => {
  await openWithWorks(page, "#/works", {
    ...FAKE_WORKS,
    [CHAPTERS]: JSON.stringify({ schemaVersion: "1", chapters: [{ name: "第一章", startEpisodePath: "本文/第3話 霧笛.txt" }] }),
  });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await rename(page, FROM);
  const input = page.locator("#dialogInput");
  await expect(input).toHaveValue("第3話 霧笛");
  // 話数の変わる名前は、窓の中で断る
  await input.fill("第9話 霧笛");
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator(".dialog-note")).toContainText("話数は変えられません");
  await input.fill("第3話 夜の霧笛");
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator(`.ep-list [data-episode="${TO}"]`)).toBeVisible();
  await expect(page.locator(`.ep-list [data-episode="${FROM}"]`)).toHaveCount(0);
  await expect(page.locator(".toast")).toContainText("「第3話 夜の霧笛」に変えました");
  expect(await readFakeFile(page, FROM)).toBeUndefined();
  expect(await readFakeFile(page, TO)).toBe(FAKE_WORKS[FROM]);
  expect(JSON.parse((await readFakeFile(page, CHAPTERS))!).chapters[0].startEpisodePath).toBe("本文/第3話 夜の霧笛.txt");
  // 新しい名前で開ける
  await page.locator(`.ep-list [data-episode="${TO}"]`).click();
  await expect(page.locator("#msEditor")).toBeVisible();
});

test("［やめる］なら、名前もファイルも変わらない", async ({ page }) => {
  await openWithWorks(page, "#/works", FAKE_WORKS);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await rename(page, FROM);
  await page.locator("#dialogInput").fill("第3話 夜");
  await page.locator('[data-answer="no"]').click();
  expect(await readFakeFile(page, FROM)).toBe(FAKE_WORKS[FROM]);
  await expect(page.locator(`.ep-list [data-episode="${FROM}"]`)).toBeVisible();
});

test("広い画面の左の一覧：開いている話は断り、ほかの話は開いたまま変えられる", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await openWithWorks(page, "#/works", FAKE_WORKS);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  const first = `${DIR}/第1話 手紙.txt`;
  await page.locator(`.ep-list [data-episode="${first}"]`).click();
  await expect(page.locator("#msEditor")).toBeVisible();
  await rename(page, first);
  await expect(page.locator(".dialog-message")).toContainText("いま開いている話です");
  await page.locator(".dialog [data-answer]").first().click();
  await rename(page, FROM);
  await page.locator("#dialogInput").fill("第3話 夜の霧笛");
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator(`[data-episode="${TO}"]`).first()).toBeVisible();
  await expect(page.locator("#msEditor")).toBeVisible();
  expect(await readFakeFile(page, first)).toBe(FAKE_WORKS[first]);
  expect(await readFakeFile(page, TO)).toBe(FAKE_WORKS[FROM]);
});

test("名前を変え終わるまでは、一覧から同じ話を開けない（前の名前のまま開くと、打った字が保存できない）", async ({ page }) => {
  await openWithWorks(page, "#/works", FAKE_WORKS);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  const list = page.url();
  await rename(page, FROM);
  await page.locator("#dialogInput").fill("第3話 夜の霧笛");
  // ［名前の変更］を押した直後に、指の下に在る物を押す
  const under = await page.evaluate(async (path) => {
    const box = document.querySelector(`.ep-list [data-episode="${path}"]`)!.getBoundingClientRect();
    document.querySelector<HTMLElement>('[data-answer="yes"]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const hit = document.elementFromPoint(box.x + 40, box.y + box.height / 2) as HTMLElement;
    hit.click();
    return hit.closest(".dialog-backdrop")?.textContent;
  }, FROM);
  expect(under).toBe("名前を変更しています…");
  await expect(page.locator(`.ep-list [data-episode="${TO}"]`)).toBeVisible();
  expect(page.url()).toBe(list);
  // 終わったら覆いは無く、新しい名前で開ける
  await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
  await page.locator(`.ep-list [data-episode="${TO}"]`).click();
  await expect(page.locator("#msEditor")).toBeVisible();
});
