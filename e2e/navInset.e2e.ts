import { expect, test } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/**
 * **横向きの Android で、右に来る操作ボタンの帯（◀ ● ■）を避ける**（引継ぎ書 151章）。
 * AQUOS を横にすると、操作ボタンの帯が画面の右に縦に並び、WebView には右の余白（safe-area-inset-right）が
 * 約 47px 来る。本文の欄は body の余白で避けていたが、右下の［＋］・知らせ・下のタブは画面の端から測っていて、
 * ［＋］が帯の裏に半分隠れた（2026-11-20 AQUOS SH-M25・0.1.134）。
 * Playwright の Chromium では env(safe-area-inset-*) が 0 なので、同じ値を持つ変数（--safe-left・--safe-right）を書き換えて試す
 */

const RIGHT = 47;
const LEFT = 26;

test.describe("横向きの右の操作ボタンの帯", () => {
  test.use({ viewport: { width: 780, height: 360 } });

  test("右下の［＋］・知らせ・下のタブの押し口は、右と左の余白の内側に収まる", async ({ page }) => {
    await openWithWorks(page, "#/works");
    await page.evaluate(
      ([r, l]) => {
        document.documentElement.style.setProperty("--safe-right", `${r}px`);
        document.documentElement.style.setProperty("--safe-left", `${l}px`);
      },
      [RIGHT, LEFT]
    );
    const width = 780;
    const fab = (await page.locator("#addWork").boundingBox())!;
    expect(fab.x + fab.width).toBeLessThanOrEqual(width - RIGHT);

    const tabs = page.locator("#tabbar .tab");
    const first = (await tabs.first().boundingBox())!;
    const last = (await tabs.last().boundingBox())!;
    expect(first.x).toBeGreaterThanOrEqual(LEFT);
    expect(last.x + last.width).toBeLessThanOrEqual(width - RIGHT);

    // 知らせ（.toast）は出ていなくても場所は決まっている
    const toast = await page.evaluate(() => {
      const t = document.querySelector(".toast") ?? document.body.appendChild(Object.assign(document.createElement("div"), { className: "toast" }));
      const r = t.getBoundingClientRect();
      return { left: r.left, right: r.right };
    });
    expect(toast.left).toBeGreaterThanOrEqual(LEFT);
    expect(toast.right).toBeLessThanOrEqual(width - RIGHT);
  });

  // 2026-12-26 作者（AQUOS の横向き・0.9.69）：右の面の「単話プロット」やメモの枠に、端末のボタンがかぶった
  test("原稿の右の面の中身は、右の余白の内側に収まる。タブの名前は折れず、上のバーの［…］も内側", async ({ page }) => {
    await page.setViewportSize({ width: 675, height: 320 });
    await openWithWorks(page, "#/works");
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await page.locator("#episodeSlot .ep").first().click();
    await expect(page.locator("#msEditor")).toBeVisible();
    await page.evaluate((r) => document.documentElement.style.setProperty("--safe-right", `${r}px`), RIGHT);
    await page.locator("#boardToggle").click();
    // タブは1行（「単話プロット」が2行に折れていた）
    for (const box of await page.locator("#msBoard [data-board-tab]").all()) expect((await box.boundingBox())!.height).toBeLessThanOrEqual(42);
    const more = (await page.locator(".screen > .appbar > button:visible").last().boundingBox())!;
    expect(more.x + more.width).toBeLessThanOrEqual(675 - RIGHT);
    const tab = (await page.locator("#msBoard [data-board-tab]").last().boundingBox())!;
    expect(tab.x + tab.width).toBeLessThanOrEqual(675 - RIGHT);
    const body = (await page.locator("#msBoardBody").boundingBox())!;
    expect(body.x + body.width).toBeLessThanOrEqual(675 - RIGHT);
  });

  test("余白が無いとき（縦向き・iPhone など）は、これまでと同じ位置", async ({ page }) => {
    await openWithWorks(page, "#/works");
    const fab = (await page.locator("#addWork").boundingBox())!;
    expect(780 - (fab.x + fab.width)).toBe(16);
    const tabbar = (await page.locator("#tabbar").boundingBox())!;
    expect(tabbar.x).toBe(0);
    expect(tabbar.width).toBe(780);
  });
});
