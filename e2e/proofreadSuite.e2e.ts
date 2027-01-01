import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **上のバーの［校正］：印を付けた校正をまとめて実行**（2026-12-14 作者の答え「案の2」・念押し「校正で選んだ内容は覚えてください」。
 * 引継ぎ書 332章）。窓で選ぶ → まとめ実行の画面 → 有料の確認の窓は1回だけ → 校正ごとの1行 → 指摘は［提案］へ。
 * Anthropic は偽物（どこにも送らない）。鍵は作り物。作品は作り物（`_確認用`）だけ
 */
const FIRST = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = "姉から手紙がが届いた。\n";
const WORKS = { ...FAKE_WORKS, [FIRST]: BODY };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

async function setUpClaude(page: Page): Promise<void> {
  await page.route("https://api.anthropic.com/v1/models**", (route) =>
    route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }] }) })
  );
  await openWithWorks(page, "#/ai", WORKS);
  await page.locator('[data-ai-set="claude"]').click();
  await page.locator("#dialogInput").fill("sk-ant-tukurimono-suite");
  await page.locator('[data-answer="yes"]').click();
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-a"]').click();
  await expect(page.locator("#aiDefault")).toContainText("claude-a");
}

async function openFirstEpisode(page: Page): Promise<void> {
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
}

const checkBox = (page: Page, id: string) => page.locator(`.suite-sheet [data-suite-check="${id}"]`);

