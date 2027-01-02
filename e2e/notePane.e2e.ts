import { expect, test, type Page } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/** note の記事を、見出しや太字の見た目のまま書く面（T0104・D0326。記録 425章）。保存された字で確かめる */
const BODY = "# 灯台の模型\n\n冬に、**紙の灯台**を作った。\n\n## 用意\n- 厚紙\n1. 切る\n> 灯り\n\n| 部品 | 数 |\n---\n終わり。\n";

async function open(page: Page, body = BODY) {
  await openWithWorks(page, "#/works", { "記事_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "灯台だより_確認用", noteArticles: true }), "記事_確認用/本文/2027-01-01.md": body });
  await page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent("記事_確認用")}/${encodeURIComponent("本文/2027-01-01.md")}`);
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
/** 欄の字（記号も含めて）。行は改行でつなぐ */
const text = (page: Page) => page.locator("#msEditor").evaluate((el) => [...el.children].map((line) => line.textContent).join("\n"));
/** 行 n の、見えている字 at 番目の前を押した形でカーソルを置く（字の節をそのまま数える） */
const caret = (page: Page, line: number, at: number) =>
  page.locator("#msEditor").evaluate(
    (el, { line, at }) => {
      (el as HTMLElement).focus();
      const walker = document.createTreeWalker(el.children[line]!, 4);
      let left = at;
      let node = walker.nextNode();
      while (node && left > (node as Text).length) (left -= (node as Text).length), (node = walker.nextNode());
      getSelection()!.collapse(node ?? el.children[line]!, node ? left : 0);
      return new Promise((done) => setTimeout(done, 60));
    },
    { line, at }
  );

test("見出し・太字・箇条書きが見た目で出て、記号は幅0で残る", async ({ page }) => {
  await open(page);
  expect(await text(page)).toBe(BODY);
  const marks = await page.locator("#msEditor .nmk").evaluateAll((els) => els.map((el) => [el.textContent, Math.round(el.getBoundingClientRect().width)]));
  expect(marks.length).toBe(7);
  for (const [mark, width] of marks) expect(width, String(mark)).toBe(0);
  await expect(page.locator("#msEditor .nl-h2").first()).toHaveCSS("font-weight", "700");
  await expect(page.locator("#msEditor .nb")).toHaveText("紙の灯台");
});

test("打つ・改行・⌫ をしても、ほかの字と記号は変わらない", async ({ page }) => {
  await open(page);
  // 太字の中に打つ
  await caret(page, 2, 7);
  await page.keyboard.type("x");
  expect(await text(page)).toBe(BODY.replace("紙の", "紙のx"));
  await page.keyboard.press("Backspace");
  expect(await text(page)).toBe(BODY);
  // 箇条書きの終わりで改行：次の項目。もう一度で抜ける
  await caret(page, 5, 4);
  await page.keyboard.press("Enter");
  await page.keyboard.type("nori");
  expect(await text(page)).toBe(BODY.replace("- 厚紙\n", "- 厚紙\n- nori\n"));
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  expect(await text(page)).toBe(BODY.replace("- 厚紙\n", "- 厚紙\n- nori\n\n"));
  // 見出しの頭で ⌫：見出しだけが外れ、字は残る
  await caret(page, 4, 0);
  await page.keyboard.press("Backspace");
  expect(await text(page)).toContain("\n\n用意\n- 厚紙");
});

test("太字の記号の隣で ⌫・Delete をしても、片方だけの記号を残さない", async ({ page }) => {
  await open(page, "冬**紙**を\n");
  await caret(page, 0, 6);
  await page.keyboard.press("Backspace");
  expect(await text(page)).toBe("冬を\n");
});

test("打った字を ⌫ で消したあと、［取り消し］で字が戻る。もう1回で打つ前へ（受付 T0127）", async ({ page }) => {
  await open(page);
  await caret(page, 11, 4);
  await page.keyboard.type("abc");
  await page.waitForTimeout(1500);
  for (let n = 0; n < 3; n++) await page.keyboard.press("Backspace");
  expect(await text(page)).toBe(BODY);
  await page.locator('[data-tool="undo"]').click();
  expect(await text(page)).toBe(BODY.replace("終わり。", "終わり。abc"));
  await page.locator('[data-tool="undo"]').click();
  expect(await text(page)).toBe(BODY);
});

test("［取り消し］で戻り、保存した字が画面と同じ", async ({ page }) => {
  await open(page);
  await caret(page, 11, 4);
  await page.keyboard.type("abc");
  await page.locator('[data-tool="undo"]').click();
  expect(await text(page)).toBe(BODY);
  await page.locator('[data-tool="redo"]').click();
  expect(await text(page)).toBe(BODY.replace("終わり。", "終わり。abc"));
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 15000 });
  await page.reload();
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  expect(await text(page)).toBe(BODY.replace("終わり。", "終わり。abc"));
});

test("左へ進むと、隠した記号の上で止まらずに前の行へ移る。範囲を打ち替えても行が壊れない", async ({ page }) => {
  await open(page);
  await caret(page, 4, 3);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("Z");
  expect(await text(page)).toBe(BODY.replace("作った。\n\n## ", "作った。\nZ\n## "));
  await page.keyboard.press("Backspace");
  await caret(page, 2, 7);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.type("Q");
  const now = await text(page);
  expect(now).toMatch(/^# 灯台の模型\n\n冬に、\*\*紙の.*Q/);
  expect(now.endsWith("- 厚紙\n1. 切る\n> 灯り\n\n| 部品 | 数 |\n---\n終わり。\n")).toBe(true);
});

test("変換（日本語入力）で太字の中と見出しに字を入れても、記号が残る", async ({ page }) => {
  await open(page);
  const cdp = await page.context().newCDPSession(page);
  for (const [line, at] of [[2, 7], [4, 3], [2, 9]] as const) {
    await caret(page, line, at);
    await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.imeSetComposition", { text: "かみ", selectionStart: 2, selectionEnd: 2 });
    await cdp.send("Input.insertText", { text: "神" });
    await page.waitForTimeout(80);
  }
  expect(await text(page)).toBe(BODY.replace("紙の灯台", "紙の神灯神台").replace("## 用意", "## 神用意"));
  await expect(page.locator("#msEditor .nb")).toHaveText("紙の神灯神台");
  // 閉じの記号の手前で確定しても、カーソルは確定した字のすぐ後ろ（続けて打つと、そこに入る）
  await caret(page, 2, 10);
  await cdp.send("Input.imeSetComposition", { text: "かい", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.insertText", { text: "かい" });
  await page.waitForTimeout(80);
  await page.keyboard.type("x");
  await expect(page.locator("#msEditor .nb")).toHaveText("紙の神灯神かいx台");
});

/** 確定の合図（compositionend）と最後の input の順は、端末で違う。どちらでも、変換のあいだに消えた隠し記号を戻す */
for (const order of ["input が先", "確定が先"] as const)
  test(`変換のあいだに隣の隠した記号が消えても、確定で戻す（${order}）`, async ({ page }) => {
    await open(page, "冬**紙**を\n");
    await caret(page, 0, 4);
    await page.locator("#msEditor").evaluate((el, order) => {
      el.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      // ブラウザが閉じの ** ごと書き換えた形
      el.children[0]!.replaceChildren("冬**紙神を");
      const input = () => el.dispatchEvent(new InputEvent("input", { inputType: "insertCompositionText", data: "神" }));
      const end = () => el.dispatchEvent(new CompositionEvent("compositionend", { data: "神" }));
      if (order === "input が先") (input(), end());
      else (end(), input());
    }, order);
    await page.waitForTimeout(80);
    expect(await text(page)).toBe("冬**紙神**を\n");
  });

/** でたらめな操作を続けても、見えている字が勝手に減らず、片方だけの記号が残らず、見た目が本文と合っている */
test("でたらめに打つ・消す・改行・変換・貼るを続けても、本文と見た目が食い違わない", async ({ page }) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page, `${BODY}**太**と~~消~~**字**\n  - **子**\n${"霧の中を歩く。".repeat(8)}\n`);
  const cdp = await page.context().newCDPSession(page);
  let seed = 20270102;
  const pick = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  /** 見えている字（隠した記号を除く） */
  const visible = () => page.locator("#msEditor").evaluate((el) => [...el.children].map((line) => [...line.childNodes].filter((n) => (n as HTMLElement).className !== "nmk").map((n) => n.textContent).join("")).join("\n"));
  const steps: string[] = [];
  for (let n = 0; n < 260; n++) {
    const count = await page.locator("#msEditor").evaluate((el) => el.children.length);
    const line = pick(count);
    const size = await page.locator("#msEditor").evaluate((el, line) => el.children[line]!.textContent!.length, line);
    const at = pick(size + 1);
    await caret(page, line, at);
    const before = await visible();
    const what = ["type", "back", "delete", "enter", "ime", "cancel", "select-type", "select-back"][pick(8)]!;
    steps.push(`${what}@${line}:${at}`);
    if (what === "type") await page.keyboard.type("a");
    else if (what === "back") await page.keyboard.press("Backspace");
    else if (what === "delete") await page.keyboard.press("Delete");
    else if (what === "enter") await page.keyboard.press("Enter");
    else if (what === "ime" || what === "cancel") {
      await cdp.send("Input.imeSetComposition", { text: "かな", selectionStart: 2, selectionEnd: 2 });
      if (what === "ime") await cdp.send("Input.insertText", { text: "仮" });
      else await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
      await page.waitForTimeout(30);
    } else {
      for (let k = 0; k < 2; k++) await page.keyboard.press("Shift+ArrowRight");
      await page.keyboard.press(what === "select-type" ? "b" : "Backspace");
    }
    const after = await visible();
    const where = steps.slice(-3).join(" ");
    // 種の本文に、見えている * と ~ は無い
    expect(after, where).not.toMatch(/[*~]/);
    const bare = (s: string) => s.replace(/[\n*~#>\-\s\d.]/g, "");
    const grew = bare(after).length - bare(before).length;
    if (what === "type" || what === "ime") expect(grew, where).toBe(1);
    if (what === "enter" || what === "cancel") expect(grew, where).toBe(0);
    if (what === "back" || what === "delete") expect(Math.abs(grew), where).toBeLessThanOrEqual(1);
    if (what.startsWith("select")) expect(Math.abs(grew), where).toBeLessThanOrEqual(2);
  }
  expect(errors).toEqual([]);
  // 守り（記号のまま出す）に落ちていない
  expect(await page.locator("#msEditor .nl-text, #msEditor .nl-h2").count()).toBeGreaterThan(0);
  const now = await text(page);
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 15000 });
  await page.reload();
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  // 保存は、ファイルの終わりの改行をそろえる
  expect((await text(page)).trimEnd()).toBe(now.trimEnd());
});

/** カーソルの行が、欄の見える所（画面の高さで切った所）に入っているか */
const caretShown = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const box = el.getBoundingClientRect();
    const node = getSelection()!.anchorNode!;
    const row = (node instanceof Element ? node : node.parentElement!).closest(".nl")!.getBoundingClientRect();
    return row.bottom > box.top + 4 && row.top < Math.min(box.bottom, innerHeight) - 4;
  });
const LONG = `${Array.from({ length: 90 }, (_, n) => `${n}行目。**霧**が出て、灯が船を待っていた。`).join("\n")}\n`;

test("打ち続けても・画面が低くなっても、カーソルの所が見えている", async ({ page }) => {
  await open(page, LONG);
  await caret(page, 89, 5);
  await page.keyboard.press("End");
  for (let n = 0; n < 12; n++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type("x");
    await expect.poll(() => caretShown(page)).toBe(true);
  }
  const size = page.viewportSize()!;
  // 見えている下の端の行に置いてから、キーボードの分だけ低くする
  const row = await page.locator("#msEditor").evaluate((el) => {
    el.scrollTop = 900;
    const bottom = el.getBoundingClientRect().bottom;
    return [...el.children].findLastIndex((line) => line.getBoundingClientRect().bottom < bottom - 6);
  });
  await caret(page, row, 2);
  await page.waitForTimeout(300);
  await page.setViewportSize({ width: size.width, height: Math.round(size.height * 0.55) });
  await expect.poll(() => caretShown(page)).toBe(true);
});

test("離れた所からの［取り消し］［やり直し］で、変わった所が見える", async ({ page }) => {
  await open(page, LONG);
  await caret(page, 0, 2);
  await page.locator('[data-tool="dash"]').click();
  const top = () => page.locator("#msEditor").evaluate((el) => el.scrollTop);
  for (const tool of ["undo", "redo"]) {
    await page.waitForTimeout(300);
    await page.locator("#msEditor").evaluate((el) => (el.scrollTop = 1500));
    await page.waitForTimeout(300);
    await page.locator(`[data-tool="${tool}"]`).click();
    await expect.poll(top).toBeLessThan(200);
  }
});

for (const done of ["なつ", "夏"]) {
  test(`ゆっくり打って「${done}」で確定した1語は、1回の［取り消し］で消える（iOS の消す・入れるの順。受付 T0120）`, async ({ page }) => {
    await open(page, "冬に。\n");
    await caret(page, 0, 3);
    await page.locator("#msEditor").evaluate(async (el, done) => {
      const node = el.children[0]!.firstChild as Text;
      const fire = (inputType: string, data: string | null) => {
        node.data = `冬に。${data ?? ""}`;
        getSelection()!.collapse(node, node.length);
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data, isComposing: true }));
      };
      el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      for (const part of ["な", "なつ"]) {
        fire("insertCompositionText", part);
        await new Promise((resolve) => setTimeout(resolve, 1100));
      }
      fire("deleteCompositionText", null);
      fire("insertFromComposition", done);
      el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: done }));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }, done);
    expect(await text(page)).toBe(`冬に。${done}\n`);
    const undo = page.getByRole("button", { name: "取り消し", exact: true }).first();
    await undo.click();
    await expect.poll(() => text(page)).toBe("冬に。\n");
    await expect(undo).toBeDisabled();
    await page.getByRole("button", { name: "やり直し", exact: true }).first().click();
    await expect.poll(() => text(page)).toBe(`冬に。${done}\n`);
  });
}
