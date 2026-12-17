import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **右傍線の縦書きで、見えない受け口が欄の下へはみ出さない**（2026-12-14 作者の iPad「一番下の文字を消して書き換えると画面がズレて
 * 見えなくなりました」。Mac のシミュレーターで、いっぱいの列の最後の字を ⌫ で消すと3回とも、欄の中身が上へずれて列の頭が切れた。引継ぎ書 329章）。
 *
 * 既定の受け口（`.ime-sink.wide`）は縦書きで 16em の高さがあり、頭をカーソルの位置に置いていた。いっぱいの列の末では
 * 欄の下へはみ出して縦のあふれができ、iOS が焦点の受け口を見せようと欄を縦に送った見込み。
 * ここでは「受け口が欄の下へはみ出さない・縦書きの欄に縦のあふれが無い・縦に送られていない」を見張る（iOS の送りそのものは Mac で見る）。
 * 作品は作り物（`_確認用`）だけ
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = `${"灯台の階段をのぼると、霧の向こうに姉の手紙が待っていた。".repeat(6)}\n短い列。\n`;

test("いっぱいの列の末にカーソルを置き、⌫ で消して打ち直しても、受け口は欄の中に収まり、欄は縦に送られない", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { EditContext?: unknown }).EditContext;
  });
  await openWithWorks(page, "#/display", { ...FAKE_WORKS, [EPISODE]: BODY });
  await page.locator('[data-line="right"]').click();
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const pane = page.locator("#msEditor");
  await expect(pane.locator("[data-i]").first()).toBeVisible();
  await expect(pane).toHaveClass(/vertical/);

  // 1列目（右端）の、いちばん下の字＝いっぱいの列の最後の字
  const point = await pane.evaluate((el) => {
    const spans = Array.from(el.querySelectorAll<HTMLElement>("[data-i]"));
    const rects = spans.map((s) => s.getBoundingClientRect());
    const right = Math.max(...rects.map((r) => r.right));
    const firstColumn = rects.filter((r) => r.right > right - 4);
    const last = firstColumn.reduce((a, b) => (b.bottom > a.bottom ? b : a));
    return { x: last.left + last.width / 2, y: last.top + last.height * 0.8 };
  });
  await page.mouse.click(point.x, point.y);
  await page.keyboard.press("Backspace");
  await page.keyboard.type("あ");

  const measure = () =>
    pane.evaluate((el) => {
      const sink = el.querySelector<HTMLElement>(".ime-sink")!;
      const box = el.getBoundingClientRect();
      const s = sink.getBoundingClientRect();
      return {
        overflowY: el.scrollHeight - el.clientHeight,
        scrollTop: el.scrollTop,
        sinkBelow: Math.round(s.bottom - box.bottom),
      };
    });
  const after = await measure();
  expect(after.sinkBelow, "受け口が欄の下へはみ出している").toBeLessThanOrEqual(1);
  expect(after.overflowY, "縦書きの欄に縦のあふれがある").toBeLessThanOrEqual(1);
  expect(after.scrollTop).toBe(0);
});
