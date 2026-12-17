import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **長押しで語を選んだあとの、空白キーの長押し**（2026-12-12 Mac の iPad mini シミュレーター 0.9.16。引継ぎ書 312章）。
 * 長押しの click は飲み込まれるので「押している」の印が下りず、空白キーの動きが写らなかった。受け口の選びだけがずれ、
 * そのまま「あ」を打つと、選んだ「灯台」だけでなく次の「の」まで消えた。
 * パソコンの Chromium では、受け口の選びを直に動かしてトラックパッドをまねる（`sinkDrag.e2e.ts` と同じ）。作品は作り物だけ
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = "姉から手紙が届いた。灯台の階段をのぼる。\n";
const REPLACED = "姉から手紙が届いた。あの階段をのぼる。\n";

const paneText = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll(".sink-view [data-i]"), (span) => span.textContent).join(""));
const caretIndex = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => {
    const next = el.querySelector(".caret")?.nextElementSibling as HTMLElement | null;
    return next?.dataset.i !== undefined ? Number(next.dataset.i) : -1;
  });
const sinkState = (page: Page) =>
  page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement) => ({ length: sink.value.length, start: sink.selectionStart, end: sink.selectionEnd }));
/** トラックパッドのまね：受け口の中の選びを動かす（iOS がするのと同じに、受け口の選びだけを替える） */
const moveSink = (page: Page, start: number, end = start, direction: "forward" | "backward" | "none" = "none") =>
  page.locator(".ime-sink").evaluate((sink: HTMLTextAreaElement, [s, e, d]) => sink.setSelectionRange(s as number, e as number, d as "none"), [start, end, direction] as const);

const chosen = (page: Page) =>
  page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll(".sink-view [data-i].sel"), (span) => span.textContent).join(""));

/** 右傍線の受け口の作りで開き、「灯台」を1秒長押しして選ぶ */
async function chooseByLongPress(page: Page, horizontal: boolean): Promise<void> {
  await page.addInitScript(() => delete (window as unknown as { EditContext?: unknown }).EditContext);
  await openWithWorks(page, "#/display", { ...FAKE_WORKS, [EPISODE]: BODY });
  await page.locator('[data-line="right"]').click();
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor [data-i]").first()).toBeVisible();
  if (horizontal) {
    await page.locator("#orientToggle").click();
    await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
  }
  const point = (at: number) =>
    page.locator("#msEditor").evaluate((el, i) => {
      const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
      return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
    }, at);
  // 先にカーソルを置き、受け口を「灯台」に重ねる（受け口の上の長押しで、押している印が立つ）
  const near = await point(9);
  await page.mouse.click(near.x, near.y);
  await expect.poll(() => caretIndex(page)).toBe(9);
  const at = await point(10);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.waitForTimeout(1000);
  await page.mouse.up();
  expect(await chosen(page)).toBe("灯台");
  await page.waitForTimeout(500);
}

for (const horizontal of [false, true]) {
  const name = horizontal ? "横書き" : "縦書き";
  test(`長押しで選んだあと、空白キーの動きでカーソルが動く（${name}）`, async ({ page }) => {
    await chooseByLongPress(page, horizontal);
    expect(await sinkState(page)).toEqual({ length: 18, start: 9, end: 9 });
    await moveSink(page, 11);
    await expect.poll(() => caretIndex(page)).toBe(14);
    expect(await chosen(page)).toBe("");
  });

  test(`長押しで選んだあと、すぐ打つと、選んだ語だけが替わる（${name}）`, async ({ page }) => {
    await chooseByLongPress(page, horizontal);
    await page.keyboard.insertText("あ");
    await expect.poll(() => paneText(page)).toBe(REPLACED);
    await expect.poll(() => readFakeFile(page, EPISODE)).toBe(REPLACED);
  });

  for (const [edge, to] of [["頭", 0], ["おしり", 18]] as const) {
    test(`長押しで選んだあと、空白キーで受け口の${edge}まで動かしてから打っても、ほかの字は消えない（${name}）`, async ({ page }) => {
      await chooseByLongPress(page, horizontal);
      await moveSink(page, to);
      await page.waitForTimeout(700);
      // 日本語入力と同じに、変換を通して打つ（変換の始まりで選んだ語が外れるので、そのあと受け口で減った字は隣の字に当たる）
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
      await page.waitForTimeout(100);
      await cdp.send("Input.insertText", { text: "あ" });
      await page.waitForTimeout(300);
      await expect.poll(() => paneText(page)).toContain("あ");
      // 選びは動いて外れることがある。どちらでも、「あ」のほかに原稿の字が減っていないこと
      const rest = (await paneText(page)).replace("あ", "");
      expect([BODY, REPLACED.replace("あ", "")]).toContain(rest);
    });
  }
}

/**
 * **iPad が受け口の選びを端へ何度も飛ばし、真ん中から始まらない範囲を置く**（2026-12-12 Mac の iPad mini シミュレーター 0.9.18 の記録。
 * 縦書きで18回中10回、選んだ範囲が行の末や頭の側まで広がり、打つと文がまとめて消えた。引継ぎ書 314章）。
 * 記録の並びをそのまま流す。選んだ「灯台」のままか、選びが外れるかのどちらかで、広がらないこと
 */
