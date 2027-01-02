import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **右傍線の縦書きで、半角の英数字・「!」「?」の1〜2字を立てる（縦中横）**（2026-11-30 作者の答え「1：右傍線にだけ入れる」。
 * 統合の設計書 6.34.5。規則は本体の `core/tateChuYoko.ts` の `tcyRuns` をそのまま使う。引継ぎ書 237章）。
 *
 * - 立てた字は1つの字として描く（`span.tcy`）。カーソルはその中に止まらない（矢印・Shift の範囲・押した所）
 * - 3字以上・前後に半角が続くものは立てない。横書きでは立てない
 * - 左傍線（既定。端末の入力欄）は別の作り（`leftTcy.e2e.ts`）
 *
 * 受け口（iOS）と EditContext（Android）の両方で見る。作品は作り物（`_確認用`）だけ
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = "姉は11時に3人で来た。2026年、No.1。\n";

async function openRight(page: Page, build: "sink" | "ec"): Promise<void> {
  if (build === "sink") {
    await page.addInitScript(() => {
      delete (window as unknown as { EditContext?: unknown }).EditContext;
    });
  }
  await openWithWorks(page, "#/display", { ...FAKE_WORKS, [EPISODE]: BODY });
  await page.locator('[data-line="right"]').click();
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor [data-i]").first()).toBeVisible();
  await expect(page.locator("#msEditor")).toHaveClass(/vertical/);
}

const tcyTexts = (page: Page) => page.locator("#msEditor .tcy").allTextContents();
const paneText = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll("[data-i]"), (span) => span.textContent).join(""));
const caretIndex = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const next = el.querySelector(".caret")?.nextElementSibling as HTMLElement | null;
    return next?.dataset.i !== undefined ? Number(next.dataset.i) : -1;
  });

/** 字 `at` の前を押す */
async function pressBefore(page: Page, at: number): Promise<void> {
  const point = await page.locator("#msEditor").evaluate((el, i) => {
    const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
    return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
  }, at);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => caretIndex(page)).toBe(at);
}

const ELEVEN = BODY.indexOf("11");

for (const build of ["sink", "ec"] as const) {
  test.describe(`${build === "sink" ? "受け口" : "EditContext"}の作り`, () => {
    test("打った字を ⌫ で消したあと、［取り消し］で字が戻る。もう1回で打つ前へ（受付 T0127）", async ({ page }) => {
      await openRight(page, build);
      await pressBefore(page, 2);
      await page.keyboard.insertText("灯");
      const typed = `${BODY.slice(0, 2)}灯${BODY.slice(2)}`;
      await expect.poll(() => paneText(page)).toBe(typed);
      await page.waitForTimeout(1500);
      await page.keyboard.press("Backspace");
      await expect.poll(() => paneText(page)).toBe(BODY);
      await page.locator('[data-tool="undo"]').click();
      await expect.poll(() => paneText(page)).toBe(typed);
      await page.locator('[data-tool="undo"]').click();
      await expect.poll(() => paneText(page)).toBe(BODY);
    });

    test("縦書きでは 1〜2字だけ立てる（11・3）。3字以上（2026）と、半角が続くもの（No.1）は立てない", async ({ page }) => {
      await openRight(page, build);
      expect(await tcyTexts(page)).toEqual(["11", "3"]);
      // 描き直しで字の箱が入れ替わる瞬間に読むと、外れた要素の "" が返る（2026-12-03 CI の #273 で1度。手元では出ない）。
      // 落ち着くまで読み直す
      await expect
        .poll(() => page.locator("#msEditor .tcy").first().evaluate((el) => (el.isConnected ? getComputedStyle(el).textCombineUpright : "")))
        .toBe("all");
      expect(await paneText(page)).toBe(BODY);
    });

    test("横書きでは立てない", async ({ page }) => {
      await openRight(page, build);
      await page.locator("#orientToggle").click();
      await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
      await expect(page.locator("#msEditor .tcy")).toHaveCount(0);
    });

    test("矢印で立てた字を通るとき、中に止まらず、まるごと跨ぐ。Shift でのばすときも同じ", async ({ page }) => {
      await openRight(page, build);
      await pressBefore(page, ELEVEN);
      await page.keyboard.press("ArrowDown");
      expect(await caretIndex(page)).toBe(ELEVEN + 2);
      await page.keyboard.press("ArrowUp");
      expect(await caretIndex(page)).toBe(ELEVEN);
      await page.keyboard.press("Shift+ArrowDown");
      await expect(page.locator("#msEditor .sel")).toHaveText(["11"]);
    });

    test("立てた字のうしろで打っても、本文はその場所に入る。半角を続けて3字になれば立てない", async ({ page }) => {
      await openRight(page, build);
      await pressBefore(page, ELEVEN + 2);
      await page.keyboard.insertText("あ");
      await expect.poll(() => paneText(page)).toBe(BODY.slice(0, ELEVEN + 2) + "あ" + BODY.slice(ELEVEN + 2));
      expect(await tcyTexts(page)).toEqual(["11", "3"]);
      await page.keyboard.press("Backspace");
      await page.keyboard.insertText("1");
      await expect.poll(() => paneText(page)).toBe(BODY.slice(0, ELEVEN + 2) + "1" + BODY.slice(ELEVEN + 2));
      expect(await tcyTexts(page)).toEqual(["3"]);
    });
  });
}
