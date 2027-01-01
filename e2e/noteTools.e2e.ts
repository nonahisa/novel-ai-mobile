import { expect, test, type Page } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/** note の記事の道具帯（D0348 の案1。記録 426章） */
async function open(page: Page, body: string) {
  await openWithWorks(page, "#/works", {
    "記事_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "灯台だより_確認用", noteArticles: true }),
    "記事_確認用/本文/2027-01-01.md": body,
    "小説_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "霧の港_確認用" }),
    "小説_確認用/本文/第1話.md": "霧が出た。\n",
  });
  await page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent("記事_確認用")}/${encodeURIComponent("本文/2027-01-01.md")}`);
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  await expect(page.locator('[data-note="heading"]')).toBeVisible();
}
const text = (page: Page) => page.locator("#msEditor").evaluate((el) => [...el.children].map((line) => line.textContent).join("\n"));
const select = (page: Page, line: number, from: number, to = from) =>
  page.locator("#msEditor").evaluate(
    (el, { line, from, to }) => {
      (el as HTMLElement).focus();
      const point = (at: number): [Node, number] => {
        const walker = document.createTreeWalker(el.children[line]!, 4);
        let node = walker.nextNode();
        while (node && at > (node as Text).length) (at -= (node as Text).length), (node = walker.nextNode());
        return node ? [node, at] : [el.children[line]!, 0];
      };
      getSelection()!.setBaseAndExtent(...point(from), ...point(to));
      return new Promise((done) => setTimeout(done, 60));
    },
    { line, from, to }
  );
const note = (page: Page, id: string) => page.locator(`[data-note="${id}"]`);
const press = async (page: Page, id: string) => {
  await note(page, id).click();
  await page.waitForTimeout(40);
};

test("［見出し］は一覧から大・小を選び、付いている物に印が出て、もう一度選ぶと外れる", async ({ page }) => {
  await open(page, "用意した物\n本文\n# 題\n");
  await select(page, 0, 2);
  await press(page, "heading");
  await expect(page.getByRole("menuitemradio")).toHaveText(["大見出し", "小見出し", "見出しを解除"]);
  await page.getByRole("menuitemradio", { name: "大見出し" }).click();
  expect(await text(page)).toBe("## 用意した物\n本文\n# 題\n");
  await expect(note(page, "heading")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".note-heading-menu")).toHaveCount(0);
  await page.keyboard.type("x");
  expect(await text(page)).toBe("## 用意xした物\n本文\n# 題\n");
  await press(page, "heading");
  await expect(page.getByRole("menuitemradio", { name: "大見出し" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "小見出し" }).click();
  expect(await text(page)).toBe("### 用意xした物\n本文\n# 題\n");
  await press(page, "heading");
  await page.getByRole("menuitemradio", { name: "小見出し" }).click();
  expect(await text(page)).toBe("用意xした物\n本文\n# 題\n");
  await select(page, 2, 3);
  await press(page, "heading");
  await page.getByRole("menuitemradio", { name: "大見出し" }).click();
  expect(await text(page)).toBe("用意xした物\n本文\n題\n");
  // 外を押すと、選ばずに閉じる
  await press(page, "heading");
  await page.locator("#msEditor").click({ position: { x: 60, y: 200 } });
  await expect(page.locator(".note-heading-menu")).toHaveCount(0);
  expect(await text(page)).toBe("用意xした物\n本文\n題\n");
});

test("ボタンを押すと焦点が外れる端末（iOS）でも、［見出し］の一覧が残って選べ、続けて打てる", async ({ page }) => {
  await open(page, "用意した物\n本文\n");
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: size.height - 260 });
  // iOS の形：押し終わりに欄の焦点が外れる（click はそのあと）
  await page.evaluate(() => document.addEventListener("pointerup", () => (document.activeElement as HTMLElement | null)?.blur(), true));
  await select(page, 0, 2);
  await press(page, "heading");
  await expect(page.locator("#msEditor")).toBeFocused();
  // キーボードの出入りで画面の大きさが変わっても閉じず、ボタンの上へ付いていく
  await page.setViewportSize(size);
  await page.waitForTimeout(200);
  const menu = (await page.locator(".note-heading-menu").boundingBox())!;
  const button = (await note(page, "heading").boundingBox())!;
  expect(Math.abs(menu.y + menu.height + 8 - button.y)).toBeLessThan(2);
  await page.getByRole("menuitemradio", { name: "小見出し" }).click();
  expect(await text(page)).toBe("### 用意した物\n本文\n");
  await expect(page.locator(".note-heading-menu")).toHaveCount(0);
  await expect(page.locator("#msEditor")).toBeFocused();
  await page.keyboard.type("x");
  expect(await text(page)).toBe("### 用意xした物\n本文\n");
});

test("選んで［太字］［取り消し線］、行に［箇条書き］［番号つき］［引用］。もう一度押すと外れ、［取り消し］で戻る", async ({ page }) => {
  await open(page, "紙の灯台を作る\n");
  await select(page, 0, 0, 4);
  await press(page, "bold");
  expect(await text(page)).toBe("**紙の灯台**を作る\n");
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "true");
  await press(page, "bold");
  expect(await text(page)).toBe("紙の灯台を作る\n");
  await press(page, "strike");
  expect(await text(page)).toBe("~~紙の灯台~~を作る\n");
  await page.locator('[data-tool="undo"]').click();
  expect(await text(page)).toBe("紙の灯台を作る\n");
  for (const [id, head] of [["bullet", "- "], ["numbered", "1. "], ["quote", "> "]] as const) {
    await select(page, 0, 1);
    await press(page, id);
    expect(await text(page)).toBe(`${head}紙の灯台を作る\n`);
    await expect(note(page, id)).toHaveAttribute("aria-pressed", "true");
    await press(page, id);
    expect(await text(page)).toBe("紙の灯台を作る\n");
    await expect(note(page, id)).toHaveAttribute("aria-pressed", "false");
  }
});

test("何も選ばずに［太字］：記号を見せずに太字を打ち始め、もう一度押すと抜ける。打たずに動いたら記号を残さない", async ({ page }) => {
  await open(page, "冬に\n次の行\n");
  const width = () => page.locator("#msEditor .nmk").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
  await select(page, 0, 2);
  await press(page, "bold");
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "true");
  expect(await width()).toEqual([0]);
  await page.keyboard.type("ab");
  expect(await text(page)).toBe("冬に**ab**\n次の行\n");
  await press(page, "bold");
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.type("cd");
  expect(await text(page)).toBe("冬に**ab**cd\n次の行\n");
  // 変換で打ち始めても同じ
  await press(page, "bold");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "かみ", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.insertText", { text: "紙" });
  await page.waitForTimeout(80);
  expect(await text(page)).toBe("冬に**ab**cd**紙**\n次の行\n");
  await press(page, "bold");
  await cdp.send("Input.imeSetComposition", { text: "かみ", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.insertText", { text: "神" });
  await page.waitForTimeout(80);
  expect(await text(page)).toBe("冬に**ab**cd**紙**神\n次の行\n");
  // 打たずに動く・⌫・もう一度押す・改行
  await select(page, 1, 3);
  await press(page, "bold");
  expect(await text(page)).toContain("次の行****");
  await select(page, 0, 1);
  expect(await text(page)).toBe("冬に**ab**cd**紙**神\n次の行\n");
  for (const way of ["Backspace", "again", "Enter"]) {
    await select(page, 1, 3);
    await press(page, "strike");
    if (way === "again") await press(page, "strike");
    else await page.keyboard.press(way);
    expect(await text(page), way).toBe(`冬に**ab**cd**紙**神\n次の行\n${way === "Enter" ? "\n" : ""}`);
  }
});

test("［太字］を押しただけで話を離れても、ファイルに記号を残さない", async ({ page }) => {
  await open(page, "冬に\n");
  await select(page, 0, 2);
  await press(page, "bold");
  expect(await text(page)).toBe("冬に****\n");
  await page.locator(".appbar-back").first().click();
  await expect(page.locator("#msEditor")).toHaveCount(0);
  await page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent("記事_確認用")}/${encodeURIComponent("本文/2027-01-01.md")}`);
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  expect(await text(page)).toBe("冬に\n");
});

