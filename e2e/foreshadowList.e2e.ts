import { expect, test } from "@playwright/test";
import { openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **伏線一覧**：［校正・メモ］の頭の［作品を見る］→［伏線一覧］。台帳（`設定/foreshadows/`）を、未回収から順に並べる。
 * ［未回収］［意図して開けたまま］は、台帳の状態の字だけを替える。AI は使わない。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const EPISODE = `${ROOT}/本文/第1話 時計.txt`;
const DIR = `${ROOT}/設定/foreshadows`;
const CLOCK = `${DIR}/foreshadow_001_銀の懐中時計.json`;
const LETTER = `${DIR}/foreshadow_002_古い手紙.json`;
const clock = { schemaVersion: "0.2", id: "foreshadow_001", label: "銀の懐中時計", note: "人に言えない事情", plantedChapter: 1, plantedQuote: "千晴は銀の懐中時計を隠した", status: "open", authorNotes: "第2話で明かす", futureField: "残す" };
const letter = { ...clock, id: "foreshadow_002", label: "古い手紙", status: "resolved", resolvedChapter: 2, resolvedQuote: "手紙は父のものだった", authorNotes: "" };
const WORKS: Record<string, string> = {
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
  [EPISODE]: "　千晴は銀の懐中時計を隠した。\n",
  [CLOCK]: JSON.stringify(clock),
  [LETTER]: JSON.stringify(letter),
};
const LIST = `#/foreshadows/${encodeURIComponent(ROOT)}`;

test("［作品を見る］の窓から開き、未回収・回収済みの順に並ぶ。［←］で［校正・メモ］へ戻る。見ただけでは何も変わらない", async ({ page }) => {
  await openWithWorks(page, "#/works", WORKS);
  await page.evaluate(([root, path]) => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root, path })), [ROOT, EPISODE]);
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await page.locator('[data-note-entry="work"]').click();
  await page.locator("[data-foreshadows-root]").click();
  await expect(page).toHaveURL(/#\/foreshadows\//);
  await expect(page.locator(".appbar-title")).toContainText("伏線一覧");
  await expect(page.locator("#foreshadowSub")).toHaveText("灯台守の手紙_確認用");
  await expect(page.locator("#foreshadowSlot h2")).toHaveText(["未回収・1件", "回収済み・1件"]);
  await expect(page.locator(".foreshadow-card h3")).toHaveText(["銀の懐中時計", "古い手紙"]);
  await expect(page.locator(".foreshadow-card").first().locator("dt")).toHaveText(["張った所（第1話）", "作者メモ"]);
  await page.locator(".appbar-back").click();
  await expect(page).toHaveURL(/#\/proposals$/);
  expect(await readFakeFile(page, CLOCK)).toBe(WORKS[CLOCK]);
});

test("［意図して開けたまま］を押すと、その伏線の状態だけが替わって見出しを移る。［未回収］で元のファイルと同じに戻る", async ({ page }) => {
  await openWithWorks(page, LIST, WORKS);
  const card = page.locator(".foreshadow-card", { hasText: "銀の懐中時計" });
  await expect(card.locator('[aria-checked="true"]')).toHaveText("未回収");
  // 回収済みの伏線は替えられない
  await expect(page.locator(".foreshadow-card", { hasText: "古い手紙" }).locator("[data-openness]")).toHaveCount(0);
  await card.locator('[data-openness="intentional"]').click();
  await expect(page.locator("#toast")).toHaveText("伏線「銀の懐中時計」を意図して開けたままにしました");
  await expect(page.locator("#foreshadowSlot h2")).toHaveText(["意図して開けたまま・1件", "回収済み・1件"]);
  await expect(card.locator('[aria-checked="true"]')).toHaveText("意図して開けたまま");
  expect(await readFakeFile(page, CLOCK)).toBe(WORKS[CLOCK]!.replace('"status":"open"', '"status":"intentional"'));
  expect(await readFakeFile(page, LETTER)).toBe(WORKS[LETTER]);
  await card.locator('[data-openness="open"]').click();
  await expect(page.locator("#toast")).toHaveText("伏線「銀の懐中時計」を未回収に戻しました");
  expect(await readFakeFile(page, CLOCK)).toBe(WORKS[CLOCK]);
});

test("編集部の作品では、見られるが状態は変えられない", async ({ page }) => {
  await openWithWorks(page, LIST, { ...WORKS, [`${ROOT}/.aiwriter/editor-share-manifest.json`]: "{}" });
  await expect(page.locator(".foreshadow-card")).toHaveCount(2);
  await expect(page.locator("[data-openness]")).toHaveCount(0);
});

test("無い・読めないを分けて出す", async ({ page }) => {
  const { [CLOCK]: _clock, [LETTER]: _letter, ...none } = WORKS;
  await openWithWorks(page, LIST, none);
  await expect(page.locator("#foreshadowSlot")).toHaveText("登録してある伏線はまだありません");
});

test("壊れた件は、名前を出して残りを並べる", async ({ page }) => {
  await openWithWorks(page, LIST, { ...WORKS, [LETTER]: "{ 壊れ" });
  await expect(page.locator("#foreshadowSlot > .flag")).toHaveText("ほかに、読めない伏線が 1件あります");
  await expect(page.locator(".materials-errors code")).toHaveText("foreshadow_002_古い手紙.json");
  await expect(page.locator(".foreshadow-card h3")).toHaveText(["銀の懐中時計"]);
});
