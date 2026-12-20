import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **話の画面は窓にぴったり収まり、ページを送れない**（引継ぎ書 336章）。隠した下のタブの余白などでページが 100px ほど送れ、
 * iOS がカーソルを見せようとページを送って、縦書きの列の頭が上のバーの下に隠れた（2026-12-14 作者の報告・12-19 Mac で再現）。
 * iOS の送りそのものはブラウザーでは起きないので、送れる余地が無いことを見る。作品は作り物（`_確認用`）だけ
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const LONG = Array.from({ length: 60 }, (_, n) => `${n}段目。姉から届いた手紙を胸に当てて、灯台の長い階段をのぼる。`).join("\n");

/** いちばん下まで送ろうとして、送れた量 */
const pageRoom = (page: Page) =>
  page.evaluate(() => {
    window.scrollTo(0, 9999);
    const room = window.scrollY;
    window.scrollTo(0, 0);
    return room;
  });

for (const kind of ["left", "right"] as const) {
  test(`${kind === "left" ? "左" : "右"}の線：縦・横・キーボードが出た高さのどれでも、話の画面はページを送れない。道具帯は窓の中`, async ({ page }) => {
    await openWithWorks(page, kind === "left" ? "#/works" : "#/display", { ...FAKE_WORKS, [EPISODE]: LONG });
    if (kind === "right") {
      await page.locator('[data-line="right"]').click();
      await page.evaluate(() => (location.hash = "#/works"));
    }
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await page.locator("#episodeSlot .ep-list .ep").first().click();
    await expect(page.locator("#msTools")).toBeVisible();
    for (const [width, height] of [[744, 1133], [744, 794], [1133, 744], [1133, 400], [360, 800], [360, 480], [320, 640], [320, 368]] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => pageRoom(page), { message: `${width}×${height} でページが送れる` }).toBe(0);
      const tools = (await page.locator("#msTools").boundingBox())!;
      expect(tools.y + tools.height, `${width}×${height} の道具帯`).toBeLessThanOrEqual(height + 1);
    }
    // 一覧へ戻れば、今までどおり下のタブの分の余白がある
    await page.locator(".appbar-back").click();
    await expect(page.locator("#episodeSlot")).toBeVisible();
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".shell")!).paddingBottom))).toBeGreaterThanOrEqual(64);
  });
}

// 2026-12-20 AQUOS：単話プロットの帯がある話でキーボードを出すと、ページが 74px 送れて列の頭が上のバーの下に隠れた（引継ぎ書 341章）
test("単話プロットの帯が出ていても、電話の縦でキーボードが出た高さでページを送れない", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 675 });
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [EPISODE]: LONG, "灯台守_確認用/設定/episode-plots/第1話.md": "# 第1話\n\n## 展開（箇条書き）\n- 手紙が届く\n- 霧が出る\n" });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator("#episodeSlot .ep-list .ep").first().click();
  await expect(page.locator("#plotStrip")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 368 });
  await expect.poll(() => pageRoom(page)).toBe(0);
  const bar = (await page.locator(".appbar").boundingBox())!;
  const editor = (await page.locator("#msEditor").boundingBox())!;
  expect(editor.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  const tools = (await page.locator("#msTools").boundingBox())!;
  expect(tools.y + tools.height).toBeLessThanOrEqual(369);
});
