import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **学習した文字変換の同期の窓**（T0057。作者が選んだ見本＝`docs/試作/辞書連携の案/見本.png`）。エンジンは作り物で、`sync` が
 * 「書き出せるエンジンか」。ブラウザーには GitHub の置き場が無いので、ここで出る状態は「GitHub と同期していません」だけ
 */
async function open(page: Page, sync: boolean, choice?: "on" | "off"): Promise<void> {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(
    ({ sync, choice }) => {
      localStorage.setItem("novelai.debug.ownKeyboard", "on");
      if (choice && !localStorage.getItem("novelai.learningSync")) localStorage.setItem("novelai.learningSync", choice);
      Object.assign(window, {
        Capacitor: {
          PluginHeaders: [{ name: "Rittoku", methods: ["available", "call", "modelSizes", "fetchModel"].map((name) => ({ name, rtype: "promise" })) }],
          nativePromise: async (_plugin: string, method: string, options: { line?: string }) => {
            if (method === "modelSizes") return { sizes: await (window as unknown as { modelBytes: () => Promise<number[]> }).modelBytes() };
            if (method === "available") return { available: true };
            const op = (JSON.parse(options.line!) as { op: string }).op;
            return { answer: JSON.stringify(op === "learning" ? (sync ? { sync: true } : { error: "知らない op：learning" }) : { ok: true }) };
          },
        },
      });
    },
    { sync, choice }
  );
  const { RITTOKU_MODELS } = await import("../src/platform/rittokuModels");
  await page.exposeFunction("modelBytes", () => RITTOKU_MODELS.map((file) => file.bytes));
  await openWithWorks(page, "#/works", FAKE_WORKS);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toHaveAttribute("data-keyboard", "own");
}
const shape = async (page: Page) => {
  await page.locator('.own-kb [data-act="settings"]').first().click();
  await expect(page.locator(".dialog-choices")).toBeVisible();
  // 変換の用意が済むと、ライブ変換の行が出る
  await expect(page.locator(".dialog-list")).toContainText("ライブ変換の停止");
};
const row = (page: Page) => page.locator(".dialog-list button", { hasText: "学習した文字変換の同期" });
const press = (page: Page, name: string) => page.locator(".learning-dialog").getByRole("button", { name, exact: true }).click();

test("書き出せないエンジンでは、［形］に行を出さない", async ({ page }) => {
  await open(page, false);
  await shape(page);
  await expect(row(page)).toHaveCount(0);
});

test("切 → 説明を読んで［同期する］→ 入 → ［同期の停止］で切。GitHub と同期していない作品では、はじめの窓を出さない", async ({ page }) => {
  await open(page, true);
  await shape(page);
  await expect(row(page)).toHaveText("学習した文字変換の同期（切）");
  await row(page).click();
  const dialog = page.locator(".learning-dialog");
  await expect(dialog).toContainText("学習した文字変換を、パソコンとスマホで同期しますか");
  await press(page, "記録される内容と注意事項");
  await expect(dialog).toContainText("GitHub に記録されないもの");
  // 低い画面でも、［戻る］は見えたまま
  await page.setViewportSize({ width: 640, height: 320 });
  await expect(dialog.getByRole("button", { name: "戻る", exact: true })).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 360, height: 740 });
  await press(page, "戻る");
  await press(page, "あとで");
  await shape(page);
  await expect(row(page)).toHaveText("学習した文字変換の同期（切）");
  await row(page).click();
  await press(page, "同期する");
  await expect(dialog).toHaveCount(0);
  await shape(page);
  await expect(row(page)).toHaveText("学習した文字変換の同期（入）");
  await row(page).click();
  await expect(dialog.locator(".learning-state")).toHaveText("「灯台守の手紙_確認用」：同期していませんこの作品は GitHub と同期していません。学習した文字変換は、この端末だけで使用します。");
  await press(page, "同期の停止");
  await shape(page);
  await expect(row(page)).toHaveText("学習した文字変換の同期（切）");
});

test("記録の削除の窓：低い画面でもボタンが見え、［削除する］だけが消す側。背景を押したら残す", async ({ page }) => {
  await open(page, true);
  await page.setViewportSize({ width: 640, height: 320 });
  // ブラウザーには GitHub の記録が無く、ここまで押して来られないので、窓の部品だけを直に読み込んで開く
  const { default: ts } = await import("typescript");
  const code = ts.transpileModule(readFileSync("src/app/learningDialog.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  await page.route("**/learning-dialog-test.js", (route) => route.fulfill({ contentType: "text/javascript", body: `${code}\nwindow.askRemoval = askLearningRemoval;` }));
  await page.addScriptTag({ type: "module", url: "/learning-dialog-test.js" });
  const ask = (reason: string) =>
    page.evaluate((reason) => {
      const run = (window as unknown as { askRemoval: (title: string, reason: string) => Promise<boolean> }).askRemoval;
      void run("灯台守の手紙", reason).then((answer) => (document.body.dataset.removal = String(answer)));
    }, reason);
  const dialog = page.locator(".learning-dialog");
  for (const reason of ["asked", "stopped", "shared", "public"]) {
    await ask(reason);
    await expect(dialog).toContainText("「灯台守の手紙」");
    await expect(dialog.getByRole("button", { name: "削除する", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: reason === "asked" ? "やめる" : "残す", exact: true })).toBeFocused();
    await press(page, "削除する");
    await expect(page.locator("body")).toHaveAttribute("data-removal", "true");
    await ask(reason);
    await expect(dialog).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(page.locator("body")).toHaveAttribute("data-removal", "false");
  }
});
