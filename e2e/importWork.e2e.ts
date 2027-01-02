import { expect, test, type Page } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/**
 * **GitHub から取り寄せる**（`src/app/importScreen.ts`・`src/platform/workImport.ts`。引継ぎ書 65章）。
 * GitHub は偽物（`page.route`）。作品は作り物（`_確認用`）だけ。合言葉も作り物
 */

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const TOKEN = "gho_tukurimono_import";

async function signIn(page: Page): Promise<string[]> {
  await page.addInitScript(() => ((globalThis as { __novelaiTestGithubClientId?: string }).__novelaiTestGithubClientId = "Ov-e2e"));
  await page.route("https://github.com/login/device/code", (route) =>
    route.fulfill({
      headers: CORS,
      contentType: "application/json",
      body: JSON.stringify({ device_code: "d".repeat(40), user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 }),
    })
  );
  await page.route("https://github.com/login/oauth/access_token", (route) =>
    route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ access_token: TOKEN, scope: "repo" }) })
  );
  await page.route("https://api.github.com/user", (route) =>
    route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ login: "sakka-kakuninyou", id: 4321 }) })
  );
  const asked: string[] = [];
  await page.route("https://api.github.com/user/repos**", (route) => {
    asked.push(`${route.request().url()} ${route.request().headers()["authorization"] ?? ""}`);
    return route.fulfill({
      headers: CORS,
      contentType: "application/json",
      body: JSON.stringify([
        { name: "灯台守_確認用", owner: { login: "sakka-kakuninyou" }, private: true, default_branch: "main" },
        { name: "toudai", owner: { login: "sakka-kakuninyou" }, private: true, default_branch: "main" },
      ]),
    });
  });
  return asked;
}

