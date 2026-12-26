import { expect, test, type Page } from "@playwright/test";
import { openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **幅で3段**（設計書 4.1・4.3・4.5）。狭い（600dp 未満）は原稿だけ、中（600〜840dp）は左に話の一覧 280dp、
 * 広い（840dp 以上）は 260dp。段は CSS だけで替え、原稿の欄は作り直さない。作品は作り物（`_確認用`）だけ。
 * 幅は試験の中で替えるので、1つの組（phone-light）だけで流す
 */

const FIRST = "灯台守_確認用/本文/第1話 手紙.txt";

async function openFirst(page: Page): Promise<void> {
  await openWithWorks(page, "#/works");
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator("#episodeSlot .ep").first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
}

test.describe("幅で3段", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "phone-light", "幅は試験の中で替える");
  });

  test("狭い段は原稿だけ。中は左に 280、広いは 260 の話の一覧。開いている話に印", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openFirst(page);
    await expect(page.locator("#msSide")).toBeHidden();
    await expect(page.locator("#sideToggle")).toBeHidden();
    await page.setViewportSize({ width: 700, height: 1000 });
    await expect(page.locator("#msSide")).toBeVisible();
    await expect(page.locator("#sideToggle")).toBeVisible();
    expect(Math.round((await page.locator("#msSide").boundingBox())!.width)).toBe(280);
    await expect(page.locator('#msSide .ep[aria-current="page"]')).toContainText("手紙");
    await page.setViewportSize({ width: 1000, height: 800 });
    expect(Math.round((await page.locator("#msSide").boundingBox())!.width)).toBe(260);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test("回転で段が変わっても、原稿の欄は作り直さず、書きかけとカーソルが残る", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openFirst(page);
    const editor = page.locator("#msEditor");
    await editor.fill("回転の前に書いた。\n");
    await editor.evaluate((el: HTMLTextAreaElement) => {
      (el as unknown as { __mark: boolean }).__mark = true;
      el.setSelectionRange(3, 3);
    });
    await page.setViewportSize({ width: 800, height: 360 });
    await expect(page.locator("#msSide")).toBeVisible();
    expect(
      await editor.evaluate((el: HTMLTextAreaElement) => [(el as unknown as { __mark?: boolean }).__mark === true, el.value, el.selectionStart])
    ).toEqual([true, "回転の前に書いた。\n", 3]);
  });

  test("左の一覧の話を押すと、保存を済ませてその話へ移る。［一覧］で畳むと原稿が全幅、開き直しても畳んだまま", async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 1000 });
    await openFirst(page);
    await page.locator("#msEditor").fill("一覧から移る前に書いた。\n");
    await page.locator("#msSide .ep", { hasText: "霧笛" }).click();
    await expect(page.locator(".appbar-title")).toContainText("第3話 霧笛");
    await expect(page.locator('#msSide .ep[aria-current="page"]')).toContainText("霧笛");
    expect(await readFakeFile(page, FIRST)).toBe("一覧から移る前に書いた。\n");

    const before = (await page.locator("#msEditor").boundingBox())!.width;
    await page.locator("#sideToggle").click();
    await expect(page.locator("#msSide")).toBeHidden();
    await expect(page.locator("#sideToggle")).toHaveAttribute("aria-pressed", "false");
    expect((await page.locator("#msEditor").boundingBox())!.width).toBeGreaterThan(before + 200);
    await page.reload();
    await expect(page.locator("#msEditor")).toBeVisible();
    await expect(page.locator("#msSide")).toBeHidden();
    await page.locator("#sideToggle").click();
    await expect(page.locator("#msSide")).toBeVisible();
  });

  // 2026-11-19 夜 作者の頼み（iPad）「話の一覧をたためるように」：上のバーの［一覧］だけでは気づきにくいので、一覧の頭にも［たたむ］
  test("一覧の頭の［たたむ］で畳み、上のバーの［一覧］で開き直す", async ({ page }) => {
    await page.setViewportSize({ width: 744, height: 1133 });
    await openFirst(page);
    const before = (await page.locator("#msEditor").boundingBox())!.width;
    await page.locator("#msSide .ms-side-fold").click();
    await expect(page.locator("#msSide")).toBeHidden();
    await expect(page.locator("#sideToggle")).toHaveAttribute("aria-pressed", "false");
    expect((await page.locator("#msEditor").boundingBox())!.width).toBeGreaterThan(before + 200);
    await page.locator("#sideToggle").click();
    await expect(page.locator("#msSide .ms-side-fold")).toBeVisible();
  });

  // 2026-12-26 作者（AQUOS の横向き）：「一覧」と「提案」を両方出すと、右の面が本文に重なる → 案1「本文と右の欄を半分ずつ」（D0061）
  for (const [width, height] of [[675, 320], [744, 1133], [600, 900], [839, 400]] as const) {
    test(`中の段（${width}×${height}）：［提案］を開くと一覧が引っこみ、本文と右の面が半分ずつ並ぶ。閉じると一覧が戻る`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openFirst(page);
      const side = page.locator("#msSide");
      const board = page.locator("#msBoard");
      await expect(side).toBeVisible();
      await page.locator("#boardToggle").click();
      await expect(board).toBeVisible();
      await expect(side).toBeHidden();
      await expect(page.locator("#sideToggle")).toHaveAttribute("aria-pressed", "false");
      const text = (await page.locator("#msEditor").boundingBox())!;
      const panel = (await board.boundingBox())!;
      expect(text.x + text.width).toBeLessThanOrEqual(panel.x);
      expect(Math.abs(text.width - panel.width)).toBeLessThanOrEqual(24);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.locator("#boardToggle").click();
      await expect(board).toBeHidden();
      await expect(side).toBeVisible();
      await expect(page.locator("#sideToggle")).toHaveAttribute("aria-pressed", "true");
    });
  }

  test("中の段で［提案］を開いたまま［一覧］を押すと、一覧に入れ替わる。畳んであった一覧も出る", async ({ page }) => {
    await page.setViewportSize({ width: 744, height: 1133 });
    await openFirst(page);
    await page.locator("#sideToggle").click();
    await expect(page.locator("#msSide")).toBeHidden();
    await page.locator("#boardToggle").click();
    await page.locator("#sideToggle").click();
    await expect(page.locator("#msSide")).toBeVisible();
    await expect(page.locator("#msBoard")).toBeHidden();
    await expect(page.locator("#sideToggle")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#boardToggle")).toHaveAttribute("aria-pressed", "false");
  });

  test("［提案］を開いたまま回すと、広い段では一覧・本文・右の面が並び、中の段へ戻すと一覧だけ引っこむ。書きかけは残る", async ({ page }) => {
    await page.setViewportSize({ width: 744, height: 1133 });
    await openFirst(page);
    await page.locator("#msEditor").fill("回す前に書いた。\n");
    await page.locator("#boardToggle").click();
    await expect(page.locator("#msSide")).toBeHidden();
    await page.setViewportSize({ width: 1133, height: 744 });
    await expect(page.locator("#msSide")).toBeVisible();
    await expect(page.locator("#msBoard")).toBeVisible();
    await expect(page.locator("#sideToggle")).toHaveAttribute("aria-pressed", "true");
    await page.setViewportSize({ width: 744, height: 1133 });
    await expect(page.locator("#msSide")).toBeHidden();
    await expect(page.locator("#msBoard")).toBeVisible();
    await expect(page.locator("#sideToggle")).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#msEditor")).toHaveValue("回す前に書いた。\n");
  });
});

