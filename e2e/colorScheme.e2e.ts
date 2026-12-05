import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **明るさ**（設定 → 表示 → 明るさ。2026-12-06 作者の答え「アプリの中にも切り替え（端末に合わせる／明るい／暗い）」）。
 * 端末の明るさ（試しのブラウザの colorScheme）とは別に、アプリの中で明るい・暗いを決められる。
 * 用語の色（あとから足す `<style>`）も同じ明るさにそろう。作品は作り物（`_確認用`）だけ
 */
const ink = (page: Page) => page.evaluate(() => getComputedStyle(document.body).color);
const bg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const luminance = (rgb: string) => {
  const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? ["0", "0", "0"]).map(Number);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

test("［暗い］［明るい］で端末の明るさに関わらず替わり、開き直しても覚えている。［端末の設定］で端末に戻る", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openWithWorks(page, "#/display", FAKE_WORKS);
  await expect(page.locator('#schemeSlot [data-scheme-choice="system"]')).toHaveAttribute("aria-pressed", "true");
  expect(luminance(await bg(page))).toBeGreaterThan(128);

  await page.locator('#schemeSlot [data-scheme-choice="dark"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "dark");
  await expect.poll(async () => luminance(await bg(page))).toBeLessThan(80);
  expect(luminance(await ink(page))).toBeGreaterThan(160);
  // 端末の部品の色（入力欄など）もそろえる
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("dark");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "dark");
  await expect.poll(async () => luminance(await bg(page))).toBeLessThan(80);

  // 端末が暗くても［明るい］なら明るい
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => (location.hash = "#/display"));
  await page.locator('#schemeSlot [data-scheme-choice="light"]').click();
  await expect.poll(async () => luminance(await bg(page))).toBeGreaterThan(128);

  // 端末の設定に戻すと、端末（いまは暗い）に合わせる
  await page.locator('#schemeSlot [data-scheme-choice="system"]').click();
  await expect(page.locator("html")).not.toHaveAttribute("data-scheme", /./);
  await expect.poll(async () => luminance(await bg(page))).toBeLessThan(80);
  expect(await page.evaluate(() => localStorage.getItem("novelai.colorScheme"))).toBeNull();
});

test("用語の色（あとから足す色）も、選んだ明るさの色になる", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openWithWorks(page, "#/display", FAKE_WORKS);
  await page.locator('#schemeSlot [data-scheme-choice="dark"]').click();
  // あとから足した <style> の暗い色の規則も効く
  const color = await page.evaluate(async () => {
    const style = document.createElement("style");
    style.textContent = ":root { --probe: rgb(255, 255, 255); } @media (prefers-color-scheme: dark) { :root { --probe: rgb(0, 0, 0); } }";
    document.head.appendChild(style);
    await new Promise((resolve) => setTimeout(resolve, 50));
    return getComputedStyle(document.documentElement).getPropertyValue("--probe").trim();
  });
  expect(color).toBe("rgb(0, 0, 0)");
});