test.describe("GitHub から取り寄せる", () => {
  test("作品一覧の右下の［＋］：取り寄せる／新しく作る（未）を選ぶ。端末の［戻る］で閉じる", async ({ page }) => {
    await openWithWorks(page, "#/works");
    const add = page.locator("#addWork");
    await expect(add).toBeVisible();
    // 下のタブの上に浮いていて、最後の札を隠さない
    const fab = (await add.boundingBox())!;
    const tabbar = (await page.locator("#tabbar").boundingBox())!;
    expect(fab.y + fab.height).toBeLessThanOrEqual(tabbar.y);
    await add.click();
    await expect(page.locator(".dialog-list [data-choice]")).toHaveText(["GitHub から追加", "新規作成", "バックアップ取込"]);
    await page.evaluate(() => document.dispatchEvent(new Event("backbutton")));
    await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/works$/);
    await add.click();
    // サインインしていなければ、クラウドに置くを選んだときにサインインの画面へ
    await page.locator("[data-choice=new]").click();
    await page.locator("#dialogInput").fill("港の灯_確認用");
    await page.locator("[data-answer=yes]").click();
    await expect(page.locator(".dialog-message")).toHaveText("「港の灯_確認用」の保存先");
    await expect(page.locator(".dialog-actions button")).toHaveText(["クラウド（GitHub）に保存", "この端末だけ", "やめる"]);
    await expect(page.locator(".dialog-caution")).toContainText("原稿がこの端末にしかありません");
    await page.locator("[data-choice=cloud]").click();
    await expect(page).toHaveURL(/#\/github$/);
    await page.evaluate(() => (location.hash = "#/works"));
    await add.click();
    await page.locator("[data-choice=import]").click();
    await expect(page).toHaveURL(/#\/import$/);
  });

  test("［作品］から開く。サインインしていなければ［サインイン］が出る", async ({ page }) => {
    await openWithWorks(page, "#/works");
    // ［作品］の下の「作品を足す」はやめ、右下の［＋］だけにした（2026-11-18）
    await expect(page.locator(".menu-item", { hasText: "GitHub から取り寄せる" })).toHaveCount(0);
    await page.locator("#addWork").click();
    await page.locator("[data-choice=import]").click();
    await expect(page).toHaveURL(/#\/import$/);
    await expect(page.locator("#importSlot button", { hasText: "サインイン" })).toBeVisible();
  });

  test("サインインは1回押すだけ：取り寄せの画面の［サインイン］で、そのままコードが出る。許されたら一覧へ戻る（2026-12-13 作者「サインインと2回続きます。1回にしてください」）", async ({ page }) => {
    await signIn(page);
    await openWithWorks(page, "#/works");
    await page.locator("#addWork").click();
    await page.locator("[data-choice=import]").click();
    await expect(page).toHaveURL(/#\/import$/);
    await page.locator("#importSlot button", { hasText: "サインイン" }).click();
    // 2つめの［サインイン］を押さずに、コードが出る
    await expect(page.locator(".gh-code")).toHaveText("WDJB-MJHT", { timeout: 10_000 });
    // 許されたら（偽物はすぐ許す）、取り寄せの一覧へ戻る
    await expect(page).toHaveURL(/#\/import$/, { timeout: 10_000 });
    await expect(page.locator(".import-list .ep")).toHaveCount(2);
  });

  test("コードを入れているあいだにアプリが作り直されても、戻ると同じコードで続きから待ち、許されたら一覧へ戻る（2026-12-13 AQUOS：GitHub Mobile から戻ったらサインインになっていなかった）", async ({ page }) => {
    await signIn(page);
    // 許すのは、アプリが作り直されたあと
    let allowed = false;
    let codesAsked = 0;
    await page.route("https://github.com/login/device/code", (route) => {
      codesAsked += 1;
      return route.fulfill({
        headers: CORS,
        contentType: "application/json",
        body: JSON.stringify({ device_code: "d".repeat(40), user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 }),
      });
    });
    await page.route("https://github.com/login/oauth/access_token", (route) =>
      route.fulfill({
        headers: CORS,
        contentType: "application/json",
        body: JSON.stringify(allowed ? { access_token: TOKEN, scope: "repo" } : { error: "authorization_pending" }),
      })
    );
    await openWithWorks(page, "#/import");
    await page.locator("#importSlot button", { hasText: "サインイン" }).click();
    await expect(page.locator(".gh-code")).toHaveText("WDJB-MJHT", { timeout: 10_000 });
    // パスキーが効かないときの案内（ほかのアプリで入れても、戻れば続く）
    await expect(page.locator(".gh-panel")).toContainText("このアプリへ戻ってください");
    // Android がアプリを作り直す：始めの頁から開き直す
    await page.goto("/");
    await expect(page.locator(".gh-code")).toHaveText("WDJB-MJHT", { timeout: 10_000 });
    allowed = true;
    await expect(page).toHaveURL(/#\/import$/, { timeout: 10_000 });
    await expect(page.locator(".import-list .ep")).toHaveCount(2);
    expect(codesAsked).toBe(1);
  });

  test("サインインの画面へ直に来たときは、今までどおり［サインイン］を押してから", async ({ page }) => {
    await signIn(page);
    await openWithWorks(page, "#/github");
    await expect(page.getByRole("button", { name: "サインイン" })).toBeVisible();
    await expect(page.locator(".gh-code")).toHaveCount(0);
  });

  test("サインインしていれば作者のリポジトリを並べ、端末にある作品は取り寄せ済み。取り寄せに失敗したら1行で知らせ、作りかけを残さない", async ({ page }) => {
    const asked = await signIn(page);
    const gitAsked: string[] = [];
    await page.route("https://github.com/sakka-kakuninyou/**", (route) => {
      gitAsked.push(route.request().url());
      return route.fulfill({ status: 401, headers: CORS, body: "" });
    });
    await openWithWorks(page, "#/github");
    await page.getByRole("button", { name: "サインイン" }).click();
    await expect(page.locator(".gh-state")).toContainText("サインイン済み", { timeout: 10_000 });
    await page.evaluate(() => (location.hash = "#/import"));
    await expect(page.locator(".import-list .ep")).toHaveCount(2);
    await expect(page.locator(".import-list .ep", { hasText: "灯台守_確認用" })).toContainText("同じ名前の作品があります");
    expect(asked[0]).toContain(`Bearer ${TOKEN}`);
    expect(asked[0].split(" ")[0]).not.toContain(TOKEN);

    await page.locator("[data-import='sakka-kakuninyou/toudai']").click();
    await expect(page.locator("#importResult")).toHaveText("GitHub にサインインし直してください。");
    // 一覧の頭の1行は、下の行を押すと画面の外で見えない。窓でも出す（2026-12-13 作者。引継ぎ書 323章）
    await expect(page.locator(".dialog")).toContainText("toudai：GitHub にサインインし直してください。");
    await page.locator(".dialog button").first().click();
    await expect(page.locator(".dialog")).toHaveCount(0);
    expect(gitAsked[0]).toContain("/sakka-kakuninyou/toudai.git/info/refs");
    expect(gitAsked.join(" ")).not.toContain(TOKEN);
    // 作りかけのフォルダーを残さない（作品一覧に出ない）
    await page.evaluate(() => (location.hash = "#/works"));
    await expect(page.locator(".work-card").first()).toBeVisible();
    await expect(page.locator(".work-card", { hasText: "toudai" })).toHaveCount(0);
  });
});

test.describe("新しく作る", () => {
  test("題 → リポジトリの名前（英数字でなければ断る）→「GitHub に非公開のリポジトリ〈名前〉を作ります」→ 作る。同じ名前があれば知らせる", async ({ page }) => {
    await signIn(page);
    const created: unknown[] = [];
    await page.route("https://api.github.com/user/repos", (route) => {
      created.push(route.request().postDataJSON());
      return route.fulfill({ status: 422, headers: CORS, contentType: "application/json", body: JSON.stringify({ message: "name already exists" }) });
    });
    await openWithWorks(page, "#/github");
    await page.getByRole("button", { name: "サインイン" }).click();
    await expect(page.locator(".gh-state")).toContainText("サインイン済み", { timeout: 10_000 });
    await page.evaluate(() => (location.hash = "#/works"));
    await page.locator("#addWork").click();
    await page.locator("[data-choice=new]").click();
    await expect(page.locator(".dialog-message")).toHaveText("作品の題");
    await page.locator("#dialogInput").fill("港の灯_確認用");
    await page.locator("[data-answer=yes]").click();
    await page.locator("[data-choice=cloud]").click();
    await expect(page.locator(".dialog-message")).toHaveText("GitHub のリポジトリの名前（英数字）");
    await page.locator("#dialogInput").fill("港");
    await page.locator("[data-answer=yes]").click();
    await expect(page.locator(".dialog-note")).toContainText("英数字");
    await page.locator("#dialogInput").fill("minato-kakuninyou");
    await page.locator("[data-answer=yes]").click();
    await expect(page.locator(".dialog-message")).toHaveText("GitHub に非公開のリポジトリ「minato-kakuninyou」を作ります");
    await page.locator("[data-answer=yes]").click();
    await expect(page.locator(".dialog-message")).toContainText("同じ名前のリポジトリが、すでに GitHub にあります");
    expect(created).toEqual([{ name: "minato-kakuninyou", description: "港の灯_確認用", private: true, auto_init: true }]);
  });

  test("サインインしていなければ、GitHub の画面へ移り、先にサインインが要ることが移った先で見える", async ({ page }) => {
    await openWithWorks(page, "#/works");
    await page.locator("#addWork").click();
    await page.locator("[data-choice=new]").click();
    await page.locator("#dialogInput").fill("港の灯_確認用");
    await page.locator("[data-answer=yes]").click();
    await page.locator("[data-choice=cloud]").click();
    await expect(page).toHaveURL(/#\/github$/);
    await expect(page.locator("#toast")).toHaveText("先に GitHub にサインインしてください");
    await expect(page.locator("#toast")).toHaveClass(/shown/);
    // 関係の無い画面へは持ち越さない
    await page.evaluate(() => (location.hash = "#/other"));
    await expect(page.locator("#toast")).not.toHaveClass(/shown/, { timeout: 1_000 });
  });

  test("［この端末だけ］：サインインせずに作れて、一覧に「この端末だけ」の札。押すと［クラウドに置く］、つなぐ前に作品の名前を出す", async ({ page }) => {
    await signIn(page);
    await openWithWorks(page, "#/works");
    await page.locator("#addWork").click();
    await page.locator("[data-choice=new]").click();
    await page.locator("#dialogInput").fill("港の灯_確認用");
    await page.locator("[data-answer=yes]").click();
    await page.locator("[data-choice=local]").click();
    await expect(page).toHaveURL(/#\/work\//);
    await expect(page.locator(".ep-list .ep")).toHaveCount(1);
    await page.evaluate(() => (location.hash = "#/works"));
    const card = page.locator(".work-card", { hasText: "港の灯_確認用" });
    await expect(card.locator("[data-sync]")).toHaveText("この端末だけ");
    await card.locator("[data-sync]").click();
    const link = page.locator("[data-link-cloud]");
    await expect(link).toHaveText("クラウドに保存");
    // まるごとの書き出し。置けたのを確かめてから、日付が付く
    await expect(page.locator(".local-export")).toHaveText("最後に書き出した日：なし");
    await page.locator("[data-export-zip]").click();
    await expect(page.locator("#syncResult")).toContainText(/書き出しました（Documents › 小説執筆 の 港の灯_確認用_\d{8}-\d{6}\.zip）。話は1話、ファイルは3件/);
    await expect(page.locator(".local-export")).toHaveText("最後に書き出した日：今日");
    // サインインしていなければ、知らせてからサインインの画面へ
    await link.click();
    await expect(page.locator(".dialog-message")).toHaveText("先に GitHub にサインインしてください");
    await page.locator("[data-answer=ok]").click();
    await page.getByRole("button", { name: "サインイン" }).click();
    await expect(page.locator(".gh-state")).toContainText("サインイン済み", { timeout: 10_000 });
    await page.evaluate(() => (location.hash = "#/works"));
    await card.locator("[data-sync]").click();
    await link.click();
    await page.locator("#dialogInput").fill("minato-kakuninyou");
    await page.locator("[data-answer=yes]").click();
    await expect(page.locator(".dialog-message")).toContainText("「港の灯_確認用」を GitHub に保存します。非公開のリポジトリ「minato-kakuninyou」を作ります");
    await page.locator("[data-answer=no]").click();
    await expect(link).toBeEnabled();
  });
});
