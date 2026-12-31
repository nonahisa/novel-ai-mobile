import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { FAKE_WORKS, openWithWorks, pressOnNote, readFakeFile } from "./support/fakeWorks";

/**
 * **作者の側：校閲中の鍵を外す**（設計書 13.5。段 4-3）。作者はいつでも外せる（外し忘れで作者が書けなくならない）。
 * 話の一覧で「校閲中」の話を長押し →［校閲の鍵を外す］→ 確かめ → 台帳に「外す」の行が足され、「校閲中」の札が消える。
 * 作品は作り物（`_確認用`）だけ
 */
const LOCKS = "灯台守_確認用/.aiwriter/locks/locks.jsonl";
const ACQUIRE = `${JSON.stringify({ kind: "acquire", file: "本文/第1話 手紙.txt", holder: "henshu", holderKind: "editor", time: "2026-12-08T05:00:00.000Z", note: "校閲中" })}\n`;

test("校閲中の話を長押しすると［校閲の鍵を外す］があり、外すと台帳に行が足されて札が消える", async ({ page }) => {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [LOCKS]: ACQUIRE });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  const first = page.locator(".ep-list .ep").first();
  await expect(first).toContainText("校閲中");
  await first.click({ button: "right" });
  await page.locator(".dialog-choices button", { hasText: "校閲の鍵を外す" }).click();
  const ask = page.locator(".dialog[role=alertdialog]");
  await expect(ask.locator(".dialog-message")).toContainText("校閲中を外します");
  await ask.locator('[data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("校閲中を外しました");
  const lines = (await readFakeFile(page, LOCKS)).trim().split("\n");
  expect(lines[0]).toBe(ACQUIRE.trim());
  expect(JSON.parse(lines[1]!)).toMatchObject({ kind: "release", file: "本文/第1話 手紙.txt", holderKind: "author" });
  await expect(page.locator(".ep-list .ep").first()).not.toContainText("校閲中");
});

test("校閲中でない話の長押しには［校閲の鍵を外す］を出さない", async ({ page }) => {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [LOCKS]: ACQUIRE });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").nth(1).click({ button: "right" });
  await expect(page.locator(".dialog-choices")).toHaveCount(1);
  await expect(page.locator(".dialog-choices button", { hasText: "校閲の鍵を外す" })).toHaveCount(0);
});

/** 編集部の写し（招待から受け取った作品の代わりに、写しの印で編集部の作品にする） */
const COPY = "霧笛の写し_確認用";
const COPY_EPISODE = `${COPY}/本文/第1話 霧笛.txt`;
const COPY_WORKS = {
  ...FAKE_WORKS,
  [`${COPY}/.aiwriter/config.json`]: JSON.stringify({ workTitle: COPY }),
  [`${COPY}/.aiwriter/editor-share-manifest.json`]: "{}",
  [COPY_EPISODE]: "霧笛が鳴った。\n姉は灯台へ登った。\n",
};

test("編集部：原稿で字を選び［…］→［修正提案］で、案と理由を訊いて台帳と編集履歴に置く。本文は書き換えない", async ({ page }) => {
  await openWithWorks(page, "#/works", COPY_WORKS);
  await page.evaluate(() => {
    localStorage.setItem("novelai.editorMode", "on");
    localStorage.setItem("novelai.github.login", "henshu");
  });
  await page.evaluate(() => (location.hash = "#/other"));
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: COPY }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("textarea#msEditor");
  await expect(editor).toHaveAttribute("readonly", "");
  await editor.evaluate((el: HTMLTextAreaElement) => {
    const at = el.value.indexOf("灯台");
    el.setSelectionRange(at, at + 2);
  });
  await page.locator("#episodeMore").click();
  await page.locator(".dialog-choices button", { hasText: "修正提案" }).click();
  await expect(page.locator(".dialog .dialog-message")).toContainText("修正提案（1/2）");
  await page.locator("#dialogInput").fill("燈台");
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator(".dialog .dialog-message")).toContainText("修正提案（2/2）");
  await page.locator("#dialogInput").fill("旧字で");
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toContainText("2行目に提案を置きました");
  const ledger = JSON.parse((await readFakeFile(page, `${COPY}/.aiwriter/proposals/proposals.jsonl`)).trim());
  expect(ledger).toMatchObject({ kind: "proposal", proposer: "henshu", file: "本文/第1話 霧笛.txt", line: 2, target: "灯台", suggestion: "燈台", reason: "旧字で" });
  expect(JSON.parse((await readFakeFile(page, `${COPY}/.aiwriter/history/edits.jsonl`)).trim())).toMatchObject({ actor: "editor", action: "修正を提案した" });
  expect(await readFakeFile(page, COPY_EPISODE)).toBe("霧笛が鳴った。\n姉は灯台へ登った。\n");
});

