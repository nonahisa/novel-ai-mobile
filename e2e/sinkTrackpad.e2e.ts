import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **右傍線の見えない受け口と、iPad のキーボードのトラックパッド**（2026-11-30 作者「iPad で執筆していますが、
 * 標準IMEでシフト長押しカーソル移動すると挙動がおかしいです。範囲選択になりました」「なお右傍線モードです」）。
 *
 * 右傍線（iOS）は、見えない受け口（透明な textarea）で字を受け、字とカーソルはこの画面が描く。iPad で空白を長押しして
 * 指を滑らせると、iOS は**受け口の中の**カーソル・選択を動かす（矢印のキーの知らせは来ない）。直す前は、それを読まずに
 * 原稿のカーソルが動かず、受け口の見えない字の前へカーソルが出たあとに打つと、原稿の字が1字消えていた。
 * パソコンの Chromium では、受け口の選択を直に動かしてまねる（トラックパッドの指そのものはまねられない）。作品は作り物だけ
 */

async function openRightSink(page: Page): Promise<void> {
  await page.addInitScript(() => {
    delete (window as unknown as { EditContext?: unknown }).EditContext;
  });
  await openWithWorks(page, "#/display", FAKE_WORKS);
  await page.locator('[data-line="right"]').click();
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor [data-i]").first()).toBeVisible();
}

const paneText = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll("[data-i]"), (span) => span.textContent).join(""));

/** 字 `at` の前を押して、受け口に焦点を入れる */
async function caretBefore(page: Page, at: number): Promise<void> {
  const point = await page.locator("#msEditor").evaluate((el, i) => {
    const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
    return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
  }, at);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains("ime-sink") === true)).toBe(true);
  await expect
    .poll(() => page.locator("#msEditor").evaluate((el, i) => (el.querySelector(".caret")?.nextElementSibling as HTMLElement | null)?.dataset.i === String(i), at))
    .toBe(true);
}

/** トラックパッドが受け口の中の選択を動かしたのをまねる（iOS がするのと同じに、受け口の選択だけを替える） */
const moveSinkSelection = (page: Page, start: number, end: number) =>
  page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement, [s, e]) => sink.setSelectionRange(s!, e!), [start, end] as const);

const caretIndex = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => Number((el.querySelector(".caret")?.nextElementSibling as HTMLElement | null)?.dataset.i ?? -1));

test("受け口の中でカーソルが前へ動いたら、原稿のカーソルも1字前へ。そのあと打っても字は消えない", async ({ page }) => {
  await openRightSink(page);
  const before = await paneText(page);
  await caretBefore(page, 5);
  await moveSinkSelection(page, 0, 0);
  await expect.poll(() => caretIndex(page)).toBe(4);
  await page.keyboard.insertText("あ");
  await expect.poll(() => paneText(page)).toBe(before.slice(0, 4) + "あ" + before.slice(4));
});

test("受け口の中でカーソルがうしろへ動いたら、原稿のカーソルも1字うしろへ", async ({ page }) => {
  await openRightSink(page);
  await caretBefore(page, 5);
  const length = await page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement) => sink.value.length);
  await moveSinkSelection(page, length, length);
  await expect.poll(() => caretIndex(page)).toBe(6);
  // 何度でも続けて動かせる（受け口は元の形に戻っている）
  await moveSinkSelection(page, length, length);
  await expect.poll(() => caretIndex(page)).toBe(7);
});

test("受け口の中で字が選ばれたら（指2本・シフトに指を置いたまま）、原稿でも範囲になる。打つと範囲と置き換わり、ほかの字は消えない", async ({ page }) => {
  await openRightSink(page);
  const before = await paneText(page);
  await caretBefore(page, 5);
  await moveSinkSelection(page, 0, 1);
  await expect(page.locator("#msEditor .sel")).toHaveCount(1);
  await expect(page.locator("#msEditor .sel")).toHaveText([before[4]!]);
  await page.keyboard.insertText("あ");
  await expect.poll(() => paneText(page)).toBe(before.slice(0, 4) + "あ" + before.slice(5));
});
