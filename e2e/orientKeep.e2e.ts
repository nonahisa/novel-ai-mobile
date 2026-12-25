import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **縦書き⇔横書きを切り替えても、同じ字の所を見せる**（2026-11-30 作者「モバイル版で縦書きと横書きに切り替える際、
 * 位置がおかしくなりました。縦書きと横書きで同じ場所にフォーカスしてください」。iPad・右傍線の日）。
 *
 * 原稿の欄は、縦書きでは横へ、横書きでは縦へ送る。直す前は、切り替えても送りの量がそのまま残り
 * （縦書きの横の送りは横書きでは使われず、横書きの縦の送りは縦書きでは使われない）、カーソルの字が見えない所へ行っていた。
 * 左傍線（textarea）・右傍線（受け口・EditContext）の3つの作りで見る。作品は作り物（`_確認用`）だけ
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
/** 欄に入りきらない長さの本文（行ごとに違う字にして、どこを見せているか分かるように） */
const LONG = Array.from({ length: 80 }, (_, n) => `${String(n).padStart(2, "0")}行目の文。姉から手紙が届いた、灯台の階段をのぼる。`).join("\n") + "\n";
const MIDDLE = LONG.indexOf("40行目") + 3;

type Kind = "left" | "sink" | "ec";

/** iOS のまね：押し口を押すと、欄から焦点が外れる（指を離したとき。click の前） */
const blurOnToggle = (page: Page, button = "#orientToggle") =>
  page.evaluate((selector) => {
    document.addEventListener(
      "pointerup",
      (event) => {
        if ((event.target as Element | null)?.closest(selector)) (document.activeElement as HTMLElement | null)?.blur();
      },
      true
    );
  }, button);

/** iPad のまね：キーボードが出て、見える範囲（visualViewport）が欄の上の方だけになる。見える範囲の下の端を返す */
const fakeKeyboard = (page: Page) =>
  page.evaluate(() => {
    const r = document.querySelector("#msEditor")!.getBoundingClientRect();
    const height = Math.round(r.top + r.height * 0.35);
    const fake = { offsetTop: 0, offsetLeft: 0, height, width: innerWidth, scale: 1, pageTop: 0, pageLeft: 0, addEventListener: () => undefined, removeEventListener: () => undefined };
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
    return height;
  });

/** カーソルの下の端（左傍線は写しで測る） */
const caretBottom = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    if (!(el instanceof HTMLTextAreaElement)) return el.querySelector(".caret")!.getBoundingClientRect().bottom;
    const r = el.getBoundingClientRect();
    const mirror = document.createElement("div");
    const style = getComputedStyle(el);
    for (const name of Array.from(style)) mirror.style.setProperty(name, style.getPropertyValue(name));
    Object.assign(mirror.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, margin: "0", visibility: "hidden", whiteSpace: "pre-wrap" });
    const marker = document.createElement("span");
    marker.textContent = "​";
    mirror.append(el.value.slice(0, el.selectionEnd), marker, el.value.slice(el.selectionEnd));
    document.body.appendChild(mirror);
    mirror.scrollTop = el.scrollTop;
    mirror.scrollLeft = el.scrollLeft;
    const bottom = marker.getBoundingClientRect().bottom;
    mirror.remove();
    return bottom;
  });

async function openLong(page: Page, kind: Kind): Promise<void> {
  await openLongIn(page, kind, "vertical");
}

async function openLongIn(page: Page, kind: Kind, orientation: "vertical" | "horizontal"): Promise<void> {
  if (kind === "sink") {
    await page.addInitScript(() => {
      delete (window as unknown as { EditContext?: unknown }).EditContext;
    });
  }
  await openWithWorks(page, kind === "left" ? "#/works" : "#/display", { ...FAKE_WORKS, [EPISODE]: LONG });
  if (kind !== "left") {
    await page.locator('[data-line="right"]').click();
    await page.evaluate(() => (location.hash = "#/works"));
  }
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  if (kind === "left") await expect(page.locator("#msEditor")).toHaveValue(LONG);
  else await expect(page.locator("#msEditor [data-i]").first()).toBeVisible();
  await expect(page.locator("#msEditor")).toHaveClass(new RegExp(orientation));
}

