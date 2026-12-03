import { expect, test, type Page } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/**
 * **受け口の試し（右傍線の空白キーの長押しの作り直しの、測る版）**（2026-12-01 作者の答え「作り直す」。引継ぎ書 238章）。
 *
 * 試しの画面（`#/tategaki` の B・見えない受け口）だけに、受け口の形の切り替えを置く。原稿の画面は既定（戻すだけ）のまま。
 * - 「幅のある字」：受け口の真ん中の左右に、幅のある見えない字（U+2800）を並べる。中で動いても戻さず、動きを記録に書くだけ
 * - 「幅のある字と広い箱」：さらに受け口の箱を字の大きさにする
 * iPad のトラックパッドで、指の距離で位置が変わるかは Mac に記録を取ってもらう。ここで見るのは、どの形でも
 * 打った字は原稿のカーソルに入り、字が消えないこと（受け口の選びがどこにあっても）
 */

async function openTrial(page: Page, trial: "pad" | "padbox"): Promise<void> {
  await page.addInitScript(() => {
    delete (window as unknown as { EditContext?: unknown }).EditContext;
  });
  await openWithWorks(page, "#/tategaki");
  await page.locator('[data-mode="B"]').click();
  await page.locator('[data-sink="sink"]').click();
  await expect(page.locator("#sinkTrialSeg")).toBeVisible();
  await page.locator(`[data-sink-trial="${trial}"]`).click();
  await expect(page.locator(`[data-sink-trial="${trial}"]`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#draftPane [data-i]").first()).toBeVisible();
}

const paneText = (page: Page) =>
  page.locator("#draftPane").evaluate((el) => Array.from(el.querySelectorAll("[data-i]"), (span) => span.textContent).join(""));
const caretIndex = (page: Page) =>
  page.locator("#draftPane").evaluate((el) => {
    const next = el.querySelector(".caret")?.nextElementSibling as HTMLElement | null;
    return next?.dataset.i !== undefined ? Number(next.dataset.i) : -1;
  });
const sinkState = (page: Page) =>
  page.locator("#draftPane .ime-sink").evaluate((sink: HTMLTextAreaElement) => ({ length: sink.value.length, start: sink.selectionStart, end: sink.selectionEnd }));

async function pressBefore(page: Page, at: number): Promise<void> {
  const point = await page.locator("#draftPane").evaluate((el, i) => {
    const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
    return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
  }, at);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => caretIndex(page)).toBe(at);
}

for (const trial of ["pad", "padbox"] as const) {
  test(`「${trial === "pad" ? "幅のある字" : "幅のある字と広い箱"}」：受け口は真ん中に置き、中で動いても戻さず記録に書く。どこで打っても、字は原稿のカーソルに入り、消えない`, async ({ page }) => {
    await openTrial(page, trial);
    const before = await paneText(page);
    // 作り物の試しの下書きは「見本」。「本」の前を押す
    await pressBefore(page, 1);
    // 左右に8字ずつ＋頭とおしり。カーソルは真ん中
    await expect.poll(() => sinkState(page)).toEqual({ length: 18, start: 9, end: 9 });
    // 打つ・消す（動かしていないとき）
    await page.keyboard.insertText("あ");
    await expect.poll(() => paneText(page)).toBe(before.slice(0, 1) + "あ" + before.slice(1));
    await page.keyboard.press("Backspace");
    await expect.poll(() => paneText(page)).toBe(before);
    // トラックパッドのまね：受け口の中の選びを動かす。戻さず、記録に書く。原稿のカーソルは動かない
    await page.locator("#draftPane .ime-sink").evaluate((sink: HTMLTextAreaElement) => sink.setSelectionRange(4, 4));
    await expect(page.locator("#imeLog")).toContainText("受け口の選び 4-4（真ん中 9・中身 18字・打っていない");
    expect(await sinkState(page)).toEqual({ length: 18, start: 4, end: 4 });
    expect(await caretIndex(page)).toBe(1);
    // 動いた所で打っても、字は原稿のカーソルに入り、ほかの字は消えない
    await page.keyboard.insertText("い");
    await expect.poll(() => paneText(page)).toBe(before.slice(0, 1) + "い" + before.slice(1));
    // 入れたあとは真ん中へ戻る
    await expect.poll(() => sinkState(page)).toEqual({ length: 18, start: 9, end: 9 });
  });
}

test("「幅のある字と広い箱」では受け口の箱が字の大きさ。ほかでは 1px", async ({ page }) => {
  await openTrial(page, "padbox");
  const wide = await page.locator("#draftPane .ime-sink").evaluate((sink) => Math.max(sink.getBoundingClientRect().width, sink.getBoundingClientRect().height));
  expect(wide).toBeGreaterThan(100);
  await page.locator('[data-sink-trial="pad"]').click();
  await expect(page.locator("#draftPane [data-i]").first()).toBeVisible();
  const narrow = await page.locator("#draftPane .ime-sink").evaluate((sink) => Math.max(sink.getBoundingClientRect().width, sink.getBoundingClientRect().height));
  expect(narrow).toBeLessThanOrEqual(1);
});

test("試しの切り替えは、見えない受け口を選んでいるときだけ出る", async ({ page }) => {
  await openWithWorks(page, "#/tategaki");
  await page.locator('[data-mode="B"]').click();
  await page.locator('[data-sink="ec"]').click();
  await expect(page.locator("#sinkTrialSeg")).toBeHidden();
  await page.locator('[data-sink="sink"]').click();
  await expect(page.locator("#sinkTrialSeg")).toBeVisible();
});

/**
 * **3行の受け口**（試し。2026-12-03 作者の答え「作り直す」。引継ぎ書 245章）。上・真ん中・下の行に幅のある見えない字を並べ、
 * カーソルは真ん中の行の真ん中。中で動いても戻さず、何行目の何字目かを記録に書くだけ（まず測る）
 */
test("3行の受け口：中身は3行・カーソルは真ん中の行の真ん中。別の行へ動くと行と字を記録に書く。打った字は原稿のカーソルへ、改行は入れない", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { EditContext?: unknown }).EditContext;
  });
  await openWithWorks(page, "#/tategaki");
  await page.locator('[data-mode="B"]').click();
  await page.locator('[data-sink="sink"]').click();
  await page.locator('[data-sink-trial="lines"]').click();
  await expect(page.locator("#draftPane [data-i]").first()).toBeVisible();
  const before = await paneText(page);
  await pressBefore(page, 1);
  await expect.poll(() => sinkState(page)).toEqual({ length: 52, start: 26, end: 26 });
  const lineCount = await page.locator("#draftPane .ime-sink").evaluate((sink: HTMLTextAreaElement) => sink.value.split("\n").length);
  expect(lineCount).toBe(3);
  await page.locator("#draftPane .ime-sink").evaluate((sink: HTMLTextAreaElement) => sink.setSelectionRange(9, 9));
  await expect(page.locator("#imeLog")).toContainText("受け口の選び 9-9（真ん中 26・0行目 8字目〜0行目 8字目");
  expect(await caretIndex(page)).toBe(1);
  await page.keyboard.insertText("あ");
  await expect.poll(() => paneText(page)).toBe(before.slice(0, 1) + "あ" + before.slice(1));
  await page.keyboard.press("Backspace");
  await expect.poll(() => paneText(page)).toBe(before);
});
