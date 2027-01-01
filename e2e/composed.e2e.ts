import { expect, test, type Page } from "@playwright/test";

/**
 * **C（組んで書く）**：ルビ・傍点を振り仮名・圏点で組んだまま打つ欄（2026-11-13 作者の答え
 * 「まず縦書きの試しで、本体と同じ『塊』の形を試し、iPad と Android で打ってみる」）。
 * 本物の日本語入力は起こせないので、キーと insertText で見る。決まりは `src/app/composedText.ts`。
 */

async function openC(page: Page): Promise<void> {
  await page.goto("/#/tategaki");
  await expect(page.locator("#draftResult")).not.toBeEmpty();
  await page.locator('[data-mode="C"]').click();
  await expect(page.locator("#draftComposed")).toBeVisible();
}

/** A の欄の本文（見えない支えの字を除く） */
const aText = (page: Page) => page.locator("#draftInput").evaluate((el) => (el.textContent ?? "").split("​").join(""));

async function caretToEnd(page: Page): Promise<void> {
  const pane = page.locator("#draftComposed");
  await pane.click();
  await pane.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  });
}

/** 最初の塊のすぐ後（after）・すぐ前（before）にカーソルを置く */
async function caretBesideFirstChunk(page: Page, side: "after" | "before"): Promise<void> {
  const pane = page.locator("#draftComposed");
  await pane.click();
  await pane.evaluate((el, where) => {
    const chunk = el.querySelector(".chunk")!;
    const range = document.createRange();
    if (where === "after") range.setStart(chunk.nextSibling!, 0);
    else range.setStart(chunk.previousSibling!, (chunk.previousSibling!.nodeValue ?? "").length);
    range.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  }, side);
}

/** 最初の塊のすぐ後の地の字の from〜to 字目を選ぶ（見本では「は猫である。名前は…」） */
async function selectAfterFirstChunk(page: Page, from: number, to: number): Promise<void> {
  const pane = page.locator("#draftComposed");
  await pane.click();
  await pane.evaluate(
    (el, [a, b]) => {
      const node = el.querySelector(".chunk")!.nextSibling!;
      const range = document.createRange();
      range.setStart(node, a);
      range.setEnd(node, b);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
    },
    [from, to]
  );
}

