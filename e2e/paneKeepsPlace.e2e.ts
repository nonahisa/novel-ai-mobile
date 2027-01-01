import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **焦点を当て直しても、原稿の画面が飛ばない**（受付の台帳 T0001。統合 1.38.1 の「コピーや切り取りした瞬間画面が飛びます」と同じ形）。
 * EditContext の欄は、ふつうに焦点を当てると文の頭まで送られる。離れた所を指で長押しすると、話の頭へ飛んでいた。
 * あわせて、付箋・指摘を押すとその行が見えること（字をこちらが描く欄は、ブラウザが送ってくれない）。作品は作り物（`_確認用`）だけ
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const ROWS = Array.from({ length: 80 }, (_, n) => `${String.fromCharCode(0x4e00 + n)}行目の文。姉から手紙が届いた、灯台の階段をのぼる。`);
const BODY = [...ROWS.slice(0, 70), "// 確認：灯台の高さ", ...ROWS.slice(70)].join("\n") + "\n";
const KINDS = ["左", "右（EditContext）", "右（受け口）"] as const;

const PLAIN = ROWS.join("\n") + "\n";

async function open(page: Page, kind: (typeof KINDS)[number], vertical: boolean, body = BODY): Promise<void> {
  if (kind === "右（受け口）") {
    await page.addInitScript(() => {
      delete (window as unknown as { EditContext?: unknown }).EditContext;
    });
  }
  await openWithWorks(page, kind === "左" ? "#/works" : "#/display", { ...FAKE_WORKS, [EPISODE]: body });
  if (kind !== "左") {
    await page.locator('[data-line="right"]').click();
    await page.evaluate(() => (location.hash = "#/works"));
  }
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("#msEditor");
  if (kind === "左") await expect(editor).toHaveValue(body);
  else await expect(editor.locator("[data-i]").first()).toBeVisible();
  if (!vertical) await page.locator("#orientToggle").click();
  await expect(editor).toHaveClass(vertical ? /vertical/ : /horizontal/);
}

