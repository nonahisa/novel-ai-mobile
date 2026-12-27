import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **［取り消し］［やり直し］は、戻った所を見せる**（2026-12-27。統合の同じ直しを受けて）。離れた所を読んでいるときに押すと、
 * 画面が動かず、どこが変わったのか見えなかった。作品は作り物（`_確認用`）だけ
 */
const PATH = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = Array.from({ length: 150 }, (_, i) => `${i}行目。霧が出て、灯が船を待っていた。`).join("\n");
const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first();
const scroll = (page: Page) => page.locator("#msEditor").evaluate((el) => Math.abs(el.scrollLeft) + Math.abs(el.scrollTop));

for (const pane of ["ふつうの欄", "右の欄", "自前のキーボード"] as const) {
  for (const orientation of ["縦", "横"] as const) {
    test(`${pane}・${orientation}：離れた所からの［取り消し］［やり直し］で、変わった所が見える。見えていれば動かない`, async ({ page }) => {
      await page.addInitScript((kind) => {
        localStorage.setItem("novelai.compositionLine", kind === "右の欄" ? "right" : "left");
        if (kind === "自前のキーボード") localStorage.setItem("novelai.debug.ownKeyboard", "on");
      }, pane);
      await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: BODY });
      await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
      await page.locator(".ep-list .ep").first().click();
      const editor = page.locator("#msEditor");
      await expect(editor).toBeVisible();
      const vertical = await editor.evaluate((el) => getComputedStyle(el).writingMode.startsWith("vertical"));
      if (vertical !== (orientation === "縦")) await page.getByRole("button", { name: vertical ? "横で書く" : "縦で書く" }).first().click();
      await editor.focus();
      await page.keyboard.press("Control+Home");
      // どの幅・どの欄にもある押し口で、本文の頭を書き換える（［「」］は、鍵盤に記号の面があると出ない）
      const own = pane === "自前のキーボード";
      await (own ? page.locator('.own-kb [data-act="enter"]').first() : tool(page, "――")).click();
      await expect(tool(page, "取り消し")).toBeEnabled();
      await page.waitForTimeout(300);
      const near = await scroll(page);
      const leave = async () => {
        await editor.evaluate((el, down) => el.scrollTo(down ? { top: 3000 } : { left: -3000 }), orientation === "横");
        await expect.poll(() => scroll(page)).toBeGreaterThan(2000);
        await page.waitForTimeout(300);
      };
      for (const name of ["取り消し", "やり直し"]) {
        await leave();
        await tool(page, name).click();
        await expect.poll(() => scroll(page)).toBeLessThan(200);
      }
      // 見えているときは、読んでいる所を動かさない
      await editor.evaluate((el) => el.scrollTo({ top: 0, left: 0 }));
      await page.waitForTimeout(300);
      const before = await scroll(page);
      await tool(page, "取り消し").click();
      await page.waitForTimeout(300);
      expect(Math.abs((await scroll(page)) - before)).toBeLessThanOrEqual(Math.max(near, 20));
    });
  }
}