test.describe("C 組んで書く", () => {
  test("ルビと傍点が振り仮名・圏点の塊で組まれ、中には打てない", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await expect(pane).toHaveCSS("writing-mode", "vertical-rl");
    await expect(page.locator('[data-mode="C"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#modeNote")).toContainText("見たままで打つ");
    await expect(pane.locator(".chunk-ruby rt").first()).toHaveText("わがはい");
    await expect(pane.locator(".chunk-em .bouten").first()).toHaveText("頓と");
    await expect(pane.locator(".chunk").first()).toHaveAttribute("contenteditable", "false");
    await expect(pane.locator(".chunk").first()).toHaveAttribute("data-src", "{吾輩|わがはい}");
  });

  test("組んで記法へ戻した本文が、A の本文と1字も違わない（往復の安全弁）", async ({ page }) => {
    await page.goto("/#/tategaki");
    await expect(page.locator("#draftResult")).not.toBeEmpty();
    const before = await aText(page);
    await page.locator('[data-mode="C"]').click();
    await expect(page.locator("#draftComposed .chunk").first()).toBeVisible();
    await page.locator('[data-mode="A"]').click();
    expect(await aText(page)).toBe(before);
  });

  test("塊のあとに打て、改行も入る。記法を打ち終えると塊に組み直す", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const chunks = await pane.locator(".chunk").count();
    await caretToEnd(page);
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("{猫|ねこ}がいる");
    await expect(pane.locator(".chunk")).toHaveCount(chunks + 1);
    await expect(pane.locator(".chunk-ruby rt").last()).toHaveText("ねこ");
    // 字はカーソルの所（塊のあと）に入る
    await page.keyboard.insertText("。");
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).endsWith("\n{猫|ねこ}がいる。")).toBe(true);
  });

  test("スマホの幅でも、3つの形の切り替えが横にはみ出さない", async ({ page }) => {
    await openC(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test("⌫ で、すぐ前の塊がまるごと消える（ほかの字は残る）", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const chunks = await pane.locator(".chunk").count();
    await caretBesideFirstChunk(page, "after");
    await page.keyboard.press("Backspace");
    await expect(pane.locator(".chunk")).toHaveCount(chunks - 1);
    await expect(page.locator("#imeLog")).toContainText("⌫ で塊を消した（{吾輩|わがはい}）");
    // 続けて打つと、消した所に入る
    await page.keyboard.insertText("我が輩");
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("我が輩は猫である。")).toBe(true);
  });

  test("Delete で、すぐ後の塊がまるごと消える", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const chunks = await pane.locator(".chunk").count();
    await caretBesideFirstChunk(page, "before");
    await page.keyboard.press("Delete");
    await expect(pane.locator(".chunk")).toHaveCount(chunks - 1);
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("は猫である。")).toBe(true);
  });

  test("塊のすぐ前に打てる（塊の中に入らない）", async ({ page }) => {
    await openC(page);
    await caretBesideFirstChunk(page, "before");
    await page.keyboard.insertText("「");
    await expect(page.locator("#imeLog")).toContainText("ルビ「吾輩」の直前");
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("「{吾輩|わがはい}は猫")).toBe(true);
  });

  test("押した所の様子を記録に残す（実機の確かめを記録で裏付ける）", async ({ page }) => {
    await openC(page);
    await page.locator("#draftComposed .chunk").first().click();
    await expect(page.locator("#imeLog")).toContainText("C 押した（点");
    // 塊を押しても、カーソルは塊の外
    await expect(page.locator("#imeLog")).not.toContainText("の中）");
  });

  test("指でなぞっているあいだは、塊の中を通ってもカーソルを置き直さない（iPad の長押しのなぞり）", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await pane.click();
    // iPad の長押しは、指の動きに合わせてカーソル（幅の無い選び）を動かす。塊の中を通る間も置き直さない
    const stayed = await pane.evaluate(async (el) => {
      const put = (node: Node, offset: number) => {
        const range = document.createRange();
        range.setStart(node, offset);
        range.collapse(true);
        const sel = window.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
      };
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      el.dispatchEvent(new Event("touchstart", { bubbles: true }));
      const base = el.querySelector(".chunk-base, .chunk rb, .chunk")!;
      const inside = [...base.childNodes].find((n) => n.nodeType === Node.TEXT_NODE) ?? base.firstChild!;
      const seen: boolean[] = [];
      for (let i = 0; i < 6; i++) {
        put(inside, i % 2);
        await wait(60);
        seen.push(!!window.getSelection()!.anchorNode && base.contains(window.getSelection()!.anchorNode));
      }
      // 指は地の字（「猫」の後ろ）で止まって離れる
      put(el.querySelector(".chunk")!.nextSibling!, 2);
      el.dispatchEvent(new Event("touchend", { bubbles: true }));
      await wait(400);
      const s = window.getSelection()!;
      return { seen, endNodeIsAfterChunk: s.anchorNode === el.querySelector(".chunk")!.nextSibling, endOffset: s.anchorOffset };
    });
    expect(stayed.seen.every(Boolean)).toBe(true);
    expect(stayed.endNodeIsAfterChunk).toBe(true);
    expect(stayed.endOffset).toBe(2);
    await expect(page.locator("#imeLog")).not.toContainText("塊の外へ置き直した");
    // 指と選びの動きは記録に残る（iPad の試しの見分けのため）
    await expect(page.locator("#imeLog")).toContainText("C 指：触れた");
    await expect(page.locator("#imeLog")).toContainText("C 指の間の選び：");
    await expect(page.locator("#imeLog")).toContainText("C 指：離れた");
  });

  test("塊の中から始めた範囲は、指を離すと塊ごと選び直し、⌫ で選んだ所が消える（iPad の試し9）", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await pane.click();
    // iPad：「吾」（塊の中）を長押しして「猫」までなぞった形。範囲の頭が塊の中（書けない所）にあると、
    // iOS は範囲の色も出さず、⌫ も効かなかった
    await pane.evaluate((el) => {
      el.dispatchEvent(new Event("touchstart", { bubbles: true }));
      const chunk = el.querySelector(".chunk")!;
      const inside = document.createTreeWalker(chunk, NodeFilter.SHOW_TEXT).nextNode()!;
      const range = document.createRange();
      range.setStart(inside, 0);
      range.setEnd(chunk.nextSibling!, 2); // 「は猫」の後ろ
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      el.dispatchEvent(new Event("touchend", { bubbles: true }));
    });
    await expect(page.locator("#imeLog")).toContainText("塊にかかった範囲を塊ごと選び直した");
    const picked = await pane.evaluate((el) => {
      const r = window.getSelection()!.getRangeAt(0);
      const chunk = el.querySelector(".chunk")!;
      return { startOutside: !chunk.contains(r.startContainer), endOutside: !chunk.contains(r.endContainer) };
    });
    expect(picked).toEqual({ startOutside: true, endOutside: true });
    await page.keyboard.press("Backspace");
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("である。")).toBe(true);
  });

  test("塊を押すと、ブラウザに任せず、塊の前か後ろへカーソルを置く（Android でキーボードが閉じないように）", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await pane.click();
    const chunk = pane.locator(".chunk").first();
    const box = (await chunk.boundingBox())!;
    // 縦書き：塊の下の端の近く → 後ろ、上の端の近く → 前
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3);
    await expect(page.locator("#imeLog")).toContainText("塊を押したので、塊の後ろへカーソルを置いた：9字目（ルビ「吾輩」の直後）");
    await page.mouse.click(box.x + box.width / 2, box.y + 3);
    await expect(page.locator("#imeLog")).toContainText("塊を押したので、塊の前へカーソルを置いた：0字目（ルビ「吾輩」の直前）");
    await expect(pane).toBeFocused();
  });

  test("短く押して塊の中に来たカーソルは、待たずにすぐ置き直す（Android でキーボードが閉じないように）", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await pane.click();
    // Android の短い押し：touchstart → touchend → そのあとでカーソルが動く
    const outside = await pane.evaluate(async (el) => {
      el.dispatchEvent(new Event("touchstart", { bubbles: true }));
      el.dispatchEvent(new Event("touchend", { bubbles: true }));
      const chunk = el.querySelector(".chunk")!;
      const inside = document.createTreeWalker(chunk, NodeFilter.SHOW_TEXT).nextNode()!;
      const range = document.createRange();
      range.setStart(inside, 1);
      range.collapse(true);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      await new Promise((done) => setTimeout(done, 40)); // 置き直しを待つ 150ms より短い
      return !chunk.contains(window.getSelection()!.anchorNode);
    });
    expect(outside).toBe(true);
  });

  test("指を離したあとも塊の中に残ったカーソルは、塊の外へ置き直す", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await pane.click();
    await pane.evaluate((el) => {
      el.dispatchEvent(new Event("touchstart", { bubbles: true }));
      const base = el.querySelector(".chunk")!;
      const walker = document.createTreeWalker(base, NodeFilter.SHOW_TEXT);
      const text = walker.nextNode()!;
      const range = document.createRange();
      range.setStart(text, 1);
      range.collapse(true);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      el.dispatchEvent(new Event("touchend", { bubbles: true }));
    });
    await expect(page.locator("#imeLog")).toContainText("塊の外へ置き直した");
  });

  test("［ルビ］：選んだ字に、窓で打った読みを振る", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const rubies = await pane.locator(".chunk-ruby").count();
    await expect(page.locator("#composedTools")).toBeVisible();
    await selectAfterFirstChunk(page, 1, 2); // 「猫」
    await page.locator("#composedRuby").click();
    await expect(page.locator(".dialog-message")).toHaveText("「猫」の読み");
    await page.locator("#dialogInput").fill("ねこ");
    await page.locator('.dialog [data-answer="yes"]').click();
    await expect(pane.locator(".chunk-ruby")).toHaveCount(rubies + 1);
    await expect(page.locator("#imeLog")).toContainText("ルビを振った（{猫|ねこ}）");
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("{吾輩|わがはい}は{猫|ねこ}である。")).toBe(true);
  });

  test("［ルビ］：読みを入れているあいだに本文が変わったら、振らない（ずれた所を置き換えない）", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const rubies = await pane.locator(".chunk-ruby").count();
    await selectAfterFirstChunk(page, 1, 2); // 「猫」
    await page.locator("#composedRuby").click();
    await expect(page.locator("#dialogInput")).toBeVisible();
    await pane.evaluate((el) => {
      (el as HTMLElement).focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("insertText", false, "足した字");
    });
    await expect(pane).toContainText("足した字");
    await page.locator("#dialogInput").fill("ねこ");
    await page.locator('.dialog [data-answer="yes"]').click();
    await expect(pane.locator(".chunk-ruby")).toHaveCount(rubies);
  });

  test("［ルビ］：すぐ前のルビの読みを直す・読みを消すと外す", async ({ page }) => {
    await openC(page);
    await caretBesideFirstChunk(page, "after");
    await page.locator("#composedRuby").click();
    await expect(page.locator("#dialogInput")).toHaveValue("わがはい");
    await page.locator("#dialogInput").fill("");
    await page.locator('.dialog [data-answer="yes"]').click();
    await expect(page.locator("#imeLog")).toContainText("ルビを外した（吾輩）");
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("吾輩は猫である。")).toBe(true);
  });

  test("［ルビ］：読みに | は使えない。［やめる］なら何も変えない", async ({ page }) => {
    await openC(page);
    await selectAfterFirstChunk(page, 1, 2);
    await page.locator("#composedRuby").click();
    await page.locator("#dialogInput").fill("ね|こ");
    await page.locator('.dialog [data-answer="yes"]').click();
    await expect(page.locator(".dialog-note")).toContainText("使えません");
    await page.locator('.dialog [data-answer="no"]').click();
    await expect(page.locator(".dialog")).toHaveCount(0);
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("{吾輩|わがはい}は猫である。")).toBe(true);
  });

  test("［ルビ］：振る字が無ければ訳を知らせる", async ({ page }) => {
    await openC(page);
    await caretBesideFirstChunk(page, "before");
    await page.locator("#composedRuby").click();
    await expect(page.locator("#composedNote")).toContainText("選んでから押してください");
    await expect(page.locator(".dialog")).toHaveCount(0);
  });

  test("［傍点］：選んだ字に付け、すぐ前の傍点を外す", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const ems = await pane.locator(".chunk-em").count();
    await selectAfterFirstChunk(page, 6, 8); // 「名前」
    await page.locator("#composedEm").click();
    await expect(pane.locator(".chunk-em")).toHaveCount(ems + 1);
    await expect(page.locator("#imeLog")).toContainText("傍点を付けた（{{名前}}）");
    // 付けたあとカーソルは塊のすぐ後。もう一度押すと外す
    await page.locator("#composedEm").click();
    await expect(pane.locator(".chunk-em")).toHaveCount(ems);
    await expect(page.locator("#imeLog")).toContainText("傍点を外した（名前）");
  });
  test("［取り消し］［やり直し］：ルビを振った手を戻し、もう一度当てる", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const rubies = await pane.locator(".chunk-ruby").count();
    await expect(page.locator("#composedUndo")).toBeDisabled();
    await selectAfterFirstChunk(page, 1, 2); // 「猫」
    await page.locator("#composedRuby").click();
    await page.locator("#dialogInput").fill("ねこ");
    await page.locator('.dialog [data-answer="yes"]').click();
    await expect(pane.locator(".chunk-ruby")).toHaveCount(rubies + 1);
    await page.locator("#composedUndo").click();
    await expect(pane.locator(".chunk-ruby")).toHaveCount(rubies);
    await expect(page.locator("#imeLog")).toContainText("C 取り消した");
    await expect(page.locator("#composedRedo")).toBeEnabled();
    await page.locator("#composedRedo").click();
    await expect(pane.locator(".chunk-ruby")).toHaveCount(rubies + 1);
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("{吾輩|わがはい}は{猫|ねこ}である。")).toBe(true);
  });

  test("［取り消し］：⌫ で消した塊が戻り、続けて打った字は1手で消える", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const chunks = await pane.locator(".chunk").count();
    await caretBesideFirstChunk(page, "after");
    await page.keyboard.press("Backspace");
    await page.keyboard.insertText("我");
    await page.keyboard.insertText("が");
    await page.keyboard.insertText("輩");
    await page.locator("#composedUndo").click();
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("は猫である。")).toBe(true);
    await page.locator('[data-mode="C"]').click();
    await page.locator("#composedUndo").click();
    await expect(pane.locator(".chunk")).toHaveCount(chunks);
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("{吾輩|わがはい}は猫である。")).toBe(true);
  });
});

