import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **原稿エディターの見たまま**（見たままの段2の後半。引継ぎ書 212章。2026-11-29 作者「見たましかじっそうするつもりがありません」）。
 * まだ隠しの仕切り（`novelai.debug.seeing`）の奥だけ。作品は作り物（`_確認用`）だけ。
 * 話は .txt なので、記法は投稿サイトの書き方（｜漢字《かんじ》・《《語》》）
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const ORIGINAL = "｜姉《あね》から《《手紙》》が届いた。\n// 付箋：ここは後で直す\n";
const WORKS = { ...FAKE_WORKS, [EPISODE]: ORIGINAL };

async function openSeeing(page: Page, on = true): Promise<void> {
  if (on) await page.addInitScript(() => window.localStorage.setItem("novelai.debug.seeing", "on"));
  await openWithWorks(page, "#/works", WORKS);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
}

/** 見たままの欄で、本文の offset 字目（記法の字の位置）に打つ準備：欄の末へカーソル */
async function caretToEnd(page: Page): Promise<void> {
  const pane = page.locator("#msSeeing");
  await pane.click();
  await page.keyboard.press("Control+End");
}

const tool = (page: Page, label: string) => page.locator("#msTools button", { hasText: label });

test.describe("原稿エディターの見たまま（隠しの仕切り）", () => {
  test("仕切りが無ければ、いままでの欄（textarea）のまま", async ({ page }) => {
    await openSeeing(page, false);
    await expect(page.locator("#msEditor")).toBeVisible();
    await expect(page.locator("#msSeeing")).toHaveCount(0);
  });

  test(".txt のルビ・傍点が見たままで出る。開いただけでは書かない", async ({ page }) => {
    await openSeeing(page);
    const pane = page.locator("#msSeeing");
    await expect(pane.locator(".chunk-ruby ruby")).toHaveCount(1);
    await expect(pane.locator(".chunk-ruby rt")).toHaveText("あね");
    await expect(pane.locator(".chunk-em")).toHaveCount(1);
    await expect(page.locator("#saveState")).toHaveText("保存済み");
    expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL);
  });

  test("末に打つと保存され、ルビ・傍点の記法は1字も変わらない。［取り消し］で戻る", async ({ page }) => {
    await openSeeing(page);
    await caretToEnd(page);
    await page.keyboard.type("あ");
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
    // 末が改行のファイルは、保存のときに末の改行を保つ（いままでの欄と同じ。`writeTextFilePreservingFormat`）
    expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL + "あ" + String.fromCharCode(10));
    await tool(page, "取り消し").click();
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
    expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL);
    await expect(page.locator("#msSeeing .chunk-ruby")).toHaveCount(1);
  });

  test("［ルビ］で .txt には ｜漢字《かんじ》 と書き、見たままで出る", async ({ page }) => {
    await openSeeing(page);
    // 「届」の直後にカーソル（記法の字の位置で ｜姉《あね》から《《手紙》》が届 の末）
    const at = "｜姉《あね》から《《手紙》》が届".length;
    await page.locator("#msSeeing").click();
    await page.locator("#msSeeing").evaluate((el, offset) => {
      // 記法の位置 offset の DOM の点を探して置く（e2e だけ。字の節を頭から数える）
      let left = offset;
      for (const node of Array.from(el.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = (node.nodeValue ?? "").split("​").join("");
          if (left <= text.length) {
            const range = document.createRange();
            range.setStart(node, left);
            range.collapse(true);
            const sel = window.getSelection()!;
            sel.removeAllRanges();
            sel.addRange(range);
            return;
          }
          left -= text.length;
        } else if (node instanceof HTMLElement && node.dataset.src !== undefined) {
          left -= node.dataset.src.length;
        }
      }
    }, at);
    await tool(page, "ルビ").click();
    await expect(page.locator(".dialog-message")).toHaveText("「届」の読み");
    await page.locator("#dialogInput").fill("とど");
    await page.locator('.dialog [data-answer="yes"]').click();
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
    expect(await readFakeFile(page, EPISODE)).toBe("｜姉《あね》から《《手紙》》が｜届《とど》いた。\n// 付箋：ここは後で直す\n");
    await expect(page.locator("#msSeeing .chunk-ruby")).toHaveCount(2);
  });
});

// 見たままの段3（引継ぎ書 213章）：作者の手で試せるよう、動作確認ページ（「すべての機能」のいちばん下の「試し」）で入れる・切る
test("動作確認ページの［入れる］で、原稿エディターが見たままで開く。［切る］でいままでの欄に戻る", async ({ page }) => {
  await openWithWorks(page, "#/check", WORKS);
  await expect(page.locator("#seeingResult")).toHaveText("切ってあります（いままでの欄で開きます）");
  await page.locator("#seeingToggle").click();
  await expect(page.locator("#seeingToggle")).toHaveText("切る");
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msSeeing .chunk-ruby")).toHaveCount(1);
  await page.evaluate(() => (location.hash = "#/check"));
  await page.locator("#seeingToggle").click();
  await expect(page.locator("#seeingResult")).toHaveText("切ってあります（いままでの欄で開きます）");
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
});
