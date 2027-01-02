import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **ユーザー辞書**（D0357。見本＝`docs/試作/辞書連携の案2/見本.png` の B-1〜B-5）。キーボードの［形］から開き、ファイルの語を足すと、
 * 変換の候補の先頭に出る。エンジンの無いブラウザーなので、候補はユーザー辞書とかなだけ。語は作り物
 */
const FILE = "RittokuIME_辞書_20270101.txt";
const LINES = ["かざみ\t風見\t人名\t", "とうだいもり\t灯台守\t名詞\t", "きりのみなと\t霧の港\t地名\t", "おせわ\tいつもお世話になっております\t短縮よみ\t"];

async function openEpisode(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("novelai.debug.ownKeyboard", "on"));
  await openWithWorks(page, "#/works", FAKE_WORKS);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toHaveAttribute("data-keyboard", "own");
}
async function openDictionary(page: Page): Promise<void> {
  await page.locator('.own-kb [data-act="settings"]').first().click();
  await page.locator(".dialog-list button", { hasText: /^ユーザー辞書$/ }).click();
  await expect(page.locator(".appbar-title")).toHaveText("ユーザー辞書");
}
async function choose(page: Page, text: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.locator("[data-ud=add]").click();
  await (await chooser).setFiles({ name: FILE, mimeType: "text/plain", buffer: Buffer.from(text) });
}
const dialog = (page: Page) => page.locator(".dialog");
const press = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true }).click();
const rows = (page: Page) => page.locator(".ud-list li");

test("［形］→［ユーザー辞書］→ ファイルから追加 → 候補の先頭に出る → 1語ずつ・すべて削除", async ({ page }) => {
  await openEpisode(page);
  const episode = page.url();
  await openDictionary(page);
  await expect(page.locator(".ud-page")).toContainText("登録した語は、この端末にだけ保存します。");
  await expect(rows(page)).toHaveCount(0);

  // ［やめる］では足さない
  await choose(page, LINES.join("\r\n"));
  await expect(dialog(page)).toContainText("4語を追加しますか");
  await expect(dialog(page)).toContainText(FILE);
  await expect(dialog(page)).not.toContainText("登録済み");
  await press(page, "やめる");
  await expect(rows(page)).toHaveCount(0);
  await choose(page, LINES.slice(0, 2).join("\r\n"));
  await press(page, "追加する");
  await expect(rows(page)).toHaveCount(2);

  // もう一度選ぶと、足りない物だけを足す
  await choose(page, [...LINES, "印の無い行"].join("\r\n"));
  await expect(dialog(page)).toContainText("2語を追加しますか");
  await expect(dialog(page)).toContainText("登録済みの 2語は、そのまま残します。読み込めない行が 1行あり、追加しません。");
  await press(page, "追加する");
  await expect(page.locator("#udCount")).toHaveText("4語");
  await choose(page, LINES.join("\n"));
  await expect(dialog(page)).toContainText("追加できる語がありません。登録済みの 4語は、そのまま残します。");
  await press(page, "閉じる");

  // 開き直しても在る。探せる
  await page.reload();
  await expect(rows(page)).toHaveCount(4);
  await page.locator("#udFind").fill("みなと");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("霧の港");
  await page.locator("#udFind").fill("");

  // 話へ戻って打つと、候補の先頭に出る
  await page.goto(episode);
  await openDictionary(page);
  await page.locator(".appbar-back").click();
  expect(page.url()).toBe(episode);
  await page.locator('.own-kb [data-act="settings"]').first().click();
  await page.locator('[data-choice="gojuu"]').click();
  for (const kana of ["か", "さ"]) await page.locator(`.own-kb [data-kana="${kana}"]`).first().click();
  await page.locator('.own-kb [data-act="cycle"]').first().click();
  await page.locator('.own-kb [data-kana="み"]').first().click();
  await expect(page.locator(".own-kb .kb-cand").first()).toHaveText("風見");
  await page.locator(".own-kb .kb-cand").first().click();
  await expect(page.locator("#msEditor")).toContainText("風見");

  await openDictionary(page);
  await page.getByRole("button", { name: "「灯台守」を削除" }).click();
  await press(page, "やめる");
  await expect(rows(page)).toHaveCount(4);
  await page.getByRole("button", { name: "「灯台守」を削除" }).click();
  await press(page, "削除する");
  await expect(rows(page)).toHaveCount(3);
  await page.locator("[data-ud=clear]").click();
  await expect(dialog(page)).toContainText("ユーザー辞書の 3語を、すべて削除しますか？");
  await press(page, "削除する");
  await expect(page.locator(".ud-page")).toContainText("パソコンの Rittoku IME の［辞書］で書き出した");
  await page.reload();
  await expect(page.locator("[data-ud=add]")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test("語が多いときは続きを足しながら出す。下の方の1語を消しても、見ている所が動かない", async ({ page }) => {
  await openEpisode(page);
  await openDictionary(page);
  await choose(page, Array.from({ length: 3000 }, (_, i) => `よみ${i}\t単語${i}\t名詞`).join("\n"));
  await expect(dialog(page)).toContainText("3000語を追加しますか");
  await press(page, "追加する");
  await expect(page.locator("#udCount")).toHaveText("3000語");
  expect(await rows(page).count()).toBeLessThan(1000);
  const far = page.getByRole("button", { name: "「単語450」を削除", exact: true });
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(far).toBeAttached({ timeout: 200 });
  }).toPass();
  await far.scrollIntoViewIfNeeded();
  const before = (await far.boundingBox())!.y;
  await far.click();
  await press(page, "削除する");
  await expect(page.locator("#udCount")).toHaveText("2999語");
  const next = (await page.getByRole("button", { name: "「単語451」を削除", exact: true }).boundingBox())!.y;
  expect(Math.abs(next - before)).toBeLessThan(4);
  const width = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(width).toBe(0);
});

test("語の入っていないファイルと、字でないファイルでは何も足さない", async ({ page }) => {
  await openEpisode(page);
  await openDictionary(page);
  for (const text of ["灯台の本文。\n次の行。", "\u0000\u0001\u0002"]) {
    await choose(page, text);
    await expect(dialog(page)).toContainText("このファイルには、追加できる語がありません。");
    await press(page, "閉じる");
    await expect(dialog(page)).toHaveCount(0);
  }
  await expect(rows(page)).toHaveCount(0);
});
