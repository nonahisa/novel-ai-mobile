import { expect, test } from "@playwright/test";
import git from "isomorphic-git";
import nodeFs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FAKE_WORKS, listFakeFiles, openWithWorks, readFakeFile, type FakeFile } from "./support/fakeWorks";

/**
 * **作品の同期の状態**（`src/platform/workSync.ts`。設計書 6章。見本の作品一覧の「送っていない話：1」「同期済み」）。
 * 作り物の作品（`_確認用`）を node の isomorphic-git でリポジトリにし、`.git` ごと端末の置き場（ブラウザの IndexedDB）へ置く
 */

const WORK = "灯台守_確認用";
const author = { name: "確認用", email: "check@example.invalid", timestamp: 1_763_200_000, timezoneOffset: -540 };

/** FAKE_WORKS の作品をリポジトリにして、`.git` を含む全部のファイルを返す（`edits` は記録したあとに書き換える） */
async function workAsRepo(
  edits: Record<string, string> = {},
  remote?: string,
  /** 取ってきたことにする、あちらの版の書き換え（`refs/remotes/origin/main` に置く。道は作品の中） */
  theirs?: Record<string, string>,
  /** 記録する前に足す物（道は置き場の根から） */
  extra: Record<string, string> = {}
): Promise<Record<string, FakeFile>> {
  const tmp = nodeFs.mkdtempSync(path.join(os.tmpdir(), "novelai-sync-"));
  const dir = path.join(tmp, WORK);
  try {
    const own = Object.entries({ ...FAKE_WORKS, ...extra }).filter(([p]) => p.startsWith(`${WORK}/`));
    for (const [p, text] of own) {
      const file = path.join(tmp, p);
      nodeFs.mkdirSync(path.dirname(file), { recursive: true });
      nodeFs.writeFileSync(file, text as string);
    }
    await git.init({ fs: nodeFs, dir, defaultBranch: "main" });
    for (const [p] of own) await git.add({ fs: nodeFs, dir, filepath: p.slice(WORK.length + 1) });
    const base = await git.commit({ fs: nodeFs, dir, message: "はじめ\n", author, committer: author });
    if (theirs) {
      for (const [p, text] of Object.entries(theirs)) {
        nodeFs.writeFileSync(path.join(dir, p), text);
        await git.add({ fs: nodeFs, dir, filepath: p });
      }
      await git.commit({ fs: nodeFs, dir, message: "パソコン\n", author, committer: author, ref: "refs/remotes/origin/main", parent: [base] });
      // 作業の木と索引は「はじめ」に戻す
      for (const [p] of Object.entries(theirs)) {
        const { blob } = await git.readBlob({ fs: nodeFs, dir, oid: base, filepath: p });
        nodeFs.writeFileSync(path.join(dir, p), blob);
        await git.resetIndex({ fs: nodeFs, dir, filepath: p });
      }
    }
    if (remote) await git.setConfig({ fs: nodeFs, dir, path: "remote.origin.url", value: remote });
    for (const [p, text] of Object.entries(edits)) nodeFs.writeFileSync(path.join(tmp, p), text);
    const files: Record<string, FakeFile> = { ...FAKE_WORKS };
    const walk = (folder: string) => {
      for (const name of nodeFs.readdirSync(folder)) {
        const full = path.join(folder, name);
        if (nodeFs.statSync(full).isDirectory()) walk(full);
        else files[path.relative(tmp, full).split(path.sep).join("/")] = { base64: nodeFs.readFileSync(full).toString("base64") };
      }
    };
    walk(dir);
    return files;
  } finally {
    nodeFs.rmSync(tmp, { recursive: true, force: true });
  }
}

test.describe("作品の同期の状態", () => {
  test("送っていない話があれば数と、最後に書いた日をその話の日に。git で持っていない作品には出さない", async ({ page }) => {
    await openWithWorks(page, "#/works", await workAsRepo({ [`${WORK}/本文/第1話 手紙.txt`]: "書き足した。\n" }));
    const card = page.locator(".work-card", { hasText: "灯台守の手紙_確認用" });
    await expect(card.locator("[data-sync-flag]")).toHaveText("未送信の話：1");
    await expect(card).toContainText("最後に書いた日：今日");
    await expect(page.locator(".work-card", { hasText: "雨の駅" }).locator("[data-sync-flag]")).toHaveCount(0);
    await card.click();
    await expect(page.locator("#episodeSlot [data-sync-flag]")).toHaveText("未送信の話：1");
  });

  test("そろっていれば「同期済み」", async ({ page }) => {
    await openWithWorks(page, "#/works", await workAsRepo());
    await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).locator("[data-sync-flag]")).toHaveText("送信済み");
  });
});

/**
 * 作り物の書庫（`書庫_確認用` の1リポジトリに `港_確認用`・`岬_確認用` の2作品。中身は FAKE_WORKS の灯台守の写し）。
 * `edits` は記録したあとに書き換える（道は書庫の中）
 */
async function libraryAsRepo(edits: Record<string, string> = {}, remote?: string): Promise<Record<string, FakeFile>> {
  const LIB = "書庫_確認用";
  const tmp = nodeFs.mkdtempSync(path.join(os.tmpdir(), "novelai-lib-"));
  const dir = path.join(tmp, LIB);
  try {
    const own = Object.entries(FAKE_WORKS).filter(([p]) => p.startsWith(`${WORK}/`));
    const inside: string[] = [];
    for (const name of ["港_確認用", "岬_確認用"]) {
      for (const [p, text] of own) {
        let body = text as string;
        // 作品の題はその作品の名前に（一覧で見分ける）
        if (p.endsWith(".aiwriter/config.json")) body = JSON.stringify({ ...JSON.parse(body), workTitle: name });
        const relative = `${name}/${p.slice(WORK.length + 1)}`;
        const file = path.join(dir, relative);
        nodeFs.mkdirSync(path.dirname(file), { recursive: true });
        nodeFs.writeFileSync(file, body);
        inside.push(relative);
      }
    }
    await git.init({ fs: nodeFs, dir, defaultBranch: "main" });
    for (const p of inside) await git.add({ fs: nodeFs, dir, filepath: p });
    await git.commit({ fs: nodeFs, dir, message: "はじめ\n", author, committer: author });
    if (remote) await git.setConfig({ fs: nodeFs, dir, path: "remote.origin.url", value: remote });
    for (const [p, text] of Object.entries(edits)) nodeFs.writeFileSync(path.join(dir, p), text);
    const files: Record<string, FakeFile> = { ...FAKE_WORKS };
    const walk = (folder: string) => {
      for (const name of nodeFs.readdirSync(folder)) {
        const full = path.join(folder, name);
        if (nodeFs.statSync(full).isDirectory()) walk(full);
        else files[path.relative(tmp, full).split(path.sep).join("/")] = { base64: nodeFs.readFileSync(full).toString("base64") };
      }
    };
    walk(dir);
    return files;
  } finally {
    nodeFs.rmSync(tmp, { recursive: true, force: true });
  }
}

