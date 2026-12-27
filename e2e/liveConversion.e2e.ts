import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **ライブ変換と「」の決まり**（自前のキーボード。作者 2026-12-27「基本はライブ変換にしたいです」「「」等のルールは移植されていないかも」）。
 * エンジンは作り物：Capacitor の部品の口に、決まった答えを返す物を差し込む（端末と同じ道を通る）。作品は作り物（`_確認用`）だけ
 */
const PATH = "灯台守_確認用/本文/第1話 手紙.txt";
const ANSWERS: Record<string, string[]> = { あか: ["赤", "垢"], あかさ: ["赤さ", "明かさ"], さか: ["坂", "酒"] };

async function open(page: Page, body = "", wait = 0): Promise<void> {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(
    ({ answers, wait }) => {
      localStorage.setItem("novelai.debug.ownKeyboard", "on");
      const learned: unknown[] = [];
      const reply: Record<string, (options: { paths?: string[]; line?: string }) => unknown> = {
        available: () => ({ available: true }),
        call: ({ line }) => {
          const ask = JSON.parse(line!) as { op: string; reading: string };
          if (ask.op === "learn") learned.push(ask);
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
    { answers: ANSWERS, wait }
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
