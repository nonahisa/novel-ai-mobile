import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **横の板の「校正・メモ」**（2026-11-20 夜 作者の答え「本体と同じく位置の順に1列」。本体の設計書 6.40・6.96 の校正・メモパネル）。
 * 開いている話の付箋（本文の `//` の行）・AI の指摘・編集者の提案（`.aiwriter/proposals/proposals.jsonl`）を、種類で分けず本文の行の順に
 * 1列に並べる。押すとその行へ。［資料］はそのまま。作品は作り物（`_確認用`）だけ
 */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第1話 手紙.txt`;
const BODY = "姉から手紙がが届いた。\n霧が出た。\n// 確認：灯台の高さ\n波が高い高い。\n";
const ai = (over: Record<string, unknown>) => ({ root: ROOT, path: PATH, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high", line: 1, id: "a1", ...over });
const editorLine = (over: Record<string, unknown>) =>
  JSON.stringify({ kind: "proposal", id: "e1", time: "2026-11-20T10:00:00Z", proposer: "編集", file: "本文/第1話 手紙.txt", line: 2, original: "霧が出た。", target: "霧", suggestion: "靄", reason: "季節に合わせて", category: "推敲", ...over });

test("付箋・AI の指摘・編集者の提案を、本文の行の順に1列。決めた提案とほかの話のものは出さない。押すとその行へ", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(
    (list) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem("novelai.proposals.typo", JSON.stringify(list));
        sessionStorage.setItem("seeded", "1");
      }
    },
    [ai({}), ai({ id: "a4", line: 4, original: "波が高い高い。", target: "高い高い", suggestion: "高い" }), ai({ id: "other", path: `${ROOT}/本文/第3話 霧笛.txt`, line: 1, original: "霧が出た。", target: "霧", suggestion: "靄" })]
  );
  const ledger = [
    editorLine({}),
    editorLine({ id: "e-done", line: 1, target: "姉", suggestion: "兄" }),
    JSON.stringify({ kind: "decision", proposalId: "e-done", time: "2026-11-20T11:00:00Z", decidedBy: "作者", status: "rejected", note: "" }),
    editorLine({ id: "e-other", file: "本文/第3話 霧笛.txt", line: 1 }),
    "壊れた行",
  ].join("\n");
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: BODY, [`${ROOT}/.aiwriter/proposals/proposals.jsonl`]: `${ledger}\n` });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("textarea#msEditor");
  await expect(editor).toHaveValue(BODY);
  await page.locator("#boardToggle").click();
  await expect(page.locator('[data-board-tab="proposals"]')).toHaveText("校正・メモ");
  await expect(page.locator('[data-board-tab="term"]')).toHaveText("資料");
  const rows = page.locator("#msBoardBody .note-row");
  await expect(rows).toHaveCount(4);
  expect(await rows.evaluateAll((els) => els.map((el) => `${(el as HTMLElement).dataset.noteKind}:${(el as HTMLElement).dataset.noteLine}`))).toEqual(["ai:1", "editor:2", "memo:3", "ai:4"]);
  await expect(rows.nth(1)).toContainText("霧");
  await expect(rows.nth(1)).toContainText("靄");
  await expect(rows.nth(1).getByRole("img", { name: "編集者の提案" })).toBeVisible();
  await expect(rows.nth(2)).toContainText("灯台の高さ");

  // 付箋を押すと、その行の頭へ
  await rows.nth(2).click();
  await expect.poll(() => editor.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(BODY.indexOf("// 確認"));
  // 編集者の提案を押すと、その行の頭へ
  await rows.nth(1).click();
  await expect.poll(() => editor.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(BODY.indexOf("霧が出た"));

  // 書き足した付箋も並ぶ（打ってから少しして描き直す）
  await editor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await editor.focus();
  await page.keyboard.type("// 伏線：手紙の差出人");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(4)).toContainText("手紙の差出人");
});

test("板を開いたままの覚えで話を開いても、付箋が並ぶ（本文を欄へ入れたあとに描き直す。2026-12-09 iPad 0.9.1 で空の枠）", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem("novelai.episodeBoard", "open"));
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: BODY });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("textarea#msEditor")).toHaveValue(BODY);
  await expect(page.locator("#boardToggle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#msBoardBody .note-memo")).toHaveCount(1);
  await expect(page.locator("#msBoardBody .note-memo")).toContainText("確認：灯台の高さ");
});

// 2026-12-08 AQUOS の実機で見つかった「同じ行の2件」（引継ぎ書 281章・285章）を、原稿の板の道（iPad が通る）で見る。
// 板は欄の本文に当て、欄へ入ったのを確かめてから控える（`sameLine.ts`）。欄の種類（左の線・右の線）で、入ったあとの本文が
// 当てた形と一字でも違うと黙って控えないので、本物の欄を通して両方で見る。iPad の実機は右の線
for (const line of ["left", "right"] as const) {
  test(`板：同じ行の編集者の提案を採ったあと、AI の指摘も採れる（変換中の線：${line === "left" ? "左" : "右"}）`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const SAME = "姉から手紙がが届いた。\n霧が出た。\n";
    const ledger = JSON.stringify({ kind: "proposal", id: "e-same", time: new Date(Date.now() - 60_000).toISOString(), proposer: "編集", file: "本文/第1話 手紙.txt", line: 1, original: "姉から手紙がが届いた。", target: "姉", suggestion: "兄", reason: "第2話では兄", category: "編集部の直し" });
    await page.addInitScript(
      ([item, which]) => {
        if (!sessionStorage.getItem("seeded")) {
          localStorage.setItem("novelai.proposals.typo", JSON.stringify([{ ...(item as object), at: new Date(Date.now() - 60_000).toISOString() }]));
          localStorage.setItem("novelai.episodeBoard", "open");
          if (which === "right") localStorage.setItem("novelai.compositionLine", "right");
          sessionStorage.setItem("seeded", "1");
        }
      },
      [ai({}), line] as const
    );
    await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: SAME, [`${ROOT}/.aiwriter/proposals/proposals.jsonl`]: `${ledger}\n` });
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await page.locator(".ep-list .ep").first().click();
    await expect(page.locator("#saveState")).toHaveText("保存済み");
    const rows = page.locator("#msBoardBody .note-row");
    await expect(rows).toHaveCount(2);

    // 1件目：編集者の提案。欄へ入り、保存される
    await page.locator('#msBoardBody [data-editor-decide="accepted"]').click();
    await expect(page.locator("#toast")).toHaveText("採りました");
    await expect.poll(() => readFakeFile(page, PATH), { timeout: 8000 }).toBe("兄から手紙がが届いた。\n霧が出た。\n");

    // 2件目：同じ行の AI の指摘。行は「兄から…」に変わっているが、付け替えて当たる
    await expect(rows).toHaveCount(1);
    await page.locator("#msBoardBody [data-accept]").click();
    await expect.poll(() => readFakeFile(page, PATH), { timeout: 8000 }).toBe("兄から手紙が届いた。\n霧が出た。\n");
    await expect(rows).toHaveCount(0);
  });
}

test("本文を手で直すと、その指摘は板からもタブからも消え、タブの数も減る。取り消せばまた出る（受付の台帳 T0003）", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((list) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.setItem("novelai.proposals.typo", JSON.stringify(list));
    localStorage.setItem("novelai.episodeBoard", "open");
    sessionStorage.setItem("seeded", "1");
  }, [ai({}), ai({ id: "a4", line: 4, original: "波が高い高い。", target: "高い高い", suggestion: "高い" })]);
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: BODY });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("textarea#msEditor");
  await expect(editor).toHaveValue(BODY);
  const found = page.locator('#msBoardBody [data-note-kind="ai"]');
  await expect(found).toHaveCount(2);
  const at = BODY.indexOf("がが") + 2;
  await editor.evaluate((el: HTMLTextAreaElement, n) => {
    el.focus();
    el.setSelectionRange(n, n);
  }, at);
  await page.keyboard.press("Backspace");
  await expect(found).toHaveCount(1);
  await expect(found).toContainText("高い高い");
  await page.locator('[data-tool="undo"]').click();
  await expect(found).toHaveCount(2);
  await editor.evaluate((el: HTMLTextAreaElement, n) => {
    el.focus();
    el.setSelectionRange(n, n);
  }, at);
  await page.keyboard.press("Backspace");
  await expect(found).toHaveCount(1);
  await expect.poll(() => readFakeFile(page, PATH), { timeout: 8000 }).toBe(BODY.replace("がが", "が"));
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await expect(page.locator('.note-group [data-note-kind="ai"]')).toHaveCount(1);
  await expect(page.locator('#tabbar [data-tab="proposals"] .tab-badge')).toHaveText("1");
});