test("作者：［校正・メモ］の編集者の提案を［採る］と本文のその所が替わり、決定の行が足される", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const root = "灯台守_確認用";
  const path = `${root}/本文/第1話 手紙.txt`;
  const proposal = { kind: "proposal", id: "e1", time: "2026-12-08T05:00:00Z", proposer: "henshu", file: "本文/第1話 手紙.txt", line: 1, original: "姉から手紙が届いた。", target: "姉", suggestion: "兄", reason: "人物表に合わせて", category: "編集部の直し" };
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [path]: "姉から手紙が届いた。\n", [`${root}/.aiwriter/proposals/proposals.jsonl`]: `${JSON.stringify(proposal)}\n` });
  await page.evaluate(() => localStorage.setItem("novelai.github.login", "sakka"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("textarea#msEditor");
  await expect(editor).toHaveValue("姉から手紙が届いた。\n");
  await page.locator("#boardToggle").click();
  const row = page.locator("#msBoardBody .note-editor");
  await expect(row).toContainText("「姉」→「兄」");
  await row.locator('[data-editor-decide="accepted"]').click();
  await expect(page.locator("#toast")).toHaveText("採りました");
  await expect(editor).toHaveValue("兄から手紙が届いた。\n");
  await expect(page.locator("#msBoardBody .note-editor")).toHaveCount(0);
  const lines = (await readFakeFile(page, `${root}/.aiwriter/proposals/proposals.jsonl`)).trim().split("\n");
  expect(JSON.parse(lines[1]!)).toMatchObject({ kind: "decision", proposalId: "e1", status: "accepted", decidedByLogin: "sakka" });
});

test("編集部：［提案］の画面の AI の指摘は［提案として置く］で台帳へ。本文は書き換えない", async ({ page }) => {
  const finding = { root: COPY, path: COPY_EPISODE, original: "姉は灯台へ登った。", target: "灯台", suggestion: "燈台", reason: "表記", confidence: "high", line: 2, id: "t1" };
  await page.addInitScript((list) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("novelai.proposals.typo", JSON.stringify(list));
      localStorage.setItem("novelai.github.login", "henshu");
      // ［校正・メモ］のタブは、いまのモードの作品だけを出す（0.9.1。編集部の作品は編集者モードで）
      localStorage.setItem("novelai.editorMode", "on");
      sessionStorage.setItem("seeded", "1");
    }
  }, [finding]);
  await openWithWorks(page, "#/proposals", COPY_WORKS);
  await expect(page.locator('.note-group [data-accept="t1"]')).toHaveText("提案として置く");
  await pressOnNote(page, page.locator('.note-group [data-proposal="t1"]'), '[data-accept="t1"]:text-is("提案として置く")');
  await expect(page.locator("#toast")).toContainText("提案として置きました");
  expect(JSON.parse((await readFakeFile(page, `${COPY}/.aiwriter/proposals/proposals.jsonl`)).trim())).toMatchObject({ kind: "proposal", category: "誤字脱字", target: "灯台", suggestion: "燈台", proposer: "henshu" });
  expect(await readFakeFile(page, COPY_EPISODE)).toBe("霧笛が鳴った。\n姉は灯台へ登った。\n");
});

