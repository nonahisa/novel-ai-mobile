import { expect, test } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/**
 * **［書く］のタブの、最後に開いた話**（`src/app/lastEpisode.ts`。設計書 4.3）。作品は作り物（`_確認用`）だけ
 */

test.describe("［書く］の最後に開いた話", () => {
  test("話を開いたあと［書く］の頭に札が出て、押すとその話を開く", async ({ page }) => {
    await openWithWorks(page, "#/write");
    await expect(page.locator(".last-episode")).toHaveCount(0);
    await page.goto("/#/works");
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await page.locator(".ep-list .ep").first().click();
    await expect(page.locator("#msEditor")).toBeVisible();
    await page.locator(".appbar-back").click();
    await page.locator('#tabbar [data-tab="write"]').click();
    const card = page.locator(".last-episode .work-card");
    await expect(card).toContainText("第1話 手紙");
    await expect(card).toContainText("灯台守_確認用");
    await card.click();
    await expect(page.locator(".appbar-title")).toContainText("第1話 手紙");
    await expect(page.locator("#msEditor")).toBeVisible();
  });

  test("覚えていた場所が作品の外を指していたら札を出さない", async ({ page }) => {
    await openWithWorks(page, "#/works");
    await page.evaluate(() => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root: "灯台守_確認用", path: "灯台守_確認用/.aiwriter/a.txt" })));
    await page.goto("/#/write");
    await expect(page.locator(".appbar")).toContainText("書く");
    await expect(page.locator(".last-episode")).toHaveCount(0);
  });

  test("最後に開いた話の下に、最近開いた話が新しい順に並ぶ（2026-11-18 作者「最近開いた話を5つほど」）", async ({ page }) => {
    await openWithWorks(page, "#/works");
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    for (const n of [0, 2, 1]) {
      await page.locator(".ep-list .ep").nth(n).click();
      await expect(page.locator("#msEditor")).toBeVisible();
      await page.locator(".appbar-back").click();
      // 広い画面では原稿エディターの横にも話の一覧（`.ep-list .ep`）が出る。エディターが消えて、作品の話の一覧に戻るのを待つ
      // （待たないと、消える前のエディターの横の一覧を押して空振りする。2026-12-04 #276 の CI の mid-light で1度）
      await expect(page.locator("#msEditor")).toHaveCount(0);
      await expect(page).toHaveURL(/#\/work\//);
      await expect(page.locator(".ep-list .ep").first()).toBeVisible();
    }
    await page.locator('#tabbar [data-tab="write"]').click();
    await expect(page.locator(".last-episode .work-card")).toContainText("第2話");
    const recent = page.locator(".recent-episodes .ep");
    await expect(recent.locator(".name")).toHaveText(["第3話 霧笛", "第1話 手紙"]);
    await recent.first().click();
    await expect(page.locator(".appbar-title")).toContainText("第3話 霧笛");
  });

  test("書いた話は「最近書いた話」に書いた時刻と一緒に、開いただけの話は「開いただけの話」に分かれる（2026-12-04 作者の答え B）", async ({ page }) => {
    await openWithWorks(page, "#/works");
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    // 霧笛は書く
    await page.locator(".ep-list .ep", { hasText: "霧笛" }).click();
    const editor = page.locator("#msEditor");
    await expect(editor).toHaveValue("霧が出た。");
    await editor.press("End");
    await editor.pressSequentially("あ");
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
    await page.locator(".appbar-back").click();
    await expect(page.locator("#msEditor")).toHaveCount(0);
    // 手紙は開くだけ
    await page.locator(".ep-list .ep", { hasText: "手紙" }).first().click();
    await expect(page.locator("#msEditor")).toBeVisible();
    await page.locator(".appbar-back").click();
    await expect(page.locator("#msEditor")).toHaveCount(0);
    await page.locator('#tabbar [data-tab="write"]').click();
    await expect(page.locator(".last-episode .work-card")).toContainText("第1話 手紙");
    await expect(page.locator(".last-episode .work-card")).not.toContainText("に書いた");
    // 書いていない話の札は薄い字で「開いただけ」（2026-12-05 作者の答え A）
    await expect(page.locator(".last-episode.opened-only .work-card")).toContainText("開いただけ");
    await expect(page.locator(".last-episode .work-card")).toHaveCSS("opacity", "0.6");
    const written = page.locator(".recent-episodes.written .ep");
    await expect(written.locator(".name")).toHaveText(["第3話 霧笛"]);
    await expect(written.locator(".chars")).toHaveText(/^今日 \d{1,2}:\d{2}$/);
    await expect(page.locator(".recent-episodes.opened-only")).toHaveCount(0);
    // 霧笛をもう一度開くと、札に書いた時刻が出る。手紙は開いただけの段へ
    await written.first().click();
    await expect(page.locator(".appbar-title")).toContainText("第3話 霧笛");
    // 原稿エディターの画面には下のタブが無い。［戻る］で作品の話の一覧へ戻ってから［書く］へ
    await page.locator(".appbar-back").click();
    await expect(page.locator("#msEditor")).toHaveCount(0);
    await page.locator('#tabbar [data-tab="write"]').click();
    await expect(page.locator(".last-episode .work-card")).toContainText(/今日 \d{1,2}:\d{2} に書いた/);
    await expect(page.locator(".last-episode.opened-only")).toHaveCount(0);
    await expect(page.locator(".last-episode .work-card")).toHaveCSS("opacity", "1");
    await expect(page.locator(".recent-episodes.opened-only .ep .name")).toHaveText(["第1話 手紙"]);
    await expect(page.locator(".recent-episodes.written")).toHaveCount(0);
  });
});