/** 欄の見える所に、カーソル（左傍線は選びの動く側の端）があるか。左傍線は textarea と同じ見た目の写しで測る */
const caretShown = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const r = el.getBoundingClientRect();
    const left = r.left + el.clientLeft;
    const top = r.top + el.clientTop;
    const box = { left, top, right: left + el.clientWidth, bottom: top + el.clientHeight };
    let q: DOMRect;
    if (el instanceof HTMLTextAreaElement) {
      const mirror = document.createElement("div");
      const style = getComputedStyle(el);
      for (const name of Array.from(style)) mirror.style.setProperty(name, style.getPropertyValue(name));
      Object.assign(mirror.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, margin: "0", visibility: "hidden", whiteSpace: "pre-wrap" });
      const marker = document.createElement("span");
      marker.textContent = "​";
      const at = el.selectionDirection === "backward" ? el.selectionStart : el.selectionEnd;
      mirror.append(el.value.slice(0, at), marker, el.value.slice(at));
      document.body.appendChild(mirror);
      mirror.scrollTop = el.scrollTop;
      mirror.scrollLeft = el.scrollLeft;
      q = marker.getBoundingClientRect();
      mirror.remove();
    } else {
      q = el.querySelector(".caret")!.getBoundingClientRect();
    }
    return q.right >= box.left - 1 && q.left <= box.right + 1 && q.bottom >= box.top - 1 && q.top <= box.bottom + 1;
  });

/** 右傍線：字 `at` を見える所へ送ってから、その字の前を押す */
async function pressBefore(page: Page, at: number): Promise<void> {
  await page.locator("#msEditor").evaluate((el, i) => el.querySelector(`[data-i="${i}"]`)!.scrollIntoView({ block: "center", inline: "center" }), at);
  const point = await page.locator("#msEditor").evaluate((el, i) => {
    const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
    return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
  }, at);
  await page.mouse.click(point.x, point.y);
  await expect
    .poll(() => page.locator("#msEditor").evaluate((el, i) => (el.querySelector(".caret")?.nextElementSibling as HTMLElement | null)?.dataset.i === String(i), at))
    .toBe(true);
}

/** カーソルを `at` に置き、見える所にあるのを確かめる */
async function placeCaret(page: Page, kind: Kind, at: number): Promise<void> {
  if (kind === "left") {
    const editor = page.locator("#msEditor");
    await editor.focus();
    await editor.evaluate((el: HTMLTextAreaElement, i) => {
      el.setSelectionRange(i, i);
      el.blur();
      el.focus();
    }, at);
  } else {
    await pressBefore(page, at);
  }
  await expect.poll(() => caretShown(page)).toBe(true);
}

const focusInEditor = (page: Page) => page.evaluate(() => document.querySelector("#msEditor")!.contains(document.activeElement) || document.activeElement?.id === "msEditor");

const caretIndex = (page: Page, kind: Kind) =>
  kind === "left"
    ? page.locator("#msEditor").evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])
    : page.locator("#msEditor").evaluate((el) => {
        const i = Number((el.querySelector(".caret")?.nextElementSibling as HTMLElement | null)?.dataset.i ?? -1);
        return [i, i];
      });

const paneText = (page: Page, kind: Kind) =>
  kind === "left"
    ? page.locator("#msEditor").inputValue()
    : page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll("[data-i]"), (span) => span.textContent).join(""));

/** 日本語入力の変換中の字（確定はしない） */
async function compose(page: Page, reading: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  for (let n = 1; n <= reading.length; n++) {
    const part = reading.slice(0, n);
    await cdp.send("Input.imeSetComposition", { text: part, selectionStart: part.length, selectionEnd: part.length });
  }
  await cdp.detach();
}
async function commit(page: Page, text: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.insertText", { text });
  await cdp.detach();
}