test("［区切り線］［目次］［リンク］［コード］が入る。画像の行には太字を付けず、知らせる", async ({ page }) => {
  await open(page, "文\n![図](a.png)\n");
  await select(page, 1, 3);
  await press(page, "bold");
  expect(await text(page)).toBe("文\n![図](a.png)\n");
  await expect(page.getByText("画像の行には書式を付けられません").first()).toBeVisible();
  await select(page, 0, 0, 1);
  await press(page, "link");
  expect(await text(page)).toBe("[文](https://)\n![図](a.png)\n");
  await page.locator('[data-tool="undo"]').click();
  for (const [id, want] of [["rule", "---"], ["toc", "[目次]"], ["code", "```"]] as const) {
    await select(page, 0, 1);
    await press(page, id);
    expect(await text(page)).toContain(want);
    await page.locator('[data-tool="undo"]').click();
    expect(await text(page)).toBe("文\n![図](a.png)\n");
  }
});

test("小説の道具帯は変わらない", async ({ page }) => {
  await open(page, "文\n");
  const names = () => page.locator("#msTools button:visible").allTextContents();
  expect((await names()).slice(0, 7)).toEqual(["取り消し", "やり直し", "見出し", "太字", "箇条書き", "引用", "番号つき"]);
  await page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent("小説_確認用")}/${encodeURIComponent("本文/第1話.md")}`);
  await expect(page.locator("#msEditor")).toHaveClass(/vertical/);
  expect((await names()).slice(0, 4)).toEqual(["取り消し", "やり直し", "ルビ", "傍点"]);
});
