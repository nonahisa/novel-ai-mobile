import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **自前のキーボード**（試し。設計書 5.8・引継ぎ書 293章。作者の決定 2026-12-10 夜：フリック・トグル・キーボードの3種、タブレットの
 * フリックは左右2つで両手で打てる）。字の決まりの細かい所は単体（`test/kanaKeys.test.ts`）。ここでは鍵盤を押して、欄の字と
 * 保存された本文まで見る。作品は作り物（`_確認用`）だけ
 */
const PATH = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = "姉から手紙が届いた。";
type Prefs = { kind?: string; layout?: string; sides?: string; left?: string; right?: string };

async function open(page: Page, size: [number, number], prefs: Prefs | null = {}, more: Record<string, string> = {}): Promise<void> {
  await page.setViewportSize({ width: size[0], height: size[1] });
  await page.addInitScript((saved) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.setItem("novelai.debug.ownKeyboard", "on");
    localStorage.setItem("novelai.ownKeyboard.prefs", JSON.stringify(saved));
    sessionStorage.setItem("seeded", "1");
    // 両手でかなを打つ試験が多いので、左もかなで始める。null なら覚えの無いはじめの形
  }, prefs === null ? {} : { left: "kana", ...prefs });
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: BODY, ...more });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toHaveAttribute("data-keyboard", "own");
  // カーソルは本文の末。欄に焦点を当てる（字は動かさない）
  await page.locator("#msEditor").focus();
}
const PHONE: [number, number] = [360, 740];
const TABLET: [number, number] = [1133, 744];

/** 欄に出ている字（カーソルの印の見えない字は除く） */
const shown = (page: Page) => page.locator("#msEditor").evaluate((el) => (el.textContent ?? "").replaceAll("​", ""));
const composing = (page: Page) => page.locator("#msEditor .comp").evaluateAll((all) => all.map((el) => el.textContent).join(""));
const key = (page: Page, text: string, part = ".own-kb") => page.locator(`${part} .kb-key[data-kana="${text}"], ${part} .kb-key[data-letter="${text}"], ${part} .kb-key[data-insert="${text}"]`).first();
const act = (page: Page, name: string) => page.locator(`.own-kb [data-act="${name}"]`).first();

/** 12キーの `index` 番目を押して、その向きへ動かして離す */
async function flick(page: Page, index: number, dx = 0, dy = 0, part = ".own-kb"): Promise<void> {
  const box = (await page.locator(`${part} [data-flick="${index}"]`).first().boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (dx || dy) await page.mouse.move(x + dx, y + dy, { steps: 3 });
  await page.mouse.up();
}

test("フリック：か → ぜ と打つと線の付いた「かぜ」になり、［確定］で本文に入って保存される。欄の焦点は外れない", async ({ page }) => {
  await open(page, PHONE);
  await flick(page, 1);
  await flick(page, 2, 40, 0);
  expect(await composing(page)).toBe("かせ");
  await act(page, "cycle").click();
  expect(await composing(page)).toBe("かぜ");
  await expect(act(page, "enter")).toHaveText("確定");
  await expect(page.locator(".kb-cand")).toHaveText(["カゼ", "かぜ"]);
  await act(page, "enter").click();
  expect(await composing(page)).toBe("");
  expect(await shown(page)).toBe(`${BODY}かぜ`);
  await expect(page.locator("#msEditor")).toBeFocused();
  await expect(act(page, "enter")).toHaveText("改行");
  await expect.poll(() => readFakeFile(page, PATH), { timeout: 8000 }).toBe(`${BODY}かぜ`);
});

test("フリックの向き4つと、記号・空白・1字消し・改行", async ({ page }) => {
  await open(page, PHONE);
  for (const [dx, dy] of [[-40, 0], [0, -40], [40, 0], [0, 40]] as const) await flick(page, 0, dx, dy);
  expect(await composing(page)).toBe("いうえお");
  await act(page, "backspace").click();
  expect(await composing(page)).toBe("いうえ");
  // 途中のかなは、句読点を打つと確定する
  await flick(page, 11, -40, 0);
  expect(await composing(page)).toBe("");
  await act(page, "space").click();
  await act(page, "enter").click();
  expect(await shown(page)).toBe(`${BODY}いうえ。　\n`);
  await act(page, "backspace").click();
  await act(page, "backspace").click();
  expect(await shown(page)).toBe(`${BODY}いうえ。`);
});

test("トグル：同じキーを続けて押すと替わる。［→］で、同じキーの字を続けて打てる", async ({ page }) => {
  await open(page, PHONE, { kind: "toggle" });
  await flick(page, 1);
  await flick(page, 1);
  await flick(page, 1);
  expect(await composing(page)).toBe("く");
  await flick(page, 0);
  await act(page, "right").click();
  await flick(page, 0);
  expect(await composing(page)).toBe("くああ");
});

test("ローマ字：打つそばからかなになり、［空白］で片仮名を選んで確定できる", async ({ page }) => {
  await open(page, PHONE, { kind: "keys", layout: "qwerty" });
  for (const letter of "kitte") await key(page, letter).click();
  expect(await composing(page)).toBe("きって");
  await act(page, "space").click();
  await act(page, "enter").click();
  expect(await shown(page)).toBe(`${BODY}キッテ`);
});

test("五十音と JIS かな：かなをそのまま打ち、濁点が付く。並びは［形］で選べて、開き直しても覚えている", async ({ page }) => {
  await open(page, PHONE, { kind: "keys", layout: "gojuu" });
  await key(page, "か").click();
  await act(page, "cycle").click();
  expect(await composing(page)).toBe("が");
  // 候補が出ているあいだ、［形］は［▽］に替わっている
  await act(page, "enter").click();
  await act(page, "settings").click();
  await page.locator(".dialog-choices button", { hasText: "JIS かな" }).click();
  expect(await shown(page)).toBe(`${BODY}が`);
  await key(page, "は").click();
  await act(page, "semi").click();
  await key(page, "つ").click();
  await act(page, "small").click();
  expect(await composing(page)).toBe("ぱっ");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("novelai.ownKeyboard.prefs")!))).toMatchObject({ kind: "keys", layout: "jis" });
});