for (const [kind, name] of [
  ["left", "左傍線"],
  ["sink", "右傍線（見えない受け口。iOS の作り）"],
  ["ec", "右傍線（EditContext。Android の作り）"],
] as const) {
  test.describe(name, () => {
    test("縦→横→縦と切り替えても、カーソルの字が見える所にあり、カーソルと焦点はそのまま", async ({ page }) => {
      await openLong(page, kind);
      await placeCaret(page, kind, MIDDLE);
      for (const next of ["horizontal", "vertical"] as const) {
        await page.locator("#orientToggle").click();
        await expect(page.locator("#msEditor")).toHaveClass(new RegExp(next));
        await expect.poll(() => caretShown(page), { message: `${next} にしたあと、カーソルの字が見える所にある` }).toBe(true);
        expect(await caretIndex(page, kind)).toEqual([MIDDLE, MIDDLE]);
        expect(await focusInEditor(page)).toBe(true);
      }
      // 切り替えたあとも、カーソルの所へ打てる
      await page.keyboard.insertText("あ");
      await expect.poll(() => paneText(page, kind)).toBe(LONG.slice(0, MIDDLE) + "あ" + LONG.slice(MIDDLE));
    });

    test("変換中に押すと、変換中の字をその場で確定してから切り替える。字はカーソルの所に入り、カーソルはそのうしろ（2026-11-30 作者の答え「その場で確定して切り替える」）", async ({ page }) => {
      await openLong(page, kind);
      await placeCaret(page, kind, MIDDLE);
      await compose(page, "あい");
      await page.locator("#orientToggle").click();
      await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
      await expect(page.locator("#orientToggle")).toHaveText("縦で書く");
      await expect.poll(() => paneText(page, kind)).toBe(LONG.slice(0, MIDDLE) + "あい" + LONG.slice(MIDDLE));
      await expect.poll(() => caretIndex(page, kind)).toEqual([MIDDLE + 2, MIDDLE + 2]);
      await expect.poll(() => readFakeFile(page, EPISODE), { timeout: 10_000 }).toBe(LONG.slice(0, MIDDLE) + "あい" + LONG.slice(MIDDLE));
      expect(await focusInEditor(page)).toBe(true);
      await expect.poll(() => caretShown(page)).toBe(true);
      // 確定したあとも、そのまま続けて打てる（変換中の字は残っていない）
      await page.keyboard.insertText("う");
      await expect.poll(() => paneText(page, kind)).toBe(LONG.slice(0, MIDDLE) + "あいう" + LONG.slice(MIDDLE));
    });

    test("押し口を押したときに欄から焦点が外れても（iOS）、切り替えたあと欄に焦点を戻し、カーソルもそのまま", async ({ page }) => {
      await openLong(page, kind);
      await placeCaret(page, kind, MIDDLE);
      await blurOnToggle(page);
      for (const next of ["horizontal", "vertical"] as const) {
        await page.locator("#orientToggle").click();
        await expect(page.locator("#msEditor")).toHaveClass(new RegExp(next));
        expect(await focusInEditor(page)).toBe(true);
        expect(await caretIndex(page, kind)).toEqual([MIDDLE, MIDDLE]);
        await expect.poll(() => caretShown(page)).toBe(true);
      }
      await page.keyboard.insertText("あ");
      await expect.poll(() => paneText(page, kind)).toBe(LONG.slice(0, MIDDLE) + "あ" + LONG.slice(MIDDLE));
    });

    test("キーボードで見える範囲が狭いときは、カーソルの字をキーボードの上に見せる", async ({ page }) => {
      await openLong(page, kind);
      await placeCaret(page, kind, MIDDLE);
      const band = await fakeKeyboard(page);
      await page.locator("#orientToggle").click();
      await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
      await expect.poll(() => caretBottom(page)).toBeLessThanOrEqual(band);
    });
  });
}

test("左傍線：範囲を選んだまま切り替えても、範囲はそのままで、見える所にある", async ({ page }) => {
  await openLong(page, "left");
  await placeCaret(page, "left", MIDDLE);
  await page.locator("#msEditor").evaluate((el: HTMLTextAreaElement, i) => el.setSelectionRange(i, i + 8), MIDDLE);
  await expect.poll(() => caretShown(page)).toBe(true);
  for (const next of ["horizontal", "vertical"] as const) {
    await page.locator("#orientToggle").click();
    await expect(page.locator("#msEditor")).toHaveClass(new RegExp(next));
    await expect.poll(() => caretShown(page)).toBe(true);
    expect(await caretIndex(page, "left")).toEqual([MIDDLE, MIDDLE + 8]);
  }
});

