import { expect, test, type Page } from "@playwright/test";
import { openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **伏線回収確認**（引継ぎ書 313章）：話の長押し → 見積もり → ［校正・メモ］に「張った所」「回収した所」→ ［回収済み］で、台帳の1件の
 * 状態と回収の記録だけを替える。書く所は既定で閉じている。Anthropic は偽物（どこにも送らない）。鍵は作り物。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const FIRST = `${ROOT}/本文/第1話 時計.txt`;
const SECOND = `${ROOT}/本文/第2話 船.txt`;
const DIR = `${ROOT}/設定/foreshadows`;
const CLOCK = `${DIR}/foreshadow_001_銀の懐中時計.json`;
const DOOR = `${DIR}/foreshadow_002_開かない扉.json`;
const BODY = "　霧が晴れた。\n　時計は、沈んだ船の船長のものだった。\n　扉は、今日も開かない。\n";
const clock = { schemaVersion: "0.2", id: "foreshadow_001", label: "銀の懐中時計", note: "人に言えない事情", plantedChapter: 1, plantedQuote: "千晴は銀の懐中時計を隠した", status: "open", authorNotes: "第2話で明かす", futureField: "残す" };
const door = { ...clock, id: "foreshadow_002", label: "開かない扉", plantedQuote: "扉は開かなかった", authorNotes: "" };
const WORKS: Record<string, string> = {
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
  [FIRST]: "　千晴は銀の懐中時計を隠した。\n　扉は開かなかった。\n",
  [SECOND]: BODY,
  [CLOCK]: JSON.stringify(clock),
  [DOOR]: JSON.stringify(door),
};
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const found = { id: "foreshadow_001", quote: "時計は、沈んだ船の船長のものだった", note: "持ち主が明かされた" };
const answer = (...resolutions: object[]) => JSON.stringify({ resolutions });

/** `write`：台帳へ書く隠しの仕切りを開ける（既定は閉じている） */
async function openEstimate(page: Page, text: string, { works = WORKS, write = true, episode = "第2話" } = {}): Promise<{ bodies: string[] }> {
  if (write) await page.addInitScript(() => localStorage.setItem("novelai.debug.foreshadowRegister", "on"));
  const bodies: string[] = [];
  await page.route("https://api.anthropic.com/v1/models**", (route) => route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }] }) }));
  await page.route("https://api.anthropic.com/v1/messages", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
    bodies.push(route.request().postData() ?? "");
    return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text }], stop_reason: "end_turn" }) });
  });
  await openWithWorks(page, "#/ai", works);
  await page.locator('[data-ai-set="claude"]').click();
  await page.locator("#dialogInput").fill("sk-ant-tukurimono-resolve");
  await page.locator('[data-answer="yes"]').click();
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-a"]').click();
  await expect(page.locator("#aiDefault")).toContainText("claude-a");
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep", { hasText: episode }).click({ button: "right" });
  await page.locator('[data-choice="resolution"]').click();
  await expect(page).toHaveURL(/#\/resolution\//);
  return { bodies };
}
const runIt = async (page: Page) => {
  await page.locator("#typoRun").click();
  await page.locator('[data-answer="yes"]').click();
};
const items = (page: Page) => page.locator('.proposal[data-kind="resolution"]');

test("候補の［回収済み］で、その伏線の状態と回収の記録だけが替わる。ほかの伏線と本文は替わらない", async ({ page }) => {
  const { bodies } = await openEstimate(page, answer(found));
  await expect(page.locator(".appbar-title")).toContainText("伏線回収確認");
  await page.locator("#typoRun").click();
  await expect(page.locator(".paid-lines")).toContainText("まだ回収していない伏線 2件");
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator("#typoProgress")).toHaveText("候補 1件");
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toContain("千晴は銀の懐中時計を隠した");

  await page.locator('#typoAfter [data-tab="proposals"]').click();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).locator("dt")).toHaveText(["張った所（第1話）", "回収した所（第2話）"]);
  await expect(items(page).locator("dd")).toHaveText([clock.plantedQuote, found.quote]);
  await items(page).locator("[data-foreshadow]", { hasText: "回収済み" }).click();
  await expect(page.locator("#toast")).toHaveText("伏線「銀の懐中時計」を回収済みにしました");
  await expect(items(page)).toHaveCount(0);

  const written = JSON.parse((await readFakeFile(page, CLOCK))!);
  expect(written).toEqual({ ...clock, status: "resolved", resolvedChapter: 2, resolvedQuote: found.quote, updatedAt: written.updatedAt });
  expect(await readFakeFile(page, DOOR)).toBe(WORKS[DOOR]);
  expect(await readFakeFile(page, SECOND)).toBe(BODY);
});

