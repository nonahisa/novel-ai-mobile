import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openCheckEntry, openWithWorks } from "./support/fakeWorks";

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
  await expect(page.locator(".dialog-message")).toHaveText("パソコンのアドレス");
  await expect(page.locator("#dialogInput")).toHaveAttribute("placeholder", "https://mypc.tail1234.ts.net");
  // http・ほかの住所は断る
  await page.locator("#dialogInput").fill("http://mypc.tail1234.ts.net");
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator(".dialog-note")).toHaveText("Tailscale のアドレス（https://〜.ts.net）だけ登録できます");
  await page.locator("#dialogInput").fill("https://mypc.tail1234.ts.net");
  await page.locator('[data-answer="yes"]').click();
  await page.locator(".dialog-choices button", { hasText: "Ollama" }).click();
  await expect(page.locator(".dialog-message")).toContainText("接続しました（モデル 3個）");
  await page.locator('[data-answer="yes"]').click();
  const row = section.locator('.ai-row[data-local="https://mypc.tail1234.ts.net"]');
  await expect(row.locator(".name")).toHaveText("Ollama（mypc.tail1234.ts.net）");
  expect(asked).toEqual(["GET https://mypc.tail1234.ts.net/api/tags"]);

  // つながらなくなったら、確かめでそう出す
  up = false;
  await row.locator("[data-local-check]").click();
  await expect(row.locator(".ai-result")).toHaveText("接続できませんでした。パソコンと Tailscale が起動しているか、アドレスが正しいかを確認してください");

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
  await expect(page.locator("#toast")).toHaveText("接続できませんでした。パソコンと Tailscale が起動しているか、アドレスが正しいかを確認してください");
  await expect(page.locator("#aiLocal .ai-row")).toHaveCount(0);
});

// ローカルLLM で走らせる（引継ぎ書 221章）：登録したパソコンの Ollama を既定の AI にして誤字脱字。料金の窓は出さない。宛先を見積もりに出す
test("登録したパソコンの Ollama で誤字脱字：num_ctx を明示して送り、指摘が［提案］に並ぶ。料金の窓は出ず、見積もりに宛先が出る", async ({ page }) => {
  const FIRST = "灯台守_確認用/本文/第1話 手紙.txt";
  const chats: Array<Record<string, unknown>> = [];
  await page.route("https://mypc.tail1234.ts.net/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
    if (path === "/api/tags") return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ models: [{ name: "gemma3", capabilities: ["completion"] }] }) });
    if (path === "/api/show") return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ model_info: { "gemma3.context_length": 32768 }, capabilities: ["completion"] }) });
    if (path === "/api/chat") {
      chats.push(route.request().postDataJSON() as Record<string, unknown>);
      const issues = [{ line: 1, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high" }];
      return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ message: { content: JSON.stringify({ issues }) }, done: true, done_reason: "stop" }) });
    }
    return route.fulfill({ status: 404, headers: CORS, body: "" });
  });
  await openWithWorks(page, "#/ai", { ...FAKE_WORKS, [FIRST]: "姉から手紙がが届いた。\n" });
  await page.locator("[data-local-add]").click();
  await page.locator("#dialogInput").fill("https://mypc.tail1234.ts.net");
  await page.locator('[data-answer="yes"]').click();
  await page.locator(".dialog-choices button", { hasText: "Ollama" }).click();
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator('.ai-row[data-local="https://mypc.tail1234.ts.net"]')).toBeVisible();
  // 既定の AI をローカルLLM の Ollama に
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="ollama"]').click();
  await page.locator('[data-choice="gemma3"]').click();
  await expect(page.locator("#aiDefault")).toContainText("Ollama・gemma3");

  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
  await page.locator(".appbar-back").click();
  await expect(page.locator("#msEditor")).toHaveCount(0);
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await (await openCheckEntry(page, "typo")).click();
  await expect(page.locator(".estimate")).toContainText("Ollama（mypc.tail1234.ts.net）・gemma3");
  await page.locator("#typoRun").click();
  // 手元の AI なので料金の確かめの窓は出ない
  await expect(page.locator("#typoProgress")).toHaveText("指摘 1件");
  await expect(page.locator(".paid-lines")).toHaveCount(0);
  expect(chats).toHaveLength(1);
  expect(chats[0]).toMatchObject({ model: "gemma3", stream: false, think: false });
  expect((chats[0]!.options as { num_ctx?: number }).num_ctx).toBeGreaterThanOrEqual(4096);
  expect(JSON.stringify(chats[0])).toContain("1: 姉から手紙がが届いた。");
  await page.locator('[data-tab="proposals"]').last().click();
  await expect(page.locator(".proposal mark")).toHaveText("がが");
});

// 2026-11-30 作者の答え「種類ごとに1台」：同じ種類の2台目を登録すると、前の1台と入れ替わる（窓で知らせる）
test("同じ種類の2台目を登録すると、前の1台と入れ替わると知らせ、行は1つになる", async ({ page }) => {
  for (const host of ["old.tail1234.ts.net", "new.tail1234.ts.net"]) {
    await page.route(`https://${host}/**`, (route) =>
      route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ models: [{ name: "gemma3" }] }) })
    );
  }
  await openWithWorks(page, "#/ai");
  for (const host of ["old.tail1234.ts.net", "new.tail1234.ts.net"]) {
    await page.locator("[data-local-add]").click();
    await page.locator("#dialogInput").fill(`https://${host}`);
    await page.locator('[data-answer="yes"]').click();
    await page.locator(".dialog-choices button", { hasText: "Ollama" }).click();
    if (host.startsWith("new")) await expect(page.locator(".dialog-message")).toContainText("登録してある Ollama（old.tail1234.ts.net） と入れ替わります");
    await page.locator('[data-answer="yes"]').click();
  }
  await expect(page.locator("#aiLocal .ai-row")).toHaveCount(1);
  await expect(page.locator("#aiLocal .ai-row .name")).toHaveText("Ollama（new.tail1234.ts.net）");
});