test("左傍線：カーソルが見えない所にあるときは、いま見えている頭の字を、切り替えたあとも頭に見せる", async ({ page }) => {
  await openLong(page, "left");
  const editor = page.locator("#msEditor");
  await editor.evaluate((el: HTMLTextAreaElement) => {
    el.focus();
    el.setSelectionRange(0, 0);
  });
  // 読むために送った（カーソルは頭のまま）
  await editor.evaluate((el: HTMLTextAreaElement) => {
    el.scrollLeft = -el.scrollWidth / 2;
  });
  await expect.poll(() => caretShown(page)).toBe(false);
  const firstShown = () =>
    editor.evaluate((el: HTMLTextAreaElement) => {
      // 見える所の頭の字：先頭の行（縦書きは右の列）を数える。写しで1行ずつ測る
      const r = el.getBoundingClientRect();
      const left = r.left + el.clientLeft;
      const top = r.top + el.clientTop;
      const box = { left, top, right: left + el.clientWidth, bottom: top + el.clientHeight };
      const vertical = el.classList.contains("vertical");
      const lines = el.value.split("\n");
      const mirror = document.createElement("div");
      const style = getComputedStyle(el);
      for (const name of Array.from(style)) mirror.style.setProperty(name, style.getPropertyValue(name));
      Object.assign(mirror.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, margin: "0", visibility: "hidden", whiteSpace: "pre-wrap" });
      const spans = lines.map((line) => {
        const span = document.createElement("span");
        span.textContent = line + "\n";
        return span;
      });
      mirror.append(...spans);
      document.body.appendChild(mirror);
      mirror.scrollTop = el.scrollTop;
      mirror.scrollLeft = el.scrollLeft;
      const index = spans.findIndex((span) => {
        const q = span.getBoundingClientRect();
        return vertical ? q.left <= box.right - 4 : q.bottom >= box.top + 4;
      });
      mirror.remove();
      return index;
    });
  const before = await firstShown();
  expect(before).toBeGreaterThan(10);
  await page.locator("#orientToggle").click();
  await expect(editor).toHaveClass(/horizontal/);
  await expect.poll(firstShown).toBe(before);
  expect(await editor.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 0]);
});

/** Shift を押しながら、字の進む向きへ `count` 字のばす（右傍線） */
async function extend(page: Page, count: number): Promise<void> {
  const vertical = await page.locator("#msEditor").evaluate((el) => el.classList.contains("vertical"));
  for (let n = 0; n < count; n++) await page.keyboard.press(vertical ? "Shift+ArrowDown" : "Shift+ArrowRight");
}
const selected = (page: Page) => page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll<HTMLElement>(".sel"), (span) => Number(span.dataset.i)));

for (const [kind, name] of [
  ["sink", "右傍線（見えない受け口）"],
  ["ec", "右傍線（EditContext）"],
] as const) {
  test(`${name}：範囲を選んだまま切り替えても、範囲はそのままで、見える所にある`, async ({ page }) => {
    await openLong(page, kind);
    await placeCaret(page, kind, MIDDLE);
    await extend(page, 8);
    const range = Array.from({ length: 8 }, (_, n) => MIDDLE + n);
    await expect.poll(() => selected(page)).toEqual(range);
    for (const next of ["horizontal", "vertical"] as const) {
      await page.locator("#orientToggle").click();
      await expect(page.locator("#msEditor")).toHaveClass(new RegExp(next));
      await expect.poll(() => caretShown(page)).toBe(true);
      expect(await selected(page)).toEqual(range);
      expect(await focusInEditor(page)).toBe(true);
    }
  });
}

for (const [kind, name] of [
  ["sink", "右傍線（見えない受け口）"],
  ["ec", "右傍線（EditContext）"],
] as const) {
  test(`${name}：範囲の終わりが見えない所まで欄を送ったら、範囲の近くの帯を隠す。戻せばまた出す`, async ({ page }) => {
    await openLong(page, kind);
    await placeCaret(page, kind, MIDDLE);
    await extend(page, 3);
    const band = page.locator(".sel-band");
    await expect(band).toBeVisible();
    const back = await page.locator("#msEditor").evaluate((el) => {
      const was = el.scrollLeft;
      el.scrollLeft = 0;
      return was;
    });
    await expect(band).toBeHidden();
    await page.locator("#msEditor").evaluate((el, x) => (el.scrollLeft = x), back);
    await expect(band).toBeVisible();
  });
}

/**
 * **iOS の枝**（2026-11-30 Mac の iPad mini シミュレーター 0.2.32・0.2.34）。iOS は、変換中に書く向きを替えると、自分で変換中の字を
 * 確定した（0.2.32）。焦点を外して当て直すと確定しなくなり（0.2.34）、右傍線では受け口が前の向きの位置に残って、
 * 打つたびに欄が頭へ跳び、横→縦では真っ白になった。iOS で変換中は、焦点に触らずに向きだけを替える。
 * パソコンの Chromium は向きを替えても確定しないので、変換が続いたままの形（0.2.34 の iOS と同じ）を、この枝で見る
 */
const IOS_SWITCH_KEY = "novelai.debug.iosOrientSwitch";

