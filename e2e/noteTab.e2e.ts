import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, backToNotes, openWithWorks, pressOnNote, readFakeFile } from "./support/fakeWorks";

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
  await expect(row.locator(".proposal-line mark")).toHaveText("霧");
  await expect(row.locator(".proposal-fix")).toHaveText("霧 → 靄");
  await pressOnNote(page, row, '[data-editor-decide="accepted"]');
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
test("電話の幅：行を押すと全画面で、上に本文（選んだ字に蛍光ペン）、下にその1件とボタン。［採る］で直して次の1件へ。［‹ 一覧］で閉じる", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  // 最後に開いた話は、指摘が無くなっても付箋が一覧に残る
  await page.addInitScript(([root, path]) => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root, path })), [ROOT, PATH]);
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${editor}\n` });
  await page.evaluate(() => localStorage.setItem("novelai.github.login", "sakka"));
  await page.locator(".note-group .note-editor").click();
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

  await page.locator(".note-group .note-editor").click();
  await page.locator('.note-focus [data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  await expect(focus.locator(".note-focus-mark")).toHaveText("// 確認：灯台の高さ");
  expect(await readFakeFile(page, PATH)).toBe("姉から手紙がが届いた。\n靄が出た。\n// 確認：灯台の高さ\n");
});

// 引継ぎ書 159章：付箋の行を本文から消す
test("付箋の［済み］：確かめてから、その行だけを本文から消す。やめれば何も変わらない。下の行の指摘は続けて［採る］で当たる", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const body = "霧が出た。\n// 確認：灯台の高さ\n姉から手紙がが届いた。\n";
  await page.addInitScript((item) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.setItem("novelai.proposals.typo", JSON.stringify([item]));
    localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root: item.root, path: item.path }));
    sessionStorage.setItem("seeded", "1");
  }, { ...ai, line: 3 });
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: body });
  const memo = page.locator(".note-group .note-memo");
  await pressOnNote(page, memo, "[data-memo-done]");
  await expect(page.locator(".dialog-message")).toHaveText("「// 確認：灯台の高さ」を本文から消します。");
  await page.locator('.dialog [data-answer="no"]').click();
  await expect(page.locator(".note-focus")).toBeVisible();
  expect(await readFakeFile(page, PATH)).toBe(body);

  await page.locator(".note-focus [data-memo-done]").click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("付箋を消しました");
  // 次の1件（1つ上の行へ詰まった、AI の指摘）が出る
  await expect(page.locator(".note-focus .note-focus-mark")).toHaveText("がが");
  await expect(memo).toHaveCount(0);
  expect(await readFakeFile(page, PATH)).toBe("霧が出た。\n姉から手紙がが届いた。\n");

  await pressOnNote(page, page.locator('.note-group [data-note-kind="ai"]'), "[data-accept]");
  await expect(page.locator("#toast")).toHaveText("本文を直しました");
  expect(await readFakeFile(page, PATH)).toBe("霧が出た。\n姉から手紙が届いた。\n");
});

const pressBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("backbutton")));

/** AI の指摘（1行目）・編集者の提案（2行目）・付箋（3行目）の3件 */
async function openThree(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.addInitScript((item) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.setItem("novelai.proposals.typo", JSON.stringify([item]));
    sessionStorage.setItem("seeded", "1");
  }, ai);
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: BODY, [LEDGER]: `${editor}\n` });
  await page.evaluate(() => localStorage.setItem("novelai.github.login", "sakka"));
  await expect(page.locator(".note-group .note-row")).toHaveCount(3);
}

// 2026-12-12 作者が選んだ絵（`docs/試作/校正・メモの並びの案`）。引継ぎ書 346章
test("種類は行の頭のアイコン（名前つき）で分かる", async ({ page }) => {
  await openThree(page, 360, 760);
  const icons = page.locator(".note-group .note-row > .note-icon");
  expect(await icons.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")))).toEqual(["誤字脱字", "編集者の提案", "付箋"]);
  await expect(page.locator(".note-group .note-row button:visible")).toHaveCount(0);
});

test("電話の幅：矢印でその話の次・前の1件へ。［一覧］でも端末の［戻る］でも、何も選ばずに一覧へ戻れる", async ({ page }) => {
  await openThree(page, 360, 760);
  const focus = page.locator(".note-focus");
  await page.locator(".note-group .note-row").first().click();
  await expect(focus.locator(".note-count")).toHaveText("1 / 3");
  await expect(focus.locator(".note-focus-mark")).toHaveText("がが");
  await expect(focus.locator('[data-note-step="-1"]')).toBeDisabled();
  await focus.locator('[data-note-step="1"]').click();
  await expect(focus.locator(".note-count")).toHaveText("2 / 3");
  await expect(focus.locator(".note-focus-mark")).toHaveText("霧");
  await focus.locator('[data-note-step="1"]').click();
  await expect(focus.locator(".note-count")).toHaveText("3 / 3");
  await expect(focus.locator('[data-note-step="1"]')).toBeDisabled();
  await focus.locator('[data-note-step="-1"]').click();
  await expect(focus.locator(".note-focus-mark")).toHaveText("霧");
  await focus.getByText("一覧", { exact: true }).click();
  await expect(focus).toHaveCount(0);
  await expect(page.locator(".note-group .note-row")).toHaveCount(3);

  await page.locator(".note-group .note-row").first().click();
  await expect(focus).toBeVisible();
  await pressBack(page);
  await expect(focus).toHaveCount(0);
  await expect(page).toHaveURL(/#\/proposals$/);
  // 見ただけでは何も変わらない
  expect(await readFakeFile(page, PATH)).toBe(BODY);
  expect(await readFakeFile(page, LEDGER)).toBe(`${editor}\n`);
});

test("iPad の横：左に一覧を残したまま、右に本文と押した1件。矢印で送ると一覧の印も移り、［採る］で本文が直る", async ({ page }) => {
  await openThree(page, 1133, 744);
  const rows = page.locator(".note-group .note-row");
  await rows.first().click();
  const focus = page.locator(".note-focus");
  await expect(focus.locator(".note-focus-mark")).toHaveText("がが");
  await expect(rows.first()).toHaveClass(/\bon\b/);
  const list = (await page.locator("#proposalSlot").boundingBox())!;
  const pane = (await focus.boundingBox())!;
  const tabs = (await page.locator("#tabbar").boundingBox())!;
  expect(pane.x).toBeGreaterThanOrEqual(list.x + list.width);
  expect(pane.y + pane.height).toBeLessThanOrEqual(tabs.y + 1);
  // 一覧と本文だけを送り、ページは動かない
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
  await focus.locator('[data-note-step="1"]').click();
  await expect(focus.locator(".note-focus-mark")).toHaveText("霧");
  await expect(rows.nth(1)).toHaveClass(/\bon\b/);
  await expect(rows.first()).not.toHaveClass(/\bon\b/);
  await rows.first().click();
  await expect(focus.locator(".note-focus-mark")).toHaveText("がが");
  await focus.locator("[data-accept]").click();
  await expect(page.locator("#toast")).toHaveText("本文を直しました");
  await expect(rows).toHaveCount(2);
  await expect(page).toHaveURL(/#\/proposals$/);
  expect(await readFakeFile(page, PATH)).toBe(BODY.replace("がが", "が"));
});

// 2026-12-23 作者の答え「電話と同じ形」
test("iPad の縦は電話と同じ形：一覧にボタンは無く、行を押すと全画面で本文とその1件", async ({ page }) => {
  await openThree(page, 744, 1133);
  await expect(page.locator(".note-group .note-row button:visible")).toHaveCount(0);
  await page.locator(".note-group .note-editor").click();
  const focus = page.locator(".note-focus");
  await expect(focus.locator(".note-focus-mark")).toHaveText("霧");
  expect(await focus.boundingBox()).toEqual({ x: 0, y: 0, width: 744, height: 1133 });
  await focus.getByText("一覧", { exact: true }).click();
  await expect(focus).toHaveCount(0);
  await expect(page).toHaveURL(/#\/proposals$/);
});

// 2026-12-23 作者の答え「決めたら次の1件を出す」（12-08 の「いまのまま一覧に戻る」から変わった）
for (const [name, width, height] of [["電話", 360, 760], ["iPad の縦", 744, 1133], ["iPad の横", 1133, 744]] as const) {
  test(`${name}：決めると次の1件が出て、最後の1件を決めると閉じる。種類が混ざっていても本文の順`, async ({ page }) => {
    await page.addInitScript(([root, path]) => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root, path })), [ROOT, PATH]);
    await openThree(page, width, height);
    await page.locator(".note-group .note-row").first().click();
    const focus = page.locator(".note-focus");
    await focus.locator("[data-accept]").click();
    await expect(focus.locator(".note-focus-mark")).toHaveText("霧");
    await expect(focus.locator(".note-count")).toHaveText("1 / 2");
    await focus.locator('[data-editor-decide="rejected"]').click();
    await expect(focus.locator(".note-focus-mark")).toHaveText("// 確認：灯台の高さ");
    await focus.locator("[data-memo-done]").click();
    await page.locator('.dialog [data-answer="yes"]').click();
    await expect(focus).toHaveCount(0);
    await expect(page.locator(".note-group .note-row")).toHaveCount(0);
    expect(await readFakeFile(page, PATH)).toBe("姉から手紙が届いた。\n霧が出た。\n");
  });
}

test("途中の1件を決めると、前の1件でなく次へ。続きが無ければ一覧へ戻り、前の1件は残る", async ({ page }) => {
  await openThree(page, 360, 760);
  await page.locator(".note-group .note-row").nth(1).click();
  const focus = page.locator(".note-focus");
  await focus.locator('[data-editor-decide="rejected"]').click();
  await expect(focus.locator(".note-focus-mark")).toHaveText("// 確認：灯台の高さ");
  await focus.locator("[data-memo-done]").click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(focus).toHaveCount(0);
  await expect(page.locator(".note-group .note-row")).toHaveCount(1);
  expect(await readFakeFile(page, PATH)).toBe("姉から手紙がが届いた。\n霧が出た。\n");
});

test("［採る］の2度押しで、次の1件まで採らない（出てすぐは押せず、少しして押せる）", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const second = { ...ai, id: "a2", original: "霧がが出た。", line: 2 };
  await page.addInitScript((list) => localStorage.setItem("novelai.proposals.typo", JSON.stringify(list)), [ai, second]);
  await openWithWorks(page, "#/proposals", { ...FAKE_WORKS, [PATH]: "姉から手紙がが届いた。\n霧がが出た。\n" });
  await page.locator(".note-group .note-row").first().click();
  const focus = page.locator(".note-focus");
  await expect(focus.locator(".note-count")).toHaveText("1 / 2");
  // 次の1件が出たその瞬間に、同じ所をもう一度押す（いちばん当たりやすい2度押し）
  await page.evaluate(() => {
    const press = () => document.querySelector<HTMLElement>(".note-focus [data-accept]")!.click();
    new MutationObserver((_, watcher) => {
      if (document.querySelector('.note-focus [data-accept="a2"]')) {
        watcher.disconnect();
        press();
        (window as { __pressed?: boolean }).__pressed = true;
      }
    }).observe(document.querySelector("#proposalsRoot")!, { childList: true, subtree: true });
    press();
  });
  await page.waitForFunction(() => (window as { __pressed?: boolean }).__pressed === true);
  await expect(focus.locator('[data-accept="a2"]')).toBeEnabled();
  expect(await readFakeFile(page, PATH)).toBe("姉から手紙が届いた。\n霧がが出た。\n");
  await focus.locator('[data-accept="a2"]').click();
  await expect(focus).toHaveCount(0);
  expect(await readFakeFile(page, PATH)).toBe("姉から手紙が届いた。\n霧が出た。\n");
});

test("頭の［AI で見る］［作品を見る］：下から窓が出て、［閉じる］・背景・端末の［戻る］で閉じる", async ({ page }) => {
  await openThree(page, 360, 760);
  await page.evaluate(([root, path]) => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root, path })), [ROOT, PATH]);
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator('#tabbar [data-tab="proposals"]').click();
  const sheet = page.locator(".note-sheet");
  const episode = page.locator('[data-note-entry="episode"]');
  await episode.click();
  await expect(sheet.locator("h2")).toHaveText("AI で見る・第1話 手紙");
  await expect(sheet.locator("[data-check]")).toHaveText(["誤字脱字", "推敲", "異字同訓", "プロット逸脱", "矛盾検知", "伏線検知", "伏線回収確認"]);
  await sheet.locator('[data-answer="no"]').click();
  await expect(sheet).toHaveCount(0);
  await episode.click();
  await sheet.click({ position: { x: 100, y: 60 } });
  await expect(sheet).toHaveCount(0);
  await page.locator('[data-note-entry="work"]').click();
  await expect(sheet.locator(".note-sheet-grid button")).toHaveText(["表記ゆれ", "伏線一覧", "位置関係", "指摘対象外"]);
  await pressBack(page);
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/#\/proposals$/);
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
  await page.locator(".note-group .note-editor").click();
  await expect(page.locator(".note-focus .note-focus-mark")).toHaveText("姉");
  await page.locator('.note-focus [data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  expect(await readFakeFile(page, PATH)).toBe("兄から手紙がが届いた。\n霧が出た。\n// 確認：灯台の高さ\n");

  // 2件目：同じ行の AI の指摘。行は「兄から…」に変わっているが、直す字「がが」に蛍光ペンが付き、採れる
  await backToNotes(page);
  await page.locator(".note-group .note-row.proposal").click();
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
  test.slow();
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
  await pressOnNote(page, page.locator(".note-group .note-editor"), '[data-editor-decide="accepted"]');
  // 読みを1つずつ遅らせているので、CI ではどちらも9秒ほどかかる（10秒の待ちで、2026-12-25 の CI が2件落ちた）
  await expect(page.locator("#toast")).toHaveText("採りました", { timeout: 25_000 });
  await pressOnNote(page, page.locator(".note-group .note-row.proposal").first(), "[data-accept]");
  await expect(page.locator("#toast")).toHaveText("本文を直しました", { timeout: 25_000 });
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
  await page.locator(".note-group .note-editor", { hasText: "弟はいない" }).click();
  await expect(focus.locator(".note-focus-text")).toContainText("姉は笑った。");
  await expect(focus.locator(".note-focus-mark")).toHaveCount(0);
  await focus.locator("[data-note-focus-close]").click();

  await page.locator(".note-group .note-editor", { hasText: "前の話では兄" }).click();
  await expect(focus.locator(".note-focus-line.current")).toHaveText("姉は笑った。");
  await expect(focus.locator(".note-focus-mark")).toHaveText("姉");
  await focus.locator('[data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  expect(await readFakeFile(page, PATH)).toBe("// あとで直す\n姉の灯台。\n兄は笑った。\n");
});