test.describe("C 組んで書く：キーボードが出たときのカーソルの行", () => {
  /**
   * 2026-11-17 AQUOS の試し11・作者の答え「もう少し下に出してほしい」：キーボードが出て見える範囲が縮んだとき、
   * カーソルが道具の段（取り消し・ルビ・傍点）のすぐ下ぎりぎりに来ていた。上の余白が上のバーの分しか無く、
   * バーの下に張りつく道具の段の分を数えていなかった
   */
  test("見える範囲が縮んでも、カーソルは道具の段の下から少し離れた所に出る", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openC(page);
    await caretBesideFirstChunk(page, "after");
    // カーソルを、上のバーのすぐ下（道具の段の裏）へ送る
    await page.evaluate(() => {
      const caret = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
      const bar = document.querySelector(".appbar")!.getBoundingClientRect();
      window.scrollBy(0, caret.top - (bar.bottom + 10));
    });
    // キーボードが出た形（見える範囲が縮む）
    await page.setViewportSize({ width: 320, height: 420 });
    await page.waitForTimeout(600);
    const seen = await page.evaluate(() => {
      const caret = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
      const tools = document.querySelector("#composedTools")!.getBoundingClientRect();
      return { caretTop: caret.top, caretBottom: caret.bottom, toolsBottom: tools.bottom, vh: window.visualViewport!.height };
    });
    expect(seen.caretTop).toBeGreaterThanOrEqual(seen.toolsBottom + 16);
    expect(seen.caretBottom).toBeLessThanOrEqual(seen.vh);
  });
});

