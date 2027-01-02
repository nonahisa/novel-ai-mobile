import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **話を離れて戻っても、［取り消し］［やり直し］が使える**（前は、どの画面から戻っても灰色になった）。
 * 外で本文が替わっていたら、古い手は使わない（外から入った字を消すため）。作品は作り物（`_確認用`）だけ
 */
const PATH = "灯台守_確認用/本文/第1話 手紙.txt";
const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first();
const text = (page: Page) => page.locator("#msEditor").evaluate((el) => (el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? "").replaceAll("\u200b", "")));

/** 作品の中のファイルを、アプリの外で書き換える */
async function rewrite(page: Page, body: string): Promise<void> {
  await page.evaluate(
    async ([path, body]) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("Disc", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const store = db.transaction(["FileStorage"], "readwrite").objectStore("FileStorage");
      const entry = await new Promise<{ content: string }>((resolve) => {
        const request = store.get(`/DATA/works/${path}`);
        request.onsuccess = () => resolve(request.result as { content: string });
      });
      entry.content = btoa(String.fromCharCode(...new TextEncoder().encode(body)));
      await new Promise((resolve) => (store.put(entry).onsuccess = resolve));
      db.close();
    },
    [PATH, body] as const
  );
}

for (const pane of ["ふつうの欄", "右の欄", "自前のキーボード"] as const) {
  test(`${pane}：ほかの画面から戻っても手が残り、外で変わった本文では残さない`, async ({ page }) => {
    await page.addInitScript((kind) => {
      localStorage.setItem("novelai.compositionLine", kind === "右の欄" ? "right" : "left");
      if (kind === "自前のキーボード") localStorage.setItem("novelai.debug.ownKeyboard", "on");
    }, pane);
    await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: "霧が出た。" });
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await page.locator(".ep-list .ep").first().click();
    await expect.poll(() => text(page)).toBe("霧が出た。");
    await expect(tool(page, "取り消し")).toBeDisabled();
    // 字ではなくアイコンで出す。名前は読み上げのために残す（`tool` はその名前で探している）
    for (const name of ["取り消し", "やり直し"]) {
      await expect(tool(page, name)).toHaveText("");
      await expect(tool(page, name).locator("svg")).toHaveCount(1);
    }
    await page.locator("#msEditor").focus();
    await page.keyboard.press("Control+Home");
    await (pane === "自前のキーボード" ? page.locator('.own-kb [data-act="enter"]').first() : tool(page, "――")).click();
    await expect(tool(page, "取り消し")).toBeEnabled();
    const typed = await text(page);
    const episode = page.url();
    const visit = async () => {
      // 保存が済むまで待ってから、設定資料へ行って戻る
      await expect.poll(() => readFakeFile(page, PATH)).toBe(typed);
      await page.evaluate(() => (location.hash = "#/materials"));
      await expect(page.locator("#msEditor")).toHaveCount(0);
    };
    const back = async (expected: string) => {
      await page.evaluate((url) => (location.hash = new URL(url).hash), episode);
      await expect.poll(() => text(page)).toBe(expected);
    };
    await visit();
    await back(typed);
    await tool(page, "取り消し").click();
    await expect.poll(() => text(page)).toBe("霧が出た。");
    await expect(tool(page, "取り消し")).toBeDisabled();
    await expect.poll(() => readFakeFile(page, PATH)).toBe("霧が出た。");
    await tool(page, "やり直し").click();
    await expect.poll(() => text(page)).toBe(typed);

    await visit();
    await rewrite(page, `${typed}受信した行。`);
    await back(`${typed}受信した行。`);
    await expect(tool(page, "取り消し")).toBeDisabled();
    await expect(tool(page, "やり直し")).toBeDisabled();
  });
}
