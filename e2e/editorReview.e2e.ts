import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **作者の側：校閲中の鍵を外す**（設計書 13.5。段 4-3）。作者はいつでも外せる（外し忘れで作者が書けなくならない）。
 * 話の一覧で「校閲中」の話を長押し →［校閲の鍵を外す］→ 確かめ → 台帳に「外す」の行が足され、「校閲中」の札が消える。
 * 作品は作り物（`_確認用`）だけ
 */
const LOCKS = "灯台守_確認用/.aiwriter/locks/locks.jsonl";
const ACQUIRE = `${JSON.stringify({ kind: "acquire", file: "本文/第1話 手紙.txt", holder: "henshu", holderKind: "editor", time: "2026-12-08T05:00:00.000Z", note: "校閲中" })}\n`;

test("校閲中の話を長押しすると［校閲の鍵を外す］があり、外すと台帳に行が足されて札が消える", async ({ page }) => {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [LOCKS]: ACQUIRE });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  const first = page.locator(".ep-list .ep").first();
  await expect(first).toContainText("校閲中");
  await first.click({ button: "right" });
  await page.locator(".dialog-choices button", { hasText: "校閲の鍵を外す" }).click();
  const ask = page.locator(".dialog[role=alertdialog]");
  await expect(ask.locator(".dialog-message")).toContainText("校閲中を外します");
  await ask.locator('[data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("校閲中を外しました");
  const lines = (await readFakeFile(page, LOCKS)).trim().split("\n");
  expect(lines[0]).toBe(ACQUIRE.trim());
  expect(JSON.parse(lines[1]!)).toMatchObject({ kind: "release", file: "本文/第1話 手紙.txt", holderKind: "author" });
  await expect(page.locator(".ep-list .ep").first()).not.toContainText("校閲中");
});

test("校閲中でない話の長押しには［校閲の鍵を外す］を出さない", async ({ page }) => {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [LOCKS]: ACQUIRE });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").nth(1).click({ button: "right" });
  await expect(page.locator(".dialog-choices")).toHaveCount(1);
  await expect(page.locator(".dialog-choices button", { hasText: "校閲の鍵を外す" })).toHaveCount(0);
});
