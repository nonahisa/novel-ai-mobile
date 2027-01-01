import { expect, test } from "@playwright/test";
import { backToNotes, openWithWorks, pressOnNote, readFakeFile } from "./support/fakeWorks";

/**
 * **表記ゆれ**（2026-12-11 作者の答え「A 1枚で選ぶ」「両方に置く」「A まとめて採れる」。引継ぎ書 302章）。AI は使わない。
 * 作品の長押し・［校正・メモ］の頭 → 組ごとに揃える先を選ぶ → ［校正・メモ］に並ぶ → 組ごとにまとめて採る → 元に戻す。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const P1 = `${ROOT}/本文/第1話 手紙.txt`;
const P2 = `${ROOT}/本文/第2話 霧.txt`;
const P3 = `${ROOT}/本文/第3話 港.txt`;
const BODY1 = "　良い灯りだ。良い夜だ。\n　今日はよい風だ。よい霧だ。\n";
const BODY2 = "　もう帰ってもよい。\n　3人で丘を登る。\n";
const FILES = {
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
  [P1]: BODY1,
  [P2]: BODY2,
  [P3]: "<<<<<<< ours\n　よい船。\n=======\n　よい舟。\n>>>>>>> theirs\n",
};
const open = (page: Parameters<typeof openWithWorks>[0], files: Record<string, string> = FILES) => openWithWorks(page, `#/notation/${encodeURIComponent(ROOT)}`, files);
const yoi = (page: Parameters<typeof openWithWorks>[0]) => page.locator(".variant-group", { hasText: "よい" }).first();

test("1枚に組が並び、はじめはどれも［直さない］。選ぶと下の数が変わり、［校正・メモ］に並ぶ。本文はまだ替わらない", async ({ page }) => {
  await open(page);
  await expect(page.locator("#notationSub")).toHaveText("灯台守の手紙_確認用・2組");
  await expect(page.locator("#notationSlot .flag")).toHaveText("競合が残っている話は確認していません：第3話 港");
  await expect(page.locator(".variant-options button.on")).toHaveText(["直さない", "直さない"]);
  const send = page.locator("#variantSend");
  await expect(send).toBeDisabled();
  await page.locator("#variantMajority").click();
  await expect(send).toHaveText("3件を校正・メモへ");
  // 良い 2・よい 3 なので、多いほうは「よい」。「良い」へ替える
  await yoi(page).locator("button", { hasText: "良い" }).click();
  await expect(yoi(page).locator("button.on")).toContainText("良い");
  await expect(send).toHaveText("4件を校正・メモへ");
  // 下のボタンが、下のタブに隠れない
  const foot = (await send.boundingBox())!;
  const tabs = (await page.locator("#tabbar").boundingBox())!;
  expect(foot.y + foot.height).toBeLessThanOrEqual(tabs.y);
  await send.click();
  await expect(page).toHaveURL(/#\/proposals$/);
  await expect(page.locator(".bulk-name")).toHaveText(["よい → 良い・3件", "半角の数字 → 全角・1件"]);
  await expect(page.locator('.proposal[data-kind="notation"]')).toHaveCount(4);
  // 札には、直す語だけでなくその行の文が出る
  await expect(page.locator('.proposal[data-kind="notation"] .proposal-line').last()).toHaveText("3人で丘を登る。");
  expect(await readFakeFile(page, P1)).toBe(BODY1);
});

test("組ごとにまとめて採る：確かめてから何話も替わる。ほかの組は残る。開き直しても［元に戻す］で1字も違わずに戻り、一覧へ返る", async ({ page }) => {
  await open(page);
  await yoi(page).locator("button", { hasText: "良い" }).click();
  await page.locator(".variant-group").nth(1).locator("button", { hasText: "全角" }).click();
  await page.locator("#variantSend").click();
  await page.locator(".bulk-row button", { hasText: "3件とも採る" }).click();
  await expect(page.locator(".dialog-message")).toHaveText("「よい → 良い」を、2話・3件直します。");
  await page.locator('.dialog [data-answer="no"]').click();
  expect(await readFakeFile(page, P1)).toBe(BODY1);

  await page.locator(".bulk-row button", { hasText: "3件とも採る" }).click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("2話・3件を直しました");
  expect(await readFakeFile(page, P1)).toBe("　良い灯りだ。良い夜だ。\n　今日は良い風だ。良い霧だ。\n");
  expect(await readFakeFile(page, P2)).toBe("　もう帰っても良い。\n　3人で丘を登る。\n");
  await expect(page.locator('.proposal[data-kind="notation"]')).toHaveCount(1);

  await page.reload();
  await expect(page.locator(".bulk-row", { hasText: "採用済み・3件" })).toBeVisible();
  await page.locator("[data-bulk-undo]").click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("3件を元に戻しました");
  expect(await readFakeFile(page, P1)).toBe(BODY1);
  expect(await readFakeFile(page, P2)).toBe(BODY2);
  await expect(page.locator(".bulk-row button", { hasText: "3件とも採る" })).toBeVisible();
  await expect(page.locator("[data-bulk-undo]")).toHaveCount(0);
});

test("1件だけ採ったあとでも、同じ行の残りをまとめて採れる", async ({ page }) => {
  await open(page);
  await yoi(page).locator("button", { hasText: "良い" }).click();
  await page.locator("#variantSend").click();
  await pressOnNote(page, page.locator(`.note-group[data-note-path="${P1}"] .note-row`).first(), "[data-accept]");
  await expect(page.locator("#toast")).toHaveText("本文を直しました");
  await backToNotes(page);
  await page.locator(".bulk-row button", { hasText: "2件とも採る" }).click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("2話・2件を直しました");
  expect(await readFakeFile(page, P1)).toBe("　良い灯りだ。良い夜だ。\n　今日は良い風だ。良い霧だ。\n");
});

// 引継ぎ書 302章の「まだ無いもの」：見送りを覚える
test("［見送る］と、走らせ直しても出ない。表記ゆれの画面の［見送りの取り消し］で戻る", async ({ page }) => {
  await open(page);
  await yoi(page).locator("button", { hasText: "良い" }).click();
  await expect(page.locator("[data-restore]")).toHaveCount(0);
  await page.locator("#variantSend").click();
  await pressOnNote(page, page.locator(`.note-group[data-note-path="${P2}"] .note-row`).first(), "[data-dismiss]");
  await expect(page.locator('.proposal[data-kind="notation"]')).toHaveCount(2);

  await page.evaluate((hash) => (location.hash = hash), `#/notation/${encodeURIComponent(ROOT)}`);
  await yoi(page).locator("button", { hasText: "良い" }).click();
  await expect(page.locator("#variantSend")).toHaveText("2件を校正・メモへ");
  const restore = yoi(page).locator("[data-restore]");
  await expect(restore).toHaveText("見送り 1件の取り消し");
  await restore.click();
  await expect(restore).toHaveCount(0);
  await expect(page.locator("#variantSend")).toHaveText("3件を校正・メモへ");
  expect(await readFakeFile(page, P2)).toBe(BODY2);
});

test("編集者が校閲中の話は替えずに残し、話の名前と訳を窓で出す", async ({ page }) => {
  const lock = JSON.stringify({ kind: "acquire", file: "本文/第1話 手紙.txt", holder: "henshu", holderKind: "editor", time: "2026-12-11T00:00:00Z" });
  await open(page, { ...FILES, [`${ROOT}/.aiwriter/locks/locks.jsonl`]: `${lock}\n` });
  await yoi(page).locator("button", { hasText: "良い" }).click();
  await page.locator("#variantSend").click();
  await page.locator(".bulk-row button", { hasText: "3件とも採る" }).click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator(".dialog-message")).toContainText("1話・1件を直しました。次は一覧に残しました。");
  await expect(page.locator(".dialog-message")).toContainText("第1話 手紙：2件（編集者が校閲中です）");
  await page.locator('.dialog [data-answer="ok"]').click();
  expect(await readFakeFile(page, P1)).toBe(BODY1);
  expect(await readFakeFile(page, P2)).toContain("もう帰っても良い。");
  await expect(page.locator(".bulk-row button", { hasText: "2件とも採る" })).toBeVisible();
});

test("入口は2つ：作品の長押しと、［校正・メモ］の頭（最後に開いた話の作品）。すべての機能では動くものに数える", async ({ page }) => {
  await openWithWorks(page, "#/works", FILES);
  // 札を数え足すと行が動くので、落ち着いてから押す（`workLongPress.e2e.ts` と同じ）
  const card = page.locator(`.work-card[data-work="${ROOT}"]`);
  let box = (await card.boundingBox())!;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    const next = (await card.boundingBox())!;
    if (next.y === box.y && next.height === box.height) break;
    box = next;
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.locator(".dialog-choices button", { hasText: "表記ゆれ" }).click();
  await expect(page).toHaveURL(/#\/notation\//);
  await page.locator(".appbar-back").click();
  await expect(page).toHaveURL(/#\/works$/);

  await page.evaluate(([root, path]) => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root, path })), [ROOT, P1]);
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await page.locator('[data-note-entry="work"]').click();
  await page.locator("[data-notation-root]").click();
  await expect(page).toHaveURL(/#\/notation\//);
  await page.locator(".appbar-back").click();
  await expect(page).toHaveURL(/#\/proposals$/);

  await page.goto("/#/all");
  await expect(page.locator(".menu-item.built", { hasText: "表記ゆれ検知" })).toContainText("作品を長押し → 表記ゆれ");
});

test("揃っていない書き方が無ければ、そう出す", async ({ page }) => {
  await open(page, { [P1]: "　霧が出た。\n" });
  await expect(page.locator(".menu-empty")).toHaveText("表記ゆれはありません");
});

test("同じ語が続く行でも、どの語も指摘になり、途中の1件を採るとその語だけが替わる。残りもまとめて採れて、元に戻せる（本体 1.17.2 の語の位置。引継ぎ書 315章）", async ({ page }) => {
  const body = "　良い風だ。\n　よい、よい、よい、よい\n";
  await open(page, { [`${ROOT}/.aiwriter/config.json`]: FILES[`${ROOT}/.aiwriter/config.json`]!, [P1]: body });
  await yoi(page).locator("button", { hasText: "良い" }).click();
  await page.locator("#variantSend").click();
  const group = page.locator(`.note-group[data-note-path="${P1}"]`);
  await expect(group.locator("[data-accept]")).toHaveCount(4);
  await pressOnNote(page, group.locator(".note-row").nth(2), "[data-accept]");
  await expect(page.locator("#toast")).toHaveText("本文を直しました");
  await expect(group.locator("[data-accept]")).toHaveCount(3);
  expect(await readFakeFile(page, P1)).toBe("　良い風だ。\n　よい、よい、良い、よい\n");
  await backToNotes(page);
  await page.locator(".bulk-row button", { hasText: "3件とも採る" }).click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("1話・3件を直しました");
  expect(await readFakeFile(page, P1)).toBe("　良い風だ。\n　良い、良い、良い、良い\n");
});

/**
 * **［AI の助言］**（2026-12-12。引継ぎ書 320章。本体の「表記ゆれをAIに訊く」）：組ごとに AI へ1回訊き、答えを組の下に1行。
 * 揃える先は選ばない。Anthropic は偽物（どこにも送らない）。鍵は作り物
 */
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
type Page = Parameters<typeof openWithWorks>[0];
async function withClaude(page: Page, answer: () => string): Promise<{ body: Record<string, unknown> }[]> {
  const sent: { body: Record<string, unknown> }[] = [];
  await page.route("https://api.anthropic.com/v1/models**", (route) =>
    route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }] }) })
  );
  await page.route("https://api.anthropic.com/v1/messages", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
    sent.push({ body: route.request().postDataJSON() });
    return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: answer() }], stop_reason: "end_turn" }) });
  });
  await openWithWorks(page, "#/ai", FILES);
  await page.locator('[data-ai-set="claude"]').click();
  await page.locator("#dialogInput").fill("sk-ant-tukurimono-notation");
  await page.locator('[data-answer="yes"]').click();
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-a"]').click();
  await expect(page.locator("#aiDefault")).toContainText("claude-a");
  await page.evaluate((root) => (location.hash = `#/notation/${encodeURIComponent(root)}`), ROOT);
  await expect(page.locator("#notationSub")).toHaveText("灯台守の手紙_確認用・2組");
  return sent;
}

