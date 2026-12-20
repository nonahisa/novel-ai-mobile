import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **単話プロットを、原稿を書きながら見る**（2026-12-12 作者の答え「案A と C の複合」「帯を押すとキーボードを下げて全部」。
 * `src/app/episodePlotStrip.ts`・引継ぎ書 318章）。電話の縦は帯と［プロット］、広い段は板の［単話プロット］。読むだけ。
 * 作品は作り物（`_確認用`）だけ
 */
const ROOT = "灯台守_確認用";
const EP1 = `${ROOT}/本文/第1話 手紙.txt`;
const PLOT1 = `${ROOT}/設定/episode-plots/第1話.md`;
const PLOT_TEXT = [
  "# 第1話「手紙」の単話プロット",
  "",
  "まだ迷っている。",
  "",
  "## 視点",
  "千晴の一人称",
  "",
  "## この話の目標",
  "千晴が、差出人を疑い始める",
  "",
  "## 展開（箇条書き）",
  "- 霧の夜、灯台へ手紙が届く",
  "- 灯台守は、心当たりがないと言う",
  "",
].join("\n");
const WITH_PLOT = { ...FAKE_WORKS, [PLOT1]: PLOT_TEXT };

const openEpisode = async (page: import("@playwright/test").Page, name: RegExp | string) => {
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep", { hasText: name }).first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
};
const editorHasFocus = (page: import("@playwright/test").Page) => page.evaluate(() => document.getElementById("msEditor")?.contains(document.activeElement) ?? false);

test.describe("電話の縦", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
  });

  test("帯に展開を1つずつ。矢印で送っても、原稿の欄の焦点を外さない", async ({ page }) => {
    await openWithWorks(page, "#/works", WITH_PLOT);
    await openEpisode(page, "手紙");
    const strip = page.locator("#plotStrip");
    await expect(strip).toBeVisible();
    await expect(page.locator("#plotStripLabel")).toHaveText("展開 1/2");
    await expect(page.locator("#plotStripItem")).toHaveText("霧の夜、灯台へ手紙が届く");
    await expect(page.locator("#plotPrev")).toBeDisabled();
    await page.locator("#msEditor").click();
    // 押しているあいだに一度も焦点が外れない（外れて戻すと、実機ではキーボードが閉じかける）
    await page.evaluate(() => {
      (window as unknown as { blurs: number }).blurs = 0;
      document.getElementById("msEditor")!.addEventListener("blur", () => ((window as unknown as { blurs: number }).blurs += 1));
    });
    await page.locator("#plotNext").click();
    await expect(page.locator("#plotStripLabel")).toHaveText("展開 2/2");
    expect(await page.evaluate(() => (window as unknown as { blurs: number }).blurs)).toBe(0);
    await expect(page.locator("#plotStripItem")).toHaveText("灯台守は、心当たりがないと言う");
    await expect(page.locator("#plotNext")).toBeDisabled();
    expect(await editorHasFocus(page)).toBe(true);
    // 帯は道具帯のすぐ上。原稿の欄と重ならない
    const [editorBox, stripBox, toolsBox] = await Promise.all([page.locator("#msEditor").boundingBox(), strip.boundingBox(), page.locator("#msTools").boundingBox()]);
    expect(editorBox!.y + editorBox!.height).toBeLessThanOrEqual(stripBox!.y + 1);
    expect(stripBox!.y + stripBox!.height).toBeLessThanOrEqual(toolsBox!.y + 1);
  });

  test("［プロット］で原稿の所をプロット全体に入れ替える。焦点は欄のまま。打つと原稿へ戻る。プロットのファイルは替えない", async ({ page }) => {
    await openWithWorks(page, "#/works", WITH_PLOT);
    await openEpisode(page, "手紙");
    const editor = page.locator("#msEditor");
    await editor.click();
    await page.evaluate(() => {
      (window as unknown as { blurs: number }).blurs = 0;
      document.getElementById("msEditor")!.addEventListener("blur", () => ((window as unknown as { blurs: number }).blurs += 1));
    });
    await page.locator("#plotToggle").click();
    expect(await page.evaluate(() => (window as unknown as { blurs: number }).blurs)).toBe(0);
    const cover = page.locator("#plotCover");
    await expect(cover).toBeVisible();
    await expect(page.locator("#plotToggle")).toHaveAttribute("aria-pressed", "true");
    // ファイルの文を全部（作者のメモも）。記号は出さない
    await expect(cover).toContainText("まだ迷っている。");
    await expect(cover.locator("h4", { hasText: "この話の目標" })).toBeVisible();
    await expect(cover.locator("li")).toHaveCount(2);
    await expect(cover).not.toContainText("##");
    await expect(page.locator("#plotStrip")).toBeHidden();
    expect(await editorHasFocus(page)).toBe(true);
    // 重ねる所は原稿の欄と同じ
    const [editorBox, coverBox] = await Promise.all([editor.boundingBox(), cover.boundingBox()]);
    expect(Math.abs(coverBox!.y - editorBox!.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(coverBox!.height - editorBox!.height)).toBeLessThanOrEqual(1);
    // 見えないまま打った字は原稿に入り、その場で原稿へ戻る
    await page.keyboard.type("あ");
    await expect(cover).toBeHidden();
    await expect(page.locator("#plotToggle")).toHaveAttribute("aria-pressed", "false");
    await expect(editor).toHaveValue(/あ/);
    // もう一度押して入れ替え、もう一度押すと戻る
    await page.locator("#plotToggle").click();
    await expect(cover).toBeVisible();
    await page.locator("#plotToggle").click();
    await expect(cover).toBeHidden();
    await expect(page.locator("#plotStrip")).toBeVisible();
    expect(await editorHasFocus(page)).toBe(true);
    expect(await readFakeFile(page, PLOT1)).toBe(PLOT_TEXT);
  });

  test("帯を押すと、欄の焦点を外して（キーボードを下げて）プロットを全部出す", async ({ page }) => {
    await openWithWorks(page, "#/works", WITH_PLOT);
    await openEpisode(page, "手紙");
    await page.locator("#msEditor").click();
    await page.locator("#plotStripText").click();
    await expect(page.locator("#plotCover")).toBeVisible();
    await expect(page.locator("#plotCover")).toContainText("千晴の一人称");
    expect(await editorHasFocus(page)).toBe(false);
    await page.locator("#plotToggle").click();
    await expect(page.locator("#plotCover")).toBeHidden();
  });

  test("プロットの無い話は、帯も［プロット］も出さない", async ({ page }) => {
    await openWithWorks(page, "#/works", WITH_PLOT);
    await openEpisode(page, "霧笛");
    // 開き終えてから見る（読むのは本文のあと）
    await expect(page.locator("#msEditor")).toHaveValue("霧が出た。");
    await page.waitForTimeout(300);
    await expect(page.locator("#plotStrip")).toBeHidden();
    await expect(page.locator("#plotToggle")).toBeHidden();
  });

  test("展開が空なら帯は出さず、［プロット］で全部を見られる", async ({ page }) => {
    await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PLOT1]: "# 第1話の単話プロット\n\n## 視点\n千晴\n\n## 展開（箇条書き）\n\n" });
    await openEpisode(page, "手紙");
    await expect(page.locator("#plotToggle")).toBeVisible();
    await expect(page.locator("#plotStrip")).toBeHidden();
    await page.locator("#plotToggle").click();
    await expect(page.locator("#plotCover")).toContainText("千晴");
  });
});

