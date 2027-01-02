import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **ライブ変換と「」の決まり**（自前のキーボード。作者 2026-12-27「基本はライブ変換にしたいです」「「」等のルールは移植されていないかも」）。
 * エンジンは作り物：Capacitor の部品の口に、決まった答えを返す物を差し込む（端末と同じ道を通る）。作品は作り物（`_確認用`）だけ
 */
const PATH = "灯台守_確認用/本文/第1話 手紙.txt";
const ANSWERS: Record<string, string[]> = { あか: ["赤", "垢"], あかさ: ["赤さ", "明かさ"], さか: ["坂", "酒"], あかいさか: ["赤い坂"], あかい: ["赤い", "明い"], いさか: ["諍"] };
/** 文節の区切り（字 → 字と読み） */
const CUTS: Record<string, [string, string][]> = { 赤い坂: [["赤い", "あかい"], ["坂", "さか"]], 赤い酒: [["赤い", "あかい"], ["酒", "さか"]] };

async function open(page: Page, body = "", wait = 0): Promise<void> {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(
    ({ answers, cuts, wait }) => {
      localStorage.setItem("novelai.debug.ownKeyboard", "on");
      const learned: unknown[] = [];
      const reply: Record<string, (options: { paths?: string[]; line?: string }) => unknown> = {
        available: () => ({ available: true }),
        call: ({ line }) => {
          const ask = JSON.parse(line!) as { op: string; reading: string; text: string };
          if (ask.op === "learn") learned.push(ask);
          if (ask.op === "segments") return { answer: JSON.stringify({ segments: (cuts[ask.text] ?? [[ask.text, ask.reading ?? ask.text]]).map(([text, reading]) => ({ text, reading })) }) };
          return { answer: JSON.stringify(ask.op === "ask" ? { candidates: answers[ask.reading] ?? [ask.reading], learn_key: "k" } : { ok: true, ready: true }) };
        },
      };
      Object.assign(window, {
        learned,
        Capacitor: {
          PluginHeaders: [{ name: "Rittoku", methods: ["available", "call", "modelSizes", "fetchModel"].map((name) => ({ name, rtype: "promise" })) }],
          nativePromise: async (_plugin: string, method: string, options: { paths?: string[]; line?: string }) => {
            if (method === "modelSizes") return { sizes: (await (window as unknown as { modelBytes: () => Promise<number[]> }).modelBytes()) };
            if (method === "call") await new Promise((resolve) => setTimeout(resolve, wait));
            return reply[method]!(options);
          },
        },
      });
    },
    { answers: ANSWERS, cuts: CUTS, wait }
  );
  const { RITTOKU_MODELS } = await import("../src/platform/rittokuModels");
  await page.exposeFunction("modelBytes", () => RITTOKU_MODELS.map((file) => file.bytes));
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [PATH]: body });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toHaveAttribute("data-keyboard", "own");
  await page.locator("#msEditor").focus();
}
const shown = (page: Page) => page.locator("#msEditor").evaluate((el) => (el.textContent ?? "").replaceAll("\u200b", ""));
const caret = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEndBefore(el.querySelector(".caret")!);
    return range.toString().replaceAll("\u200b", "").length;
  });
