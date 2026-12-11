import { expect, test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **下のタブ［校正・メモ］**（2026-12-08 作者の答え「下のタブも［校正・メモ］に揃える」。引継ぎ書 279章）。
 * 横の板と同じ並び（付箋・AI の指摘・編集者の提案を本文の位置の順に1列）を話ごとに。電話の幅でも編集者の提案に採否を付けられる。
 * 作品は作り物（`_確認用`）だけ
 */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第1話 手紙.txt`;
const BODY = "姉から手紙がが届いた。\n霧が出た。\n// 確認：灯台の高さ\n";
const LEDGER = `${ROOT}/.aiwriter/proposals/proposals.jsonl`;
const editor = JSON.stringify({ kind: "proposal", id: "e1", time: "2026-12-08T05:00:00Z", proposer: "henshu", file: "本文/第1話 手紙.txt", line: 2, original: "霧が出た。", target: "霧", suggestion: "靄", reason: "季節に合わせて", category: "編集部の直し" });
const ai = { root: ROOT, path: PATH, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high", line: 1, id: "a1" };

test("タブの名前は［校正・メモ］。話ごとに、AI の指摘・編集者の提案・付箋を本文の行の順に1列", async ({ page }) => {
  await page.addInitScript((list) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("novelai.proposals.typo", JSON.stringify(list));
      sessionStorage.setItem("seeded", "1");
    }
  }, [ai]);
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${editor}\n` });
  await expect(page.locator('#tabbar [data-tab="proposals"]')).toContainText("校正・メモ");
  const group = page.locator(`.note-group[data-note-path="${PATH}"]`);
  await expect(group.locator("h2")).toContainText("第1話 手紙・3件");
  const rows = group.locator(".note-row");
  expect(await rows.evaluateAll((els) => els.map((el) => `${(el as HTMLElement).dataset.noteKind}:${(el as HTMLElement).dataset.noteLine}`))).toEqual(["ai:1", "editor:2", "memo:3"]);
});

test("電話の幅でも、編集者の提案を［採る］と原稿のその所が替わり、決定の行が足される", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${editor}\n` });
  await page.evaluate(() => localStorage.setItem("novelai.github.login", "sakka"));
  const row = page.locator(".note-group .note-editor");
  await expect(row).toContainText("「霧」→「靄」");
  await row.locator('[data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  expect(await readFakeFile(page, PATH)).toBe("姉から手紙がが届いた。\n靄が出た。\n// 確認：灯台の高さ\n");
  const lines = (await readFakeFile(page, LEDGER)).trim().split("\n");
  expect(JSON.parse(lines[1]!)).toMatchObject({ kind: "decision", proposalId: "e1", status: "accepted", decidedByLogin: "sakka" });
  await expect(page.locator(".note-group .note-editor")).toHaveCount(0);
});

test("話の名前を押すと、その話を開く", async ({ page }) => {
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${editor}\n` });
  await page.locator(".note-group [data-note-open]").first().click();
  await expect(page).toHaveURL(/#\/episode\//);
  await expect(page.locator("#msEditor")).toHaveValue(BODY);
});

// 2026-12-08 作者「モバイル版でチェックする時は、全画面パネルにして、項目を選ぶと上半分に本文蛍光ペン状態、下に選択した指摘と選択肢ボタンを表示してください」「スマホ版だけです」
test("電話の幅：行を押すと全画面で、上に本文（選んだ字に蛍光ペン）、下にその1件とボタン。［採る］で直して一覧へ。［←］で閉じる", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${editor}\n` });
  await page.evaluate(() => localStorage.setItem("novelai.github.login", "sakka"));
  await page.locator(".note-group .note-editor .proposal-why").click();
  const focus = page.locator(".note-focus");
  await expect(focus).toBeVisible();
  await expect(focus.locator(".note-focus-mark")).toHaveText("霧");
  await expect(focus.locator(".note-focus-line.current")).toHaveText("霧が出た。");
  // 作者の答え「種類の札と行を消し、直す前と後と理由だけ」
  const item = focus.locator(".note-focus-item .note-editor");
  await expect(item.locator(".proposal-fix")).toHaveText("霧 → 靄");
  await expect(item.locator(".proposal-why")).toHaveText("季節に合わせて");
  await expect(item).not.toContainText("編集者の提案");
  await expect(item).not.toContainText("2行");
  await focus.locator("[data-note-focus-close]").click();
  await expect(focus).toHaveCount(0);

  await page.locator(".note-group .note-editor .proposal-why").click();
  await page.locator('.note-focus [data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  await expect(page.locator(".note-focus")).toHaveCount(0);
  expect(await readFakeFile(page, PATH)).toBe("姉から手紙がが届いた。\n靄が出た。\n// 確認：灯台の高さ\n");
});

test("広い幅（iPad）では、行を押しても全画面にはせず、その話を開く（スマホだけの形）", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${editor}\n` });
  await page.locator(".note-group .note-editor .proposal-why").click();
  await expect(page.locator(".note-focus")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/episode\//);
});

