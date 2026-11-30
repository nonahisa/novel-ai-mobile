import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **左傍線・縦書きで ⌫ で字を消したとき、iOS が画面だけ描き直さない件の、直しの候補**（2026-11-30 Mac の iPad mini
 * シミュレーター。0.2.31 から前からある。ファイルは元に戻るのに、画面に消した字が残る。横書きでは起きない）。
 *
 * パソコンの Chromium では起きないので、ここでは赤にできない。候補は隠しの仕切り `novelai.debug.verticalRepaint`
 * （"value"：欄の中身を書き直す／"style"：字の間をごく少し替えて戻す／"off"：しない）で選べる。
 * Mac で比べて差が見えなかったので、iOS の既定は本文に触らない "style"（引継ぎ書 233・234章）。
 * ここで見るのは「候補を入れても、本文・カーソル・ファイルが変わらない」ことと「候補が消したときに動く」ことまで
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const ORIGINAL = "姉から手紙が届いた。\n// 付箋：ここは後で直す\n";
const KEY = "novelai.debug.verticalRepaint";

async function openVertical(page: Page, mode: string | null): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      if (value) window.localStorage.setItem(key as string, value as string);
    },
    [KEY, mode] as const
  );
  await openWithWorks(page, "#/works", FAKE_WORKS);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
  await expect(page.locator("#msEditor")).toHaveClass(/vertical/);
  const editor = page.locator("#msEditor");
  await editor.focus();
  await editor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
}

const repaints = (page: Page) => page.locator("#msEditor").evaluate((el) => Number(el.dataset.repaints ?? 0));
const selection = (page: Page) => page.locator("#msEditor").evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);

async function composeThenEmpty(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await cdp.send("Input.insertText", { text: "" });
  await cdp.detach();
}

for (const mode of ["value", "style"] as const) {
  test(`候補「${mode}」：確定した字を ⌫ で消すと描き直し、本文・カーソル・ファイルは変わらない`, async ({ page }) => {
    await openVertical(page, mode);
    await page.keyboard.insertText("あ");
    await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL.slice(0, 5) + "あ" + ORIGINAL.slice(5));
    await page.keyboard.press("Backspace");
    await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
    await expect.poll(() => repaints(page)).toBeGreaterThan(0);
    expect(await selection(page)).toEqual([5, 5]);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("msEditor");
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 6000 });
    expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL);
    // 描き直したあとも、続けて打てる
    await page.keyboard.insertText("い");
    await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL.slice(0, 5) + "い" + ORIGINAL.slice(5));
  });

  test(`候補「${mode}」：変換中の字を ⌫ で消しきったときも描き直し、本文とカーソルは変わらない`, async ({ page }) => {
    await openVertical(page, mode);
    await composeThenEmpty(page);
    await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
    await expect.poll(() => repaints(page)).toBeGreaterThan(0);
    expect(await selection(page)).toEqual([5, 5]);
  });
}

test("仕切りが無く、iOS でもないときは、何もしない", async ({ page }) => {
  await openVertical(page, null);
  await page.keyboard.insertText("あ");
  await page.keyboard.press("Backspace");
  await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
  expect(await repaints(page)).toBe(0);
});

test("横書きでは、仕切りがあっても何もしない（横書きでは起きない）", async ({ page }) => {
  await openVertical(page, "value");
  await page.locator("#orientToggle").click();
  await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
  await page.keyboard.insertText("あ");
  await page.keyboard.press("Backspace");
  await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
  expect(await repaints(page)).toBe(0);
});

/**
 * **iOS の既定は "style"**（2026-11-30 Mac の iPad mini シミュレーター 0.2.36：どちらの候補でも残らず、差は見えなかった。
 * 本文に触らない "style" を既定にする）。iOS の手当てに入る仕切り `novelai.test.iosTextarea` でまねる
 */
const IOS_TEXTAREA_KEY = "novelai.test.iosTextarea";

test("iOS（の手当てに入る）ときは、仕切りが無くても \"style\" で描き直す。本文・カーソルは変わらない", async ({ page }) => {
  await page.addInitScript((key) => window.localStorage.setItem(key, "1"), IOS_TEXTAREA_KEY);
  await openVertical(page, null);
  await page.keyboard.insertText("あ");
  await page.keyboard.press("Backspace");
  await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
  await expect.poll(() => repaints(page)).toBeGreaterThan(0);
  expect(await page.locator("#msEditor").evaluate((el) => el.dataset.repaintMode)).toBe("style");
  expect(await selection(page)).toEqual([5, 5]);
});

test("iOS でも、仕切りに \"off\" を入れれば描き直さない（比べるため）", async ({ page }) => {
  await page.addInitScript((key) => window.localStorage.setItem(key, "1"), IOS_TEXTAREA_KEY);
  await openVertical(page, "off");
  await page.keyboard.insertText("あ");
  await page.keyboard.press("Backspace");
  await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
  expect(await repaints(page)).toBe(0);
});