const act = (page: Page, name: string) => page.locator(`.own-kb [data-act="${name}"]`).first();
async function flick(page: Page, index: number, dx = 0, dy = 0): Promise<void> {
  const box = (await page.locator(`.own-kb [data-flick="${index}"]`).first().boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (dx || dy) await page.mouse.move(x + dx, y + dy, { steps: 3 });
  await page.mouse.up();
}
/** 原稿の `ch` の字を軽く押す */
async function tap(page: Page, ch: string): Promise<void> {
  // 変換の答えが届くたびに字を描き直すので、探すのと測るのを画面の中で一度に行う（分けると、測る前に字の入れ物が替わって測れない。CI で1件）
  await expect(page.locator("#msEditor [data-i]", { hasText: ch }).last()).toBeVisible();
  const box = await page.evaluate((text) => {
    const found = Array.from(document.querySelectorAll("#msEditor [data-i]")).filter((span) => span.textContent!.includes(text)).at(-1)!.getBoundingClientRect();
    return { x: found.x, y: found.y, width: found.width, height: found.height };
  }, ch);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
const learned = (page: Page) => page.evaluate(() => (window as unknown as { learned: { text: string }[] }).learned.map((item) => item.text));
const marked = (page: Page) => page.locator("#msEditor .clause").allTextContents().then((all) => all.join(""));
/** 「あかいさか」 */
async function typeRedSlope(page: Page): Promise<void> {
  const before = await shown(page);
  await flick(page, A);
  await flick(page, KA);
  await flick(page, A, -40);
  await flick(page, SA);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe(`${before}赤い坂`);
}
const [A, KA, SA, YA, TEN] = [0, 1, 2, 7, 11];

test("打つそばから漢字になり、［確定］で見えている字が入る。句読点でも確定する", async ({ page }) => {
  await open(page);
  await flick(page, A);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("赤");
  await act(page, "enter").click();
  expect(await shown(page)).toBe("赤");
  await flick(page, SA);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("赤坂");
  await flick(page, TEN);
  expect(await shown(page)).toBe("赤坂、");
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 5000 });
  expect(await readFakeFile(page, PATH)).toBe("赤坂、");
});

test("答えを待つあいだは、変換した頭に打ったかなが付く（かなへ戻ってちらつかない）", async ({ page }) => {
  await open(page, "", 250);
  await flick(page, A);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("赤");
  await flick(page, SA);
  expect(await shown(page)).toBe("赤さ");
  await act(page, "backspace").click();
  expect(await shown(page)).toBe("赤");
});

test("［取消］は1回目でかなに戻り、2回目で消える。戻したあとは、続けて打ってもかなのまま", async ({ page }) => {
  await open(page);
  await flick(page, A);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("赤");
  await act(page, "cancel").click();
  expect(await shown(page)).toBe("あか");
  await flick(page, SA);
  await page.waitForTimeout(200);
  expect(await shown(page)).toBe("あかさ");
  await act(page, "cancel").click();
  expect(await shown(page)).toBe("");
});

test("［空白］は次の候補を欄に見せ、続けて打てばそのまま確定する。1番目でない候補は覚える", async ({ page }) => {
  await open(page);
  await flick(page, A);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("赤");
  await act(page, "space").click();
  expect(await shown(page)).toBe("垢");
  await expect(page.locator('.kb-cand[aria-pressed="true"]')).toHaveText("垢");
  await flick(page, SA);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("垢坂");
  expect(await page.evaluate(() => (window as unknown as { learned: { text: string }[] }).learned.map((item) => item.text))).toEqual(["垢"]);
});

test("カナの面で打った字は漢字にしない。［形］からライブ変換を止められ、止めればかなのまま", async ({ page }) => {
  await open(page);
  await flick(page, A);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("赤");
  await act(page, "enter").click();
  await act(page, "settings").click();
  await page.locator(".dialog-choices button", { hasText: "ライブ変換の停止" }).click();
  await flick(page, SA);
  await flick(page, KA);
  await page.waitForTimeout(200);
  expect(await shown(page)).toBe("赤さか");
  await expect(page.locator(".kb-cand").first()).toHaveText("坂");
});

test("行の頭の「 に 」 が付いて間に入り、空の対は⌫で両方消え、」 の手前の改行は外へ出る。」 を打っても重ならない", async ({ page }) => {
  await open(page);
  await flick(page, YA, -40);
  expect([await shown(page), await caret(page)]).toEqual(["「」", 1]);
  await act(page, "backspace").click();
  expect(await shown(page)).toBe("");
  await flick(page, YA, -40);
  await flick(page, A);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("「赤」");
  await act(page, "enter").click();
  await act(page, "enter").click();
  expect([await shown(page), await caret(page)]).toEqual(["「赤」\n", 4]);
  await flick(page, YA, -40);
  await flick(page, YA, 40);
  expect([await shown(page), await caret(page)]).toEqual(["「赤」\n「」", 6]);
});