/**
 * **開いた話を、左の話の一覧の見える所へ送る**（2026-11-20 iPhone 17 シミュレーター 0.1.132：横向きで第20話を開くと一覧が頭〈第1話〉
 * へ戻り、開いた話は一覧の見えない所にあって、色の印も見えなかった）。送るのは一覧の中だけで、ページは動かさない
 */
test("開いた話が、左の話の一覧の見える所に来る（ページは動かない）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "左の一覧は幅 600 以上だけ");
  const works: Record<string, string> = { "長い作品_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "長い作品_確認用" }) };
  for (let n = 1; n <= 20; n++) works[`長い作品_確認用/本文/第${n}話.txt`] = `第${n}話の本文。`;
  await page.setViewportSize({ width: 900, height: 420 });
  await openWithWorks(page, "#/works", works);
  await page.locator(".work-card", { hasText: "長い作品_確認用" }).click();
  await page.locator(".ep-list .ep").last().click();
  await expect(page.locator("#msEditor")).toBeVisible();
  const current = page.locator('#msSide [aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const side = document.querySelector("#msSide")!.getBoundingClientRect();
        const head = document.querySelector("#msSide .ms-side-head")!.getBoundingClientRect();
        const row = document.querySelector('#msSide [aria-current="page"]')!.getBoundingClientRect();
        // 頭の行（留めてある）の下に、隠れずに見える
        return row.top >= head.bottom - 1 && row.bottom <= side.bottom;
      })
    )
    .toBe(true);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  // 一覧が送られても、頭の作品名と［たたむ］は一覧の上に見えて押せる（2026-11-20 0.1.133 の気づき）
  expect(await page.locator("#msSide").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const fold = page.locator("#msSide .ms-side-fold");
  await expect.poll(() => page.evaluate(() => {
    const side = document.querySelector("#msSide")!.getBoundingClientRect();
    const b = document.querySelector("#msSide .ms-side-fold")!.getBoundingClientRect();
    return b.top >= side.top - 1 && b.bottom <= side.bottom;
  })).toBe(true);
  await fold.click();
  await expect(page.locator("#msLayout")).toHaveAttribute("data-side", "closed");
});

test("右の面のうしろで開いた話も、一覧に戻したときに見える所に来る", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone-light", "幅は試験の中で替える");
  const works: Record<string, string> = { "長い作品_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "長い作品_確認用" }) };
  for (let n = 1; n <= 20; n++) works[`長い作品_確認用/本文/第${n}話.txt`] = `第${n}話の本文。`;
  await page.setViewportSize({ width: 675, height: 320 });
  await openWithWorks(page, "#/works", works);
  await page.locator(".work-card", { hasText: "長い作品_確認用" }).click();
  await page.locator(".ep-list .ep").last().click();
  await expect(page.locator("#msEditor")).toBeVisible();
  await page.locator("#boardToggle").click();
  await page.reload();
  await expect(page.locator("#msEditor")).toBeVisible();
  await expect(page.locator("#msSide")).toBeHidden();
  await expect(page.locator('#msSide [aria-current="page"]')).toHaveCount(1);
  await page.locator("#boardToggle").click();
  await expect(page.locator('#msSide [aria-current="page"]')).toBeInViewport({ ratio: 0.9 });
});