test("既定では［回収済み］を出さない。電話の全画面では［見送る］［開く］だけで、台帳は替わらない", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openEstimate(page, answer(found), { write: false });
  await runIt(page);
  await expect(page.locator("#typoProgress")).toHaveText("候補 1件");
  await page.locator('#typoAfter [data-tab="proposals"]').click();
  await expect(items(page).locator(".proposal-actions button")).toHaveText(["見送る"]);
  await items(page).locator(".proposal-why").click();
  const focus = page.locator(".note-focus");
  await expect(focus.locator(".note-focus-mark")).toHaveText(found.quote);
  await expect(focus.locator(".proposal-actions button")).toHaveText(["見送る", "開く"]);
  expect(await readFakeFile(page, CLOCK)).toBe(WORKS[CLOCK]);
});

test("1つの文が2つの伏線を回収していても、どちらの候補も出る", async ({ page }) => {
  await openEstimate(page, answer(found, { ...found, id: "foreshadow_002", note: "扉の訳も明かされた" }));
  await runIt(page);
  await expect(page.locator("#typoProgress")).toHaveText("候補 2件");
  await page.locator('#typoAfter [data-tab="proposals"]').click();
  await expect(items(page)).toHaveCount(2);
});

test("何話かまとめて走らせても、1つの伏線の候補は早い話の1件だけ", async ({ page }) => {
  const third = `${ROOT}/本文/第3話 港.txt`;
  const { bodies } = await openEstimate(page, answer(found), { works: { ...WORKS, [third]: BODY } });
  await page.locator("#typoPick").click();
  await page.locator("#pickAll").check();
  await page.locator("#pickDone").click();
  await runIt(page);
  await expect(page.locator("#typoProgress")).toContainText("候補 1件");
  // 張った話（第1話）も照らす。同じ話の中で回収することがある
  expect(bodies).toHaveLength(3);
  await page.locator('#typoAfter [data-tab="proposals"]').click();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).locator("dt").nth(1)).toHaveText("回収した所（第2話）");
});

test("走らせたあとで、もう回収済みになっていたら書かず、候補を外してそう言う", async ({ page }) => {
  await openEstimate(page, answer(found));
  await runIt(page);
  await page.locator('#typoAfter [data-tab="proposals"]').click();
  const list = await page.evaluate(() => localStorage.getItem("novelai.proposals.typo"));
  await items(page).locator("[data-foreshadow]").click();
  await expect(items(page)).toHaveCount(0);
  const once = await readFakeFile(page, CLOCK);
  await page.evaluate((value) => localStorage.setItem("novelai.proposals.typo", value!), list);
  await page.reload();
  await items(page).locator("[data-foreshadow]").click();
  await expect(page.locator("#toast")).toHaveText("伏線「銀の懐中時計」は、もう未回収ではありません");
  await expect(items(page)).toHaveCount(0);
  expect(await readFakeFile(page, CLOCK)).toBe(once);
});

for (const [name, files, text] of [
  ["伏線が無い", { [CLOCK]: undefined, [DOOR]: undefined }, "登録してある伏線がまだありません"],
  ["どれも読めない", { [CLOCK]: "{ 壊れ", [DOOR]: "{ 壊れ" }, "登録してある伏線 2件が、どれも読めません"],
  ["未回収が無い", { [CLOCK]: JSON.stringify({ ...clock, status: "resolved" }), [DOOR]: JSON.stringify({ ...door, status: "intentional" }) }, "まだ回収していない伏線がありません"],
  ["あとの話で張った", { [CLOCK]: JSON.stringify({ ...clock, plantedChapter: 5 }), [DOOR]: JSON.stringify({ ...door, plantedChapter: 5 }) }, "選んだ話までに張った、まだ回収していない伏線がありません"],
] as const) {
  test(`${name}ときは、訳を出して AI を呼ばない`, async ({ page }) => {
    const works = Object.fromEntries(Object.entries({ ...WORKS, ...files }).filter((entry): entry is [string, string] => entry[1] !== undefined));
    const { bodies } = await openEstimate(page, answer(), { works });
    await expect(page.locator("#typoProblem")).toContainText(text);
    await expect(page.locator("#typoRun")).toHaveCount(0);
    expect(bodies).toHaveLength(0);
  });
}
