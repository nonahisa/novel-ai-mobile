import { expect, test } from "@playwright/test";
import { openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **位置関係の照合**（［校正・メモ］→ 作品を見る → 位置関係）：場所の資料どうしの食い違いを、AI を使わずに照らす。
 * 本文に根拠のあるものは一覧へ、作者が書いた関係どうしは場所の資料へ。何も書き換えない。作品は作り物
 */
const ROOT = "灯台守_確認用";
const LAST = `${ROOT}/本文/第3話.txt`;
const relation = (target: string, chapters: number[], evidence: string | null) => ({ kind: "direction", target, targetId: null, value: "北", chapters, evidence, authorLocked: evidence === null });
const place = (id: string, name: string, relations: unknown[]) => JSON.stringify({ schemaVersion: "0.1", id, name, aliases: [], relations, updatedAt: "" });
const works = (quoted: boolean, conflict = true): Record<string, string> => ({
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
  [`${ROOT}/本文/第1話.txt`]: "　学校は港の北の高台にある。\n",
  [LAST]: "　朝。\n　港は学校の北に広がっていた。\n",
  [`${ROOT}/設定/locations/loc_001.json`]: place("loc_001", "学校", [relation("港", quoted ? [1] : [], quoted ? "学校は港の北の高台にある" : null)]),
  [`${ROOT}/設定/locations/loc_002.json`]: place("loc_002", "港", conflict ? [relation("学校", quoted ? [3] : [], quoted ? "港は学校の北に広がっていた" : null)] : []),
});

async function run(page: import("@playwright/test").Page, files: Record<string, string>) {
  const asked: string[] = [];
  await page.route(/^https?:\/\/(?!localhost)/, (route) => (asked.push(route.request().url()), route.abort()));
  await openWithWorks(page, "#/works", files);
  await expect(page.locator(".work-card")).toHaveCount(1);
  await page.evaluate(([root, path]) => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root, path })), [ROOT, LAST]);
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await page.locator('[data-note-entry="work"]').click();
  await page.locator("[data-locations-root]").click();
  return asked;
}

test("食い違いは、あとの話のその行の指摘として並ぶ。［採る］は無く、照らし直しても増えない。外へは何も送らない", async ({ page }) => {
  const asked = await run(page, works(true));
  await expect(page.locator("#toast")).toHaveText("位置関係の食い違い 1件");
  await expect(page.locator(".note-sheet")).toHaveCount(0);
  const item = page.locator('.proposal[data-kind="contradiction"]');
  await expect(item).toHaveCount(1);
  await page.locator('[data-note-entry="work"]').click();
  await page.locator("[data-locations-root]").click();
  await expect(page.locator(".note-sheet")).toHaveCount(0);
  await expect(item).toHaveCount(1);
  await item.click();
  await expect(page.locator(".proposal-compare dt").first()).toHaveText("ほかの記述");
  await expect(page.locator("[data-accept]")).toHaveCount(0);
  expect(await readFakeFile(page, LAST)).toBe(works(true)[LAST]);
  expect(asked).toEqual([]);
});

test("作者が書いた関係どうしの食い違いは窓に出し、押すとその場所の資料が開く", async ({ page }) => {
  await run(page, works(false));
  await expect(page.locator(".dialog-message")).toContainText("位置関係の食い違い 1件");
  await page.locator('.dialog-choices [data-choice="0"]').click();
  await expect(page).toHaveURL(/#\/materials\/.+\/location\/loc_001$/);
});

test("食い違いが無ければ、そう言う", async ({ page }) => {
  await run(page, works(true, false));
  await expect(page.locator("#toast")).toHaveText("位置関係の食い違いはありませんでした");
});
