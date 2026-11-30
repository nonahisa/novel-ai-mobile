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
 *
 * 0.2.30 では、受け口の中の動きを原稿のカーソル・範囲へ写したが、Mac の iPad mini シミュレーター（iOS 27.2）で、
 * 進む字数が指の距離ではなく動かした回数で決まり、向きも揃わなかった（下へ動かしても前へ戻る）。受け口は 1px の箱で、
 * 見えない字には幅が無く、どの位置も同じ点に重なるため。0.2.31 からは写さずに、受け口を元へ戻すだけにする
 * （原稿のカーソルは動かない。字も消えない）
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

const sinkCaret = (page: Page) => page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement) => [sink.selectionStart, sink.selectionEnd]);

for (const [name, start, end] of [
  ["前へ", 0, 0],
  ["うしろへ", 2, 2],
  ["前の字を選ぶ形（指2本・シフトに指を置いたまま）", 0, 1],
  ["うしろの字を選ぶ形", 1, 2],
] as const) {
  test(`受け口の中で${name}動いても、原稿のカーソルは動かず、受け口は元の位置へ戻る。そのあと打っても字は消えない`, async ({ page }) => {
    await openRightSink(page);
    const before = await paneText(page);
    await caretBefore(page, 5);
    await moveSinkSelection(page, start, end);
    await expect.poll(() => sinkCaret(page)).toEqual([1, 1]);
    expect(await caretIndex(page)).toBe(5);
    await expect(page.locator("#msEditor .sel")).toHaveCount(0);
    await page.keyboard.insertText("あ");
    await expect.poll(() => paneText(page)).toBe(before.slice(0, 5) + "あ" + before.slice(5));
  });
}

test("原稿の画面の既定は「戻すだけ」の形（受け口は見えない字2つ・1px の箱。0.2.42 の形は iPad で前へ16字跳んだ。引継ぎ書 240章）", async ({ page }) => {
  await openRightSink(page);
  await caretBefore(page, 5);
  const sink = await page.locator(".ime-sink").evaluate((el: HTMLTextAreaElement) => ({ length: el.value.length, start: el.selectionStart, size: Math.max(el.getBoundingClientRect().width, el.getBoundingClientRect().height) }));
  expect(sink).toEqual({ length: 2, start: 1, size: 1 });
});