// 2026-11-29 作者の答え「案C」：書庫ごとにまとめ、見出しに同期の札、作品の行に送っていない話の数、見出しを［たたむ］でたためる
test.describe("書庫ごとにまとめた作品一覧", () => {
  test("書庫の見出しに札と最後に書いた日、作品の行にその作品の分の数。1作品だけの作品は後ろにいまの行のまま", async ({ page }) => {
    await openWithWorks(page, "#/works", await libraryAsRepo({ "港_確認用/本文/第1話 手紙.txt": "書き足した。\n" }));
    const section = page.locator('section.library[data-library="書庫_確認用"]');
    await expect(section.locator(".library-title")).toHaveText("書庫_確認用");
    await expect(section.locator(".library-head")).toContainText("2作品");
    await expect(section.locator(".library-head [data-sync-flag]")).toHaveText("未送信の話：1");
    await expect(section.locator(".library-head")).toContainText("最後に書いた日：今日");
    await expect(section.locator(".work-card", { hasText: "港_確認用" }).locator("[data-work-unsent]")).toHaveText("未送信の話：1");
    await expect(section.locator(".work-card", { hasText: "岬_確認用" }).locator("[data-work-unsent]")).toHaveCount(0);
    // 書庫の中の作品の行には、同期の札を出さない
    await expect(section.locator(".work-card [data-sync-flag]")).toHaveCount(0);
    // 1作品だけの作品（git で持っていない作り物）は書庫の後ろ
    const titles = await page.locator(".work-list > section .library-title, .work-list > .work-card .work-title").allTextContents();
    expect(titles[0]).toBe("書庫_確認用");
    expect(titles.slice(1)).toContain("灯台守の手紙_確認用");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test("見出しの札を押すと書庫の同期の画面。書庫ぜんぶの送っていない話を並べ、［←］で作品一覧へ", async ({ page }) => {
    await openWithWorks(page, "#/works", await libraryAsRepo({ "港_確認用/本文/第1話 手紙.txt": "書き足した。\n", "岬_確認用/本文/第1話 手紙.txt": "この端末も。\n" }));
    await page.locator('section.library[data-library="書庫_確認用"] .library-head [data-sync-flag]').click();
    await expect(page).toHaveURL(/#\/sync\//);
    await expect(page.locator(".sync-list .chap")).toHaveText("未送信の話：2");
    await page.locator(".appbar-back").click();
    await expect(page).toHaveURL(/#\/works$/);
  });

  // 2026-11-29 見つけた穴：書庫の同期の画面から話を開くと、作品として書庫そのものを渡していた（字数の記録などが書庫の直下に書かれうる）
  test("書庫の同期の画面から話を開くと、その話の作品（書庫/作品）で開く。書庫の直下に何も書かない", async ({ page }) => {
    await openWithWorks(page, `#/sync/${encodeURIComponent("書庫_確認用")}`, await libraryAsRepo({ "港_確認用/本文/第1話 手紙.txt": "書き足した。\n" }));
    await page.locator(".sync-list .ep", { hasText: "第1話 手紙" }).click();
    await expect(page).toHaveURL(new RegExp(`#/episode/${encodeURIComponent("書庫_確認用/港_確認用")}/`));
    await expect(page.locator("#msEditor")).toHaveValue("書き足した。\n");
    await page.locator("#msEditor").press("End");
    await page.locator("#msEditor").pressSequentially("あ");
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
    expect(await readFakeFile(page, "書庫_確認用/.aiwriter/config.json")).toBeUndefined();
    expect(await listFakeFiles(page, "書庫_確認用/.aiwriter")).toEqual([]);
  });

  // 2026-12-04 作者の iPad（0.2.44）：本物の書庫で、送っていない話があるのに札が出ず、同期の画面へ入れなかった（引継ぎ書 250章）
  test("git で持っているのに状態を読めない書庫も、見出しに「同期｜状態を読めません」の札。押すと同期の画面で、受信・送信は押せる", async ({ page }) => {
    const files = await libraryAsRepo({ "港_確認用/本文/第1話 手紙.txt": "書き足した。\n" }, "https://github.com/sakka-kakuninyou/shoko.git");
    // 版（HEAD の指す枝）を読めなくする
    delete files["書庫_確認用/.git/refs/heads/main"];
    await openWithWorks(page, "#/works", files);
    const head = page.locator('section.library[data-library="書庫_確認用"] .library-head .sync-open');
    await expect(head).toHaveText("同期状態を読み込めません");
    await head.click();
    await expect(page).toHaveURL(/#\/sync\//);
    await expect(page.locator(".sync-state")).toHaveText("状態を読み込めません");
    // サインインしていないので、押すとサインインの画面へ（送り先が無いときの押せないボタンにはしない）
    const actions = page.locator(".sync-actions button");
    await expect(actions).toHaveCount(2);
    for (const button of await actions.all()) {
      await expect(button).toBeEnabled();
      await expect(button).toHaveAttribute("data-screen", "github");
    }
  });

  test("［たたむ］で作品の行を隠し、描き直しても覚えている。［広げる］で戻す", async ({ page }) => {
    await openWithWorks(page, "#/works", await libraryAsRepo());
    const section = page.locator('section.library[data-library="書庫_確認用"]');
    await expect(section.locator(".work-card")).toHaveCount(2);
    await section.locator(".library-fold").click();
    await expect(section.locator(".library-fold")).toHaveText("広げる");
    await expect(section.locator(".work-card").first()).toBeHidden();
    await page.evaluate(() => (location.hash = "#/write"));
    await page.evaluate(() => (location.hash = "#/works"));
    await expect(section.locator(".library-fold")).toHaveText("広げる");
    await expect(section.locator(".work-card").first()).toBeHidden();
    await section.locator(".library-fold").click();
    await expect(section.locator(".library-fold")).toHaveText("たたむ");
    await expect(section.locator(".work-card").first()).toBeVisible();
  });
});

test.describe("同期の画面（G）", () => {
  // 引継ぎ書 377章：アプリで消した控えに無い物は、送る前に訊く。名前の変更は、アプリの操作なので控えが付く
  test("話の名前を変えると、旧い名前に「アプリで消した」控えが付く", async ({ page }) => {
    const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    await page.route("https://api.anthropic.com/v1/models**", (route) => route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }] }) }));
    await page.route("https://api.anthropic.com/v1/messages", (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
      const answer = { synopsis: "霧の朝。", subtitles: [{ text: "霧の朝", kind: "情景", reason: "冒頭" }], confidence: "high", emotion: { intensity: 2, valence: 0, dominant: "静", reason: "朝" } };
      return route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn" }) });
    });
    await openWithWorks(page, "#/ai", await workAsRepo({}, undefined, undefined, { [`${WORK}/本文/第5話.txt`]: "霧の朝、姉の手紙を読み返した。\n" }));
    await page.locator('[data-ai-set="claude"]').click();
    await page.locator("#dialogInput").fill("sk-ant-tukurimono-deleted");
    await page.locator('[data-answer="yes"]').click();
    await page.locator("[data-ai-default]").click();
    await page.locator('[data-choice="claude"]').click();
    await page.locator('[data-choice="claude-a"]').click();
    await page.evaluate(([work, story]) => (location.hash = `#/synopsis/${encodeURIComponent(work!)}/${encodeURIComponent(story!)}`), [WORK, "本文/第5話.txt"]);
    await page.locator("#typoRun").click();
    await page.locator('[data-answer="yes"]').click();
    await page.locator(".synopsis-subtitle", { hasText: "霧の朝" }).click();
    await page.locator('[data-answer="yes"]').click();
    await expect(page.locator(".synopsis-renamed")).toHaveText("ファイル名を「第5話_霧の朝.txt」にしました");
    await expect.poll(async () => Object.keys(JSON.parse((await readFakeFile(page, `${WORK}/.git/novelai-deleted.json`)) ?? "{}"))).toEqual(["本文/第5話.txt"]);
  });

  // 引継ぎ書 444章：まとめられた人のファイルはアプリが外すので、控えが付く（次の送信で「消えている」と訊かない）
  test("同じ人物をまとめると、外した資料に「アプリで消した」控えが付く。残した人には付かない", async ({ page }) => {
    const SET = `${WORK}/設定/characters`;
    const person = (id: string, name: string, aliases: string[], chapters: number[]) => JSON.stringify({ schemaVersion: "0.1", id, name, aliases, autoGenerated: true, appearedChapters: chapters, updatedAt: "2027-01-01T00:00:00.000Z" });
    await openWithWorks(
      page,
      `#/materials/${encodeURIComponent(WORK)}/same`,
      await workAsRepo({}, undefined, undefined, {
        [`${SET}/char_801_ヨネ.json`]: person("char_801", "ヨネ", [], [1, 2]),
        [`${SET}/char_802_岬のヨネ.json`]: person("char_802", "岬のヨネ", ["ヨネ"], [3]),
      })
    );
    await page.locator("#sameMerge").click();
    await expect(page.locator("#toast")).toContainText("「岬のヨネ」を「ヨネ」にまとめました");
    await expect.poll(async () => Object.keys(JSON.parse((await readFakeFile(page, `${WORK}/.git/novelai-deleted.json`)) ?? "{}"))).toEqual(["設定/characters/char_802_岬のヨネ.json"]);
  });

  test("GitHub から追加している途中で止まった作品：札と同期の画面でそう言い、送受の押し口は出さず、取り直しへ案内する", async ({ page }) => {
    const files = await workAsRepo();
    delete files[`${WORK}/.git/index`];
    await openWithWorks(page, "#/works", files);
    const flag = page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).locator("[data-sync-flag]");
    await expect(flag).toHaveText("追加の途中で停止");
    await flag.click();
    await expect(page.locator(".half-import")).toContainText("この端末で書き足した内容は残します");
    await expect(page.locator("[data-sync-run]")).toHaveCount(0);
    await page.locator("#syncSlot a", { hasText: "GitHub から追加" }).click();
    await expect(page).toHaveURL(/#\/import$/);
  });

  test("話の一覧の印を押すと開き、送っていない話を並べる。GitHub の置き場が分からなければ［送る］は灰色、話を押すと開く", async ({ page }) => {
    await openWithWorks(page, "#/works", await workAsRepo({ [`${WORK}/本文/第1話 手紙.txt`]: "書き足した。\n" }));
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await page.locator("#episodeSlot [data-sync-flag]").click();
    await expect(page).toHaveURL(/#\/sync\//);
    await expect(page.locator(".appbar-title")).toContainText("同期");
    await expect(page.locator("#tabbar")).toBeVisible();
    await expect(page.locator(".sync-list .chap")).toHaveText("未送信の話：1");
    await page.locator(".sync-actions button", { hasText: "GitHub へ送信" }).dispatchEvent("click");
    await expect(page.locator("#toast")).toHaveText("この作品の GitHub のリポジトリが見つかりません");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.locator(".sync-list .ep", { hasText: "第1話 手紙" }).click();
    await expect(page.locator("#msEditor")).toHaveValue("書き足した。\n");
  });

  test("サインインしていなければ、［送る］でサインインの画面を開く", async ({ page }) => {
    await openWithWorks(page, `#/sync/${encodeURIComponent(WORK)}`, await workAsRepo({}, "https://github.com/sakka-kakuninyou/toudai.git"));
    await page.locator(".sync-actions button", { hasText: "GitHub へ送信" }).click();
    await expect(page).toHaveURL(/#\/github$/);
  });

  test("サインインしていれば押せる。押すと結果を1行出す（GitHub は偽物で 401）。合言葉は URL に出ない", async ({ page }) => {
    const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    await page.addInitScript(() => ((globalThis as { __novelaiTestGithubClientId?: string }).__novelaiTestGithubClientId = "Ov-e2e"));
    await page.route("https://github.com/login/device/code", (route) =>
      route.fulfill({
        headers: CORS,
        contentType: "application/json",
        body: JSON.stringify({ device_code: "d".repeat(40), user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 }),
      })
    );
    await page.route("https://github.com/login/oauth/access_token", (route) =>
      route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ access_token: "gho_tukurimono_sync", scope: "repo" }) })
    );
    await page.route("https://api.github.com/user", (route) =>
      route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ login: "sakka-kakuninyou", id: 4321 }) })
    );
    const asked: string[] = [];
    await page.route("https://github.com/sakka-kakuninyou/**", (route) => {
      asked.push(route.request().url());
      return route.fulfill({ status: 401, headers: CORS, body: "" });
    });
    await openWithWorks(page, "#/github", await workAsRepo({}, "https://github.com/sakka-kakuninyou/toudai.git"));
    await page.getByRole("button", { name: "サインイン" }).click();
    await expect(page.locator(".gh-state")).toContainText("サインイン済み", { timeout: 10_000 });
    await page.evaluate((root) => (location.hash = `#/sync/${encodeURIComponent(root)}`), WORK);
    await page.locator("[data-sync-run=fetch]").click();
    await expect(page.locator("#syncResult")).toHaveText("GitHub にサインインし直してください。");
    expect(asked[0]).toContain("/sakka-kakuninyou/toudai.git/info/refs");
    expect(asked.join(" ")).not.toContain("gho_tukurimono_sync");
    await expect(page.locator("[data-sync-run=fetch]")).toBeEnabled();
  });

  test("競合の話を並べ、押すと選ぶ画面。［GitHub の内容］は確かめてから。選び終えると取り込んで同期の画面へ", async ({ page }) => {
    const story = "本文/第1話 手紙.txt";
    await openWithWorks(
      page,
      `#/sync/${encodeURIComponent(WORK)}`,
      await workAsRepo({ [`${WORK}/${story}`]: "この端末で書いた。\n" }, undefined, { [story]: "GitHubで書いた。\n" })
    );
    await expect(page.locator(".conflict-list .chap")).toHaveText("競合：1話");
    await page.locator(".conflict-list .ep", { hasText: "第1話 手紙" }).click();
    await expect(page).toHaveURL(/#\/conflict\//);
    await expect(page.locator(".cf-text")).toContainText("この端末で書いた。");
    await page.locator("[data-cf-view=theirs]").click();
    await expect(page.locator(".cf-text")).toContainText("GitHubで書いた。");
    await expect(page.locator(".cf-text .cf-diff")).toHaveText("GitHubで書いた。");
    // ［GitHub の内容］は確かめる。［やめる］なら何も変えない
    await page.locator("[data-cf-choice=theirs]").click();
    await expect(page.locator(".dialog-message")).toContainText("この端末の内容は消えます");
    await page.locator('[data-answer="no"]').click();
    await expect(page).toHaveURL(/#\/conflict\//);
    await page.locator("[data-cf-choice=theirs]").click();
    await page.locator('[data-answer="yes"]').click();
    await expect(page).toHaveURL(/#\/sync\//);
    await expect(page.locator("#syncResult")).toHaveText("受信しました");
    await expect(page.locator(".conflict-list")).toHaveCount(0);
    await expect(page.locator(".sync-state")).toHaveText("送信済み");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test("設定資料の競合：違う項目だけを並べ、項目ごとに選んで保存する。選ばない資料は別の見出し（D0414）", async ({ page }) => {
    const person = (id: string, name: string, extra: object = {}) => `${JSON.stringify({ schemaVersion: "0.1", id, name, gender: null, authorNotes: "", exportNote: "", autoGenerated: true, ...extra }, null, 2)}\n`;
    const [yone, shiomi] = ["設定/characters/char_801_ヨネ.json", "設定/characters/char_802.json"];
    await openWithWorks(
      page,
      `#/sync/${encodeURIComponent(WORK)}`,
      await workAsRepo(
        { [`${WORK}/${yone}`]: person("char_801", "ヨネ", { authorNotes: "三章で明かす。", exportNote: "表紙用" }), [`${WORK}/${shiomi}`]: person("char_802", "潮見", { exportNote: "裏表紙" }) },
        undefined,
        { [yone]: person("char_801", "ヨネ", { authorNotes: "五章まで伏せる。", gender: "女性" }), [shiomi]: person("char_802", "潮見", { gender: "男性" }) },
        { [`${WORK}/${yone}`]: person("char_801", "ヨネ"), [`${WORK}/${shiomi}`]: person("char_802", "潮見") }
      )
    );
    await expect(page.locator(".conflict-list .chap")).toHaveText(["競合：1件", "自動で合わせる資料：1件"]);
    await expect(page.locator("[data-merged-ledger]")).toHaveText("潮見人物");
    await page.locator(".conflict-list button", { hasText: "ヨネ" }).click();
    await expect(page.locator(".appbar-title")).toContainText("ヨネ");
    await expect(page.locator(".cf-item legend")).toHaveText(["作者メモ"]);
    await expect(page.locator("#conflictSlot")).not.toContainText("authorNotes");
    await expect(page.locator(".cf-option input").first()).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.locator(".cf-option", { hasText: "五章まで伏せる。" }).click();
    await page.locator("[data-cf-save]").click();
    await expect(page).toHaveURL(/#\/sync\//);
    await expect(page.locator("#syncResult")).toHaveText("受信しました");
    expect(JSON.parse((await readFakeFile(page, `${WORK}/${yone}`))!)).toMatchObject({ authorNotes: "五章まで伏せる。", exportNote: "表紙用", gender: "女性" });
    expect(JSON.parse((await readFakeFile(page, `${WORK}/${shiomi}`))!)).toMatchObject({ exportNote: "裏表紙", gender: "男性" });
  });

  test("送信した「別に残した内容」：削除の問いが GitHub からの削除も言い、［削除された話の復元］では初めは選ばれていない", async ({ page }) => {
    const kept = "本文/第1話 手紙.conflict-2026-12-31-2359.txt";
    const files = await workAsRepo({}, undefined, undefined, { [`${WORK}/${kept}`]: "残した。\n" });
    const lost = Object.keys(files).find((one) => one.startsWith(`${WORK}/本文/第2話`))!;
    delete files[lost];
    await openWithWorks(page, `#/sync/${encodeURIComponent(WORK)}`, files);
    await page.locator(".kept-list .ep").click();
    await page.locator("[data-kept-delete]").click();
    await expect(page.locator(".dialog-message")).toContainText("次の送信で、GitHub からも削除されます。");
    await page.locator('[data-answer="yes"]').click();
    await expect(page).toHaveURL(/#\/sync\//);
    await page.locator("[data-restore-deleted]").click();
    const rows = page.locator(".dialog-many .dialog-check");
    await expect(rows).toHaveCount(2);
    const row = rows.filter({ hasText: /^本文\/第1話 手紙（別に残した内容　(2026\/)?12\/31 23:59）$/ });
    await expect(row.locator("input")).not.toBeChecked();
    await expect(rows.filter({ hasText: "第2話" }).locator("input")).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    // そのまま戻すと、話だけが戻る
    await page.locator('.dialog-many [data-answer="yes"]').click();
    await expect.poll(() => readFakeFile(page, lost)).toBeTruthy();
    expect(await readFakeFile(page, `${WORK}/${kept}`).catch(() => undefined)).toBeFalsy();
  });

  test("［両方残す］で残した内容：どこに在るかを知らせ、同期の画面と話の一覧の下から開いて、読む・写す・削除ができる（受付 T0114）", async ({ page }) => {
    const story = "本文/第1話 手紙.txt";
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void ((globalThis as { copied?: string }).copied = text) } }));
    await openWithWorks(
      page,
      `#/sync/${encodeURIComponent(WORK)}`,
      await workAsRepo({ [`${WORK}/${story}`]: "同じ行。\nこの端末で書いた。\n" }, undefined, { [story]: "同じ行。\nGitHubで書いた。\n" })
    );
    await page.locator(".conflict-list .ep", { hasText: "第1話 手紙" }).click();
    await page.locator("[data-cf-choice=both]").click();
    await expect(page.locator("#syncResult")).toContainText("GitHub の内容は「別に残した内容」に保存しました");
    await expect(page.locator(".kept-list .chap")).toHaveText("別に残した内容：1");
    const row = page.locator(".kept-list .ep", { hasText: "第1話 手紙" });
    await expect(row.locator(".chars")).toHaveText(/^\d+\/\d+ \d+:\d\d$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    // 同期の画面から開き、［←］で同期の画面へ戻る
    await row.click();
    await expect(page).toHaveURL(/#\/kept\//);
    await expect(page.locator(".appbar-title")).toContainText("別に残した内容");
    await expect(page.locator(".cf-text .cf-diff")).toHaveText("GitHubで書いた。");
    await page.locator("[data-kept-copy]").click();
    await expect(page.locator("#toast")).toHaveText("全文をコピーしました");
    expect(await page.evaluate(() => (globalThis as { copied?: string }).copied)).toBe("同じ行。\nGitHubで書いた。\n");
    await page.locator("[data-kept-view=current]").click();
    await expect(page.locator(".cf-text .cf-diff")).toHaveText("この端末で書いた。");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.locator("[data-back]").click();
    await expect(page).toHaveURL(/#\/sync\//);

    // 話の一覧の下。話には数えない
    await page.locator("[data-back]").click();
    await expect(page).toHaveURL(/#\/work\//);
    await expect(page.locator("#episodeSlot > .ep-list").last()).toHaveClass(/kept-list/);
    await expect(page.locator("#episodeSlot .ep[data-episode]", { hasText: "手紙" })).toHaveCount(1);
    await page.locator(".kept-list .ep").click();

    // ［やめる］なら残る。［削除］で話の一覧へ戻り、いまの話は変わらない
    await page.locator("[data-kept-delete]").click();
    await expect(page.locator(".dialog-message")).toContainText("いまの話は変わりません");
    // 残したばかりで、まだ送信していない
    await expect(page.locator(".dialog-message")).not.toContainText("GitHub");
    await page.locator('[data-answer="no"]').click();
    await page.locator("[data-kept-delete]").click();
    await page.locator('[data-answer="yes"]').click();
    await expect(page).toHaveURL(/#\/work\//);
    await expect(page.locator("#episodeSlot .ep[data-episode]").first()).toBeVisible();
    await expect(page.locator(".kept-list")).toHaveCount(0);
    expect(await readFakeFile(page, `${WORK}/${story}`)).toBe("同じ行。\nこの端末で書いた。\n");
    await expect.poll(async () => Object.keys(JSON.parse((await readFakeFile(page, `${WORK}/.git/novelai-deleted.json`)) ?? "{}"))).toEqual([expect.stringMatching(/^本文\/第1話 手紙\.conflict-.*\.txt$/)]);
  });

  test("自動の取得：前に出たとき、作品一覧なら GitHub へ取りに行く。原稿を開いているあいだは行かない（引継ぎ書 66章）", async ({ page }) => {
    const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    await page.addInitScript(() => ((globalThis as { __novelaiTestGithubClientId?: string }).__novelaiTestGithubClientId = "Ov-e2e"));
    await page.route("https://github.com/login/device/code", (route) =>
      route.fulfill({
        headers: CORS,
        contentType: "application/json",
        body: JSON.stringify({ device_code: "d".repeat(40), user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 }),
      })
    );
    await page.route("https://github.com/login/oauth/access_token", (route) =>
      route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ access_token: "gho_tukurimono_auto", scope: "repo" }) })
    );
    await page.route("https://api.github.com/user", (route) =>
      route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ login: "sakka-kakuninyou", id: 4321 }) })
    );
    const asked: string[] = [];
    await page.route("https://github.com/sakka-kakuninyou/**", (route) => {
      asked.push(route.request().url());
      return route.fulfill({ status: 401, headers: CORS, body: "" });
    });
    const comeToFront = () =>
      page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    await openWithWorks(page, "#/github", await workAsRepo({}, "https://github.com/sakka-kakuninyou/toudai.git"));
    await page.getByRole("button", { name: "サインイン" }).click();
    await expect(page.locator(".gh-state")).toContainText("サインイン済み", { timeout: 10_000 });
    // 原稿を開いているあいだは行かない
    await page.evaluate((root) => (location.hash = `#/work/${encodeURIComponent(root)}`), WORK);
    await page.locator("#episodeSlot .ep").first().click();
    await expect(page.locator("#msEditor")).toBeVisible();
    await comeToFront();
    await page.waitForTimeout(500);
    expect(asked).toEqual([]);
    // 作品一覧で前に出たら行く（偽の GitHub は 401。黙って次へ。画面に窓は出さない）
    await page.locator(".appbar-back").click();
    await page.locator(".appbar-back").click();
    await expect(page).toHaveURL(/#\/works$/);
    await comeToFront();
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    expect(asked[0]).toContain("/sakka-kakuninyou/toudai.git/info/refs");
    await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
  });

  // 2026-11-29 作者の答え「両方」：話の画面から一覧へ戻ったときにも自動の取得を走らせる（5分に1回まで）
  test("自動の取得：話の画面から話の一覧へ戻ったときにも GitHub へ取りに行く（前に出し直さなくても）", async ({ page }) => {
    const asked: string[] = [];
    await signIn(page, (route) => {
      asked.push(route.request().url());
      return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "" });
    });
    await page.evaluate((root) => (location.hash = `#/work/${encodeURIComponent(root)}`), WORK);
    await page.locator("#episodeSlot .ep").first().click();
    await expect(page.locator("#msEditor")).toBeVisible();
    await page.waitForTimeout(300);
    const before = asked.length;
    await page.locator(".appbar-back").click();
    await expect(page).toHaveURL(/#\/work\//);
    await expect.poll(() => asked.length).toBeGreaterThan(before);
    expect(asked[asked.length - 1]).toContain("/sakka-kakuninyou/toudai.git/info/refs");
    await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
  });

  /** 作品の一覧のいちばん上で、指で下へ引いて離す（`pullRefresh.ts` の `watchPullDown`） */
  const pullDown = (page: import("@playwright/test").Page, distance = 120) =>
    page.evaluate((dy) => {
      const target = document.querySelector<HTMLElement>("#workListSlot")!;
      const touch = (y: number) => new Touch({ identifier: 1, target, clientX: 100, clientY: y });
      const fire = (type: string, touches: Touch[], changed: Touch[]) =>
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches, changedTouches: changed }));
      fire("touchstart", [touch(100)], [touch(100)]);
      fire("touchmove", [touch(100 + dy / 2)], [touch(100 + dy / 2)]);
      fire("touchmove", [touch(100 + dy)], [touch(100 + dy)]);
      fire("touchend", [], [touch(100 + dy)]);
    }, distance);

  /** 偽の GitHub でサインインする（GitHub の置き場への問い合わせは `onRepo` が答える） */
  async function signIn(page: import("@playwright/test").Page, onRepo: (route: import("@playwright/test").Route) => Promise<void>) {
    const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    await page.addInitScript(() => ((globalThis as { __novelaiTestGithubClientId?: string }).__novelaiTestGithubClientId = "Ov-e2e"));
    await page.route("https://github.com/login/device/code", (route) =>
      route.fulfill({
        headers: CORS,
        contentType: "application/json",
        body: JSON.stringify({ device_code: "d".repeat(40), user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 }),
      })
    );
    await page.route("https://github.com/login/oauth/access_token", (route) =>
      route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ access_token: "gho_tukurimono_pull", scope: "repo" }) })
    );
    await page.route("https://api.github.com/user", (route) =>
      route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ login: "sakka-kakuninyou", id: 4321 }) })
    );
    await page.route("https://github.com/sakka-kakuninyou/**", onRepo);
    await openWithWorks(page, "#/github", await workAsRepo({}, "https://github.com/sakka-kakuninyou/toudai.git"));
    await page.getByRole("button", { name: "サインイン" }).click();
    await expect(page.locator(".gh-state")).toContainText("サインイン済み", { timeout: 10_000 });
    await page.evaluate(() => (location.hash = "#/works"));
    await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).locator("[data-sync-flag]")).toHaveText("送信済み");
  }

  // 2026-11-29 作者「作品タブで下にスライドさせたら、状況を最新化したりできないでしょうか？」（引継ぎ書 205章）
  test("引き下げての最新化：作品の一覧を下へ引いて離すと、GitHub とつないだ作品を取りに行き、結果を1行出す", async ({ page }) => {
    const asked: string[] = [];
    await signIn(page, (route) => {
      asked.push(route.request().url());
      return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "" });
    });
    // 引きが足りなければ取りに行かない
    await pullDown(page, 20);
    await page.waitForTimeout(300);
    expect(asked).toEqual([]);
    await pullDown(page);
    await expect(page.locator("#toast")).toHaveText("GitHub にサインインし直してください。");
    expect(asked[0]).toContain("/sakka-kakuninyou/toudai.git/info/refs");
    expect(asked.join(" ")).not.toContain("gho_tukurimono_pull");
    // 札は前のまま。引いているあいだの1行は消える
    await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).locator("[data-sync-flag]")).toHaveText("送信済み");
    await expect(page.locator("#pullHint")).toBeHidden();
  });

  test("引き下げての最新化：通信できなければ、前の札のまま1行だけ", async ({ page }) => {
    await signIn(page, (route) => route.abort("internetdisconnected"));
    await pullDown(page);
    await expect(page.locator("#toast")).toHaveText("通信できないため、更新していません");
    await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).locator("[data-sync-flag]")).toHaveText("送信済み");
  });

  // 2026-12-23 Mac の 0.9.56 の録画：離したあと、読み直すあいだ一覧が約0.1秒空になった
  test("引き下げての最新化：読み直すあいだも、前の一覧を出したまま。一度も空にならない", async ({ page }) => {
    await signIn(page, (route) => route.abort("internetdisconnected"));
    await page.evaluate(() => {
      const seen = { empty: 0, redrawn: 0 };
      (globalThis as unknown as { __list: typeof seen }).__list = seen;
      const first = document.querySelector("#workListSlot");
      new MutationObserver(() => {
        const slot = document.querySelector("#workListSlot");
        if (slot !== first) seen.redrawn++;
        if (!slot?.querySelector(".work-card")) seen.empty++;
      }).observe(document.querySelector("#screen")!, { childList: true, subtree: true });
    });
    await pullDown(page);
    await expect(page.locator("#toast")).toHaveText("通信できないため、更新していません");
    await expect(page.locator("#workListSlot")).not.toHaveAttribute("aria-busy", "true");
    const seen = await page.evaluate(() => (globalThis as unknown as { __list: { empty: number; redrawn: number } }).__list);
    expect(seen.redrawn).toBeGreaterThan(0);
    expect(seen.empty).toBe(0);
    // 描き直したあとも押せる
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await expect(page).toHaveURL(/#\/work\//);
  });

  test("引き下げての最新化：サインインしていなければ取りに行かない", async ({ page }) => {
    const asked: string[] = [];
    await page.route("https://github.com/**", (route) => {
      asked.push(route.request().url());
      return route.abort();
    });
    await openWithWorks(page, "#/works", await workAsRepo({}, "https://github.com/sakka-kakuninyou/toudai.git"));
    await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).locator("[data-sync-flag]")).toHaveText("送信済み");
    await pullDown(page);
    await expect(page.locator("#toast")).toHaveText("GitHub にサインインしていないため、受信していません");
    expect(asked).toEqual([]);
  });

  test("そろっていれば「同期済み」だけ", async ({ page }) => {
    await openWithWorks(page, `#/sync/${encodeURIComponent(WORK)}`, await workAsRepo());
    await expect(page.locator(".sync-state")).toHaveText("送信済み");
    await expect(page.locator(".sync-list")).toHaveCount(0);
  });
  // 2026-12-03 作者「上のバーに全体同期のボタン、各作品の札を大きくして同期の字を添えてください」（引継ぎ書 247章）
  test("全体同期：［作品］の上のバーの［全体同期］で、GitHub とつないだ作品を受信しに行き、結果を1行。済むまで押せない", async ({ page }) => {
    const asked: string[] = [];
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await signIn(page, async (route) => {
      asked.push(route.request().url());
      await answered;
      return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "" });
    });
    const button = page.locator(".appbar #syncAll");
    await expect(button).toHaveText("全体同期");
    await button.click();
    await expect(button).toBeDisabled();
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    answer();
    await expect(page.locator("#toast")).toHaveText("GitHub にサインインし直してください。");
    expect(asked[0]).toContain("/sakka-kakuninyou/toudai.git/info/refs");
    expect(asked.join(" ")).not.toContain("gho_tukurimono_pull");
    await expect(page.locator(".appbar #syncAll")).toBeEnabled();
    // 字が入っているだけでなく、見えている（一覧の描き直しで消えていた。引継ぎ書 383章）
    await expect(page.locator("#toast")).toHaveClass(/shown/);
    await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).locator("[data-sync-flag]")).toHaveText("送信済み");
  });

  // 2026-12-05 iPad で「同期しています…」のまま26分、どこで止まっているか分からず、止める手も無かった（引継ぎ書 261章）
  test("全体同期：何作品目のどの作品の受信かを出し、［中止］で、いまの作品が済んだ所で止める", async ({ page }) => {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await signIn(page, async (route) => {
      await answered;
      return route.abort("internetdisconnected");
    });
    await page.locator(".appbar #syncAll").click();
    const hint = page.locator("#pullHint");
    await expect(hint).toHaveText(/^同期しています（1\/1）：.+の受信。ほかの作品は開けます$/);
    const cancel = page.locator("#syncAllCancel");
    await expect(cancel).toBeVisible();
    await expect(cancel).toHaveText("中止");
    await cancel.click();
    await expect(hint).toHaveText("中止しています…（現在の作品が完了したら停止します）");
    await expect(cancel).toBeHidden();
    answer();
    await expect(page.locator("#toast")).toHaveText(/^通信できないため、更新していません/);
    await expect(page.locator(".appbar #syncAll")).toBeEnabled();
    await expect(hint).toBeHidden();
  });

  // 2026-12-05 作者「確認中はその旨を記載した上で表示し、並行して操作可能にすべき」（引継ぎ書 264章）。iPad で自動の受信が何も出さずに
  // 3分半 novels を確かめ、そのあいだ札も出ず、［全体同期］も押せなかった
  const comeToFront = (page: import("@playwright/test").Page) =>
    page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });

  test("自動の受信のあいだ、一覧の上に何を確認しているかを出し、その作品の札は「確認中…」。全体同期は待たずに始め、その作品だけ待つ", async ({ page }) => {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await signIn(page, async (route) => {
      await answered;
      return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "" });
    });
    await comeToFront(page);
    const hint = page.locator("#pullHint");
    await expect(hint).toHaveText(`GitHub に新しい変更がないか確認しています（${WORK}）。ほかの作品は開けます`);
    // 描き直しても（ほかのタブから戻っても）1行は残り、その作品の札は数えずに「確認中…」
    await page.evaluate(() => (location.hash = "#/other"));
    await page.evaluate(() => (location.hash = "#/works"));
    await expect(hint).toHaveText(`GitHub に新しい変更がないか確認しています（${WORK}）。ほかの作品は開けます`);
    const flag = page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).locator("[data-sync-flag]");
    await expect(flag).toHaveText("確認中…");
    // 全体同期は断らずに始め、自動の受信が触っている作品だけ、済むのを待つ
    await page.locator(".appbar #syncAll").click();
    await expect(hint).toHaveText(`同期しています（1/1）：${WORK} は自動の受信の完了を待っています。ほかの作品は開けます`);
    await expect(page.locator("#syncAllCancel")).toBeVisible();
    answer();
    await expect(page.locator("#toast")).toHaveText("GitHub にサインインし直してください。");
    await expect(flag).toHaveText("送信済み");
    await expect(hint).toBeHidden();
  });

  /** 指を下へ引いたまま止める（離さない）。`release` で離す */
  const pullHold = (page: import("@playwright/test").Page, distance: number) =>
    page.evaluate((dy) => {
      const target = document.querySelector<HTMLElement>("#workListSlot")!;
      const touch = (y: number) => new Touch({ identifier: 1, target, clientX: 100, clientY: y });
      const fire = (type: string, touches: Touch[]) =>
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches, changedTouches: touches }));
      fire("touchstart", [touch(100)]);
      fire("touchmove", [touch(100 + dy)]);
      (globalThis as { __pullRelease?: () => void }).__pullRelease = () =>
        target.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], changedTouches: [touch(100 + dy)] }));
    }, distance);
  const release = (page: import("@playwright/test").Page) => page.evaluate(() => (globalThis as { __pullRelease?: () => void }).__pullRelease?.());
  const bodyShift = (page: import("@playwright/test").Page) =>
    page.locator("#pullBody").evaluate((body) => new DOMMatrix(getComputedStyle(body).transform).m42);

  // 2026-12-06 作者「モバイルの作品一覧の一番上で上向きスクロールで更新、ちょっと下がってぐるぐる回り出すUIにできないですか」（引継ぎ書 272章）
  test("引き下げての最新化：引くと一覧が下がって回る印が出て、離すと受け取るあいだ回り、済むと元へ戻る", async ({ page }) => {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await signIn(page, async (route) => {
      await answered;
      return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "" });
    });
    const spinner = page.locator("#pullSpinner");
    await expect(spinner).toBeHidden();
    // 少し引いただけ：一覧は下がり、印は出るが「離すと最新」ではない
    await pullHold(page, 30);
    await expect(spinner).toBeVisible();
    await expect(spinner).not.toHaveClass(/ready/);
    expect(await bodyShift(page)).toBeGreaterThan(0);
    await release(page);
    await expect(spinner).toBeHidden();
    await expect.poll(() => bodyShift(page)).toBe(0);
    // 十分に引く：印が「離すと最新」の色になる
    await pullHold(page, 120);
    await expect(spinner).toHaveClass(/ready/);
    await expect(page.locator("#pullHint")).toHaveText("離すと最新にします");
    // 離すと、一覧は少し下がったまま印が回り続ける
    await release(page);
    await expect(spinner).toHaveClass(/spinning/);
    await expect(spinner).toBeVisible();
    await expect.poll(() => bodyShift(page)).toBe(52);
    // 済むと印が消え、一覧が元へ戻る
    answer();
    await expect(page.locator("#toast")).toHaveText("GitHub にサインインし直してください。");
    await expect(page.locator("#toast")).toHaveClass(/shown/);
    await expect(spinner).toBeHidden();
    await expect.poll(() => bodyShift(page)).toBe(0);
  });

  test("引き下げての最新化：自動の受信のあいだに引いて離すと、取りに行かずに印を回して、受信が済むのを待つ", async ({ page }) => {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const asked: string[] = [];
    await signIn(page, async (route) => {
      asked.push(route.request().url());
      await answered;
      return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "" });
    });
    await comeToFront(page);
    const hint = page.locator("#pullHint");
    await expect(hint).toHaveText(`GitHub に新しい変更がないか確認しています（${WORK}）。ほかの作品は開けます`);
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    const before = asked.length;
    await pullDown(page);
    const spinner = page.locator("#pullSpinner");
    await expect(spinner).toHaveClass(/spinning/);
    // 確認している作品の1行は消さない
    await expect(hint).toHaveText(`GitHub に新しい変更がないか確認しています（${WORK}）。ほかの作品は開けます`);
    // 待っているあいだに引いても、重ねて受けない
    await pullDown(page);
    answer();
    await expect(page.locator("#toast")).toHaveText("自動の受信が済みました");
    await expect(page.locator("#toast")).toHaveClass(/shown/);
    await expect(spinner).toBeHidden();
    await expect.poll(() => bodyShift(page)).toBe(0);
    // 引き下げは自分では取りに行かない：済んだあとに問い合わせが増えず、知らせも替わらない
    // （自動の受信の1回は、401 のあとにサインインを添えてもう1度問うので、数は before より1つ増えうる）
    const settled = asked.length;
    await page.waitForTimeout(600);
    expect(asked.length).toBe(settled);
    expect(asked.length).toBeLessThanOrEqual(before + 1);
    await expect(page.locator("#toast")).toHaveText("自動の受信が済みました");
  });

  test("全体同期の途中でもほかの画面へ移れて、同期は続く。いま同期している作品は開かずに断る", async ({ page }) => {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const asked: string[] = [];
    await signIn(page, async (route) => {
      asked.push(route.request().url());
      await answered;
      return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "" });
    });
    await comeToFront(page);
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    await page.locator(".appbar #syncAll").click();
    // いま同期している作品（自動の受信が確認中）は開かずに、ひとこと断る
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await expect(page.locator("#toast")).toHaveText(`「${WORK}」は同期中です。完了後に、もう一度開いてください（ほかの作品は開けます）`);
    await expect(page).toHaveURL(/#\/works$/);
    // ほかの画面へは移れる。同期は止まらずに続き、結果の1行はその画面で出る
    // （断りの1行は時間で消えるので、移っても残る。消えるのは待たない）
    await page.evaluate(() => (location.hash = "#/other"));
    await expect(page).toHaveURL(/#\/other$/);
    await expect(page.locator(".appbar #syncAll")).toHaveCount(0);
    answer();
    await expect(page.locator("#toast")).toHaveText("GitHub にサインインし直してください。");
    // 一覧へ戻ると、［全体同期］は押せる。済んだので作品も開ける
    await page.evaluate(() => (location.hash = "#/works"));
    await expect(page.locator(".appbar #syncAll")).toBeEnabled();
    await expect(page.locator("#pullHint")).toBeHidden();
    await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
    await expect(page.locator("#episodeSlot .ep").first()).toBeVisible();
  });

  test("全体同期：通信できなければ、前のままと1行だけ", async ({ page }) => {
    await signIn(page, (route) => route.abort("internetdisconnected"));
    await page.locator(".appbar #syncAll").click();
    await expect(page.locator("#toast")).toHaveText("通信できないため、更新していません");
    await expect(page.locator("#toast")).toHaveClass(/shown/);
  });

  test("全体同期：サインインしていなければ GitHub へ行かず、サインインの画面を開く", async ({ page }) => {
    const asked: string[] = [];
    await page.route("https://github.com/**", (route) => {
      asked.push(route.request().url());
      return route.abort();
    });
    await openWithWorks(page, "#/works", await workAsRepo({}, "https://github.com/sakka-kakuninyou/toudai.git"));
    await page.locator(".appbar #syncAll").click();
    await expect(page).toHaveURL(/#\/github$/);
    expect(asked).toEqual([]);
  });

  test("作品の札は「同期」の字を添えた大きいボタン。作品一覧の札を押すと、その作品の同期の画面", async ({ page }) => {
    await openWithWorks(page, "#/works", await workAsRepo({ [`${WORK}/本文/第1話 手紙.txt`]: "書き足した。\n" }));
    const card = page.locator(".work-card", { hasText: "灯台守の手紙_確認用" });
    const open = card.locator(".sync-open");
    await expect(open).toHaveText("同期未送信の話：1");
    await expect(open.locator(".sync-open-word")).toHaveText("同期");
    const box = await open.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(36);
    await open.click();
    await expect(page).toHaveURL(new RegExp(`#/sync/${encodeURIComponent(WORK)}$`));
    await expect(page.locator(".sync-list .chap")).toHaveText("未送信の話：1");
  });

  test("書庫の見出しと話の一覧の札も「同期」の字を添えた大きいボタン", async ({ page }) => {
    await openWithWorks(page, "#/works", await libraryAsRepo());
    const head = page.locator('section.library[data-library="書庫_確認用"] .library-head button.sync-open');
    await expect(head).toHaveText("同期送信済み");
    expect((await head.boundingBox())!.height).toBeGreaterThanOrEqual(36);
    await page.locator(".work-card", { hasText: "港_確認用" }).click();
    const top = page.locator("#episodeSlot button.sync-open");
    await expect(top).toHaveText("同期送信済み");
    expect((await top.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  });
});

// 2027-01-01 統合 1.37.3 と同じ：パソコンの前のバージョンが残した間違った「投稿済み」が同期で届いても、訊かずに新しい話のページを出さない
test("［…］→ 書き出し：まとめて付けた「投稿済み」の次の話は、1回だけ訊く。「まだ」と答えたら次からは訊かない", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const url = "https://kakuyomu.jp/my/works/1177354054/episodes/new";
  const first = "本文/第1話 手紙.txt";
  // git で持っている作品にする（持っていないと、まだ取り込んでいない版が在るかを調べられず、いつも訊く）
  const files = await workAsRepo({
    "灯台守_確認用/設定/投稿状態.json": JSON.stringify({
      schemaVersion: "1",
      sites: [{ site: "kakuyomu", newEpisodeUrl: url }],
      posts: [{ episodePath: first, site: "kakuyomu", postedAt: "2026-12-01T00:00:00.000Z", importedBaseline: true }],
    }),
  });
  await openWithWorks(page, "#/works", files);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").nth(1).click();
  await expect(page.locator("textarea#msEditor")).toHaveValue("階段をのぼる。");
  const copy = async () => {
    await page.locator("#episodeMore").click();
    await page.locator(".dialog-choices button", { hasText: "書き出し" }).click();
    await page.locator(".dialog-choices button", { hasText: /^カクヨム$/ }).click();
  };
  const link = page.locator(".dialog[role=alertdialog] a.dialog-link");
  const close = async () => {
    await page.locator(".dialog[role=alertdialog] button", { hasText: "閉じる" }).click();
    await page.locator(".dialog button", { hasText: "まだ" }).click();
    await expect(page.locator(".dialog")).toHaveCount(0);
  };
  await copy();
  await expect(page.locator(".dialog-choices")).toContainText("カクヨムへ投稿済みですか（まとめて付けた「投稿済み」が正しいかを確認します）");
  await expect(link).toHaveCount(0);
  await page.locator(".dialog-choices button", { hasText: "未投稿" }).click();
  await expect(link).toHaveAttribute("href", url);
  await close();
  await copy();
  await expect(link).toHaveAttribute("href", url);
  await close();
});