type Step = number | readonly [number, number];
const replay = async (page: Page, steps: readonly Step[]) => {
  for (const step of steps) {
    const [start, end] = typeof step === "number" ? [step, step] : step;
    await moveSink(page, start, end);
    // iPad の知らせは 16 ミリ秒ほどおきに来る。こちらが選びを縮めた知らせも挟まる
    await page.waitForTimeout(17);
  }
};
const times = (count: number, steps: readonly Step[]): Step[] => Array.from({ length: count }, () => steps).flat();
const typeByIme = async (page: Page, text: string) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await page.waitForTimeout(100);
  await cdp.send("Input.insertText", { text });
  await page.waitForTimeout(300);
};
const RECORDS: readonly (readonly [string, readonly (readonly Step[])[]])[] = [
  // 進む向き：12-17 が「原稿 10-20」になり、「灯台の階段をのぼる。」が消えた
  ["進む向き", [[0, 0, [1, 18]], [...times(12, [0]), [11, 18], [12, 17], ...times(10, [[12, 18]])], [0]]],
  // 戻る向き：1-3 が「原稿 10-4」になり、「紙が届いた。」が消えた
  ["戻る向き", [[0, ...times(12, [[1, 18]]), [1, 3], ...times(6, [[1, 18]])]]],
  // 記録には無いが、同じ動きの途中で通りうる：頭に縮めた所から、動く端が真ん中を通る
  // 端へ飛ぶ知らせが先に来なくても、真ん中から始まらない範囲は写さない
  ["いきなり範囲が来る", [[[12, 17], [12, 16]], [[1, 3], [1, 9]]]],
  ["動く端が真ん中を通る", [[0, [1, 18], [1, 14], [1, 10], [1, 9], [1, 8], [1, 5]], [[1, 9]]]],
];
for (const horizontal of [false, true]) {
  const name = horizontal ? "横書き" : "縦書き";
  for (const [label, bursts] of RECORDS) {
    test(`長押しで選んだあと、受け口の選びが端へ何度も飛んでも、選んだ範囲は広がらない（${label}・${name}）`, async ({ page }) => {
      await chooseByLongPress(page, horizontal);
      for (const [index, steps] of bursts.entries()) {
        // 止まって 0.5 秒で受け口が真ん中へ戻り、指を離さないまま、また動き始める
        if (index > 0) await page.waitForTimeout(600);
        await replay(page, steps);
        expect(["灯台", ""]).toContain(await chosen(page));
      }
      await page.waitForTimeout(700);
      expect(["灯台", ""]).toContain(await chosen(page));
      await typeByIme(page, "あ");
      await expect.poll(() => paneText(page)).toContain("あ");
      const rest = (await paneText(page)).replace("あ", "");
      expect([BODY, REPLACED.replace("あ", "")]).toContain(rest);
    });
  }

  /*
    2026-12-12 Mac の 0.9.19 の記録（縦・指2本・選んだ語あり・戻る向き）：指を頭のほうへ動かしている（7→6→3）のに、iPad が範囲の
    おしりを受け口の端（18。こちらが 17 へ縮める）へ置き、6-17・3-17 が来た。「真ん中から遠い端」を動いた端と読んで 17 を写し、
    後ろ側（原稿 11-19）を選んでいた。動いた端は、直前に写した所に続く端（引継ぎ書 319章）
  */
  test(`指2本で頭のほうへ選ぶとき、iPad が範囲のおしりを端へ置いても、後ろ側を選ばない（${name}）`, async ({ page }) => {
    await chooseByLongPress(page, horizontal);
    await replay(page, [[8, 9], [8, 10], [8, 9]]);
    await page.waitForTimeout(600);
    await replay(page, [[8, 9], [7, 9], [7, 10], ...times(8, [[7, 18]]), [6, 17], [3, 17], [3, 18], [3, 18]]);
    await page.waitForTimeout(100);
    const picked = await chosen(page);
    expect(picked).not.toContain("階段");
    expect(picked).not.toBe("");
    expect("姉から手紙が届いた。灯台").toContain(picked);
  });

  /*
    2026-12-17 Mac の 0.9.31 の記録（縦・指2本・前〔上〕へ・3回目）：止まって受け口が真ん中へ戻ったあと、動き始めに iPad が範囲の
    おしりを受け口の端（18）へ置き、こちらが写さずに 17 へ縮めた。そのあと頭の側が 8 → 3 → 2 → 1 と動いたのに、真ん中から遠い 17 を
    動いた端と読み、後ろ側（原稿 12-21）を選んだ。打てば後ろの字が消える形（引継ぎ書 333章）
  */
  test(`指2本で頭のほうへ選ぶとき、動き始めに iPad が範囲のおしりを端へ置いても、後ろ側を選ばない（${name}）`, async ({ page }) => {
    await chooseByLongPress(page, horizontal);
    await replay(page, [[8, 9], [8, 10], [8, 18], [8, 18]]);
    await page.waitForTimeout(600);
    await replay(page, [...times(6, [[9, 18]]), [8, 17], [3, 17], [2, 17], [1, 17], [1, 18], [1, 18], [1, 18]]);
    await page.waitForTimeout(100);
    const picked = await chosen(page);
    expect(picked).not.toContain("階段");
    expect("姉から手紙が届いた。灯台の").toContain(picked);
    await page.waitForTimeout(700);
    await typeByIme(page, "あ");
    await expect.poll(() => paneText(page)).toContain("あ");
    expect(await paneText(page)).toContain("階段をのぼる。");
  });

  test(`端へ飛んだあとでも、指を離して指2本で選び直せば、範囲は選べる（${name}）`, async ({ page }) => {
    await chooseByLongPress(page, horizontal);
    await replay(page, [0, [1, 18], [1, 3]]);
    await page.waitForTimeout(1500);
    expect(await chosen(page)).toBe("灯台");
    // 指2本：シフトの瞬間の1字 → うしろへ4字
    await replay(page, [[9, 10], [9, 13]]);
    await expect.poll(() => chosen(page)).toBe("灯台の階段を");
  });
}
