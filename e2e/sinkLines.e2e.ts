import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **3行の受け口で、空白キーの長押しの動きを写す**（候補 "linesmap"。2026-12-03 Mac の 0.2.48 の記録。引継ぎ書 246章）。
 * 受け口の上・真ん中・下の行に幅のある見えない字を並べる（真ん中 26・中身 52字）。iPad が受け口の別の行へ置いたら、
 * 原稿の隣の行（縦書きは列）へ写す。行の中は真ん中からの字の差で写す。原稿の画面の既定はまだ替えない（隠しの仕切りで選ぶ）。
 *
 * パソコンの Chromium では、受け口の選びを直に動かしてまねる。作品は作り物だけ
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = "一二三四五\n六七八九十\n壱弐参肆伍\n";

async function openLines(page: Page, orientation: "vertical" | "horizontal"): Promise<void> {
  await page.addInitScript(() => {
    delete (window as unknown as { EditContext?: unknown }).EditContext;
    window.localStorage.setItem("novelai.debug.sinkTrial", "linesmap");
  });
  await openWithWorks(page, "#/display", { ...FAKE_WORKS, [EPISODE]: BODY });
  await page.locator('[data-line="right"]').click();
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor [data-i]").first()).toBeVisible();
  if (orientation === "horizontal") {
    await page.locator("#orientToggle").click();
    await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
  }
}

const paneText = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll(".sink-view [data-i]"), (span) => span.textContent).join(""));
const caretIndex = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const next = el.querySelector(".caret")?.nextElementSibling as HTMLElement | null;
    return next?.dataset.i !== undefined ? Number(next.dataset.i) : -1;
  });
const sinkState = (page: Page) =>
  page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement) => ({ length: sink.value.length, start: sink.selectionStart, end: sink.selectionEnd }));
const moveSink = (page: Page, start: number, end = start, direction: "forward" | "backward" | "none" = "none") =>
  page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement, [s, e, d]) => sink.setSelectionRange(s as number, e as number, d as "none"), [start, end, direction] as const);

async function pressBefore(page: Page, at: number): Promise<void> {
  const point = await page.locator("#msEditor").evaluate((el, i) => {
    const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
    return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
  }, at);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => caretIndex(page)).toBe(at);
}

// 「八」は 8、その下（縦書きは左）の行の同じ所は「参」14、上（縦書きは右）の行は「三」2
for (const orientation of ["vertical", "horizontal"] as const) {
  test.describe(orientation === "vertical" ? "縦書き" : "横書き", () => {
    test("受け口は3行・カーソルは真ん中の行の真ん中。行の中の動きは字の差で写す", async ({ page }) => {
      await openLines(page, orientation);
      await pressBefore(page, 7);
      await expect.poll(() => sinkState(page)).toEqual({ length: 52, start: 26, end: 26 });
      await moveSink(page, 28);
      await expect.poll(() => caretIndex(page)).toBe(9);
      await moveSink(page, 25);
      await expect.poll(() => caretIndex(page)).toBe(6);
    });

    test("受け口の下の行（43）へ置かれたら原稿の次の行へ、上の行（9）へ置かれたら前の行へ写す", async ({ page }) => {
      await openLines(page, orientation);
      await pressBefore(page, 8);
      await moveSink(page, 43);
      await expect.poll(() => caretIndex(page)).toBe(14);
      await moveSink(page, 26);
      await expect.poll(() => caretIndex(page)).toBe(8);
      await moveSink(page, 9);
      await expect.poll(() => caretIndex(page)).toBe(2);
      expect(await paneText(page)).toBe(BODY);
    });

    test("受け口の端（52）へ飛んだら写さず、縮めた所から数え直す。止まれば受け口は真ん中へ戻り、次の行へまた動ける", async ({ page }) => {
      await openLines(page, orientation);
      await pressBefore(page, 2);
      await moveSink(page, 43);
      await expect.poll(() => caretIndex(page)).toBe(8);
      // 0.5秒止まると受け口は真ん中へ戻る。遅い機械では外から待つあいだに戻ってしまうので、次の動きまでを画面の中で続けて行う
      const seen = await page.locator(".ime-sink").evaluate(async (sink: HTMLTextAreaElement) => {
        sink.setSelectionRange(52, 52);
        await new Promise((done) => setTimeout(done, 200));
        const next = document.querySelector("#msEditor .caret")?.nextElementSibling as HTMLElement | null;
        const at = { start: sink.selectionStart, end: sink.selectionEnd, caret: Number(next?.dataset.i ?? -1) };
        sink.setSelectionRange(50, 50);
        return at;
      });
      expect(seen).toEqual({ start: 51, end: 51, caret: 8 });
      await expect.poll(() => caretIndex(page)).toBe(7);
      await expect.poll(() => sinkState(page), { timeout: 3000 }).toEqual({ length: 52, start: 26, end: 26 });
      await moveSink(page, 43);
      await expect.poll(() => caretIndex(page)).toBe(13);
    });

    test("動いた所で打った字は原稿のカーソルに入り、受け口の行の区切りは入らない。⌫ は1字", async ({ page }) => {
      await openLines(page, orientation);
      await pressBefore(page, 8);
      await moveSink(page, 43);
      await expect.poll(() => caretIndex(page)).toBe(14);
      await page.keyboard.insertText("あ");
      await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 14) + "あ" + BODY.slice(14));
      await page.keyboard.press("Backspace");
      await expect.poll(() => paneText(page)).toBe(BODY);
      await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 6000 });
      expect(await readFakeFile(page, EPISODE)).toBe(BODY);
    });

    test("指2本：シフトの瞬間（25-26）は範囲にせず、下の行へのばすと範囲は押した所から次の行まで", async ({ page }) => {
      await openLines(page, orientation);
      await pressBefore(page, 8);
      await moveSink(page, 25, 26, "forward");
      await page.waitForTimeout(200);
      await expect(page.locator("#msEditor .sel")).toHaveCount(0);
      await moveSink(page, 25, 43, "forward");
      await expect(page.locator("#msEditor .sel")).toHaveText(["八", "九", "十", "壱", "弐"]);
    });
  });
}

test("受け口の上を押しても、押した字の所へ置く（押しを受け口で受ける）", async ({ page }) => {
  await openLines(page, "vertical");
  await pressBefore(page, 8);
  expect(await page.locator(".ime-sink").evaluate((sink) => getComputedStyle(sink).pointerEvents)).toBe("auto");
  await pressBefore(page, 9);
  await pressBefore(page, 14);
  await page.waitForTimeout(700);
  expect(await caretIndex(page)).toBe(14);
});
