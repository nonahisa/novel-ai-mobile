import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **.md の話を開いて書く**（2026-12-04 Mac の 0.2.52：.md の話を押すと開かずに［作品］の一覧へ戻された。0.1.39 から。
 * 引継ぎ書 253章）。作者の書庫には .md の話が多い。作品は作り物だけ（`_確認用`）
 */

const MD = "灯台守_確認用/本文/第5話 外伝.md";

test(".md の話を押すと原稿エディターで開き、書いた字は .md のファイルに残る（記法は {漢字|かんじ} のまま）", async ({ page }) => {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [MD]: "{灯台|とうだい}の外伝。" });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep", { hasText: "外伝" }).click();
  await expect(page).toHaveURL(/#\/episode\//);
  await expect(page.locator(".appbar-title")).toContainText("第5話 外伝");
  const editor = page.locator("#msEditor");
  await expect(editor).toHaveValue("{灯台|とうだい}の外伝。");
  await editor.press("End");
  await editor.pressSequentially("あ");
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
  expect(await readFakeFile(page, MD)).toBe("{灯台|とうだい}の外伝。あ");
});
