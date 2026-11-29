import { expect, test } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/**
 * **ローカルLLM の登録**（［ほか］→ AI。`src/platform/localAi.ts`。引継ぎ書 217章。2026-11-29 作者の答え「https にする」「見出しはローカルLLM」）。
 * パソコンは偽物（`page.route`）。宛先は Tailscale の https の住所だけ。確かめはモデルの一覧を訊くだけで、本文は送らない
 */
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

test("［パソコンの登録］：Tailscale の住所でなければ断る。つながればモデルの数を見せて登録し、［接続の確認］［登録の解除］ができる", async ({ page }) => {
  const asked: string[] = [];
  let up = true;
  await page.route("https://mypc.tail1234.ts.net/**", (route) => {
    asked.push(`${route.request().method()} ${route.request().url()}`);
    if (!up) return route.abort("internetdisconnected");
    return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ models: [{ name: "gemma3" }, { name: "qwen3" }, { name: "llama3" }] }) });
  });
  await openWithWorks(page, "#/ai");
  const section = page.locator(".menu-section", { has: page.locator("h2", { hasText: "ローカルLLM" }) });
  await expect(section.locator("h2")).toHaveText("ローカルLLM");
  await section.locator("[data-local-add]").click();
  await expect(page.locator(".dialog-message")).toHaveText("パソコンの住所");
  await expect(page.locator("#dialogInput")).toHaveAttribute("placeholder", "https://mypc.tail1234.ts.net");
  // http・ほかの住所は断る
  await page.locator("#dialogInput").fill("http://mypc.tail1234.ts.net");
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator(".dialog-note")).toHaveText("Tailscale の住所（https://〜.ts.net）だけ登録できます");
  await page.locator("#dialogInput").fill("https://mypc.tail1234.ts.net");
  await page.locator('[data-answer="yes"]').click();
  await page.locator(".dialog-choices button", { hasText: "Ollama" }).click();
  await expect(page.locator(".dialog-message")).toContainText("つながりました（モデル 3個）");
  await page.locator('[data-answer="yes"]').click();
  const row = section.locator('.ai-row[data-local="https://mypc.tail1234.ts.net"]');
  await expect(row.locator(".name")).toHaveText("Ollama（mypc.tail1234.ts.net）");
  expect(asked).toEqual(["GET https://mypc.tail1234.ts.net/api/tags"]);

  // つながらなくなったら、確かめでそう出す
  up = false;
  await row.locator("[data-local-check]").click();
  await expect(row.locator(".ai-result")).toHaveText("つながりませんでした。パソコンと Tailscale がついているか、住所を確かめてください");

  await row.locator("[data-local-remove]").click();
  await expect(page.locator(".dialog-message")).toContainText("Ollama（mypc.tail1234.ts.net） の登録を解除します");
  await page.locator('[data-answer="yes"]').click();
  await expect(section.locator(".ai-row")).toHaveCount(0);
});

test("つながらない住所は登録しない", async ({ page }) => {
  await page.route("https://nobody.tail1234.ts.net/**", (route) => route.abort("internetdisconnected"));
  await openWithWorks(page, "#/ai");
  await page.locator("[data-local-add]").click();
  await page.locator("#dialogInput").fill("https://nobody.tail1234.ts.net");
  await page.locator('[data-answer="yes"]').click();
  await page.locator(".dialog-choices button", { hasText: "LM Studio" }).click();
  await expect(page.locator("#toast")).toHaveText("つながりませんでした。パソコンと Tailscale がついているか、住所を確かめてください");
  await expect(page.locator("#aiLocal .ai-row")).toHaveCount(0);
});
