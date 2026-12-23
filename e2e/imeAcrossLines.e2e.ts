import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **行をまたいで選んだ上に日本語を変換しても、変換の途中の字が余って残らない**（統合 1.25.0 で直した不具合が、こちらの欄でも
 * 起きるかを見る。2026-12-23。引継ぎ書 345章）。統合では、選んだ範囲の後ろの行に、途中の字（「とう」など）が残って原稿に入った。
 *
 * 書く欄の4つ（既定の［左］・［右］の EditContext と受け口・見たまま）で、読みを1字ずつ変換中にしてから確定し、
 * 保存されたファイルの中身まで見る。作品は作り物（`_確認用`）だけ
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const PLAIN = "姉から手紙が届いた。\n妹は灯台へ行った。\n末の行。\n";
/** 「姉から」〜2行目の「妹は」までを選んで替えたあと */
const PLAIN_DONE = "姉灯台灯台へ行った。\n末の行。\n";
const RUBY = "｜姉《あね》から手紙が届いた。\n妹は《《灯台》》へ行った。\n末の行。\n";

async function open(page: Page, text: string): Promise<void> {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [EPISODE]: text });
  await openFirst(page);
}

async function openFirst(page: Page): Promise<void> {
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
}

/** 読みを1字ずつ変換中にし、候補を出してから確定する（端末の日本語入力と同じ順） */
async function imeType(page: Page, reading: string, commit: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  for (const part of [...Array.from(reading, (_, n) => reading.slice(0, n + 1)), commit]) {
    await cdp.send("Input.imeSetComposition", { text: part, selectionStart: part.length, selectionEnd: part.length });
  }
  await cdp.send("Input.insertText", { text: commit });
  await cdp.detach();
}

const saved = (page: Page, expected: string) => expect.poll(() => readFakeFile(page, EPISODE), { timeout: 15_000 }).toBe(expected);

test("［左］：行をまたいで選んだ上に変換しても、途中の字が残らない", async ({ page }) => {
  await open(page, PLAIN);
  const editor = page.locator("textarea#msEditor");
  await expect(editor).toHaveValue(PLAIN);
  await editor.focus();
  await editor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, el.value.indexOf("灯台")));
  await imeType(page, "とうだい", "灯台");
  await expect(editor).toHaveValue(PLAIN_DONE);
  await saved(page, PLAIN_DONE);
});

for (const build of ["EditContext", "受け口"] as const) {
  test(`［右］（${build}の作り）：行をまたいで選んだ上に変換しても、途中の字が残らない`, async ({ page }) => {
    if (build === "受け口") {
      await page.addInitScript(() => {
        delete (window as unknown as { EditContext?: unknown }).EditContext;
      });
    }
    await openWithWorks(page, "#/display", { ...FAKE_WORKS, [EPISODE]: PLAIN });
    await page.locator('[data-line="right"]').click();
    await page.evaluate(() => (location.hash = "#/works"));
    await openFirst(page);
    const editor = page.locator("#msEditor");
    await expect(editor.locator("[data-i]").first()).toBeVisible();
    const vertical = await editor.evaluate((el) => el.classList.contains("vertical"));
    const caretAtOne = () => editor.evaluate((el) => (el.querySelector(".caret")?.nextElementSibling as HTMLElement | null)?.dataset.i === "1");
    // 2字目の頭の側を押す（込んでいて動かないことがあるので、来るまで押し直す）
    await expect(async () => {
      const point = await editor.evaluate((el, tate) => {
        const r = el.querySelector('[data-i="1"]')!.getBoundingClientRect();
        return tate ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
      }, vertical);
      await page.mouse.click(point.x, point.y);
      await expect.poll(caretAtOne, { timeout: 1500 }).toBe(true);
    }).toPass();
    const count = PLAIN.indexOf("灯台") - 1;
    for (let n = 0; n < count; n++) await page.keyboard.press(vertical ? "Shift+ArrowDown" : "Shift+ArrowRight");
    await imeType(page, "とうだい", "灯台");
    await saved(page, PLAIN_DONE);
  });
}

for (const [name, from, to, expected] of [
  ["塊の無い範囲", "から", "妹は", "｜姉《あね》灯台《《灯台》》へ行った。\n末の行。\n"],
  ["傍点の塊をまたぐ範囲", "手紙", "へ行った。", "｜姉《あね》から灯台\n末の行。\n"],
] as const) {
  test(`見たまま（隠しの仕切り）：${name}の上に変換しても、途中の字が残らず、記法が壊れない`, async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("novelai.debug.seeing", "on"));
    await open(page, RUBY);
    const pane = page.locator("#msSeeing");
    await expect(pane.locator(".chunk-ruby ruby")).toHaveCount(1);
    await pane.click();
    // from の字の前から、to の字の後ろまで（字の節の中の点で選ぶ）
    await pane.evaluate(
      (el, [head, tail]) => {
        const nodes = Array.from(el.childNodes).filter((n): n is Text => n.nodeType === Node.TEXT_NODE);
        const a = nodes.find((n) => n.data.includes(head!))!;
        const b = nodes.find((n) => n.data.includes(tail!))!;
        const range = document.createRange();
        range.setStart(a, a.data.indexOf(head!));
        range.setEnd(b, b.data.indexOf(tail!) + tail!.length);
        const sel = window.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
      },
      [from, to],
    );
    await imeType(page, "とうだい", "灯台");
    await saved(page, expected);
  });
}