test("［AI の助言］：確認の窓のあと1回だけ訊き、答えを組の下に出す。送るのはその組の行だけ。揃える先は変えない", async ({ page }) => {
  const sent = await withClaude(page, () => JSON.stringify({ choice: "よい", reason: "地の文はひらがなが多い" }));
  const ask = yoi(page).locator(".variant-ask");
  await expect(ask).toHaveText("AI の助言");
  await ask.click();
  await expect(page.locator(".paid-confirm")).toContainText("「よい ↔ 良い」の書き方と、出てくる行");
  await page.locator('[data-answer="yes"]').click();
  await expect(yoi(page).locator(".variant-advice-text")).toHaveText("AIの回答：「よい」に揃える——地の文はひらがなが多い");
  expect(sent).toHaveLength(1);
  const prompt = JSON.stringify(sent[0]!.body);
  expect(prompt).toContain("今日はよい風だ。よい霧だ。");
  // ほかの組の行（数字の組）と、競合の話は送らない
  expect(prompt).not.toContain("3人で丘を登る");
  expect(prompt).not.toContain("よい舟");
  // 揃える先は勝手に選ばない。選んでも助言は残る
  await expect(yoi(page).locator("button.on")).toHaveText("直さない");
  await yoi(page).locator("button", { hasText: "良い" }).click();
  await expect(yoi(page).locator(".variant-advice-text")).toHaveText("AIの回答：「よい」に揃える——地の文はひらがなが多い");
  expect(await readFakeFile(page, P1)).toBe(BODY1);
});