test("打っている字を押すと、その文節の候補が帯に出る。選んで続きを打てば確定し、選んだ物を覚える", async ({ page }) => {
  await open(page);
  await typeRedSlope(page);
  await tap(page, "坂");
  await expect.poll(() => marked(page)).toBe("坂");
  await expect(act(page, "enter")).toHaveText("確定");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/strip.png` });
  await page.locator(".kb-cand", { hasText: "酒" }).first().click();
  expect(await shown(page)).toBe("赤い酒");
  await tap(page, "赤");
  await expect.poll(() => marked(page)).toBe("赤い");
  await act(page, "space").click();
  expect(await shown(page)).toBe("明い酒");
  await flick(page, A);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("明い酒赤");
  await expect.poll(async () => (await learned(page)).sort()).toEqual(["明い", "酒"]);
  await expect(page.locator("#msEditor .clause")).toHaveCount(0);
});

test("［取消］は、選び直す前の字に戻す。⌫は、選んだ字を残して1字消す", async ({ page }) => {
  await open(page);
  await typeRedSlope(page);
  await tap(page, "坂");
  await page.locator(".kb-cand", { hasText: "酒" }).first().click();
  await act(page, "cancel").click();
  expect(await shown(page)).toBe("赤い坂");
  await tap(page, "坂");
  await page.locator(".kb-cand", { hasText: "酒" }).first().click();
  await act(page, "backspace").click();
  expect(await shown(page)).toBe("赤い");
  await expect.poll(() => learned(page)).toEqual(["酒"]);
});

test("確定した字を押すと、カーソルが動き、候補も出る。選ぶとその文節だけ替わる。改行などの手は変わらない", async ({ page }) => {
  await open(page, "霧。赤い坂。");
  await tap(page, "坂");
  await expect.poll(() => marked(page)).toBe("坂");
  await expect(act(page, "enter")).toHaveText("改行");
  await page.locator(".kb-cand", { hasText: "酒" }).first().click();
  expect(await shown(page)).toBe("霧。赤い酒。");
  await act(page, "cancel").click();
  await expect(page.locator("#msEditor .clause")).toHaveCount(0);
  await expect(act(page, "hide")).toBeVisible();
  expect(await shown(page)).toBe("霧。赤い酒。");
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 5000 });
  expect(await readFakeFile(page, PATH)).toBe("霧。赤い酒。");
  // 印の上では出さない
  await tap(page, "。");
  await page.waitForTimeout(200);
  await expect(page.locator("#msEditor .clause")).toHaveCount(0);
});

for (const way of ["縦", "横"] as const) test(`${way}書きの［大きく］：弾いて候補、なぞってひらがなに戻し、［確定］で入る。［戻る］なら何も替わらない`, async ({ page }) => {
  await open(page);
  if (way === "横") await page.getByRole("button", { name: "横書き" }).first().click();
  await page.locator("#msEditor").focus();
  await typeRedSlope(page);
  await tap(page, "坂");
  await act(page, "large").click();
  const screen = page.locator(".clause-screen");
  const ready = (text: string) => expect(screen.locator("[data-item]", { hasText: text })).toHaveCount(1);
  await ready("酒");
  const part = async (i: number) => {
    const box = (await screen.locator(`[data-part="${i}"]`).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  const [x, y] = await part(0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(way === "縦" ? x - 60 : x, way === "縦" ? y : y - 60, { steps: 4 });
  await page.mouse.up();
  await screen.locator("[data-item]", { hasText: "明い" }).click();
  await expect(screen.locator(".clause-line")).toHaveText("明い坂");
  expect(await shown(page)).toBe("赤い坂");
  const [red, slope] = [await part(0), await part(1)];
  expect(way === "縦" ? slope[1] > red[1] && Math.abs(slope[0] - red[0]) < 2 : slope[0] > red[0] && Math.abs(slope[1] - red[1]) < 2).toBe(true);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/large-${way}.png` });
  await screen.getByRole("button", { name: "戻る" }).click();
  await expect(screen).toHaveCount(0);
  expect(await shown(page)).toBe("赤い坂");
  expect(await marked(page)).toBe("坂");

  await act(page, "large").click();
  await ready("酒");
  const [from, to] = [await part(0), await part(1)];
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(to[0] + (way === "縦" ? 0 : 20), to[1] + (way === "縦" ? 20 : 0), { steps: 8 });
  await expect(screen.locator(".clause-line")).toHaveText("あかいさか");
  await page.mouse.up();
  await expect(screen.locator(".clause-line")).toHaveText("赤い坂");
  await expect(screen.locator("[data-part]")).toHaveCount(1);
  await ready("アカイサカ");
  // 読みの「いさか」をなぞると、そこで区切り直す
  const kana = async (i: number) => (await screen.locator(`[data-kana="${i}"]`).boundingBox())!;
  const [a, b] = [await kana(2), await kana(4)];
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(screen.locator("[data-part]")).toHaveText(["赤", "諍"]);
  await screen.getByRole("button", { name: "確定" }).click();
  await expect(screen).toHaveCount(0);
  expect(await shown(page)).toBe("赤諍");
  await expect(act(page, "enter")).toHaveText("改行");
});