test.describe("C 組んで書く：iPad の塊の選び（2026-11-17 Mac の iPad mini 0.1.73）", () => {
  test("塊を2度押すと、塊ごと選ぶ。⌫ で塊が消える", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    const chunks = await pane.locator(".chunk").count();
    const chunk = pane.locator(".chunk").first();
    await chunk.click();
    await chunk.click({ delay: 0 });
    await expect(page.locator("#imeLog")).toContainText("塊を2度押したので、塊ごと選んだ：0〜9字目");
    const sel = await page.evaluate(() => window.getSelection()!.toString().length > 0 || !window.getSelection()!.isCollapsed);
    expect(sel).toBe(true);
    await page.keyboard.press("Backspace");
    await expect(pane.locator(".chunk")).toHaveCount(chunks - 1);
    await page.locator('[data-mode="A"]').click();
    expect((await aText(page)).startsWith("は猫である。")).toBe(true);
  });

  test("つまみを引いたあと指の知らせが来なくても、選びが動いたら指は離れたと見なして置き直す", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await pane.click();
    // iPad でつまみを掴むと touchstart は来るが、touchend が来ない
    await pane.evaluate((el) => el.dispatchEvent(new Event("touchstart", { bubbles: true })));
    await page.waitForTimeout(1700);
    await pane.evaluate((el) => {
      const text = el.querySelector(".chunk")!.querySelector("rb, ruby")?.firstChild ?? el.querySelector(".chunk")!.firstChild!;
      const range = document.createRange();
      range.setStart(text, 1);
      range.collapse(true);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    });
    await expect(page.locator("#imeLog")).toContainText("C 指：離れたと見なした");
    await expect(page.locator("#imeLog")).toContainText("塊の外へ置き直した");
  });

  test("指を離した知らせも次の選びも来なくても、少し待てば離れたと見なして置き直す（2026-11-18 iPad mini シミュレーター：10.8秒後まで来なかった）", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await pane.click();
    // 指が触れているあいだに選びが塊の中へ動き、そのあと指の知らせも選びの知らせも来ない
    await pane.evaluate((el) => {
      el.dispatchEvent(new Event("touchstart", { bubbles: true }));
      const text = el.querySelector(".chunk")!.querySelector("rb, ruby")?.firstChild ?? el.querySelector(".chunk")!.firstChild!;
      const range = document.createRange();
      range.setStart(text, 1);
      range.collapse(true);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    });
    const started = Date.now();
    await expect(page.locator("#imeLog")).toContainText("C 指：離れたと見なした", { timeout: 4000 });
    await expect(page.locator("#imeLog")).toContainText("塊の外へ置き直した");
    expect(Date.now() - started).toBeLessThan(3000);
  });

  /**
   * 2026-11-18 Mac の iPad mini シミュレーター 0.1.86 の試し9後半：つまみで範囲の終わりを引いて、押さえたまま
   * 2秒止めると、まだ押さえているのに約1秒で「離れたと見なした」。つまみを引くあいだは指の知らせ（touchmove）が
   * 来ないので、選びが止まっても指が離れたとは限らない。範囲を持ったまま止まっているあいだは、離れたと見なさない
   */
  test("範囲のつまみを押さえたまま止めても、離れたと見なさない。打てば離れたと見なす", async ({ page }) => {
    await openC(page);
    const pane = page.locator("#draftComposed");
    await pane.click();
    const select = (end: number) =>
      pane.evaluate((el, to) => {
        const text = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? "").length > 6)!;
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(text, to);
        window.getSelection()!.removeAllRanges();
        window.getSelection()!.addRange(range);
      }, end);
    // つまみを掴む：touchstart だけが来て、あとは選びだけが動く
    await pane.evaluate((el) => el.dispatchEvent(new Event("touchstart", { bubbles: true })));
    await select(2);
    await page.waitForTimeout(300);
    await select(4);
    // 押さえたまま止める
    await page.waitForTimeout(2500);
    await expect(page.locator("#imeLog")).not.toContainText("C 指：離れたと見なした");
    // 引き続き動かしても、指が離れたあとの置き直しは走らない
    await select(5);
    await page.waitForTimeout(400);
    await expect(page.locator("#imeLog")).not.toContainText("C 指：離れたと見なした");
    // 打てば、指はもう離れている
    await page.keyboard.press("Shift");
    await expect(page.locator("#imeLog")).toContainText("C 指：離れたと見なした");
  });

  test("あとから本文を入れても、組んだ塊の数を記録に出す", async ({ page }) => {
    await openC(page);
    await expect(page.locator("#imeLog")).toContainText(/C 見たままで出した（塊 [1-9]\d*つ）/);
  });
});