for (const [kind, name] of [
  ["left", "左傍線"],
  ["sink", "右傍線（見えない受け口）"],
] as const) {
  for (const first of ["vertical", "horizontal"] as const) {
    test(`iOS の枝・${name}・${first === "vertical" ? "縦→横" : "横→縦"}：変換中に切り替えても焦点に触らず、変換が続いても欄は跳ばず、確定すればカーソルの所に入る`, async ({ page }) => {
      await page.addInitScript(
        ([key, orient]) => {
          window.localStorage.setItem(key as string, "1");
          window.localStorage.setItem("novelai.episodeOrientation", orient as string);
        },
        [IOS_SWITCH_KEY, first] as const
      );
      await openLongIn(page, kind, first);
      await placeCaret(page, kind, MIDDLE);
      await compose(page, "あい");
      const blurs = await page.evaluate(() => {
        const w = window as unknown as { __blurs: number };
        w.__blurs = 0;
        document.addEventListener("focusout", () => w.__blurs++, true);
        return 0;
      });
      expect(blurs).toBe(0);
      const next = first === "vertical" ? "horizontal" : "vertical";
      await page.locator("#orientToggle").click();
      await expect(page.locator("#msEditor")).toHaveClass(new RegExp(next));
      expect(await page.evaluate(() => (window as unknown as { __blurs: number }).__blurs)).toBe(0);
      // 続けて打つ（変換中の字がのびる）。欄は跳ばず、カーソルは見える所。隠してある側の送りは 0
      await compose(page, "あいう");
      await expect.poll(() => caretShown(page)).toBe(true);
      expect(await hiddenAxisScroll(page)).toBe(0);
      if (kind === "sink") await expect.poll(() => sinkNearCaret(page)).toBe(true);
      await commit(page, "愛鵜");
      await expect.poll(() => paneText(page, kind)).toBe(LONG.slice(0, MIDDLE) + "愛鵜" + LONG.slice(MIDDLE));
      await expect.poll(() => caretIndex(page, kind)).toEqual([MIDDLE + 2, MIDDLE + 2]);
      await expect.poll(() => caretShown(page)).toBe(true);
    });
  }
}

/** 向きの送らない側（縦書きは縦、横書きは横）の送りの量 */
const hiddenAxisScroll = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => (el.classList.contains("vertical") ? el.scrollTop : el.scrollLeft));

/** 受け口がカーソルの印の近く（行の高さの2倍以内）にあるか */
const sinkNearCaret = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const sink = el.querySelector(".ime-sink")!.getBoundingClientRect();
    const caret = el.querySelector(".caret")!.getBoundingClientRect();
    const line = parseFloat(getComputedStyle(el).lineHeight) || 34;
    return Math.abs(sink.left - caret.left) < line * 2 + sink.width && Math.abs(sink.top - caret.top) < line * 2 + sink.height;
  });

// 2026-12-25 Mac の iPad mini シミュレーター：道具帯の［「」］［……］を押すと、変換中でなくてもキーボードが閉じた（引継ぎ書 387章）
for (const kind of ["left", "sink"] as const) {
  test(`道具帯を押したとき iOS が焦点を外しても、欄へ戻して続けて打てる（${kind === "left" ? "左傍線" : "右傍線・受け口"}）`, async ({ page }) => {
    await openLongIn(page, kind, "vertical");
    await placeCaret(page, kind, MIDDLE);
    await blurOnToggle(page, "[data-tool]");
    await page.locator('[data-tool="ellipsis"]').click();
    expect(await focusInEditor(page)).toBe(true);
    expect(await caretIndex(page, kind)).toEqual([MIDDLE + 2, MIDDLE + 2]);
    await page.keyboard.insertText("霧");
    await expect.poll(() => readFakeFile(page, EPISODE)).toBe(`${LONG.slice(0, MIDDLE)}……霧${LONG.slice(MIDDLE)}`);
  });
}
// 2026-12-26 Mac のシミュレーター：変換中に戻すと、iOS の変換が切れずに続き、次に打った字が消えた
test("左傍線：変換中に道具帯を押して iOS が焦点を外したら、欄へ戻さない。打っていた字は1度だけ残る", async ({ page }) => {
  await openLongIn(page, "left", "vertical");
  await placeCaret(page, "left", MIDDLE);
  await compose(page, "あい");
  await blurOnToggle(page, "[data-tool]");
  await page.locator('[data-tool="ellipsis"]').click();
  expect(await focusInEditor(page)).toBe(false);
  await expect.poll(() => readFakeFile(page, EPISODE)).toBe(`${LONG.slice(0, MIDDLE)}あい……${LONG.slice(MIDDLE)}`);
});
test("書いていないときに道具帯を押しても、欄へ焦点を当てない（キーボードを出さない）", async ({ page }) => {
  await openLongIn(page, "left", "vertical");
  await page.locator("#msEditor").evaluate((el: HTMLTextAreaElement) => el.blur());
  await page.locator('[data-tool="ellipsis"]').click();
  expect(await focusInEditor(page)).toBe(false);
});