test("⌫の長押しは文節ごとに消す。押し続ければ次も消え、離せば止まる", async ({ page }) => {
  await open(page, "霧。赤い坂");
  const hold = async (until: string) => {
    const box = (await act(page, "backspace").boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await expect.poll(() => shown(page), { intervals: [20] }).toBe(until);
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect(await shown(page)).toBe(until);
  };
  await hold("霧。赤い");
  await typeRedSlope(page);
  await hold("霧。赤い赤い");
});

test("［空白］を滑らせるとカーソルが動く。押すだけなら空白が入る", async ({ page }) => {
  await open(page, "霧が出ていた");
  const box = (await act(page, "space").boundingBox())!;
  const slide = async (dx: number) => {
    await page.mouse.move(box.x + 20, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 20 + dx, box.y + 10, { steps: 10 });
    await page.mouse.up();
  };
  expect(await caret(page)).toBe(6);
  await slide(-38);
  expect([await shown(page), await caret(page)]).toEqual(["霧が出ていた", 3]);
  await slide(26);
  expect(await caret(page)).toBe(5);
  await act(page, "space").click();
  expect(await shown(page)).toBe("霧が出てい　た");
});

test("ユーザー辞書の語は、エンジンの答えと違っても先頭の札に出て、1回目の［空白］で選べる。［確定］だけなら見えている字。打った直後に辞書の画面へ移っても字は残る", async ({ page }) => {
  await open(page);
  await flick(page, A);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toBe("赤");
  await act(page, "enter").click();
  // 確定した直後に［形］から移り、ファイルから1語足す
  await act(page, "settings").click();
  await page.locator('[data-choice="dictionary"]').click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("[data-ud=add]").click();
  await (await chooser).setFiles({ name: "辞書.txt", mimeType: "text/plain", buffer: Buffer.from("さか\t佐賀\t地名\nあ\t亜\t名詞") });
  const back = () => page.evaluate(() => document.dispatchEvent(new Event("backbutton")));
  // 端末の［戻る］：窓では足さずに閉じ、画面では話へ戻る
  await expect(page.locator(".dialog")).toContainText("2語を追加しますか");
  await back();
  await expect(page.locator(".dialog")).toHaveCount(0);
  await expect(page.locator(".ud-list li")).toHaveCount(0);
  const again = page.waitForEvent("filechooser");
  await page.locator("[data-ud=add]").click();
  await (await again).setFiles({ name: "辞書.txt", mimeType: "text/plain", buffer: Buffer.from("さか\t佐賀\t地名\nあ\t亜\t名詞") });
  await page.locator(".dialog").getByRole("button", { name: "追加する" }).click();
  await expect(page.locator(".ud-list li")).toHaveCount(2);
  await back();
  await expect(page.locator("#msEditor")).toHaveAttribute("data-keyboard", "own");
  expect(await shown(page)).toBe("赤");
  expect(await readFakeFile(page, PATH)).toBe("赤");

  await page.locator("#msEditor").focus();
  await flick(page, SA);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toMatch(/坂/);
  await expect(page.locator(".own-kb .kb-cand").first()).toHaveText("佐賀");
  await act(page, "space").click();
  await expect.poll(() => shown(page)).toMatch(/佐賀/);
  await act(page, "enter").click();
  await flick(page, SA);
  await flick(page, KA);
  await expect.poll(() => shown(page)).toMatch(/坂/);
  await act(page, "enter").click();
  expect((await shown(page)).replace("赤", "")).toBe("佐賀坂");
  // ユーザー辞書だけに在る語は、学習に書かない
  expect(await page.evaluate(() => (window as unknown as { learned: unknown[] }).learned)).toEqual([]);
});
