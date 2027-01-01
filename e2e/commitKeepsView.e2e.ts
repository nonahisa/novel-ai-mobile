import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **変換を確定しても、画面がずれない**（受付の台帳 T0094。統合の「打ち直ししていたら画面が飛びました」と同じ形）。
 * 欄の端の列（横書きは行）を押して打ち直す。右の線の欄（EditContext）は、次の列へ出た字を、確定を待たずに見せる。
 * 作品は作り物（`_確認用`）だけ
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = Array.from({ length: 80 }, (_, n) => `${String.fromCharCode(0x4e00 + n)}行目の文。`).join("\n") + "\n";
const KINDS = ["左", "右（EditContext）", "右（受け口）", "自前のキーボード"] as const;
type Kind = (typeof KINDS)[number];

async function open(page: Page, kind: Kind, vertical: boolean): Promise<void> {
  await page.addInitScript((which) => {
    if (which !== "左") localStorage.setItem("novelai.compositionLine", "right");
    if (which === "右（受け口）") delete (window as unknown as { EditContext?: unknown }).EditContext;
    if (which === "自前のキーボード") localStorage.setItem("novelai.debug.ownKeyboard", "on");
  }, kind);
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [EPISODE]: BODY });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("#msEditor");
  await expect(editor).toBeVisible();
  if (!vertical) await page.locator("#orientToggle").click();
  await expect(editor).toHaveClass(vertical ? /vertical/ : /horizontal/);
  // 鍵盤を出して欄の大きさを決めてから送る（字の無い所でなく、真ん中を押す）
  await editor.click();
  await page.waitForTimeout(400);
}

const place = (page: Page) => page.locator("#msEditor").evaluate((el) => [el.scrollLeft, el.scrollTop, scrollY].map(Math.round));

/** 欄を真ん中あたりへ送り、奥の端（縦書きは左、横書きは下）の列の半分だけが見える所に合わせて、その列を押す */
async function pressEdge(page: Page, vertical: boolean): Promise<void> {
  const editor = page.locator("#msEditor");
  await editor.evaluate((el, tate) => {
    const style = getComputedStyle(el);
    const line = parseFloat(style.lineHeight);
    const head = parseFloat(tate ? style.paddingRight : style.paddingTop);
    const size = tate ? el.clientWidth : el.clientHeight;
    const at = head + (Math.round((40 * line + size) / line) + 0.5) * line - size;
    if (tate) el.scrollLeft = -at;
    else el.scrollTop = at;
  }, vertical);
  await page.waitForTimeout(300);
  const box = (await editor.boundingBox())!;
  await page.mouse.click(vertical ? box.x + 5 : box.x + 60, vertical ? box.y + 60 : box.y + box.height - 5);
  await page.waitForTimeout(400);
}

const caretInside = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const [box, caret] = [el.getBoundingClientRect(), el.querySelector(".caret")!.getBoundingClientRect()];
    return caret.left >= box.left - 1 && caret.right <= box.right + 1 && caret.top >= box.top - 1 && caret.bottom <= box.bottom + 1;
  });

for (const kind of KINDS)
  for (const vertical of [true, false]) {
    test(`［${kind}］${vertical ? "縦書き" : "横書き"}：端の列で打ち直して確定しても、画面が動かない`, async ({ page }) => {
      await open(page, kind, vertical);
      await pressEdge(page, vertical);
      const pressed = await place(page);
      if (kind === "自前のキーボード") {
        for (let n = 0; n < 2; n += 1) await page.locator('.own-kb [data-flick="1"]').first().click();
        expect(await place(page)).toEqual(pressed);
        await page.locator('.own-kb [data-act="enter"]').first().click();
        await page.waitForTimeout(300);
        await expect(page.locator("#msEditor")).toContainText("かか");
        expect(await place(page)).toEqual(pressed);
        return;
      }
      const cdp = await page.context().newCDPSession(page);
      for (const part of ["と", "とう", "灯"]) await cdp.send("Input.imeSetComposition", { text: part, selectionStart: part.length, selectionEnd: part.length });
      await page.waitForTimeout(200);
      // 左の線・受け口は、変換の始まりにブラウザが1回送ることがある。確定では動かない
      const typing = await place(page);
      if (kind === "右（EditContext）") expect(typing).toEqual(pressed);
      await cdp.send("Input.insertText", { text: "灯" });
      await page.waitForTimeout(400);
      expect(await place(page)).toEqual(typing);
    });
  }

for (const vertical of [true, false])
  test(`［右（EditContext）］${vertical ? "縦書き" : "横書き"}：変換中の字が次の列へ出たら、確定を待たずに見える。確定では動かない`, async ({ page }) => {
    await open(page, "右（EditContext）", vertical);
    await pressEdge(page, vertical);
    const pressed = await place(page);
    const cdp = await page.context().newCDPSession(page);
    const long = "とうだいのあかりがふねをまっていた".repeat(14);
    for (let n = 5; n <= long.length; n += 7) {
      await cdp.send("Input.imeSetComposition", { text: long.slice(0, n), selectionStart: n, selectionEnd: n });
      await page.waitForTimeout(30);
      if (n > 140) expect(await caretInside(page)).toBe(true);
    }
    const typing = await place(page);
    expect(typing).not.toEqual(pressed);
    await cdp.send("Input.insertText", { text: long });
    await page.waitForTimeout(400);
    expect(await place(page)).toEqual(typing);
    expect(await caretInside(page)).toBe(true);
  });
