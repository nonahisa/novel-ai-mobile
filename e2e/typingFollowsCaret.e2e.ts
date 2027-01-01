import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **打っているあいだ、カーソルの所が原稿の欄の中に見えている**（2026-12-27 作者が AQUOS で「カーソルにスクロールは追従してほしい」）。
 * 自前のキーボードは欄を低くするので、本文が欄からあふれる。作品は作り物（`_確認用`）だけ
 */
const PATH = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = Array.from({ length: 40 }, (_, i) => `${i}行目。霧が出て、灯が船を待っていた。`).join("\n");

for (const pane of ["右の欄", "自前のキーボード"] as const) {
  for (const orientation of ["縦", "横"] as const) {
    test(`${pane}・${orientation}：本文の終わりで改行と字を続けても、カーソルが欄の中に見えている`, async ({ page }) => {
      await page.addInitScript((kind) => {
        localStorage.setItem("novelai.compositionLine", "right");
        if (kind === "自前のキーボード") localStorage.setItem("novelai.debug.ownKeyboard", "on");
      }, pane);
      await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: BODY });
      await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
      await page.locator(".ep-list .ep").first().click();
      const editor = page.locator("#msEditor");
      await expect(editor).toBeVisible();
      const vertical = await editor.evaluate((el) => getComputedStyle(el).writingMode.startsWith("vertical"));
      if (vertical !== (orientation === "縦")) await page.getByRole("button", { name: vertical ? "横で書く" : "縦で書く" }).first().click();
      const inside = () =>
        editor.evaluate((el) => {
          const [box, caret] = [el.getBoundingClientRect(), el.querySelector(".caret")!.getBoundingClientRect()];
          return caret.left >= box.left - 1 && caret.right <= box.right + 1 && caret.top >= box.top - 1 && caret.bottom <= box.bottom + 1;
        });
      await editor.click();
      const own = pane === "自前のキーボード";
      const press = async (name: string, selector: string) => {
        if (own) await page.locator(selector).first().click();
        else await page.keyboard.press(name);
      };
      // 前の方へ離れてから、本文の終わりへ
      await page.keyboard.press("Control+End");
      await expect.poll(inside).toBe(true);
      for (let i = 0; i < 12; i += 1) {
        await press("Enter", '.own-kb [data-act="enter"]');
        expect(await inside()).toBe(true);
      }
      for (let i = 0; i < 30; i += 1) await press("a", '.own-kb [data-flick="1"]');
      expect(await inside()).toBe(true);
    });
  }
}