// 2026-12-08 AQUOS の実機：編集者の提案「姉→兄」を採ったら、同じ行の AI の指摘「がが→が」が「直す所が見つかりません」で外れ、本文に「がが」が残った。
// 作者の答え「本体と合わせて直す」（本体 1.15.2 の `core/lineEditJournal.ts`。引継ぎ書 285章）
test("電話の幅：同じ行の編集者の提案を採ったあと、AI の指摘も全画面から採れる（蛍光ペンは付け替えた原文の直す字）", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const sameLine = JSON.stringify({ kind: "proposal", id: "e-same", time: new Date(Date.now() - 60_000).toISOString(), proposer: "henshu", file: "本文/第1話 手紙.txt", line: 1, original: "姉から手紙がが届いた。", target: "姉", suggestion: "兄", reason: "第2話では兄", category: "編集部の直し" });
  await page.addInitScript((item) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("novelai.proposals.typo", JSON.stringify([{ ...item, at: new Date(Date.now() - 60_000).toISOString() }]));
      sessionStorage.setItem("seeded", "1");
    }
  }, ai);
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${sameLine}\n` });
  await page.evaluate(() => localStorage.setItem("novelai.github.login", "sakka"));

  // 1件目：編集者の提案を全画面から採る
  await page.locator(".note-group .note-editor .proposal-why").click();
  await expect(page.locator(".note-focus .note-focus-mark")).toHaveText("姉");
  await page.locator('.note-focus [data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  expect(await readFakeFile(page, PATH)).toBe("兄から手紙がが届いた。\n霧が出た。\n// 確認：灯台の高さ\n");

  // 2件目：同じ行の AI の指摘。行は「兄から…」に変わっているが、直す字「がが」に蛍光ペンが付き、採れる
  await page.locator(".note-group .note-row.proposal .proposal-why").click();
  const focus = page.locator(".note-focus");
  await expect(focus.locator(".note-focus-line.current")).toHaveText("兄から手紙がが届いた。");
  await expect(focus.locator(".note-focus-mark")).toHaveText("がが");
  await focus.locator("[data-accept]").click();
  await expect(page.locator("#toast")).toHaveText("本文を直しました");
  expect(await readFakeFile(page, PATH)).toBe("兄から手紙が届いた。\n霧が出た。\n// 確認：灯台の高さ\n");
  await expect(page.locator(".note-group .note-row.proposal")).toHaveCount(0);
});

// 2026-12-11 の CI：編集者の提案を採ったあと、一覧を描き直し終えるまでに押した［採る］が、黙って捨てられていた（引継ぎ書 307章）
test("置き場の読みが遅くても、提案を採った直後に押した AI の指摘の［採る］が効く", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const at = new Date(Date.now() - 60_000).toISOString();
  const sameLine = JSON.stringify({ kind: "proposal", id: "e-slow", time: at, proposer: "henshu", file: "本文/第1話 手紙.txt", line: 1, original: "姉から手紙がが届いた。", target: "姉", suggestion: "兄", reason: "第2話では兄", category: "編集部の直し" });
  await page.addInitScript((item) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("novelai.proposals.typo", JSON.stringify([item]));
      sessionStorage.setItem("seeded", "1");
    }
    // `__slow` を入れると、ブラウザの置き場の読みを、そのミリ秒だけ遅らせる
    const slow = globalThis as { __slow?: number };
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key: IDBValidKey) {
      const real = get.call(this, key);
      if (!slow.__slow) return real;
      const late = { result: undefined as unknown, error: null, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
      real.onsuccess = () => {
        late.result = real.result;
        setTimeout(() => late.onsuccess?.(), slow.__slow);
      };
      real.onerror = () => late.onerror?.();
      return late as unknown as IDBRequest;
    };
  }, { ...ai, at });
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${sameLine}\n` });
  await page.evaluate(() => localStorage.setItem("novelai.github.login", "sakka"));
  await expect(page.locator(".note-group .note-editor")).toBeVisible();
  await page.evaluate(() => ((globalThis as { __slow?: number }).__slow = 150));
  await page.locator('.note-group [data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  await page.locator(".note-group [data-accept]").first().click();
  await expect(page.locator("#toast")).toHaveText("本文を直しました");
  await page.evaluate(() => ((globalThis as { __slow?: number }).__slow = 0));
  expect(await readFakeFile(page, PATH)).toBe("兄から手紙が届いた。\n霧が出た。\n// 確認：灯台の高さ\n");
});

// 2026-12-11 作者の答え「替わる行を光らせる」（引継ぎ書 299章）。前は台帳の行（別の行）が光り、［採る］では正しい行が替わっていた
test("電話の幅：上にメモが足されてずれた提案は、［採る］で替わる行が光る。行が見つからない提案は、どこも光らない", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const shifted = { kind: "proposal", id: "e-shift", time: "2026-12-10T05:00:00Z", proposer: "henshu", file: "本文/第1話 手紙.txt", line: 2, original: "姉は笑った。", target: "姉", suggestion: "兄", reason: "前の話では兄", category: "編集部の直し", lineText: "姉は笑った。", bodyLine: 1, bodyLineAt: 1 };
  const gone = { ...shifted, id: "e-gone", line: 3, original: "弟は泣いた。", target: "弟", suggestion: "妹", reason: "弟はいない", lineText: "弟は泣いた。", bodyLine: 2, bodyLineAt: 2 };
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: "// あとで直す\n姉の灯台。\n姉は笑った。\n", [LEDGER]: `${JSON.stringify(shifted)}\n${JSON.stringify(gone)}\n` });
  const focus = page.locator(".note-focus");
  await page.locator(".note-group .note-editor", { hasText: "弟はいない" }).locator(".proposal-why").click();
  await expect(focus.locator(".note-focus-text")).toContainText("姉は笑った。");
  await expect(focus.locator(".note-focus-mark")).toHaveCount(0);
  await focus.locator("[data-note-focus-close]").click();

  await page.locator(".note-group .note-editor", { hasText: "前の話では兄" }).locator(".proposal-why").click();
  await expect(focus.locator(".note-focus-line.current")).toHaveText("姉は笑った。");
  await expect(focus.locator(".note-focus-mark")).toHaveText("姉");
  await focus.locator('[data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  expect(await readFakeFile(page, PATH)).toBe("// あとで直す\n姉の灯台。\n兄は笑った。\n");
});
