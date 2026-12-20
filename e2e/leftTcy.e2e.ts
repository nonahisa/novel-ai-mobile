import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **左の欄（既定）の縦書きで、半角の1〜2字を立てる（縦中横）**（0.9.41。2026-12-14 作者の頼み・12-20「小：細いすき間」。
 * `src/app/leftTcy.ts`。引継ぎ書 330章）。
 *
 * 見えている字は textarea の裏の層が描く。下の textarea の字は寝たままなので、**並びと折り返しが1つも違わない**ことを、欄の高さを
 * いろいろ変えて見る（違うと、カーソルと選びが字からずれる。はじめはブラウザーに折り返させていて、禁則の所で列がずれた）。
 * 作品は作り物（`_確認用`）だけ
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const BASE = [
  "午後3時、灯台の階段を120段のぼる。3月5日は雨。",
  "彼はOKと言い、!?と首をかしげた。A4の紙にB5を重ねる。",
  "「4」と「い」。Aは１番、Ｂは2番。No.1は12:30に着く。3ヶ月と3っつ。",
  "1年2月3日4時5分6秒に、あ!い?う。",
  "毎朝10時に11人が来て、9人が帰る。姉は数えない。",
];
const BODY = Array.from({ length: 20 }, (_, n) => "　".repeat(n % 3) + BASE[n % 5]! + BASE[(n * 2 + 1) % 5]! + BASE[(n * 3 + 2) % 5]!).join("\n") + "\n\n数字の無い段落。\n";

async function open(page: Page, body = BODY): Promise<void> {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [EPISODE]: body });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("textarea#msEditor")).toHaveValue(body);
  await expect(page.locator(".ms-backdrop .tcy").first()).toBeAttached();
}

/** 裏の層の字と、textarea の写しの字を1字ずつ比べる（よけさせた分は除く。立てた字そのものは、列だけを前後の字で見る） */
const compare = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector<HTMLTextAreaElement>("#msEditor")!;
    const back = document.querySelector<HTMLElement>(".ms-backdrop")!;
    const text = area.value;
    const style = getComputedStyle(area);
    const mirror = document.createElement("div");
    for (const name of Array.from(style)) mirror.style.setProperty(name, style.getPropertyValue(name));
    const r = area.getBoundingClientRect();
    Object.assign(mirror.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, margin: "0", visibility: "hidden", whiteSpace: "pre-wrap" });
    mirror.textContent = text;
    document.body.append(mirror);
    mirror.scrollLeft = area.scrollLeft;
    const size = parseFloat(style.fontSize);
    const boxes = (root: Node) => {
      const out: { x: number; y: number; tcy: boolean }[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        const holder = node.parentElement!;
        const away = holder.classList.contains("away") ? parseFloat(holder.style.top || "0") * size : 0;
        for (let i = 0; i < node.length; i += 1) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const q = range.getBoundingClientRect();
          out.push({ x: q.left + q.width / 2, y: q.top - away, tcy: holder.classList.contains("tcy") });
        }
      }
      return out;
    };
    const want = boxes(mirror);
    const got = boxes(back);
    mirror.remove();
    const same = back.textContent === text + (text.endsWith("\n") ? "\u200b" : "") || (text === "" && back.textContent === "\u200b");
    const columns = back.scrollWidth - area.scrollWidth;
    // まだ描き直していない（字が違う）なら、字の位置は比べられない
    if (!same) return { same, wrong: [] as string[], columns, close: false };
    const wrong: string[] = [];
    let worst = 0;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === "\n" || got[i]!.tcy) continue;
      if (Math.abs(want[i]!.x - got[i]!.x) > 3) wrong.push(text.slice(Math.max(0, i - 5), i + 3));
      else worst = Math.max(worst, Math.abs(want[i]!.y - got[i]!.y));
    }
    return { same, wrong: wrong.slice(0, 3), columns, close: worst <= 1 };
  });
const MATCH = { same: true, wrong: [], columns: 0, close: true };
/** 描き終わるまで待つ（こまを2つ） */
const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

test("1〜2字だけ立つ（3・11・OK・!?）。3字以上と、半角が続くものは寝たまま。横書きでは立てない", async ({ page }) => {
  await open(page);
  const texts = await page.locator(".ms-backdrop .tcy").allTextContents();
  expect(new Set(texts)).toEqual(new Set(["3", "5", "OK", "!?", "A4", "B5", "4", "A", "2", "1", "6", "!", "?", "10", "11", "9"]));
  await page.locator("#orientToggle").click();
  await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
  await expect(page.locator(".ms-backdrop .tcy")).toHaveCount(0);
  await expect(page.locator(".ms-backdrop br")).toHaveCount(0);
  await page.locator("#orientToggle").click();
  await expect(page.locator(".ms-backdrop .tcy")).toHaveCount(texts.length);
});

test("欄の高さを変えても、折り返しと字の位置が textarea と違わない", async ({ page }) => {
  await open(page);
  const { width } = page.viewportSize()!;
  for (let height = 480; height <= 1000; height += 26) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(height);
    await settle(page);
    expect(await compare(page), `高さ ${height}`).toEqual(MATCH);
  }
});