test("［AI の助言］：確認の窓で［やめる］なら送らない。選択肢に無い答えは「読み取れませんでした」と出し、AI の字を出さない", async ({ page }) => {
  const sent = await withClaude(page, () => JSON.stringify({ choice: "宜しい", reason: "古風な語り" }));
  const ask = yoi(page).locator(".variant-ask");
  await ask.click();
  await page.locator('[data-answer="no"]').click();
  await expect(page.locator(".paid-confirm")).toHaveCount(0);
  expect(sent).toHaveLength(0);
  await expect(yoi(page).locator(".variant-advice-text")).toHaveCount(0);
  await ask.click();
  await page.locator('[data-answer="yes"]').click();
  await expect(yoi(page).locator(".variant-advice-text")).toHaveText("AI の回答を読み取れませんでした（もう一度押すと、問い合わせ直します）");
  await expect(yoi(page)).not.toContainText("宜しい");
  expect(sent).toHaveLength(1);
});

test("［AI の助言］：AI が無いときは灰色で、押すと訳と［AIの設定］を出す", async ({ page }) => {
  await open(page);
  const ask = yoi(page).locator(".variant-ask");
  await expect(ask).toHaveClass(/off/);
  // 灰色（aria-disabled）でも押せる。押すとその場で確かめ直して訳を出す
  await ask.click({ force: true });
  await expect(page.locator(".dialog")).toContainText("表記ゆれの助言に使う AI がありません。");
  await expect(page.locator(".dialog")).toContainText("AIの設定");
});
