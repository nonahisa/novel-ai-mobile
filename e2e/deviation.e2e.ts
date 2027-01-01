import { expect, test, type Page } from "@playwright/test";
import { openCheckEntry, openWithWorks, pressOnNote, readFakeFile } from "./support/fakeWorks";

/**
 * **プロット逸脱**（引継ぎ書 304章。2026-12-11 作者の答え「今の形と同じ」）：話の長押し・［…］・［校正・メモ］の頭 → 見積もりの4行 →
 * 有料の確認（プロットも送ることを出す）→ ［校正・メモ］に「プロットでは」「この話では」を並べる。直す字が無いので［採る］は出ない。
 * Anthropic は偽物（どこにも送らない）。鍵は作り物。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第1話 菓子屋.txt`;
const BODY = "　霧が出た。\n　姉は町で菓子屋を開いた。\n";
const PLOT = "# 灯台守\n\n## あらすじ\n\n姉が灯台を継ぎ、霧の夜に弟の船を助ける。\n";
const WORKS: Record<string, string> = { [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }), [PATH]: BODY, [`${ROOT}/設定/plot.md`]: PLOT };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const found = { lineStart: 2, lineEnd: 2, excerpt: "姉は町で菓子屋を開いた", type: "逸脱", reason: "灯台を継ぐ筋と離れています", plotReference: "姉が灯台を継ぎ", severity: "medium", confidence: "high" };

/** 鍵を入れ、この話を最後に開いた話にして、［校正・メモ］の頭から見積もりを開く */
async function openEstimate(page: Page, works: Record<string, string>, text: string): Promise<{ bodies: string[] }> {
  const bodies: string[] = [];
  await page.route("https://api.anthropic.com/v1/models**", (route) => route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }] }) }));
  await page.route("https://api.anthropic.com/v1/messages", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
    bodies.push(route.request().postData() ?? "");
    return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text }], stop_reason: "end_turn" }) });
  });
  await openWithWorks(page, "#/ai", works);
  await page.locator('[data-ai-set="claude"]').click();
  await page.locator("#dialogInput").fill("sk-ant-tukurimono-deviation");
  await page.locator('[data-answer="yes"]').click();
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-a"]').click();
  await expect(page.locator("#aiDefault")).toContainText("claude-a");
  await page.evaluate(([root, path]) => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root, path })), [ROOT, PATH]);
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await (await openCheckEntry(page, "deviation")).click();
  await expect(page).toHaveURL(/#\/deviation\//);
  return { bodies };
}

test("見積もりの4行 → 確認でプロットも送ると出る → 2つを並べて見せる。［採る］は無く、本文は替わらない", async ({ page }) => {
  const { bodies } = await openEstimate(page, WORKS, JSON.stringify({ deviations: [found] }));
  await expect(page.locator(".appbar-title")).toContainText("プロット逸脱");
  await expect(page.locator(".estimate dt")).toHaveText(["話", "字数", "AI", "料金"]);
  await page.locator("#typoRun").click();
  await expect(page.locator(".paid-lines")).toContainText("プロット 約");
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator("#typoProgress")).toHaveText("指摘 1件");
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toContain("弟の船を助ける");

  await page.locator('#typoAfter [data-tab="proposals"]').click();
  const item = page.locator('.proposal[data-kind="deviation"]');
  await expect(item.locator("dt")).toHaveText(["プロットでは", "この話では"]);
  await expect(item.locator("dd")).toHaveText(["姉が灯台を継ぎ", "姉は町で菓子屋を開いた"]);
  await expect(item.locator(".proposal-why")).toHaveText("2行・逸脱：灯台を継ぐ筋と離れています");
  await expect(item.locator("[data-accept]")).toHaveCount(0);
  expect(await readFakeFile(page, PATH)).toBe(BODY);
  await pressOnNote(page, item, "[data-dismiss]");
  await expect(item).toHaveCount(0);
});

test("電話の幅：全画面で、本文のその文が光り、下に2つが並ぶ。［開く］でその話へ", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openEstimate(page, WORKS, JSON.stringify({ deviations: [found] }));
  await page.locator("#typoRun").click();
  await page.locator('[data-answer="yes"]').click();
  await page.locator('#typoAfter [data-tab="proposals"]').click();
  await page.locator('.proposal[data-kind="deviation"]').click();
  const focus = page.locator(".note-focus");
  await expect(focus.locator(".note-focus-mark")).toHaveText("姉は町で菓子屋を開いた");
  await expect(focus.locator(".proposal-compare dt")).toHaveText(["プロットでは", "この話では"]);
  await focus.locator(".note-focus-item [data-note-open]").click();
  await expect(page).toHaveURL(/#\/episode\//);
});

test("プロットが無ければ走らせず、訳を出す。AI は呼ばない", async ({ page }) => {
  const { [`${ROOT}/設定/plot.md`]: _plot, ...without } = WORKS;
  const { bodies } = await openEstimate(page, without, "{}");
  await expect(page.locator("#typoProblem")).toContainText("照合するプロットがありません");
  await expect(page.locator("#typoRun")).toHaveCount(0);
  expect(bodies).toEqual([]);
});

test("0件のときは「指摘はありませんでした」", async ({ page }) => {
  await openEstimate(page, WORKS, JSON.stringify({ deviations: [] }));
  await page.locator("#typoRun").click();
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator("#typoProgress")).toHaveText("指摘はありませんでした");
});

test("答えが読めないときは、0件とは違う文を出す", async ({ page }) => {
  await openEstimate(page, WORKS, "お答えできません");
  await page.locator("#typoRun").click();
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator("#typoProgress")).toHaveText("AI に見てもらえませんでした：AI の回答を読み込めませんでした");
});