test("iPad mini 横：両脇に12キーが2つ、真ん中は下まで原稿。右だけにすると1つになり、閉じると一覧が戻る", async ({ page }) => {
  await open(page, TABLET);
  await expect(page.locator(".own-kb-left .kb-pad")).toBeVisible();
  await expect(page.locator(".own-kb-right .kb-pad")).toBeVisible();
  await expect(page.locator("#msSide")).toBeHidden();
  const editor = (await page.locator("#msEditor").boundingBox())!;
  const left = (await page.locator(".own-kb-left").boundingBox())!;
  const right = (await page.locator(".own-kb-right").boundingBox())!;
  expect(editor.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(editor.x + editor.width).toBeLessThanOrEqual(right.x + 1);
  expect(editor.height).toBeGreaterThan(560);
  // 鍵盤の下の端が画面に収まっている
  expect(right.y + right.height).toBeLessThanOrEqual(TABLET[1]);
  await flick(page, 1, 0, 0, ".own-kb-left");
  await flick(page, 2, 40, 0, ".own-kb-right");
  expect(await composing(page)).toBe("かせ");
  await act(page, "settings").click();
  await page.locator(".dialog-choices button", { hasText: "シングルフリック（右）" }).click();
  await expect(page.locator(".own-kb-left")).toBeHidden();
  await expect(page.locator(".own-kb-right .kb-pad")).toBeVisible();
  await act(page, "hide").click();
  await expect(page.locator(".own-kb-right")).toBeHidden();
  await expect(page.locator("#msSide")).toBeVisible();
  await page.locator("#msEditor").click();
  await expect(page.locator(".own-kb-right .kb-pad")).toBeVisible();
});

/** 字種キーを押す（動かせば、その向きの字種へ） */
async function pressType(page: Page, part: string, dx = 0, dy = 0): Promise<void> {
  const box = (await page.locator(`${part} [data-type-key]`).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  if (dx || dy) await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 3 });
  await page.mouse.up();
}