test("打つ・改行・まとめて消す・元に戻すのあとも、裏の層が本文と同じで、並びも違わない", async ({ page }) => {
  await open(page);
  const editor = page.locator("#msEditor");
  const check = () => expect.poll(() => compare(page)).toEqual(MATCH);
  const caret = (at: number, to = at) => editor.evaluate((el: HTMLTextAreaElement, [a, b]) => (el.focus(), el.setSelectionRange(a!, b!)), [at, to]);
  await caret(30);
  await page.keyboard.type("7時に");
  await check();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await check();
  await caret(10, 300);
  await page.keyboard.press("Backspace");
  await check();
  await caret(BODY.length);
  await page.keyboard.type("8月");
  await check();
  await editor.fill("");
  await check();
  await editor.fill("3\n\n4");
  await check();
});

test("変換中は、打っている段落だけ下の欄の字（寝たまま）を見せる。ほかの段落の字は立ったまま", async ({ page }) => {
  await open(page);
  const editor = page.locator("#msEditor");
  const line = BODY.split("\n")[0]!.length;
  await editor.evaluate((el: HTMLTextAreaElement, at) => (el.focus(), el.setSelectionRange(at, at)), line);
  const cdp = await page.context().newCDPSession(page);
  const look = () =>
    page.evaluate(() => {
      const area = document.querySelector<HTMLTextAreaElement>("#msEditor")!;
      const boxes = document.querySelectorAll<HTMLElement>(".ms-backdrop > div");
      const ink = (el: Element) => getComputedStyle(el.querySelector(".tcy")!).color !== "rgba(0, 0, 0, 0)";
      const mask = getComputedStyle(area).maskImage.match(/-?[\d.]+px/g)?.map(parseFloat) ?? [];
      const rect = boxes[0]!.getBoundingClientRect();
      const left = rect.left - area.getBoundingClientRect().left;
      return { first: ink(boxes[0]!), second: ink(boxes[1]!), area: getComputedStyle(area).color !== "rgba(0, 0, 0, 0)", fits: mask.length === 4 && Math.abs(mask[0]! - left) <= 1 && Math.abs(mask[2]! - left - rect.width) <= 1 };
    });
  await cdp.send("Input.imeSetComposition", { text: "とうだい", selectionStart: 4, selectionEnd: 4 });
  await expect.poll(look).toEqual({ first: false, second: true, area: true, fits: true });
  // 打っているうちに列が増えても、その段落の幅に合う
  await cdp.send("Input.imeSetComposition", { text: "とうだい".repeat(20), selectionStart: 80, selectionEnd: 80 });
  await expect.poll(look).toEqual({ first: false, second: true, area: true, fits: true });
  await cdp.send("Input.imeSetComposition", { text: "灯台", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.insertText", { text: "灯台" });
  await expect.poll(look).toEqual({ first: true, second: true, area: false, fits: false });
  await expect.poll(() => compare(page)).toEqual(MATCH);
});

test("iOS の手当て：カーソルの線は、よけさせた字と字の間に出る（数字のそばで字に食い込まない）", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("novelai.test.iosTextarea", "1"));
  const body = "　1年2月3日4時5分6秒に、あ!い?う。\n　午後3時、3月5日は雨。\n";
  await open(page, body);
  const editor = page.locator("#msEditor");
  for (const at of ["1|年", "年|2", "2|月", "4|時", "6|秒", "あ|!", "!|い", "後|3", "3|時", "午|後", "は|雨"]) {
    const offset = body.indexOf(at.replace("|", "")) + at.indexOf("|");
    await editor.evaluate((el: HTMLTextAreaElement, i) => (el.focus(), el.setSelectionRange(i, i)), offset);
    await settle(page);
    const seen = await page.evaluate((i) => {
      const back = document.querySelector<HTMLElement>(".ms-backdrop")!;
      const middle = (index: number) => {
        const walker = document.createTreeWalker(back, NodeFilter.SHOW_TEXT);
        let left = index;
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
          if (left < node.length) {
            const range = document.createRange();
            range.setStart(node, left);
            range.setEnd(node, left + 1);
            const q = range.getBoundingClientRect();
            return q.top + q.height / 2;
          }
          left -= node.length;
        }
        return Number.NaN;
      };
      const caret = document.querySelector<HTMLElement>(".textarea-caret")!.getBoundingClientRect();
      // カーソルから、前の字と次の字の真ん中までの長さ
      return { prev: caret.top + 1 - middle(i - 1), next: middle(i) - caret.top - 1 };
    }, offset);
    // 字の真ん中から見えている端まで（16px の字で、漢字・かな 約7.5px、立てた英数字 約5.8px）。線は、どちらの字へも 1.5px より食い込まない
    const ink = (char: string) => (/[0-9A-Za-z!?]/.test(char) ? 5.8 : 7.5);
    const room = { prev: seen.prev - ink(at[0]!), next: seen.next - ink(at[2]!) };
    expect(Math.min(room.prev, room.next), `${at} ${JSON.stringify(room)}`).toBeGreaterThan(-1.5);
  }
});
