import { expect, test, type Page } from "@playwright/test";
import { openWithWorks, pressOnNote, readFakeFile } from "./support/fakeWorks";

/**
 * **矛盾検知**（引継ぎ書 309章）：話の長押し → 見積もりの4行 → 有料の確認（設定資料と前の話も送ることを出す）→ 指摘1件ごとに確かめ →
 * ［校正・メモ］に「設定では」「本文では」を並べる。直す字が無いので［採る］は出ない。
 * Anthropic は偽物（どこにも送らない）。鍵は作り物。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第1話 ほくろ.txt`;
const BODY = "　霧が出た。\n　千晴の右目の下のほくろが動いた。\n";
const PERSON = { id: "char_001", name: "千晴", aliases: [], summary: "灯台守の姉", appearance: "左目の下にほくろがある", appearedChapters: [1], status: "登場済み", spoilerLevel: "public" };
const WORKS: Record<string, string> = {
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
  [PATH]: BODY,
  [`${ROOT}/設定/characters/char_001.json`]: JSON.stringify(PERSON),
};
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const issue = {
  line: 2,
  excerpt: "千晴の右目の下のほくろ",
  category: "人物",
  settingSays: "左目の下にほくろがある",
  textSays: "右目の下にほくろがある",
  note: "左右が逆です",
  severity: "high",
  confidence: "high",
};
const found = (items: object[]) => JSON.stringify({ perspective_taking: [], joint_attention: [], contradictions: items });
const keep = JSON.stringify({ verdict: "採用", reason: "", explanation: "設定と左右が違う", confidence: "high" });
const drop = JSON.stringify({ verdict: "却下", reason: "作中の変化", explanation: "途中で変わった", confidence: "high" });

/** 鍵を入れ、話の長押しから見積もりを開く。`answers` は頼んだ順の答え */
async function openEstimate(page: Page, works: Record<string, string>, answers: string[]): Promise<{ bodies: string[] }> {
  const bodies: string[] = [];
  await page.route("https://api.anthropic.com/v1/models**", (route) => route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }] }) }));
  await page.route("https://api.anthropic.com/v1/messages", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
    const text = answers[bodies.length] ?? "答えが足りない";
    bodies.push(route.request().postData() ?? "");
    return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text }], stop_reason: "end_turn" }) });
  });
  await openWithWorks(page, "#/ai", works);
  await page.locator('[data-ai-set="claude"]').click();
  await page.locator("#dialogInput").fill("sk-ant-tukurimono-contradiction");
  await page.locator('[data-answer="yes"]').click();
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-a"]').click();
  await expect(page.locator("#aiDefault")).toContainText("claude-a");
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click({ button: "right" });
  await page.locator('[data-choice="contradiction"]').click();
  await expect(page).toHaveURL(/#\/contradiction\//);
  return { bodies };
}

test("見積もりの4行 → 確認で設定資料も送ると出る → 確かめたうえで2つを並べる。［採る］は無く、本文は替わらない", async ({ page }) => {
  const { bodies } = await openEstimate(page, WORKS, [found([issue]), keep]);
  await expect(page.locator(".appbar-title")).toContainText("矛盾検知");
  await expect(page.locator(".estimate dt")).toHaveText(["話", "字数", "AI", "料金"]);
  await expect(page.locator(".estimate")).toContainText("指摘1件ごとに、確認がもう1回");
  await page.locator("#typoRun").click();
  await expect(page.locator(".paid-lines")).toContainText("本文に出てくる設定資料");
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator("#typoProgress")).toHaveText("指摘 1件");
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toContain("左目の下にほくろがある");

  await page.locator('#typoAfter [data-tab="proposals"]').click();
  const item = page.locator('.proposal[data-kind="contradiction"]');
  await expect(item.locator("dt")).toHaveText(["設定では", "本文では"]);
  await expect(item.locator("dd")).toHaveText(["左目の下にほくろがある", "右目の下にほくろがある"]);
  await expect(item.locator("[data-accept]")).toHaveCount(0);
  expect(await readFakeFile(page, PATH)).toBe(BODY);
  await pressOnNote(page, item, "[data-dismiss]");
  await expect(item).toHaveCount(0);
});

test("確かめで取り下げた指摘は出さず、取り下げた数を言う", async ({ page }) => {
  await openEstimate(page, WORKS, [found([issue]), drop]);
  await page.locator("#typoRun").click();
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator("#typoProgress")).toHaveText("指摘はありませんでした。もう一度確認し、1件を取り下げました");
});

test("設定資料が無ければ走らせず、訳を出す。AI は呼ばない", async ({ page }) => {
  const { [`${ROOT}/設定/characters/char_001.json`]: _person, ...without } = WORKS;
  const { bodies } = await openEstimate(page, without, []);
  await expect(page.locator("#typoProblem")).toContainText("照合する設定資料がありません");
  await expect(page.locator("#typoRun")).toHaveCount(0);
  expect(bodies).toEqual([]);
});

test("設定資料の名前が本文に出てこないなら走らせず、そう言う。AI は呼ばない", async ({ page }) => {
  const { bodies } = await openEstimate(page, { ...WORKS, [PATH]: "　霧が出た。" }, []);
  await expect(page.locator("#typoProblem")).toContainText("設定資料の名前が出てきません");
  await expect(page.locator("#typoRun")).toHaveCount(0);
  expect(bodies).toEqual([]);
});

test("設定資料が在るのに読めないときは、「まだありません」と言わず、読めない訳を出す。AI は呼ばない", async ({ page }) => {
  const { bodies } = await openEstimate(page, { ...WORKS, [`${ROOT}/設定/characters/char_001.json`]: "{ 壊れ" }, []);
  await expect(page.locator("#typoSlot")).toContainText("設定資料を読み込めないため、照合できません（1件。characters/char_001.json：JSON の形式が正しくないため読み込めません）");
  expect(bodies).toEqual([]);
});

test("答えが読めないときは、0件とは違う文を出す", async ({ page }) => {
  await openEstimate(page, WORKS, ["お答えできません"]);
  await page.locator("#typoRun").click();
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator("#typoProgress")).toHaveText("AI に見てもらえませんでした：AI の回答を読み込めませんでした");
});