test("左右の鍵盤は字種を別々に切り替えられる（作者の頼み 2026-12-10 夜）。開き直しても覚えている", async ({ page }) => {
  await open(page, TABLET);
  const now = (part: string) => page.locator(`${part} .kb-type .now`);
  // 左だけを下へ動かして数字に。右はかなのまま
  await pressType(page, ".own-kb-left", 0, 40);
  await expect(now(".own-kb-left")).toHaveText("数字記号");
  await expect(now(".own-kb-right")).toHaveText("かな");
  await flick(page, 1, 0, 0, ".own-kb-right");
  expect(await composing(page)).toBe("か");
  // 左で数字を打つと、右の途中のかなは確定する
  await flick(page, 2, 0, 0, ".own-kb-left");
  expect(await composing(page)).toBe("");
  // 右は押すたびに次へ：かな → カナ → 英字
  await pressType(page, ".own-kb-right");
  await expect(now(".own-kb-right")).toHaveText("カナ");
  await flick(page, 5, 0, 0, ".own-kb-right");
  await act(page, "cycle").click();
  expect(await composing(page)).toBe("バ");
  await pressType(page, ".own-kb-right");
  await page.locator('.own-kb-right [data-act="shift"]').click();
  await flick(page, 1, 0, 0, ".own-kb-right");
  await flick(page, 1, -40, 0, ".own-kb-right");
  expect(await shown(page)).toBe(`${BODY}か3バAb`);
  await page.locator(".appbar-back").click();
  await page.locator(".ep-list .ep").first().click();
  await expect(now(".own-kb-left")).toHaveText("数字記号");
  await expect(now(".own-kb-right")).toHaveText("英字");
});

test("ダブルフリックのはじめは、左が数字記号・右がかな。……と――は1回で2つ分入り、道具帯の同じボタンは出ない。シングルでは出る", async ({ page }) => {
  await open(page, TABLET, null);
  const now = (part: string) => page.locator(`${part} .kb-type .now`);
  await expect(now(".own-kb-left")).toHaveText("数字記号");
  await expect(now(".own-kb-right")).toHaveText("かな");
  await flick(page, 4, -40, 0, ".own-kb-left");
  await flick(page, 4, 40, 0, ".own-kb-left");
  await flick(page, 0, -40, 0, ".own-kb-left");
  await flick(page, 0, 40, 0, ".own-kb-left");
  await flick(page, 4, 0, 0, ".own-kb-left");
  await flick(page, 10, -40, 0, ".own-kb-left");
  expect(await shown(page)).toBe(`${BODY}……――「」5　`);
  for (const id of ["brackets", "dash", "ellipsis"]) await expect(page.locator(`[data-tool="${id}"]`)).toBeHidden();
  await expect(page.locator('[data-tool="ruby"]')).toBeVisible();
  // 左もかなにすれば、記号の打ち場所が無くなるので、道具帯に戻る
  await pressType(page, ".own-kb-left", -40, 0);
  await expect(page.locator('[data-tool="dash"]')).toBeVisible();
  // ［形］でダブルフリックを選び直すと、はじめの形に戻る。シングルにすると道具帯に戻る
  await act(page, "settings").click();
  await page.locator(".dialog-choices button", { hasText: "ダブルフリック" }).click();
  await expect(now(".own-kb-left")).toHaveText("数字記号");
  await expect(page.locator('[data-tool="dash"]')).toBeHidden();
  if (process.env.KB_SHOT) await page.screenshot({ path: process.env.KB_SHOT });
  await act(page, "settings").click();
  await page.locator(".dialog-choices button", { hasText: "シングルフリック（左）" }).click();
  await expect(now(".own-kb-left")).toHaveText("かな");
  await expect(page.locator('[data-tool="dash"]')).toBeVisible();
});

test("両手：左の指を離す前に右の指で打っても、押した順に入る", async ({ page }) => {
  await open(page, TABLET);
  await page.evaluate(() => {
    const send = (part: string, index: number, type: string, id: number) => {
      const el = document.querySelector(`${part} [data-flick="${index}"]`)!;
      const box = el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", bubbles: true, cancelable: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }));
    };
    send(".own-kb-left", 1, "pointerdown", 11);
    send(".own-kb-right", 2, "pointerdown", 12);
    send(".own-kb-right", 2, "pointerup", 12);
    send(".own-kb-left", 1, "pointerup", 11);
  });
  expect(await composing(page)).toBe("かさ");
});

test("スマホの縦・横、iPad の縦でも、鍵盤と原稿の欄が画面に収まる", async ({ page }) => {
  await open(page, PHONE);
  for (const [width, height] of [PHONE, [740, 360], [744, 1133]] as const) {
    await page.setViewportSize({ width, height });
    const board = page.locator(".own-kb:visible").first();
    await expect(board).toBeVisible();
    await expect.poll(async () => { const b = await board.boundingBox(); return b !== null && b.y + b.height <= height + 1 && b.x >= 0 && b.x + b.width <= width + 1; }).toBe(true);
    const editor = (await page.locator("#msEditor").boundingBox())!;
    expect(editor.height).toBeGreaterThan(90);
    expect(editor.width).toBeGreaterThan(200);
  }
});

