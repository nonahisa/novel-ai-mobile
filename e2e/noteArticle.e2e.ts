import { expect, test } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/** note の記事は、いつも横書きで開く（D0322）。小説の話の向きの覚えは変えない */
test("note の記事は横書きで開き、向きのボタンを出さない。小説の話は、選んだ向きのまま", async ({ page }) => {
  await openWithWorks(page, "#/works", {
    "記事_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "灯台だより_確認用", noteArticles: true }),
    "記事_確認用/本文/2027-01-01.md": "## 見出し\n\n本文です。\n",
    "小説_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "霧の港_確認用" }),
    "小説_確認用/本文/第1話.md": "霧が出た。\n",
  });
  const open = (work: string, name: string) => page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent(work)}/${encodeURIComponent(name)}`);
  await open("記事_確認用", "本文/2027-01-01.md");
  await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
  await expect(page.locator("#orientToggle")).toBeHidden();
  await open("小説_確認用", "本文/第1話.md");
  await expect(page.locator("#msEditor")).toHaveClass(/vertical/);
  await expect(page.locator("#orientToggle")).toBeVisible();
});