/** ほかのアプリが原稿を入れ替えた形（アプリの口を通さずに、置き場の中身を替える） */
const replaceOutside = (page: Page, text: string) =>
  page.evaluate(
    async ({ path, text }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("Disc", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const store = db.transaction(["FileStorage"], "readwrite").objectStore("FileStorage");
      const record = await new Promise<Record<string, unknown>>((resolve) => {
        const get = store.get(`/DATA/works/${path}`);
        get.onsuccess = () => resolve(get.result as Record<string, unknown>);
      });
      let binary = "";
      for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
      record.content = btoa(binary);
      await new Promise((resolve) => (store.put(record).onsuccess = resolve));
      db.close();
    },
    { path: EPISODE, text }
  );

/** 欄の頭に見えている行の、はじめの字（左の線は写しを置いて測る）。端ぎりぎりの列は、送りの端数で見え方が変わるので数えない */
const shownRow = (page: Page, kind: (typeof KINDS)[number], vertical: boolean) =>
  page.locator("#msEditor").evaluate(
    (el, { area, tate }) => {
      const box = el.getBoundingClientRect();
      let root: HTMLElement = el as HTMLElement;
      if (area) {
        root = document.createElement("div");
        const style = getComputedStyle(el);
        for (const name of Array.from(style)) root.style.setProperty(name, style.getPropertyValue(name));
        Object.assign(root.style, { position: "fixed", left: `${box.left}px`, top: `${box.top}px`, margin: "0", whiteSpace: "pre-wrap" });
        root.textContent = `${(el as HTMLTextAreaElement).value}\u200b`;
        document.body.appendChild(root);
        root.scrollLeft = el.scrollLeft;
        root.scrollTop = el.scrollTop;
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let text = "";
      for (let node = walker.nextNode(); node; node = walker.nextNode())
        for (let i = 0; i < node.nodeValue!.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = range.getBoundingClientRect();
          const middle = tate ? (r.left + r.right) / 2 : (r.top + r.bottom) / 2;
          if (r.width && r.height && (tate ? middle < box.right - 6 : middle > box.top + 6)) text += node.nodeValue![i];
          if (text.length >= 12) break;
        }
      if (area) root.remove();
      return text.slice(0, 12);
    },
    { area: kind === "左", tate: vertical }
  );

const place = (page: Page) => page.locator("#msEditor").evaluate((el) => [Math.round(el.scrollLeft), Math.round(el.scrollTop), Math.round(scrollY)]);

for (const kind of KINDS) {
  for (const vertical of [true, false]) {
    const name = `［${kind}］${vertical ? "縦書き" : "横書き"}`;
    test(`${name}：離れた所を指で長押ししても、画面が飛ばない`, async ({ page }) => {
      await open(page, kind, vertical, PLAIN);
      const editor = page.locator("#msEditor");
      await editor.evaluate((el, tate) => (tate ? (el.scrollLeft = -el.scrollWidth / 2) : (el.scrollTop = el.scrollHeight / 2)), vertical);
      const before = await place(page);
      expect(Math.abs(before[vertical ? 0 : 1]!)).toBeGreaterThan(300);
      const box = (await editor.boundingBox())!;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + 120 }] });
      await page.waitForTimeout(900);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(300);
      // 丸めで1画素ずれることがある
      const after = await place(page);
      for (const [n, value] of after.entries()) expect(Math.abs(value - before[n]!)).toBeLessThanOrEqual(2);
    });

    test(`${name}：付箋を押すと、離れていてもその行が見える`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await open(page, kind, vertical);
      await page.locator("#boardToggle").click();
      const editor = page.locator("#msEditor");
      await editor.evaluate((el) => {
        el.scrollLeft = 0;
        el.scrollTop = 0;
      });
      await page.locator('#msBoardBody .note-row[data-note-kind="memo"]').click();
      if (kind === "左") {
        await expect.poll(() => editor.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(BODY.indexOf("// 確認"));
        await expect.poll(async () => Math.abs((await place(page))[vertical ? 0 : 1]!)).toBeGreaterThan(300);
        return;
      }
      await expect
        .poll(() =>
          editor.evaluate((el) => {
            const caret = el.querySelector(".caret")!;
            const r = caret.getBoundingClientRect();
            const b = el.getBoundingClientRect();
            const next = (caret.nextElementSibling as HTMLElement | null)?.dataset.i;
            return { at: Number(next), inside: r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom };
          })
        )
        .toEqual({ at: BODY.indexOf("// 確認"), inside: true });
    });

    test(`${name}：カーソルを離れて読んでいる間に外の変更と合わせても、読んでいる所が動かない（T0098）`, async ({ page }) => {
      await open(page, kind, vertical, PLAIN);
      const editor = page.locator("#msEditor");
      // 頭の行に書いてから、離れた所へ送って読む
      const box = (await editor.boundingBox())!;
      await page.mouse.click(vertical ? box.x + box.width - 26 : box.x + 60, vertical ? box.y + 60 : box.y + 28);
      // 見ている所より前に3行足され、後ろの字も変わる
      await replaceOutside(page, PLAIN.replace(ROWS[5]!, `${ROWS[5]!}\n外で足した行。\n外で足した行。\n外で足した行。`).replace(ROWS[79]!, `${ROWS[79]!}外で足した字。`));
      await page.keyboard.insertText("Ａ");
      await editor.evaluate((el, tate) => (tate ? (el.scrollLeft = -el.scrollWidth / 2) : (el.scrollTop = el.scrollHeight / 2)), vertical);
      const at = await place(page);
      expect(Math.abs(at[vertical ? 0 : 1]!)).toBeGreaterThan(300);
      const before = await shownRow(page, kind, vertical);
      await expect(page.locator("#toast")).toHaveText("外の変更と合わせて保存しました", { timeout: 15_000 });
      await page.waitForTimeout(300);
      // 欄の頭に見えている字が同じ（足された3行の分は、送りが増える）
      expect(await shownRow(page, kind, vertical)).toBe(before);
    });

    test(`${name}：書いている所が見えているときに外の変更と合わせても、画面が動かない（T0098）`, async ({ page }) => {
      await open(page, kind, vertical, PLAIN);
      const editor = page.locator("#msEditor");
      await editor.evaluate((el, tate) => (tate ? (el.scrollLeft = -el.scrollWidth / 2) : (el.scrollTop = el.scrollHeight / 2)), vertical);
      const box = (await editor.boundingBox())!;
      // 欄の端に近い列（行）に書く（真ん中へ送り直すと動いたと分かる）
      await page.mouse.click(vertical ? box.x + 70 : box.x + 60, vertical ? box.y + 60 : box.y + box.height - 70);
      await replaceOutside(page, PLAIN.replace(ROWS[5]!, `${ROWS[5]!}\n外で足した行。\n外で足した行。\n外で足した行。`));
      await page.keyboard.insertText("Ａ");
      await page.waitForTimeout(100);
      const before = await shownRow(page, kind, vertical);
      await expect(page.locator("#toast")).toHaveText("外の変更と合わせて保存しました", { timeout: 15_000 });
      await page.waitForTimeout(300);
      expect(await shownRow(page, kind, vertical)).toBe(before);
    });
  }
}