test.describe("C 組んで書く：iPad の縦書きのカーソルをこちらで描く（2026-11-17 作者の iPad の写真）", () => {
  /**
   * 作者「カーソルのサイズと位置がおかしいです」：iPad の縦書きで、変換中の字のそばに、横書きの形の縦の棒が
   * 列の左に出た（iOS が縦書きのカーソルを描き損ねる）。B の欄と同じく、iPad の縦書きではこちらで横の棒を描く。
   * iPad でしか起きないので、試しでは iPad と同じ形にする印（`novelai.debug.ownCaret`）を立てて見る
   */
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("novelai.debug.ownCaret", "on"));
  });

  const caretAndChar = (page: Page, at: number) =>
    page.locator("#draftComposed").evaluate((el, n) => {
      const node = el.querySelector(".chunk")!.nextSibling!;
      const g = document.createRange();
      g.setStart(node, n - 1);
      g.setEnd(node, n);
      const ch = g.getBoundingClientRect();
      const mark = document.querySelector<HTMLElement>(".own-caret");
      const r = mark?.getBoundingClientRect();
      return {
        shown: el.classList.contains("own-caret-shown"),
        mark: r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } : null,
        ch: { left: ch.left, right: ch.right, top: ch.top, bottom: ch.bottom },
      };
    }, at);

  test("カーソルは、前の字の下の辺に、列の太さの横の棒で出る。ブラウザのカーソルは隠す", async ({ page }) => {
    await openC(page);
    await selectAfterFirstChunk(page, 3, 3); // 「は猫で|ある」
    await page.waitForTimeout(200);
    const seen = await caretAndChar(page, 3);
    expect(seen.shown).toBe(true);
    expect(seen.mark).not.toBeNull();
    expect(seen.mark!.width).toBeGreaterThan(seen.mark!.height);
    expect(Math.abs(seen.mark!.top - seen.ch.bottom)).toBeLessThanOrEqual(3);
    expect(Math.abs(seen.mark!.left - seen.ch.left)).toBeLessThanOrEqual(3);
    expect(await page.locator("#draftComposed").evaluate((el) => getComputedStyle(el).caretColor)).toBe("rgba(0, 0, 0, 0)");
  });

  test("変換中も、変換中の字の終わりに横の棒が出る。焦点が外れると消える", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "日本語入力は Chromium の CDP で起こす");
    await openC(page);
    await selectAfterFirstChunk(page, 3, 3);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "ああああ", selectionStart: 4, selectionEnd: 4 });
    await page.waitForTimeout(200);
    const seen = await caretAndChar(page, 7); // 「は猫でああああ|ある」
    expect(seen.mark).not.toBeNull();
    expect(seen.mark!.width).toBeGreaterThan(seen.mark!.height);
    expect(Math.abs(seen.mark!.top - seen.ch.bottom)).toBeLessThanOrEqual(3);
    await cdp.send("Input.insertText", { text: "ああああ" });
    await cdp.detach();
    await page.locator('[data-mode="A"]').focus();
    await page.waitForTimeout(200);
    await expect(page.locator(".own-caret")).toHaveCount(0);
  });
});