test("道具帯の［取り消し］で、打った字が戻る", async ({ page }) => {
  await open(page, PHONE);
  await flick(page, 1);
  await act(page, "enter").click();
  expect(await shown(page)).toBe(`${BODY}か`);
  await page.locator('#msTools [data-tool="undo"]').click();
  expect(await shown(page)).toBe(BODY);
});

test("⌫ の長押しは続けて消え、離したときに余分に消えない", async ({ page }) => {
  await open(page, PHONE);
  const box = (await act(page, "backspace").boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  // 続けて消える（2回）。2回めが消えたところで離せば、そこから減らない
  const lengths = new Set([BODY.length]);
  await expect.poll(async () => lengths.add((await shown(page)).length).size, { intervals: [15] }).toBeGreaterThanOrEqual(3);
  await page.mouse.up();
  const after = (await shown(page)).length;
  expect(after).toBeLessThan(BODY.length);
  await page.waitForTimeout(500);
  expect((await shown(page)).length).toBe(after);
});

test("変換のデータが無いとき、⌫ の長押しは、打っているかなを1字ずつ速く消す", async ({ page }) => {
  await open(page, PHONE);
  const before = await shown(page);
  for (let i = 0; i < 12; i += 1) await page.locator('.own-kb [data-flick="0"]').first().click();
  expect(await shown(page)).toBe(before + "あ".repeat(12));
  const box = (await act(page, "backspace").boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  // 消し始めまで 450ミリ秒、あとは1字70ミリ秒。1字260ミリ秒なら、ここまでに4字しか消えない
  await page.waitForTimeout(1500);
  await page.mouse.up();
  expect((await shown(page)).length).toBeLessThanOrEqual(before.length + 6);
});

test("動作確認ページの 14. で、自前のキーボードを入れ・切りできる", async ({ page }) => {
  await open(page, PHONE);

  await page.evaluate(() => (location.hash = "#/check"));
  await expect(page.locator("#ownKeyboardToggle")).toHaveText("切る");
  await page.locator("#ownKeyboardToggle").click();
  await expect(page.locator("#ownKeyboardResult")).toContainText("切ってあります");
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("textarea#msEditor")).toBeVisible();
  await expect(page.locator(".own-kb")).toHaveCount(0);
});

test("設定資料の語が候補に出て、押すとその字が本文に入る。押さずに［確定］すればかなのまま", async ({ page }) => {
  const person = { schemaVersion: "0.1", id: "char_901", name: "加瀬", reading: "かせ", aliases: [], updatedAt: "" };
  await open(page, PHONE, {}, { "灯台守_確認用/設定/characters/char_901.json": JSON.stringify(person) });
  await flick(page, 1);
  await flick(page, 2, 40, 0);
  await expect(page.locator(".kb-cand")).toHaveText(["加瀬人物", "カセ", "かせ"]);
  await act(page, "enter").click();
  expect(await shown(page)).toBe(`${BODY}かせ`);
  await flick(page, 1);
  await flick(page, 2, 40, 0);
  await page.locator(".kb-cand", { hasText: "加瀬" }).click();
  expect(await composing(page)).toBe("");
  expect(await shown(page)).toBe(`${BODY}かせ加瀬`);
  await expect.poll(() => readFakeFile(page, PATH), { timeout: 8000 }).toBe(`${BODY}かせ加瀬`);
});

test("候補が出ているあいだは［形］［閉じる］が［▽］に替わり、広げても鍵盤の高さは同じ。選ぶと鍵盤に戻る", async ({ page }) => {
  const person = (i: number) => [`灯台守_確認用/設定/characters/char_90${i}.json`, JSON.stringify({ schemaVersion: "0.1", id: `char_90${i}`, name: `加瀬${"一二三四五六七八"[i]}`, reading: `かせ${"あいうえおかきく"[i]}`, aliases: [], updatedAt: "" })];
  await open(page, PHONE, {}, Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map(person)));
  await expect(act(page, "more")).toBeHidden();
  await expect(act(page, "hide")).toBeVisible();
  await flick(page, 1);
  await flick(page, 2, 40, 0);
  await expect(page.locator(".kb-cand")).toHaveCount(10);
  await expect(act(page, "hide")).toBeHidden();
  await expect(act(page, "device")).toBeHidden();
  // 打ったかなは欄に見えているので、列の頭は漢字の候補（長く打つと、かなだけで列が埋まった。2026-12-27 AQUOS）
  await expect(page.locator(".kb-cand").first()).toHaveText("加瀬一人物");
  const height = () => page.locator(".own-kb-band").evaluate((el) => el.getBoundingClientRect().height);
  const before = await height();
  // 1行では、おしりの候補は見えない
  const inside = () => page.locator(".kb-cand").last().evaluate((el) => el.getBoundingClientRect().right <= el.closest(".kb-cands")!.getBoundingClientRect().right);
  expect(await inside()).toBe(false);
  await act(page, "more").click();
  await expect(page.locator(".kb-pad")).toBeHidden();
  expect(await inside()).toBe(true);
  expect(Math.abs((await height()) - before)).toBeLessThan(1);
  await page.locator(".kb-cand", { hasText: "加瀬八" }).click();
  await expect(page.locator(".kb-pad")).toBeVisible();
  await expect(act(page, "hide")).toBeVisible();
  expect(await shown(page)).toBe(`${BODY}加瀬八`);
});

