import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openCheckEntry, openWithWorks, pressOnNote, readFakeFile } from "./support/fakeWorks";

/**
 * **異字同訓**（本体 v1.10.0。設計書6.9.4。2026-12-06 作者の答え「両方とも作る」）：［提案］の頭 → 異字同訓 → 見積もり →
 * 有料の確認 → 出典つきの指摘が［提案］に並び、採ると本文のその字だけが直る。Anthropic は偽物（どこにも送らない）。
 * 鍵は作り物。作品は作り物（`_確認用`）だけ
 */
const FIRST = "灯台守_確認用/本文/第1話 手紙.txt";
const THIRD = "灯台守_確認用/本文/第3話 霧笛.txt";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

async function setUpClaude(page: Page, body: string, more: Record<string, string> = {}): Promise<void> {
  await page.route("https://api.anthropic.com/v1/models**", (route) =>
    route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }] }) })
  );
  await openWithWorks(page, "#/ai", { ...FAKE_WORKS, [FIRST]: body, ...more });
  await page.locator('[data-ai-set="claude"]').click();
  await page.locator("#dialogInput").fill("sk-ant-tukurimono-ijidokun");
  await page.locator('[data-answer="yes"]').click();
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-a"]').click();
  await expect(page.locator("#aiDefault")).toContainText("claude-a");
  // 最後に開いた話にする（［提案］の頭の入口はその話）
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
  await page.locator(".appbar-back").click();
  await expect(page.locator("#msEditor")).toHaveCount(0);
}

test.describe("異字同訓", () => {
  test("［提案］の頭から走らせ、該当の文だけを送り、出典つきの指摘を採ると本文のその字だけが直る", async ({ page }) => {
    const sent: string[] = [];
    await page.route("https://api.anthropic.com/v1/messages", (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
      sent.push(JSON.stringify(route.request().postDataJSON()));
      const answers = [{ id: 1, kanji: "量", quote: "体重を計る" }];
      return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ answers }) }], stop_reason: "end_turn" }) });
    });
    // 字が混ざっているかは作品全体で数える（本体 v1.13.0）：「量る」は別の話にだけある
    await setUpClaude(page, "　姉は体重を計る。\n　霧が出た。\n", { [THIRD]: "霧が出た。米を量る。" });

    await page.locator('#tabbar [data-tab="proposals"]').click();
    await (await openCheckEntry(page, "ijidokun")).click();
    await expect(page).toHaveURL(/#\/ijidokun\//);
    await expect(page.locator(".appbar-title")).toContainText("異字同訓");
    await expect(page.locator(".estimate")).toContainText("1 回");
    await page.locator("#typoRun").click();
    await page.locator('[data-answer="yes"]').click();
    await expect(page.locator("#typoProgress")).toHaveText("指摘 1件");
    // 送るのは該当する文だけ（本文全体は送らない）
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("体重を【計る】");
    expect(sent[0]).not.toContain("霧が出た");
    expect(sent[0]).not.toContain("米を");

    await page.locator('[data-tab="proposals"]').last().click();
    const item = page.locator('.proposal[data-kind="ijidokun"]');
    await expect(item.locator(".proposal-fix")).toContainText("計る → 量る");
    await expect(item.locator(".proposal-why")).toContainText("異字同訓");
    await expect(item.locator(".proposal-why")).toContainText("出典");
    // 出典の長い URL を折り返し、札が画面の幅に収まる（0.7.0 の初めは電話の幅で札が広がり、［採る］が押せなかった）
    const box = await item.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await pressOnNote(page, item, "[data-accept]");
    await expect(page.locator("#toast")).toHaveText("本文を直しました");
    expect(await readFakeFile(page, FIRST)).toBe("　姉は体重を量る。\n　霧が出た。\n");
  });

  test("確かめる語が無い話では、AI を呼ばずに訳を出す", async ({ page }) => {
    let calls = 0;
    await page.route("https://api.anthropic.com/v1/messages", (route) => {
      calls++;
      return route.fulfill({ headers: CORS, contentType: "application/json", body: "{}" });
    });
    await setUpClaude(page, "　霧が出た。\n");
    await page.locator('#tabbar [data-tab="proposals"]').click();
    await (await openCheckEntry(page, "ijidokun")).click();
    await expect(page.locator("#typoProblem")).toHaveText("使い分けを確認する語が本文にありません（AI は呼びません）");
    await expect(page.locator("#typoRun")).toHaveCount(0);
    expect(calls).toBe(0);
  });

  // 本体 v1.13.0（設計書6.9.4）：作品の中でいつも同じ字で書いている語は訊かない（A）。パソコンで［この字で通す］と決めた字も訊かない（B）
  test("作品の中で字が混ざっていない語は訊かず、訳を出す", async ({ page }) => {
    let calls = 0;
    await page.route("https://api.anthropic.com/v1/messages", (route) => {
      calls++;
      return route.fulfill({ headers: CORS, contentType: "application/json", body: "{}" });
    });
    await setUpClaude(page, "　姉は体重を計る。\n　霧が出た。\n");
    await page.locator('#tabbar [data-tab="proposals"]').click();
    await (await openCheckEntry(page, "ijidokun")).click();
    await expect(page.locator("#typoProblem")).toHaveText("確認の対象になる語は、どれも作品の中で同じ字に揃っているか、パソコンで「この字で通す」と決めた語です（AI は呼びません）");
    await expect(page.locator("#typoRun")).toHaveCount(0);
    expect(calls).toBe(0);
  });

  test("パソコンで［この字で通す］と決めた字は訊かない（控えは読むだけ）", async ({ page }) => {
    const sent: string[] = [];
    await page.route("https://api.anthropic.com/v1/messages", (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
      sent.push(JSON.stringify(route.request().postDataJSON()));
      return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ answers: [] }) }], stop_reason: "end_turn" }) });
    });
    const choices = JSON.stringify({ schemaVersion: 1, choices: [{ group: "hakaru", kanji: "計", reading: "はかる", decidedAt: "2026-12-07" }] });
    await setUpClaude(page, "　姉は体重を計る。\n　米を量る。\n", { "灯台守_確認用/設定/iji_dokun_choices.json": choices });
    await page.locator('#tabbar [data-tab="proposals"]').click();
    await (await openCheckEntry(page, "ijidokun")).click();
    await expect(page.locator(".estimate")).toContainText("1 回");
    await page.locator("#typoRun").click();
    await page.locator('[data-answer="yes"]').click();
    await expect(page.locator("#typoProgress")).toHaveText("指摘はありませんでした");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("米を【量る】");
    // 「体重を」は使い分けの目安の文にも入るので、訊いた文（【】つき）で見る
    expect(sent[0]).not.toContain("【計る】");
    expect(sent[0]).not.toContain("姉は");
    expect(await readFakeFile(page, "灯台守_確認用/設定/iji_dokun_choices.json")).toBe(choices);
  });
});