test("編集部：何も選ばずに［…］→［メモ］で、その行への意見だけを置く（修正案は空）", async ({ page }) => {
  await openWithWorks(page, "#/works", COPY_WORKS);
  await page.evaluate(() => {
    localStorage.setItem("novelai.editorMode", "on");
    localStorage.setItem("novelai.github.login", "henshu");
  });
  await page.evaluate(() => (location.hash = "#/other"));
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: COPY }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("textarea#msEditor");
  await expect(editor).toHaveAttribute("readonly", "");
  await editor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
  await page.locator("#episodeMore").click();
  await page.locator(".dialog-choices button", { hasText: "メモ" }).click();
  await expect(page.locator(".dialog .dialog-message")).toContainText("「霧笛が鳴った。」の行への意見");
  await page.locator("#dialogInput").fill("ここは良い");
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toContainText("1行目に提案を置きました");
  const ledger = JSON.parse((await readFakeFile(page, `${COPY}/.aiwriter/proposals/proposals.jsonl`)).trim());
  expect(ledger).toMatchObject({ kind: "proposal", line: 1, target: "霧笛が鳴った。", suggestion: "", reason: "ここは良い", category: "編集部のメモ" });
});

// 2026-12-08 作者の答え「隠して入れておく」：本物の GitHub で試すまで、［編集部へ渡す］は会員に出さない（動作確認ページの 13. で入れたときだけ）
test("作者の作品の長押しに［編集部へ渡す］は既定で出ない。隠しの仕切りを入れたときだけ出る", async ({ page }) => {
  await openWithWorks(page, "#/works", FAKE_WORKS);
  const card = page.locator(".work-card", { hasText: "灯台守の手紙_確認用" });
  await card.click({ button: "right" });
  await expect(page.locator(".dialog-choices")).toHaveCount(1);
  await expect(page.locator(".dialog-choices button", { hasText: "登録の解除" })).toHaveCount(1);
  await expect(page.locator(".dialog-choices button", { hasText: "編集部へ渡す" })).toHaveCount(0);
  await page.locator('.dialog-choices [data-answer="no"]').click();

  await page.evaluate(() => localStorage.setItem("novelai.debug.editorShare", "on"));
  await card.click({ button: "right" });
  await expect(page.locator(".dialog-choices button", { hasText: "編集部へ渡す" })).toHaveCount(1);
});

test("動作確認ページの「13. 編集部へ渡す（試し）」で入れ・切りでき、既定は切ってある。入れるときは確かめる", async ({ page }) => {
  await openWithWorks(page, "#/check", FAKE_WORKS);
  await expect(page.locator("#editorShareResult")).toContainText("切ってあります");
  await page.locator("#editorShareToggle").click();
  // 入れる前に、本物の GitHub に作ることを確かめる窓（やめれば入らない）
  const ask = page.locator(".dialog[role=alertdialog]");
  await expect(ask.locator(".dialog-message")).toContainText("本物の GitHub にリポジトリを作り");
  await ask.locator('[data-answer="no"]').click();
  expect(await page.evaluate(() => localStorage.getItem("novelai.debug.editorShare"))).toBeNull();
  await page.locator("#editorShareToggle").click();
  await page.locator('.dialog[role=alertdialog] [data-answer="yes"]').click();
  await expect(page.locator("#editorShareResult")).toContainText("入っています");
  expect(await page.evaluate(() => localStorage.getItem("novelai.debug.editorShare"))).toBe("on");
  await page.locator("#editorShareToggle").click();
  expect(await page.evaluate(() => localStorage.getItem("novelai.debug.editorShare"))).toBeNull();
});

/**
 * **作者の側：校閲中の話の関所**（本体の原稿エディターの帯と同じ。作者の裁定 2026-10-28「基本は書けなくする」・2026-11-07 帯の文。
 * 引継ぎ書 286章）。開くと帯に誰がいつから校閲中かが出て、欄は読むだけ、板の［採る］は断る。外して開き直すと書ける
 */