test("広い段では、板の［単話プロット］のタブで見る。帯と［プロット］は出さない", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWithWorks(page, "#/works", WITH_PLOT);
  await openEpisode(page, "手紙");
  await expect(page.locator("#plotStrip")).toBeHidden();
  await expect(page.locator("#plotToggle")).toBeHidden();
  if ((await page.locator("#boardToggle").getAttribute("aria-pressed")) !== "true") await page.locator("#boardToggle").click();
  await page.locator('[data-board-tab="plot"]').click();
  await expect(page.locator('[data-board-tab="plot"]')).toHaveAttribute("aria-pressed", "true");
  const body = page.locator("#msBoardPlot");
  await expect(body).toBeVisible();
  await expect(body).toContainText("まだ迷っている。");
  await expect(body.locator("li")).toHaveCount(2);
  // ほかのタブへ戻れる
  await page.locator('[data-board-tab="proposals"]').click();
  await expect(body).toBeHidden();
});

// 2026-12-19 Mac の iPad mini シミュレーター：板の札を押すとキーボードが下がった（引継ぎ書 336章）
test("広い段で、書いている途中に板の札を押しても、欄の焦点が外れない（続けて打てる）", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWithWorks(page, "#/works", WITH_PLOT);
  await openEpisode(page, "手紙");
  if ((await page.locator("#boardToggle").getAttribute("aria-pressed")) !== "true") await page.locator("#boardToggle").click();
  await page.locator("#msEditor").click();
  await page.evaluate(() => {
    (window as unknown as { blurs: number }).blurs = 0;
    document.getElementById("msEditor")!.addEventListener("blur", () => ((window as unknown as { blurs: number }).blurs += 1));
  });
  for (const tab of ["plot", "term", "proposals"]) {
    await page.locator(`[data-board-tab="${tab}"]`).click();
    await expect(page.locator(`[data-board-tab="${tab}"]`)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#msEditor")).toBeFocused();
  }
  expect(await page.evaluate(() => (window as unknown as { blurs: number }).blurs)).toBe(0);
});

test("広い段で、プロットの無い話は「まだありません」と出す", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWithWorks(page, "#/works", WITH_PLOT);
  await openEpisode(page, "霧笛");
  if ((await page.locator("#boardToggle").getAttribute("aria-pressed")) !== "true") await page.locator("#boardToggle").click();
  await page.locator('[data-board-tab="plot"]').click();
  await expect(page.locator("#msBoardPlot")).toHaveText("第3話の単話プロットは、まだありません");
});
