import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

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

// 2026-12-19 Mac のシミュレーター：作者のとき、設定資料の作品の並びに編集部の作品が出た（引継ぎ書 336章）
test("設定資料の作品の並びも［作品］と同じ：作者のときは自分の作品だけ、編集者のときは編集部の作品だけ", async ({ page }) => {
  await openWithWorks(page, "#/materials", WORKS);
  await expect(page.locator(".materials-work", { hasText: "灯台守の手紙_確認用" })).toBeVisible();
  await expect(page.locator(".materials-work", { hasText: COPY })).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("novelai.editorMode", "on"));
  await page.evaluate(() => (location.hash = "#/other"));
  await page.evaluate(() => (location.hash = "#/materials"));
  await expect(page.locator(".materials-work", { hasText: COPY })).toBeVisible();
  await expect(page.locator(".materials-work", { hasText: "灯台守の手紙_確認用" })).toHaveCount(0);
});

test("編集部の作品の話は読むだけで開く：打てない・道具帯と［⚑］が無い・［…］の書き換える項目は押すと訳。長押しの題の変更も訳", async ({ page }) => {
  await openWithWorks(page, "#/works", WORKS);
  await page.evaluate(() => localStorage.setItem("novelai.editorMode", "on"));
  await page.evaluate(() => (location.hash = "#/other"));
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: COPY }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("textarea#msEditor");
  await expect(editor).toHaveValue("霧笛が鳴った。\n");
  await expect(editor).toHaveAttribute("readonly", "");
  await editor.click();
  await page.keyboard.type("書けない");
  await expect(editor).toHaveValue("霧笛が鳴った。\n");
  await expect(page.locator("#msTools")).toBeHidden();
  await page.locator("#episodeMore").click();
  // 灰色（aria-disabled）でも押せる（押すと訳。aiGray.e2e.ts と同じ押し方）
  await page.locator(".dialog-choices button", { hasText: "新しい話" }).click({ force: true });
  await expect(page.locator("#toast")).toContainText("編集部として受け取った作品なので");
  expect(await readFakeFile(page, `${COPY}/本文/第1話 霧笛.txt`)).toBe("霧笛が鳴った。\n");
});

test("［ほか］→［設定］→［編集者モード］：押す前に何が変わるかを出し、［切り替え］で替わる。同じ所で作者に戻せる", async ({ page }) => {
  await openWithWorks(page, "#/other", WORKS);
  await page.locator("button, a", { hasText: "編集者モード" }).first().click();
  await expect(page).toHaveURL(/#\/editorMode$/);
  await page.locator('[data-editor-mode="editor"]').click();
  const ask = page.locator(".dialog[role=alertdialog]");
  await expect(ask.locator(".dialog-message")).toContainText("編集部として受け取った作品だけが並び");
  await ask.locator('[data-answer="yes"]').click();
  await expect(page.locator('[data-editor-mode="editor"]')).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => localStorage.getItem("novelai.editorMode"))).toBe("on");
  await page.locator('[data-editor-mode="author"]').click();
  await page.locator('.dialog[role=alertdialog] [data-answer="yes"]').click();
  expect(await page.evaluate(() => localStorage.getItem("novelai.editorMode"))).toBeNull();
});
