import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **編集者モードの一覧**（設計書 13.2・13.3。2026-12-06 作者の答え「編集者画面では編集のために受け取った作品だけ、作者モードでは
 * 自分の作品だけ一覧に表示してください」）。段 4-1 は、動作確認ページの隠しの切り替えだけ。作品は作り物（`_確認用`）だけ
 */
const COPY = "霧笛の写し_確認用";
const WORKS = {
  ...FAKE_WORKS,
  [`${COPY}/.aiwriter/config.json`]: JSON.stringify({ workTitle: COPY }),
  [`${COPY}/.aiwriter/editor-share-manifest.json`]: "{}",
  [`${COPY}/本文/第1話 霧笛.txt`]: "霧笛が鳴った。\n",
};

test("作者モードは作者の作品だけ。編集者モードは編集部の作品だけで、上に編集者メニュー（本体の7つの手順）", async ({ page }) => {
  await openWithWorks(page, "#/works", WORKS);
  await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" })).toBeVisible();
  await expect(page.locator(".work-card", { hasText: COPY })).toHaveCount(0);
  await expect(page.locator(".editor-menu")).toHaveCount(0);

  await page.evaluate(() => localStorage.setItem("novelai.editorMode", "on"));
  await page.evaluate(() => (location.hash = "#/other"));
  await page.evaluate(() => (location.hash = "#/works"));
  await expect(page.locator(".editor-menu")).toBeVisible();
  await expect(page.locator(".editor-steps .editor-step")).toHaveCount(7);
  await expect(page.locator(".editor-steps .editor-step").first()).toHaveText("1. 最新原稿の受け取り");
  await expect(page.locator(".work-card", { hasText: COPY })).toBeVisible();
  await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" })).toHaveCount(0);
});