test.describe("上のバーの［校正］", () => {
  test("この話で誤字脱字と推敲をまとめて走らせ、確認の窓は1回だけ。校正ごとの1行が出て、指摘は［提案］へ", async ({ page }) => {
    const sent: string[] = [];
    await page.route("https://api.anthropic.com/v1/messages", (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
      const body = route.request().postDataJSON() as { system: string };
      const proofread = body.system.includes("読みにくい");
      sent.push(proofread ? "推敲" : "誤字脱字");
      const issues = proofread
        ? [{ line: 1, original: "姉から手紙がが届いた。", target: "姉から手紙がが届いた。", suggestion: "姉から手紙が届いた。", reason: "冗長", explanation: "「がが」が重なっている", confidence: "high" }]
        : [{ line: 1, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high" }];
      return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ issues }) }], stop_reason: "end_turn" }) });
    });
    await setUpClaude(page);
    await openFirstEpisode(page);

    await page.locator("#episodeProofread").click();
    await expect(page.locator(".suite-sheet")).toBeVisible();
    await expect(page.locator('[data-suite-scope="episode"]')).toHaveAttribute("aria-pressed", "true");
    // 表記ゆれは作品全体のときだけ
    await expect(checkBox(page, "notation")).toBeHidden();
    // はじめの印（統合の既定）：誤字脱字・推敲・矛盾検知。矛盾検知を外す
    await expect(checkBox(page, "contradiction")).toBeChecked();
    await checkBox(page, "contradiction").uncheck();
    await expect(page.locator("#suiteRun")).toHaveText("まとめて実行（2）");
    await page.locator("#suiteRun").click();

    await expect(page).toHaveURL(/#\/suite\//);
    await expect(page.locator(".appbar-title")).toContainText("この話を校正");
    await expect(page.locator('[data-suite-row="typo"]')).toContainText("1回・Claude・claude-a");
    await expect(page.locator('[data-suite-row="proofread"]')).toContainText("1回");
    // 料金は呼ぶ AI ごとに回数を足す（誤字脱字1回＋推敲1回）
    await expect(page.locator(".estimate")).toContainText("AIを 2 回呼びます");
    await page.locator("#suiteGo").click();
    // 確認の窓は1枚。誤字脱字と推敲を同じ組に並べる
    await expect(page.locator(".paid-confirm")).toHaveCount(1);
    await expect(page.locator(".paid-group-name")).toHaveText("誤字脱字・推敲");
    await page.locator('[data-answer="yes"]').click();
    await expect(page.locator("#suiteProgress")).toHaveText("済みました");
    // 2つ目の校正の前に、もう一度訊かない
    await expect(page.locator(".paid-confirm")).toHaveCount(0);
    expect(sent).toEqual(["誤字脱字", "推敲"]);
    await expect(page.locator('[data-suite-result="typo"]')).toContainText("指摘 1件");
    await expect(page.locator('[data-suite-result="proofread"]')).toContainText("指摘 1件");

    await page.locator('#suiteAfter [data-tab="proposals"]').click();
    await expect(page.locator(".proposal")).toHaveCount(2);
  });

  /** 偽の Anthropic：1話目（「がが」）だけに、誤字脱字と推敲の指摘を1件ずつ返す。送った本文を控える */
  const answerFirstOnly = async (page: Page, bodies: string[], onSend?: () => Promise<void>) => {
    await page.route("https://api.anthropic.com/v1/messages", async (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
      const body = route.request().postDataJSON() as { system: string };
      const text = JSON.stringify(body);
      bodies.push(text);
      await onSend?.();
      const proofread = body.system.includes("読みにくい");
      const issues = !text.includes("姉から手紙がが届いた")
        ? []
        : proofread
          ? [{ line: 1, original: "姉から手紙がが届いた。", target: "姉から手紙がが届いた。", suggestion: "姉から手紙が届いた。", reason: "冗長", explanation: "「がが」が重なっている", confidence: "high" }]
          : [{ line: 1, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high" }];
      return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ issues }) }], stop_reason: "end_turn" }) });
    });
  };

  test("作品全体：競合が残っている話は外して全話を順に。確認の窓は1回で話数を出し、終わりに［表記ゆれ］の口", async ({ page }) => {
    const bodies: string[] = [];
    await answerFirstOnly(page, bodies);
    await setUpClaude(page);
    await openFirstEpisode(page);
    await page.locator("#episodeProofread").click();
    await page.locator('[data-suite-scope="work"]').click();
    await checkBox(page, "proofread").uncheck();
    await checkBox(page, "contradiction").uncheck();
    await expect(page.locator("#suiteRun")).toHaveText("まとめて実行（2）");
    await page.locator("#suiteRun").click();

    await expect(page.locator(".appbar-title")).toContainText("作品全体を校正");
    await expect(page.locator(".estimate")).toContainText("3話（競合が残っている 1話は除外）");
    await expect(page.locator('[data-suite-row="notation"]')).toContainText("AI は使いません");
    await expect(page.locator('[data-suite-row="typo"]')).toContainText("3回");
    await page.locator("#suiteGo").click();
    await expect(page.locator(".paid-confirm")).toHaveCount(1);
    await expect(page.locator(".paid-confirm")).toContainText("（3話）");
    await page.locator('[data-answer="yes"]').click();
    await expect(page.locator("#suiteProgress")).toHaveText("済みました");
    expect(bodies).toHaveLength(3);
    // 競合が残っている話（第4話 港）の本文は送らない
    for (const body of bodies) expect(body).not.toContain("<<<<<<<");
    await expect(page.locator('[data-suite-result="typo"]')).toContainText("指摘 1件");
    await page.locator("#suiteNotation").click();
    await expect(page).toHaveURL(/#\/notation\//);
  });

  test("iOS で裏に回したら：いまの1回で止め、済んだ分は走らせ直さず、残りを数え直して確認からやり直す。終わりの1行は止める前の分も入れる", async ({ page }) => {
    await page.addInitScript(() => ((globalThis as { __novelaiTestPauseWhenHidden?: boolean }).__novelaiTestPauseWhenHidden = true));
    const bodies: string[] = [];
    let hideOnce = true;
    await answerFirstOnly(page, bodies, async () => {
      if (!hideOnce) return;
      hideOnce = false;
      // 1回目を頼んでいるあいだに、裏に回す
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    });
    await setUpClaude(page);
    await openFirstEpisode(page);
    await page.locator("#episodeProofread").click();
    await page.locator('[data-suite-scope="work"]').click();
    await checkBox(page, "notation").uncheck();
    await checkBox(page, "contradiction").uncheck();
    await page.locator("#suiteRun").click();
    await page.locator("#suiteGo").click();
    await page.locator('[data-answer="yes"]').click();

    await expect(page.locator("#suitePaused")).toContainText("アプリがバックグラウンドに移ったため、「誤字脱字」の途中で停止しました");
    await expect(page.locator("#suitePaused")).toContainText("続きを実行しますか");
    expect(bodies).toHaveLength(1);
    // 残り：誤字脱字は2話、推敲は3話
    await expect(page.locator('[data-suite-row="typo"]')).toContainText("2回");
    await expect(page.locator('[data-suite-row="proofread"]')).toContainText("3回");
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.locator("#suiteGo").click();
    // 払う前に、もう一度確かめる
    await expect(page.locator(".paid-confirm")).toHaveCount(1);
    await page.locator('[data-answer="yes"]').click();
    await expect(page.locator("#suiteProgress")).toHaveText("済みました");
    expect(bodies).toHaveLength(6);
    // 1話目の誤字脱字は止める前に見た分。終わりの1行にも入る
    await expect(page.locator('[data-suite-result="typo"]')).toContainText("指摘 1件");
    await expect(page.locator('[data-suite-result="proofread"]')).toContainText("指摘 1件");
    await page.locator('#suiteAfter [data-tab="proposals"]').click();
    await expect(page.locator(".proposal")).toHaveCount(2);
  });

  test("選んだ印と「この話／作品全体」は覚え、開き直しても同じ形で出る（［やめる］でも残す）", async ({ page }) => {
    await setUpClaude(page);
    await openFirstEpisode(page);
    await page.locator("#episodeProofread").click();
    await page.locator('[data-suite-scope="work"]').click();
    await expect(checkBox(page, "notation")).toBeVisible();
    await expect(checkBox(page, "notation")).toBeChecked();
    await checkBox(page, "proofread").uncheck();
    await checkBox(page, "ijidokun").check();
    await page.locator('.suite-sheet [data-answer="no"]').click();
    await expect(page.locator(".suite-sheet")).toHaveCount(0);

    await page.reload();
    await expect(page.locator("#msEditor")).toBeVisible();
    await page.locator("#episodeProofread").click();
    await expect(page.locator('[data-suite-scope="work"]')).toHaveAttribute("aria-pressed", "true");
    await expect(checkBox(page, "proofread")).not.toBeChecked();
    await expect(checkBox(page, "ijidokun")).toBeChecked();
    await expect(checkBox(page, "typo")).toBeChecked();
    // この話へ戻すと、この話の印（はじめの印）のまま
    await page.locator('[data-suite-scope="episode"]').click();
    await expect(checkBox(page, "proofread")).toBeChecked();
    await expect(checkBox(page, "ijidokun")).not.toBeChecked();
  });

  test("AI が無ければ、校正の印は灰色で、まとめて実行は押せない（印は消さない）。灰色を押すと訳と［AIの設定］", async ({ page }) => {
    await openWithWorks(page, "#/works", WORKS);
    await openFirstEpisode(page);
    await page.locator("#episodeProofread").click();
    await expect(checkBox(page, "typo")).toHaveAttribute("aria-disabled", "true");
    await expect(checkBox(page, "typo")).toBeChecked();
    await expect(page.locator("#suiteRun")).toBeDisabled();
    await expect(page.locator("#suiteRun")).toHaveText("まとめて実行（0）");
    // 行き止まりにしない：押すと窓を閉じて訳を出し、［AIの設定］で AI の画面へ。印は変わらない
    // 灰色の行は aria-disabled なので、Playwright は押す前の確かめで待ち続ける。本物の画面では押せる（aria-disabled は押すのを止めない）
    await page.locator('.suite-sheet [data-suite-off="typo"]').click({ force: true });
    await expect(page.locator(".suite-sheet")).toHaveCount(0);
    await expect(page.locator(".dialog")).toContainText("誤字脱字");
    await page.locator('[data-answer="yes"]').click();
    await expect(page).toHaveURL(/#\/ai/);
    expect(await page.evaluate(() => localStorage.getItem("novelai.proofreadSuite"))).toBeNull();
  });
});
