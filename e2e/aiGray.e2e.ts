import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openCheckEntry, openWithWorks } from "./support/fakeWorks";

/**
 * **AI が使えないとき、AI の釦を灰色にし、押すと理由を出す**（2026-11-30 作者の答え「B：割り当てと圏外」「1：灰色＋押すと理由」。
 * 作者さんの問い「AI接続がない時、AIが必要なメニューをグレーアウトできますか？」）。
 *
 * - 使えないと決めるのは、その機能に使える AI が無い（鍵もローカルLLM も無い）ときと、端末が圏外のとき。通信はしない
 * - 釦は灰色で残し、押すとその場でもう一度確かめ、使えればそのまま始める。使えなければ窓で訳を出す
 *   （言い方と押し口は統合にそろえる。AI が無い →［AIの設定］、圏外 →［再試行］）を置く
 * - 灰色にする所：話の画面の［…］、話の一覧の長押し、［提案］の頭、設定資料の［本文から読み直し］
 *
 * Anthropic は偽物（どこにも送らない）。鍵は作り物。作品は作り物（`_確認用`）だけ
 */

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const NONE_TYPO = "誤字脱字の検知に使う AI がありません。";
const OFFLINE_TYPO = "通信できないため、誤字脱字の検知に使用する AI（Claude）に接続できません。";

async function setUpClaude(page: Page): Promise<void> {
  await page.route("https://api.anthropic.com/v1/models**", (route) =>
    route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }] }) })
  );
  await openWithWorks(page, "#/ai", FAKE_WORKS);
  await page.locator('[data-ai-set="claude"]').click();
  await page.locator("#dialogInput").fill("sk-ant-tukurimono-gray");
  await page.locator('[data-answer="yes"]').click();
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-a"]').click();
  await expect(page.locator("#aiDefault")).toContainText("claude-a");
}

async function openEpisodeMore(page: Page): Promise<void> {
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
  await page.locator("#episodeMore").click();
  await expect(page.locator(".dialog-choices")).toBeVisible();
}

const choice = (page: Page, label: string) => page.locator(".dialog-choices .dialog-list button", { hasText: label });
/** 灰色の釦を押す（`aria-disabled` なので Playwright は押せないものと見る。指では押せる） */
const OFF = { force: true } as const;

