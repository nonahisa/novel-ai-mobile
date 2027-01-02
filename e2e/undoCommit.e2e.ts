import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **1語の確定は、［取り消し］の1手**（受付 T0118。iPad の標準のキーボードで、消した語が2回目で戻った）。
 * iOS（WebKit）は確定のときに、変換中の字を1度消す知らせ（`deleteCompositionText`）と、確定した字を入れる知らせ
 * （`insertFromComposition`）を続けて送る。Chromium はこの順を出さないので、欄の字と知らせを同じ順で作る
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first();
const text = (page: Page) => page.locator("#msEditor").evaluate((el) => (el as HTMLTextAreaElement).value);

async function open(page: Page, body: string, orientation: string): Promise<void> {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [EPISODE]: body });
  await page.evaluate((way) => localStorage.setItem("novelai.episodeOrientation", way), orientation);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect.poll(() => text(page)).toBe(body);
}

/**
 * iOS の順で、`parts` を順に変換中の字として出し、`done` で確定する（undefined なら、消しきって終わる）。
 * `swap` が false なら、消す・入れるの知らせを出さずに終わる（本文の別の所を押して確定した形）
 */
async function compose(page: Page, at: number, parts: string[], done: string | undefined, swap = true, gap = 20): Promise<void> {
  await page.locator("#msEditor").evaluate(
    async (el, { at, parts, done, swap, gap }) => {
      const area = el as HTMLTextAreaElement;
      area.focus();
      let length = 0;
      const put = (inputType: string, data: string | null) => {
        area.setRangeText(data ?? "", at, at + length, "end");
        length = data?.length ?? 0;
        const event = new InputEvent("input", { bubbles: true, inputType, data, isComposing: true });
        // Chromium は、iOS だけの知らせの名前を空にする
        Object.defineProperty(event, "inputType", { value: inputType });
        area.dispatchEvent(event);
      };
      area.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      for (const part of parts) {
        put("insertCompositionText", part);
        await new Promise((resolve) => setTimeout(resolve, gap));
      }
      if (swap) put("deleteCompositionText", null);
      if (swap && done !== undefined) put("insertFromComposition", done);
      area.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: done ?? "" }));
    },
    { at, parts, done, swap, gap }
  );
}

for (const way of ["vertical", "horizontal"]) {
  for (const [name, body, at, parts, done] of [
    ["読みのまま", "霧が出た。", 5, ["あ", "あい"], "あい"],
    ["候補を選ぶ", "霧が出た。", 5, ["と", "とう", "灯"], "灯"],
    ["同じ字の前", "かか", 0, ["か"], "か"],
  ] as const) {
    test(`${way}・${name}：1回の［取り消し］で消え、戻ってこない。［やり直し］も1回`, async ({ page }) => {
      await open(page, body, way);
      await compose(page, at, [...parts], done);
      const typed = body.slice(0, at) + done + body.slice(at);
      await expect.poll(() => text(page)).toBe(typed);
      await tool(page, "取り消し").click();
      await expect.poll(() => text(page)).toBe(body);
      await expect(tool(page, "取り消し")).toBeDisabled();
      await tool(page, "やり直し").click();
      await expect.poll(() => text(page)).toBe(typed);
      await expect(tool(page, "やり直し")).toBeDisabled();
    });
  }
}

for (const way of ["vertical", "horizontal"]) {
  test(`${way}・前から起きない形（別の所を押して確定・英字）も、1回で消える`, async ({ page }) => {
    await open(page, "霧。", way);
    await compose(page, 2, ["な", "なつ"], "なつ", false);
    await expect.poll(() => text(page)).toBe("霧。なつ");
    await tool(page, "取り消し").click();
    await expect.poll(() => text(page)).toBe("霧。");
    await expect(tool(page, "取り消し")).toBeDisabled();
    await page.locator("#msEditor").focus();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("fog");
    await expect.poll(() => text(page)).toBe("霧。fog");
    await tool(page, "取り消し").click();
    await expect.poll(() => text(page)).toBe("霧。");
    await expect(tool(page, "取り消し")).toBeDisabled();
  });
}

test("2語を続けて確定しても、消した語が戻ってこない", async ({ page }) => {
  await open(page, "霧。", "vertical");
  await compose(page, 2, ["あ"], "亜");
  await page.waitForTimeout(1100);
  await compose(page, 3, ["い"], "胃");
  await tool(page, "取り消し").click();
  await expect.poll(() => text(page)).toBe("霧。亜");
  await tool(page, "取り消し").click();
  await expect.poll(() => text(page)).toBe("霧。");
  await expect(tool(page, "取り消し")).toBeDisabled();
});

test("変換中の字を消しきって終わっても、消えたことが本文に届く", async ({ page }) => {
  await open(page, "霧。", "vertical");
  await compose(page, 2, ["あ", "あい"], undefined);
  await expect.poll(() => text(page)).toBe("霧。");
  // 欄だけでなく、アプリの持つ本文も元のまま（次に足した字で確かめる）
  await compose(page, 2, ["い"], "胃");
  await page.evaluate(() => (location.hash = "#/works"));
  await expect(page.locator("#msEditor")).toHaveCount(0);
  await expect.poll(() => readFakeFile(page, EPISODE)).toBe("霧。胃");
});

for (const way of ["vertical", "horizontal"]) {
  test(`${way}・ゆっくり打って確定した1語も、1回の［取り消し］で消える`, async ({ page }) => {
    await open(page, "霧。", way);
    await compose(page, 2, ["な", "なつ"], "夏", true, 1100);
    await expect.poll(() => text(page)).toBe("霧。夏");
    await tool(page, "取り消し").click();
    await expect.poll(() => text(page)).toBe("霧。");
    await expect(tool(page, "取り消し")).toBeDisabled();
    await tool(page, "やり直し").click();
    await expect.poll(() => text(page)).toBe("霧。夏");
  });

  test(`${way}・打って消しきったあとに確定した語の［取り消し］に、何も変わらない回が残らない（受付 T0121）`, async ({ page }) => {
    await open(page, "霧。", way);
    await compose(page, 2, ["あ", "あい", "あ"], undefined);
    await expect(tool(page, "取り消し")).toBeDisabled();
    await page.waitForTimeout(1100);
    await compose(page, 2, ["い"], "胃");
    await tool(page, "取り消し").click();
    await expect.poll(() => text(page)).toBe("霧。");
    await expect(tool(page, "取り消し")).toBeDisabled();
  });
}