test("指で［形］を押しても、開いた窓のボタンに「押した」が落ちない。候補の列は指で送れる", async ({ page }) => {
  await open(page, PHONE);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    window.addEventListener("click", (e) => seen.push((e.target as HTMLElement).className), true);
  });
  const box = (await act(page, "settings").boundingBox())!;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator(".dialog-choices")).toBeVisible();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  await expect(page.locator(".dialog-choices")).toBeVisible();
  // 送って見る候補の列では、指の動きを止めない
  const stopped = (selector: string) =>
    page.locator(selector).first().evaluate((el) => !el.dispatchEvent(new Event("touchstart", { bubbles: true, cancelable: true })));
  expect(await stopped(".own-kb .kb-key")).toBe(true);
  expect(await stopped(".own-kb .kb-cands")).toBe(false);
});

test("［端末の⌨］で端末のキーボードの欄に替わり、［アプリの⌨］で戻る。途中のかな・カーソル・取り消しの手は残り、選んだ方を覚えている", async ({ page }) => {
  await open(page, PHONE);
  await flick(page, 1);
  expect(await composing(page)).toBe("か");
  // 途中のかなは確定してから替わる（候補が出ているあいだは［▽］なので、先に確定する）
  await act(page, "enter").click();
  await act(page, "left").click();
  const box = (await act(page, "device").boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE[0]);
  await act(page, "device").click();
  await expect(page.locator(".own-kb")).toHaveCount(0);
  const area = page.locator("textarea#msEditor");
  await expect(area).toHaveValue(`${BODY}か`);
  await expect(area).toBeFocused();
  // カーソルは、替える前の所（「か」の前）
  await page.keyboard.type("x");
  await expect(area).toHaveValue(`${BODY}xか`);
  await page.locator('#msTools [data-tool="undo"]').click();
  await page.locator('#msTools [data-tool="undo"]').click();
  await expect(area).toHaveValue(BODY);
  await page.locator('#msTools [data-tool="redo"]').click();
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 5000 });
  expect(await readFakeFile(page, PATH)).toBe(`${BODY}か`);
  // 開き直しても端末のキーボードのまま。［アプリの⌨］で戻る
  await page.reload();
  await expect(page.locator("textarea#msEditor")).toHaveValue(`${BODY}か`);
  await page.locator("#msTools [data-own-keyboard]").click();
  await expect(page.locator("#msEditor")).toHaveAttribute("data-keyboard", "own");
  await expect(page.locator("#msTools [data-own-keyboard]")).toBeHidden();
  await expect(page.locator(".own-kb-band")).toBeVisible();
  await flick(page, 1);
  await act(page, "enter").click();
  expect(await shown(page)).toHaveLength(BODY.length + 2);
});

test("自前のキーボードを入れていなければ、［アプリの⌨］は出ない", async ({ page }) => {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: BODY });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator('#msTools [data-tool="undo"]')).toBeVisible();
  await expect(page.locator("#msTools [data-own-keyboard]")).toBeHidden();
});