test.describe("AI が無いとき", () => {
  test("話の画面の［…］：AI の3つは灰色。押すと訳と［AIの設定］。［AIの設定］で AI の画面へ", async ({ page }) => {
    await openWithWorks(page, "#/works", FAKE_WORKS);
    await openEpisodeMore(page);
    for (const label of ["誤字脱字", "推敲", "あらすじ"]) {
      await expect(choice(page, label)).toHaveClass(/\boff\b/);
      await expect(choice(page, label)).toHaveAttribute("aria-disabled", "true");
    }
    // AI を使わない項目は灰色にしない
    await expect(choice(page, "読み上げ")).not.toHaveClass(/\boff\b/);
    await choice(page, "誤字脱字").click(OFF);
    await expect(page.locator(".dialog")).toContainText(NONE_TYPO);
    await page.locator('.dialog [data-answer="yes"]', { hasText: "AIの設定" }).click();
    await expect(page).toHaveURL(/#\/ai$/);
  });

  test("話の一覧の長押し：AI の3つは灰色。押すと理由。［閉じる］で一覧のまま", async ({ page }) => {
    await openWithWorks(page, "#/works", FAKE_WORKS);
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    const box = (await page.locator(".ep-list .ep").first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await expect(choice(page, "推敲")).toHaveClass(/\boff\b/);
    await choice(page, "推敲").click(OFF);
    await expect(page.locator(".dialog")).toContainText("推敲に使う AI がありません。");
    await page.locator('.dialog [data-answer="no"]').click();
    await expect(page.locator(".dialog")).toHaveCount(0);
    await expect(page).not.toHaveURL(/#\/(typo|proofread|synopsis)/);
  });

  test("［提案］の頭：「AI で見る」の2つは灰色。押すと理由を出し、見積もりの画面へは行かない", async ({ page }) => {
    await openWithWorks(page, "#/works", FAKE_WORKS);
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await page.locator(".ep-list .ep").first().click();
    await expect(page.locator("#msEditor")).toBeVisible();
    await page.locator(".appbar-back").click();
    await expect(page.locator("#msEditor")).toHaveCount(0);
    await page.locator('#tabbar [data-tab="proposals"]').click();
    const typo = await openCheckEntry(page, "typo");
    // 窓に並ぶ校正は、どれも AI が要る
    await expect(page.locator(".note-sheet [data-check]")).toHaveCount(7);
    await expect(page.locator(".note-sheet [data-check].off")).toHaveCount(7);
    await typo.click(OFF);
    await expect(page.locator(".dialog")).toContainText(NONE_TYPO);
    await page.locator('.dialog [data-answer="no"]').click();
    await expect(page).not.toHaveURL(/#\/typo/);
  });

  test("設定資料の［本文から読み直し］：灰色。押すと理由を出し、読み直しの画面へは行かない", async ({ page }) => {
    await openWithWorks(page, "#/other", {
      ...FAKE_WORKS,
      "灯台守_確認用/設定/characters/char_001.json": JSON.stringify({ schemaVersion: "0.1", id: "char_001", name: "姉", aliases: [], summary: "灯台に住む姉", updatedAt: "" }),
    });
    await page.locator('[data-screen="materials"]').click();
    await page.locator(".materials-work", { hasText: "灯台守の手紙_確認用" }).click();
    await page.locator(".materials-row", { hasText: "姉" }).first().click();
    await expect(page.locator("#materialEnrich")).toHaveClass(/\boff\b/);
    await page.locator("#materialEnrich").click(OFF);
    await expect(page.locator(".dialog")).toContainText("本文から読み直しに使う AI がありません。");
    await page.locator('.dialog [data-answer="no"]').click();
    await expect(page).not.toHaveURL(/\/enrich$/);
  });
});

test.describe("AI があるとき", () => {
  test("灰色にせず、押せばその画面へ", async ({ page }) => {
    await setUpClaude(page);
    await openEpisodeMore(page);
    await expect(choice(page, "誤字脱字")).not.toHaveClass(/\boff\b/);
    await choice(page, "誤字脱字").click();
    await expect(page).toHaveURL(/#\/typo\//);
  });

  test("圏外なら灰色。押すと圏外の訳と［再試行］。つながってから［再試行］を押せば、そのまま見積もりへ", async ({ page, context }) => {
    await setUpClaude(page);
    await context.setOffline(true);
    await openEpisodeMore(page);
    await expect(choice(page, "誤字脱字")).toHaveClass(/\boff\b/);
    await choice(page, "誤字脱字").click(OFF);
    await expect(page.locator(".dialog")).toContainText(OFFLINE_TYPO);
    await expect(page.locator(".dialog button", { hasText: "AIの設定" })).toHaveCount(0);
    // まだ圏外：もう一度訳を出す
    await page.locator('.dialog [data-answer="yes"]', { hasText: "再試行" }).click();
    await expect(page.locator(".dialog")).toContainText(OFFLINE_TYPO);
    await context.setOffline(false);
    await page.locator('.dialog [data-answer="yes"]', { hasText: "再試行" }).click();
    await expect(page).toHaveURL(/#\/typo\//);
  });

  test("開いたときは灰色でも、押したときに使えれば、そのまま始める（押したときにもう一度確かめる）", async ({ page, context }) => {
    await setUpClaude(page);
    await context.setOffline(true);
    await openEpisodeMore(page);
    await expect(choice(page, "推敲")).toHaveClass(/\boff\b/);
    await context.setOffline(false);
    await choice(page, "推敲").click(OFF);
    await expect(page).toHaveURL(/#\/proofread\//);
  });
});