test.describe("C 組んで書く：iPad の横書きのカーソルも、字の高さで描く（2026-11-17 作者の iPad の写真）", () => {
  /** 作者「こちらは大きい気がします」：振り仮名のある行で、iOS のカーソルが行の箱の高さ（振り仮名の分まで）に伸びた */
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("novelai.debug.ownCaret", "on"));
  });

  test("振り仮名のある行でも、カーソルは前の字の右の辺に、字の高さの縦の棒で出る", async ({ page }) => {
    await openC(page);
    await page.locator('button', { hasText: /^横書き$/ }).click();
    await selectAfterFirstChunk(page, 3, 3); // 「は猫で|ある」（行の頭に {吾輩|わがはい}）
    await page.waitForTimeout(200);
    const seen = await page.locator("#draftComposed").evaluate((el) => {
      const node = el.querySelector(".chunk")!.nextSibling!;
      const g = document.createRange();
      g.setStart(node, 2);
      g.setEnd(node, 3);
      const ch = g.getBoundingClientRect();
      const r = document.querySelector<HTMLElement>(".own-caret")?.getBoundingClientRect();
      return { mark: r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null, ch: { right: ch.right, top: ch.top, height: ch.height } };
    });
    expect(seen.mark).not.toBeNull();
    expect(seen.mark!.height).toBeGreaterThan(seen.mark!.width);
    expect(seen.mark!.height).toBeLessThanOrEqual(seen.ch.height + 2);
    expect(Math.abs(seen.mark!.top - seen.ch.top)).toBeLessThanOrEqual(3);
    expect(Math.abs(seen.mark!.left - seen.ch.right)).toBeLessThanOrEqual(3);
  });
});

// 見たままの段2（引継ぎ書 211章）：打ったあとの読み戻しで、離れた所の塊まで消えていたら、保存の手前で止めて打つ前に戻す
test.describe("見たままの守り", () => {
  test("打ったときにブラウザが離れた行の塊まで消したら、打つ前の本文に戻し、記法のまま出す", async ({ page }) => {
    await openC(page);
    const before = await aText(page);
    await caretToEnd(page);
    const pane = page.locator("#draftComposed");
    await expect(pane.locator(".chunk").first()).toBeVisible();
    // 打つ前の知らせ（beforeinput）のあと、ブラウザが末に字を足しつつ、頭の塊も消した、という形をまねる
    await pane.evaluate((el) => {
      el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "あ", bubbles: true, cancelable: true }));
      el.querySelector(".chunk")!.remove();
      el.appendChild(document.createTextNode("あ"));
      el.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "あ", bubbles: true }));
    });
    await expect(page.locator("#imeLog")).toContainText("見たままの守りで止めた");
    await expect(pane.locator(".chunk")).toHaveCount(0);
    await page.locator('[data-mode="A"]').click();
    expect(await aText(page)).toBe(before);
  });
});
