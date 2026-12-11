import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **長押しで語を選んだあとの、空白キーの長押し**（2026-12-12 Mac の iPad mini シミュレーター 0.9.16。引継ぎ書 312章）。
 * 長押しの click は飲み込まれるので「押している」の印が下りず、空白キーの動きが写らなかった。受け口の選びだけがずれ、
 * そのまま「あ」を打つと、選んだ「灯台」だけでなく次の「の」まで消えた。
 * パソコンの Chromium では、受け口の選びを直に動かしてトラックパッドをまねる（`sinkDrag.e2e.ts` と同じ）。作品は作り物だけ
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = "姉から手紙が届いた。灯台の階段をのぼる。\n";
const REPLACED = "姉から手紙が届いた。あの階段をのぼる。\n";

const paneText = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll(".sink-view [data-i]"), (span) => span.textContent).join(""));
const caretIndex = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const next = el.querySelector(".caret")?.nextElementSibling as HTMLElement | null;
    return next?.dataset.i !== undefined ? Number(next.dataset.i) : -1;
  });
const sinkState = (page: Page) =>
  page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement) => ({ length: sink.value.length, start: sink.selectionStart, end: sink.selectionEnd }));
/** トラックパッドのまね：受け口の中の選びを動かす（iOS がするのと同じに、受け口の選びだけを替える） */
const moveSink = (page: Page, start: number, end = start, direction: "forward" | "backward" | "none" = "none") =>
  page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement, [s, e, d]) => sink.setSelectionRange(s as number, e as number, d as "none"), [start, end, direction] as const);

const chosen = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll(".sink-view [data-i].sel"), (span) => span.textContent).join(""));

/** 右傍線の受け口の作りで開き、「灯台」を1秒長押しして選ぶ */
async function chooseByLongPress(page: Page, horizontal: boolean): Promise<void> {
  await page.addInitScript(() => delete (window as unknown as { EditContext?: unknown }).EditContext);
  await openWithWorks(page, "#/display", { ...FAKE_WORKS, [EPISODE]: BODY });
  await page.locator('[data-line="right"]').click();
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor [data-i]").first()).toBeVisible();
  if (horizontal) {
    await page.locator("#orientToggle").click();
    await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
  }
  const point = (at: number) =>
    page.locator("#msEditor").evaluate((el, i) => {
      const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
      return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
    }, at);
  // 先にカーソルを置き、受け口を「灯台」に重ねる（受け口の上の長押しで、押している印が立つ）
  const near = await point(9);
  await page.mouse.click(near.x, near.y);
  await expect.poll(() => caretIndex(page)).toBe(9);
  const at = await point(10);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.waitForTimeout(1000);
  await page.mouse.up();
  expect(await chosen(page)).toBe("灯台");
  await page.waitForTimeout(500);
}

for (const horizontal of [false, true]) {
  const name = horizontal ? "横書き" : "縦書き";
  test(`長押しで選んだあと、空白キーの動きでカーソルが動く（${name}）`, async ({ page }) => {
    await chooseByLongPress(page, horizontal);
    expect(await sinkState(page)).toEqual({ length: 18, start: 9, end: 9 });
    await moveSink(page, 11);
    await expect.poll(() => caretIndex(page)).toBe(14);
    expect(await chosen(page)).toBe("");
  });

  test(`長押しで選んだあと、すぐ打つと、選んだ語だけが替わる（${name}）`, async ({ page }) => {
    await chooseByLongPress(page, horizontal);
    await page.keyboard.insertText("あ");
    await expect.poll(() => paneText(page)).toBe(REPLACED);
    await expect.poll(() => readFakeFile(page, EPISODE)).toBe(REPLACED);
  });

  for (const [edge, to] of [["頭", 0], ["おしり", 18]] as const) {
    test(`長押しで選んだあと、空白キーで受け口の${edge}まで動かしてから打っても、ほかの字は消えない（${name}）`, async ({ page }) => {
      await chooseByLongPress(page, horizontal);
      await moveSink(page, to);
      await page.waitForTimeout(700);
      // 日本語入力と同じに、変換を通して打つ（変換の始まりで選んだ語が外れるので、そのあと受け口で減った字は隣の字に当たる）
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
      await page.waitForTimeout(100);
      await cdp.send("Input.insertText", { text: "あ" });
      await page.waitForTimeout(300);
      await expect.poll(() => paneText(page)).toContain("あ");
      // 選びは動いて外れることがある。どちらでも、「あ」のほかに原稿の字が減っていないこと
      const rest = (await paneText(page)).replace("あ", "");
      expect([BODY, REPLACED.replace("あ", "")]).toContain(rest);
    });
  }
}
