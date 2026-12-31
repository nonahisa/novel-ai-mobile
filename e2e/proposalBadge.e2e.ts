import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, pressOnNote } from "./support/fakeWorks";

/** 下のタブ［提案］の未決の件数（設計書 4.3）。見送ると減り、0 で消える。作品は作り物（`_確認用`）だけ */
const item = (id: string, line: number) => ({
  root: "灯台守_確認用", path: "灯台守_確認用/本文/第1話 手紙.txt", id, line,
  original: "姉から手紙が届いた。", target: "姉", suggestion: "兄", reason: "誤字", confidence: "low",
});

test("［提案］のタブに未決の件数。見送ると減り、0 で消える", async ({ page }) => {
  await page.addInitScript((list) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("novelai.proposals.typo", JSON.stringify(list));
      sessionStorage.setItem("seeded", "1");
    }
  }, [item("a", 1), item("b", 2)]);
  await openWithWorks(page, "#/works", FAKE_WORKS);
  const badge = page.locator('#tabbar [data-tab="proposals"] .tab-badge');
  await expect(badge).toHaveText("2");
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await pressOnNote(page, page.locator('.note-group [data-proposal="a"]'), '[data-dismiss="a"]');
  await expect(badge).toHaveText("1");
  await pressOnNote(page, page.locator('.note-group [data-proposal="b"]'), '[data-dismiss="b"]');
  await expect(badge).toHaveCount(0);
});

// 2027-01-01 CI で1件：見送ったあとの描き直しが、押した行でなく次の1件（付箋）を出していた。本文の読みを遅くして、
// 描き直しの途中で押す場面を必ず作る
test("iPad の横：見送ってすぐ別の行を押すと、自動の次の1件でなく、押した行が出る", async ({ page }, info) => {
  test.skip(!info.project.name.startsWith("wide"), "一覧が左に残る幅だけ");
  await page.addInitScript((list) => localStorage.setItem("novelai.proposals.typo", JSON.stringify(list)), [item("a", 1), item("b", 2)]);
  await openWithWorks(page, "#/works", FAKE_WORKS);
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await page.locator('.note-group [data-proposal="a"]').click();
  await expect(page.locator('.note-focus [data-dismiss="a"]')).toBeEnabled();
  await page.evaluate(() => {
    let painting = false;
    let pressed = false;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      // 描き直しは、編集者の提案の台帳を読んでから本文を読む
      if (String(key).includes("灯台守_確認用/.aiwriter/proposals/")) painting = true;
      if (!String(key).endsWith("第1話 手紙.txt")) return request;
      Object.defineProperty(request, "onsuccess", { set: (done: () => void) => request.addEventListener("success", () => setTimeout(done, 400)) });
      if (!painting || pressed) return request;
      pressed = true;
      setTimeout(() => document.querySelector<HTMLElement>('.note-group [data-proposal="b"]')!.click(), 200);
      return request;
    };
    document.querySelector<HTMLElement>('.note-focus [data-dismiss="a"]')!.click();
  });
  await expect(page.locator('.note-group [data-proposal="a"]')).toHaveCount(0);
  await page.waitForTimeout(1_500);
  await expect(page.locator('.note-focus [data-dismiss="b"]')).toBeEnabled();
});