test("作者：校閲中の話を開くと帯が出て読むだけ。板の［採る］は断る。鍵を外して開き直すと書ける", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
  const BODY = "姉から手紙がが届いた。\n霧が出た。\n";
  await page.addInitScript((path) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("novelai.proposals.typo", JSON.stringify([{ root: "灯台守_確認用", path, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high", line: 1, id: "a1" }]));
      localStorage.setItem("novelai.episodeBoard", "open");
      sessionStorage.setItem("seeded", "1");
    }
  }, EPISODE);
  await openWithWorks(page, "#/works", {
    ...FAKE_WORKS,
    [EPISODE]: BODY,
    [LOCKS]: ACQUIRE,
    "灯台守_確認用/.aiwriter/editing.json": JSON.stringify({ editorLogin: "henshu" }),
  });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const banner = page.locator("#reviewLockBanner");
  await expect(banner).toBeVisible();
  // 時刻は端末の時計で書く（CI は UTC）。字の形は本体の文のまま。年が替わると「2026年」が付く
  await expect(banner).toHaveText(/^この話は校閲中です（編集者 henshu・(2026年)?12月8日 \d{1,2}:00 から）。編集者が返すと書けます。$/);
  const editor = page.locator("textarea#msEditor");
  await expect(editor).toHaveValue(BODY);
  await expect(editor).toHaveAttribute("readonly", "");
  await expect(page.locator("#msTools")).toBeHidden();

  await page.locator("#msBoardBody [data-accept]").click();
  const ask = page.locator(".dialog[role=alertdialog]");
  await expect(ask.locator(".dialog-message")).toContainText(/は編集者が校閲中のため、書き込めません（編集者 henshu・(2026年)?12月8日/);
  await expect(ask.locator(".dialog-message")).toContainText("［校閲の鍵を外す］");
  await ask.locator("button").first().click();
  expect(await readFakeFile(page, EPISODE)).toBe(BODY);
  // 指摘は残る
  await expect(page.locator("#msBoardBody [data-accept]")).toHaveCount(1);

  // 鍵を外して開き直すと書ける（帯は出ない）
  await page.locator(".appbar-back").click();
  const first = page.locator(".ep-list .ep").first();
  await expect(first).toContainText("校閲中");
  await first.click({ button: "right" });
  await page.locator(".dialog-choices button", { hasText: "校閲の鍵を外す" }).click();
  await page.locator('.dialog[role=alertdialog] [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("校閲中を外しました");
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("textarea#msEditor")).toHaveValue(BODY);
  await expect(page.locator("#reviewLockBanner")).toBeHidden();
  await expect(page.locator("textarea#msEditor")).not.toHaveAttribute("readonly", "");
  await page.locator("#msBoardBody [data-accept]").click();
  await expect.poll(() => readFakeFile(page, EPISODE), { timeout: 8000 }).toBe("姉から手紙が届いた。\n霧が出た。\n");
});

/**
 * **作者の側：話を開いたときに、編集者の鍵だけが写しから届く**（本体の作者の裁定 2026-11-07。`editorLockRefresh.ts`。引継ぎ書 290章）。
 * GitHub は偽物（答えを返す時を試験が決める）。合言葉も作り物。動作確認ページの 13. の奥なので、切り替えを入れて見る
 */
async function openWithCopy(page: Page): Promise<{ arrive: () => void; asked: string[] }> {
  let arrive = () => undefined as void;
  const gate = new Promise<void>((resolve) => (arrive = resolve));
  const asked: string[] = [];
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "accept, authorization, x-github-api-version, cache-control, pragma" };
  await page.route("https://api.github.com/repos/sakka/novel-editing/contents/**", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const path = new URL(route.request().url()).pathname;
    asked.push(path.replace(/^.*\/contents\//, ""));
    if (!path.endsWith("/locks.jsonl")) return route.fulfill({ status: 404, headers, body: "" });
    await gate;
    return route.fulfill({ status: 200, headers, contentType: "text/plain", body: ACQUIRE });
  });
  await page.addInitScript(() => {
    localStorage.setItem("novelai.debug.editorShare", "on");
    (globalThis as { __novelaiTestGithubClientId?: string }).__novelaiTestGithubClientId = "Ov-e2e";
  });
  // ブラウザでは合言葉をメモリーにだけ持つので、偽のサインインを通し、そのあとは開き直さずに移る
  const json = (body: object) => ({ headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("https://github.com/login/device/code", (route) =>
    route.fulfill(json({ device_code: "d".repeat(40), user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 }))
  );
  await page.route("https://github.com/login/oauth/access_token", (route) => route.fulfill(json({ access_token: "gho_tukurimono_e2e_0000", token_type: "bearer", scope: "repo" })));
  await page.route("https://api.github.com/user", (route) => route.fulfill(json({ login: "sakka-kakuninyou", id: 4321 })));
  await openWithWorks(page, "#/github", {
    ...FAKE_WORKS,
    "灯台守_確認用/.aiwriter/editing.json": JSON.stringify({ editorLogin: "henshu", remoteUrl: "https://github.com/sakka/novel-editing" }),
  });
  await page.getByRole("button", { name: "サインイン" }).click();
  await expect(page.locator(".gh-state")).toContainText("サインイン済み", { timeout: 10_000 });
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("textarea#msEditor")).toBeVisible();
  await expect(page.locator("#reviewLockBanner")).toBeHidden();
  await expect.poll(() => asked.filter((path) => path.endsWith("locks.jsonl")).length).toBe(1);
  return { arrive, asked };
}

test("作者：開いたあとに編集者の鍵が届くと、［取り込み］を押さなくても帯が出て読むだけになる", async ({ page }) => {
  const { arrive, asked } = await openWithCopy(page);
  arrive();
  await expect(page.locator("#reviewLockBanner")).toBeVisible();
  await expect(page.locator("#reviewLockBanner")).toContainText("この話は校閲中です（編集者 henshu");
  await expect(page.locator("textarea#msEditor")).toHaveAttribute("readonly", "");
  // 開き直しで、もう一度は聞きに行かない（同じ作品は5分に1回まで）
  expect(asked.filter((path) => path.endsWith("locks.jsonl")).length).toBe(1);
  // 話の一覧へ戻れて、「校閲中」の札が出る
  await page.locator(".appbar-back").click();
  await expect(page.locator(".ep-list .ep").first()).toContainText("校閲中");
});

test("作者：打っている最中に編集者の鍵が届いても、欄と打った字はそのまま。知らせだけが出る", async ({ page }) => {
  const { arrive } = await openWithCopy(page);
  const editor = page.locator("textarea#msEditor");
  await editor.click();
  await page.keyboard.type("neko");
  const typed = await editor.inputValue();
  expect(typed).toContain("neko");
  arrive();
  await expect(page.locator("#toast")).toContainText("この話は校閲中です（編集者 henshu");
  await expect(editor).toHaveValue(typed);
  await expect(editor).toBeFocused();
});

/**
 * **作者：届いたあとに上へメモの行を足しても、提案は正しい行に当たる**（本体 1.15.8・統合 #128。引継ぎ書 292章）。
 * 決まりの細かい形は単体（`test/proposalArrivalLine.test.ts`）。ここでは原稿の画面の板から押して、欄の字まで見る
 */
async function openShifted(page: Page, body: string): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  const root = "灯台守_確認用";
  const proposal = { kind: "proposal", id: "e1", time: "2026-12-08T05:00:00Z", proposer: "henshu", file: "本文/第1話 手紙.txt", line: 2, original: "姉は笑った。", target: "姉", suggestion: "兄", reason: "", category: "編集部の直し", lineText: "姉は笑った。", bodyLine: 1, bodyLineAt: 1 };
  await openWithWorks(page, "#/works", {
    ...FAKE_WORKS,
    [`${root}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
    [`${root}/本文/第1話 手紙.txt`]: body,
    [`${root}/.aiwriter/proposals/proposals.jsonl`]: `${JSON.stringify(proposal)}\n`,
  });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("textarea#msEditor")).toHaveValue(body);
  await page.locator("#boardToggle").click();
  await expect(page.locator("#msBoardBody .note-editor")).toHaveCount(1);
}
const pressAccept = (page: Page) => page.locator('#msBoardBody .note-editor [data-editor-decide="accepted"]').click();
/** 話を開いているあいだに、同期などで作品の設定が壊れたことにする（はじめから壊れた作品は、一覧で訳が出て話を開けない） */
async function breakConfig(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("Disc", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const store = db.transaction(["FileStorage"], "readwrite").objectStore("FileStorage");
    const path = "/DATA/works/灯台守_確認用/.aiwriter/config.json";
    await new Promise<void>((resolve, reject) => {
      const get = store.get(path);
      get.onerror = () => reject(get.error);
      get.onsuccess = () => {
        const put = store.put({ ...(get.result as object), content: btoa(JSON.stringify({ memoMarkers: "percent" })) });
        put.onsuccess = () => resolve();
        put.onerror = () => reject(put.error);
      };
    });
    db.close();
  });
}

test("作者：届いたあとに上へメモを足してずれた提案を［採る］と、同じ字のある別の行でなく、届いたときの行が替わる", async ({ page }) => {
  // 2行目（台帳の行）には、同じ「姉」のある別の行が来ている
  await openShifted(page, "// あとで直す\n姉の灯台。\n姉は笑った。\n");
  await pressAccept(page);
  await expect(page.locator("#toast")).toHaveText("採りました");
  await expect(page.locator("textarea#msEditor")).toHaveValue("// あとで直す\n姉の灯台。\n兄は笑った。\n");
  await expect(page.locator("#msBoardBody .note-editor")).toHaveCount(0);
});

test("作者：作品の設定が読めないときは［採る］を断り、設定のせいだと知らせる。本文も提案もそのまま", async ({ page }) => {
  const body = "霧が出た。\n姉は笑った。\n";
  await openShifted(page, body);
  await breakConfig(page);
  await pressAccept(page);
  await expect(page.locator(".dialog .dialog-message")).toContainText("作品の設定ファイル（.aiwriter/config.json）が読めない");
  await page.locator(".dialog [data-answer]").first().click();
  await expect(page.locator("textarea#msEditor")).toHaveValue(body);
  await expect(page.locator("#msBoardBody .note-editor")).toHaveCount(1);
});

/**
 * **作者の側：相手の名前を覚えていなくても、採否を編集部へ返せる**（2026-12-19 本物の GitHub の試しで見つけた。引継ぎ書 335章）。
 * 同じアカウントで作者と編集部を受け持つと、GitHub が持ち主自身の招待を断るので、`editing.json` に相手の名前が残らない。
 * 直す前は［返す］が「渡した相手の名前が分かりません」で止まり、渡し直しても同じ所で止まった。GitHub は偽物・作品は作り物だけ
 */
test("作者：招待が断られて相手の名前が無くても、［返す］で採否が写しへ届く。招き直さない", async ({ page }) => {
  const PROPOSALS = "灯台守_確認用/.aiwriter/proposals/proposals.jsonl";
  const proposal = `${JSON.stringify({ kind: "proposal", id: "p1", time: "2026-12-18T23:41:24.196Z", proposer: "sakka-kakuninyou", file: "本文/第1話 手紙.txt", line: 1, original: "手紙", target: "手紙", suggestion: "てがみ", reason: "", category: "編集部の直し" })}\n`;
  const decision = `${JSON.stringify({ kind: "decision", proposalId: "p1", time: "2026-12-18T23:44:01.442Z", decidedBy: "sakka-kakuninyou", status: "accepted", note: "" })}\n`;
  const sha = (bytes: Buffer) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  const copySha = sha(Buffer.from(proposal, "utf8"));
  const sent: string[] = [];
  const calls: string[] = [];
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  const json = (body: object, status = 200) => ({ status, headers, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("https://api.github.com/repos/sakka/novel-editing**", async (route) => {
    const request = route.request();
    const method = request.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    const path = decodeURIComponent(new URL(request.url()).pathname).replace("/repos/sakka/novel-editing", "");
    calls.push(`${method} ${path}`);
    if (method === "GET" && path === "") return route.fulfill(json({ private: true }));
    if (method === "GET" && path.startsWith("/contents/")) {
      return path.endsWith("/proposals.jsonl") ? route.fulfill({ status: 200, headers, contentType: "text/plain", body: proposal }) : route.fulfill({ status: 404, headers, body: "" });
    }
    if (method === "GET" && path === "/git/ref/heads/main") return route.fulfill(json({ object: { sha: "a".repeat(40) } }));
    if (method === "GET" && path.startsWith("/git/commits/")) return route.fulfill(json({ tree: { sha: "b".repeat(40) } }));
    if (method === "GET" && path.startsWith("/git/trees/")) return route.fulfill(json({ tree: [{ path: ".aiwriter/proposals/proposals.jsonl", type: "blob", sha: copySha }] }));
    if (method === "GET" && path.startsWith("/git/blobs/")) return route.fulfill(json({ content: Buffer.from(proposal, "utf8").toString("base64"), encoding: "base64" }));
    if (method === "POST" && path === "/git/blobs") {
      const bytes = Buffer.from((request.postDataJSON() as { content: string }).content, "base64");
      sent.push(bytes.toString("utf8"));
      return route.fulfill(json({ sha: sha(bytes) }, 201));
    }
    if (method === "POST" && path === "/git/trees") return route.fulfill(json({ sha: "c".repeat(40) }, 201));
    if (method === "POST" && path === "/git/commits") return route.fulfill(json({ sha: "d".repeat(40) }, 201));
    if (method === "PATCH") return route.fulfill(json({ object: { sha: "d".repeat(40) } }));
    return route.fulfill(json({ message: "試験に無い口" }, 500));
  });
  await page.addInitScript(() => {
    localStorage.setItem("novelai.debug.editorShare", "on");
    (globalThis as { __novelaiTestGithubClientId?: string }).__novelaiTestGithubClientId = "Ov-e2e";
  });
  await page.route("https://github.com/login/device/code", (route) =>
    route.fulfill(json({ device_code: "d".repeat(40), user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 }))
  );
  await page.route("https://github.com/login/oauth/access_token", (route) => route.fulfill(json({ access_token: "gho_tukurimono_e2e_0000", token_type: "bearer", scope: "repo" })));
  await page.route("https://api.github.com/user", (route) => route.fulfill(json({ login: "sakka-kakuninyou", id: 4321 })));
  await openWithWorks(page, "#/github", {
    ...FAKE_WORKS,
    // 招待が断られたあとの形：写しの場所だけがあり、相手の名前が無い
    "灯台守_確認用/.aiwriter/editing.json": JSON.stringify({ remoteUrl: "https://github.com/sakka/novel-editing.git" }),
    [PROPOSALS]: proposal + decision,
  });
  await page.getByRole("button", { name: "サインイン" }).click();
  await expect(page.locator(".gh-state")).toContainText("サインイン済み", { timeout: 10_000 });
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  const banner = page.locator(".editor-import", { hasText: "採否を編集部へ返す：1件" });
  await expect(banner).toBeVisible();
  await banner.locator("[data-editor-return]").click();
  await expect(page.locator(".dialog-message")).toHaveText("採否を編集部へ返しました。", { timeout: 10_000 });
  expect(sent).toContain(proposal + decision);
  expect(calls.filter((call) => call.includes("/collaborators/"))).toEqual([]);
  expect(calls.some((call) => call.startsWith("PATCH /git/refs/heads/main"))).toBe(true);
});
