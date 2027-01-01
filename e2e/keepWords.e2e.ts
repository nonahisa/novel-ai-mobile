import { expect, test, type Page } from "@playwright/test";
import { openWithWorks, pressOnNote, readFakeFile } from "./support/fakeWorks";

/**
 * **指摘対象外**（2026-12-24 作者の答え「一覧と、指摘を見たその場の両方」。絵は `docs/試作/指摘対象外の案/`）：
 * ［校正・メモ］→ 作品を見る → 指摘対象外で見直す・足す・外す。誤字脱字などの指摘の［対象外］で、その場で足す。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第4話 霧の夜.txt`;
const FILE = `${ROOT}/設定/keep_words.json`;
const BODY = "　霧の中で、灯りが二つ見えた。\n　「はよ帰らな、潮が満ちる」\n　「はよせえ」\n";
const WORKS: Record<string, string> = {
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
  [PATH]: BODY,
  [FILE]: JSON.stringify({ schemaVersion: 1, words: [{ word: "あらへん", note: "関西弁", addedAt: "2026-12-01" }, "灯守り"] }),
};
const LIST = `#/keepwords/${encodeURIComponent(ROOT)}`;
const words = async (page: Page) => (JSON.parse((await readFakeFile(page, FILE))!) as { words: (string | { word: string })[] }).words.map((entry) => (typeof entry === "string" ? entry : entry.word));
const finding = (over: Record<string, unknown>) => ({ root: ROOT, path: PATH, line: 2, original: "「はよ帰らな、潮が満ちる」", target: "はよ", suggestion: "早く", reason: "話し言葉がくだけています", confidence: "high", id: "a", ...over });
const seed = (page: Page) =>
  page.addInitScript(
    (list) => {
      if (sessionStorage.getItem("seeded")) return;
      localStorage.setItem("novelai.proposals.typo", JSON.stringify(list));
      sessionStorage.setItem("seeded", "1");
    },
    [finding({}), finding({ id: "b", line: 3, original: "「はよせえ」", target: "はよせえ", suggestion: "早くしろ" }), finding({ id: "c", line: 1, original: "　霧の中で、灯りが二つ見えた。", target: "灯りが", suggestion: "明かりが" })]
  );

test("［作品を見る］の窓から開き、足す・外す。［←］で［校正・メモ］へ戻る", async ({ page }) => {
  await openWithWorks(page, "#/works", WORKS);
  await page.evaluate(([root, path]) => localStorage.setItem("novelai.lastEpisode", JSON.stringify({ root, path })), [ROOT, PATH]);
  await page.locator('#tabbar [data-tab="proposals"]').click();
  await page.locator('[data-note-entry="work"]').click();
  await page.locator("[data-keep-words-root]").click();
  await expect(page.locator(".appbar-title")).toContainText("指摘対象外");
  await expect(page.locator("#keepWordSub")).toHaveText("灯台守の手紙_確認用");
  await expect(page.locator(".keep-words li > span")).toHaveText(["あらへん関西弁", "灯守り"]);

  await page.locator("#addKeepWord").click();
  await page.locator("#dialogInput").fill("は");
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator(".dialog")).toContainText("短すぎます");
  await page.locator("#dialogInput").fill("はよ");
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator(".dialog-message")).toHaveText("「はよ」を指摘しない理由");
  await page.locator("#dialogInput").fill("姉の口癖");
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator(".keep-words li > span")).toHaveText(["あらへん関西弁", "灯守り", "はよ姉の口癖"]);
  expect(await words(page)).toEqual(["あらへん", "灯守り", "はよ"]);

  const remove = page.locator('[data-keep-remove="灯守り"]');
  await remove.click();
  await page.locator('.dialog [data-answer="no"]').click();
  expect(await words(page)).toHaveLength(3);
  await remove.click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(remove).toHaveCount(0);
  expect(await words(page)).toEqual(["あらへん", "はよ"]);
  await page.locator(".appbar-back").click();
  await expect(page).toHaveURL(/#\/proposals$/);
});

test("［校正・メモ］の指摘の［対象外］：語が入り、同じ語を含む指摘も外れる。本文は替わらない", async ({ page }) => {
  await seed(page);
  await openWithWorks(page, "#/proposals", WORKS);
  await expect(page.locator(".note-group .proposal")).toHaveCount(3);
  await page.locator('.note-group [data-proposal="a"]').click();
  await expect(page.locator(".note-focus-item .proposal-actions button")).toHaveText(["対象外", "見送る", "採る"]);
  await pressOnNote(page, page.locator('.note-group [data-proposal="a"]'), "[data-keep-word]");
  await expect(page.locator("#toast")).toHaveText("「はよ」を指摘対象外にしました（ほかの指摘 1件も外しました）");
  await expect(page.locator(".note-group .proposal")).toHaveCount(1);
  expect(await words(page)).toEqual(["あらへん", "灯守り", "はよ"]);
  expect(await readFakeFile(page, PATH)).toBe(BODY);
});

test("話の画面の横の板からも［対象外］にできる", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page);
  await openWithWorks(page, `#/episode/${encodeURIComponent(ROOT)}/${encodeURIComponent("本文/第4話 霧の夜.txt")}`, WORKS);
  await page.locator("#boardToggle").click();
  await expect(page.locator("#msBoard .proposal")).toHaveCount(3);
  // 狭い板でも、3つの押し口の字が折れず、板からはみ出さない
  const board = (await page.locator("#msBoardBody").boundingBox())!;
  for (const button of await page.locator('#msBoard [data-proposal="a"] .proposal-actions button').all()) {
    const box = (await button.boundingBox())!;
    expect(box.height).toBeLessThan(50);
    expect(box.x + box.width).toBeLessThanOrEqual(board.x + board.width);
  }
  await page.locator('#msBoard [data-keep-word="a"]').click();
  await expect(page.locator("#msBoard .proposal")).toHaveCount(1);
  expect(await words(page)).toContain("はよ");
  await expect(page.locator("#msEditor")).toHaveValue(BODY);
});

test("壊れた記録・編集部の作品では、書き換える押し口を出さない", async ({ page }) => {
  await openWithWorks(page, LIST, { ...WORKS, [FILE]: "{壊れ" });
  await expect(page.locator("#keepWordSlot .flag")).toContainText("読み込めませんでした");
  await expect(page.locator("#addKeepWord")).toBeHidden();
  expect(await readFakeFile(page, FILE)).toBe("{壊れ");
  await openWithWorks(page, LIST, { ...WORKS, [`${ROOT}/.aiwriter/editor-share-manifest.json`]: "{}" });
  await expect(page.locator(".keep-words li")).toHaveCount(2);
  await expect(page.locator("[data-keep-remove]")).toHaveCount(0);
  await expect(page.locator("#addKeepWord")).toBeHidden();
});
