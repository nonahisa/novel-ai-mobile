import { expect, test } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/**
 * **［作品］タブの一覧を覚える**（2026-12-04 作者「［作品］に戻るたびに10秒ほど待つ」。引継ぎ書 250章。`workListCache.ts`）。
 * 二度目からは書いた作品だけを読み直す。書いた作品の字数は、戻ったときに新しくなっている（古い覚えを出さない）。作品は作り物だけ
 */

test("話を書いて［作品］へ戻ると、書いた作品の字数は新しく、書いていない作品はそのまま並ぶ", async ({ page }) => {
  await openWithWorks(page, "#/works");
  const lighthouse = page.locator(".work-card", { hasText: "灯台守の手紙_確認用" });
  const rain = page.locator(".work-card", { hasText: "雨の駅" });
  await expect(lighthouse.locator(".work-meta span").first()).toHaveText("4話");
  await expect(lighthouse.locator(".work-meta span").nth(1)).toHaveText("22字");
  await expect(rain.locator(".work-meta span").nth(1)).toHaveText("5字");
  await lighthouse.click();
  await page.locator(".ep-list .ep", { hasText: "霧笛" }).click();
  const editor = page.locator("#msEditor");
  await expect(editor).toHaveValue("霧が出た。");
  await editor.press("End");
  await editor.pressSequentially("あいう");
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
  await page.evaluate(() => (location.hash = "#/works"));
  await expect(lighthouse.locator(".work-meta span").nth(1)).toHaveText("25字");
  await expect(rain.locator(".work-meta span").nth(1)).toHaveText("5字");
});

// 2026-12-04 作者「更新したものを上に並べてください」（母艦経由。引継ぎ書 254章）
test("話を書いて［作品］へ戻ると、書いた作品がいちばん上に来る（覚えた一覧のままでも並びは新しくなる）", async ({ page }) => {
  await openWithWorks(page, "#/works");
  const titles = page.locator(".work-card .work-title");
  // 置いた順（灯台守が先・雨の駅が後）で、あとに置いた雨の駅が上
  await expect(titles.first()).toContainText("雨の駅");
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep", { hasText: "霧笛" }).click();
  const editor = page.locator("#msEditor");
  await expect(editor).toHaveValue("霧が出た。");
  await editor.press("End");
  await editor.pressSequentially("あ");
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
  await page.evaluate(() => (location.hash = "#/works"));
  await expect(titles.first()).toHaveText("灯台守の手紙_確認用");
});

test("［作品］タブの時間を記録に書く（作品の数・読み直した数。作品の中身は書かない）", async ({ page }) => {
  await openWithWorks(page, "#/works");
  await expect(page.locator(".work-card").first()).toBeVisible();
  await page.evaluate(() => (location.hash = "#/write"));
  await page.evaluate(() => (location.hash = "#/works"));
  await expect(page.locator(".work-card").first()).toBeVisible();
  const log = async () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("Disc", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const rows = await new Promise<{ path: string; content?: string }[]>((resolve, reject) => {
        const all = db.transaction(["FileStorage"], "readonly").objectStore("FileStorage").getAll();
        all.onsuccess = () => resolve(all.result as { path: string; content?: string }[]);
        all.onerror = () => reject(all.error);
      });
      db.close();
      return rows
        .filter((row) => row.path.startsWith("/DATA/trial-log/works-log-") && row.content)
        .map((row) => row.content!)
        .join("\n");
    });
  await expect.poll(log, { timeout: 8000 }).toMatch(/作品一覧：描くまで \d+ms（作品 3・読み直し 1・覚えていた 2・話 \d+）/);
  const text = await log();
  expect(text).toMatch(/作品一覧：描くまで \d+ms（作品 3・読み直し 3・覚えていた 0/);
  expect(text).toContain("作品一覧：札まで");
  expect(text).not.toContain("霧が出た");
});

// 2027-01-01 作者「タブ切り替えで一覧が出るまで3秒ぐらい」：覚えた一覧をすぐ出し、確かめて同じなら描き直さない
// （一覧が出たその場で離れて、戻る。札を付け終わる前に離れると覚えておらず、戻ったあとで行が下がった。384 の CI で見つかった）
test("［作品］へ戻ると覚えた一覧がすぐ出て、確かめたあとも描き直さない（押す所が動かない）", async ({ page }) => {
  await openWithWorks(page, "#/write");
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const watch = new MutationObserver(() => {
          if (document.querySelectorAll(".work-card").length !== 3) return;
          watch.disconnect();
          location.hash = "#/write";
          done();
        });
        watch.observe(document.querySelector("#screen")!, { childList: true, subtree: true });
        location.hash = "#/works";
      })
  );
  await expect(page.locator(".work-card")).toHaveCount(0);
  await page.waitForTimeout(500); // 離れたあとも、付けかけの札を調べ終えて覚える
  await page.evaluate(() => {
    const seen = { drawn: 0, tops: [] as number[] };
    (globalThis as unknown as { __drawn: typeof seen }).__drawn = seen;
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node instanceof Element && node.matches(".work-list")) seen.drawn++;
      const last = [...document.querySelectorAll(".work-card")].at(-1);
      if (last) seen.tops.push(Math.round(last.getBoundingClientRect().top));
    }).observe(document.querySelector("#screen")!, { childList: true, subtree: true });
    location.hash = "#/works";
  });
  await expect(page.locator(".work-card")).toHaveCount(3);
  await page.waitForTimeout(1_000);
  const seen = await page.evaluate(() => (globalThis as unknown as { __drawn: { drawn: number; tops: number[] } }).__drawn);
  expect(seen.drawn).toBe(1);
  expect(new Set(seen.tops).size).toBe(1);
});
