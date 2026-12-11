import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **右傍線の空白キーの長押し（iPad のキーボードのトラックパッド）で、原稿のカーソルを動かす**（2026-12-01 作者の答え「作り直す」。
 * 引継ぎ書 239章）。受け口に幅のある見えない字を並べて箱を字の大きさにし、受け口の中の選びの動きを、動き始めからの差で
 * 原稿のカーソル・範囲へ写す。材料は Mac の iPad mini シミュレーターの記録（真ん中 9・中身 18字。238章）。
 *
 * パソコンの Chromium では、受け口の選びを直に動かしてまねる（トラックパッドの指そのものはまねられない）。作品は作り物だけ
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const BODY = "姉から手紙が届いた。灯台の階段をのぼる。\n";

/** `trial` を渡さなければ既定（0.2.45〜 "maptouch"：動きを写す・押しは受け口。引継ぎ書 242章） */
async function openRightSink(page: Page, trial?: "map" | "maptouch", more: Record<string, string> = {}): Promise<void> {
  await page.addInitScript((value) => {
    delete (window as unknown as { EditContext?: unknown }).EditContext;
    if (value) window.localStorage.setItem("novelai.debug.sinkTrial", value);
  }, trial ?? "");
  await openWithWorks(page, "#/display", { ...FAKE_WORKS, [EPISODE]: BODY, ...more });
  await page.locator('[data-line="right"]').click();
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor [data-i]").first()).toBeVisible();
}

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

async function pressBefore(page: Page, at: number): Promise<void> {
  const point = await page.locator("#msEditor").evaluate((el, i) => {
    const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
    return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
  }, at);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => caretIndex(page)).toBe(at);
}

test("原稿の画面の既定は「動きを写す・押しは受け口」：受け口は幅のある字を並べた広い箱で、押しを受け口で受ける。押した字の所へ置く", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await expect.poll(() => sinkState(page)).toEqual({ length: 18, start: 9, end: 9 });
  expect(await page.locator(".ime-sink").evaluate((sink) => getComputedStyle(sink).pointerEvents)).toBe("auto");
  const size = await page.locator(".ime-sink").evaluate((sink) => Math.max(sink.getBoundingClientRect().width, sink.getBoundingClientRect().height));
  expect(size).toBeGreaterThan(100);
  // 受け口の箱は字の上に重なる。受け口の上を押しても、押した字の所へ置き、受け口の中の位置は写さない
  await pressBefore(page, 3);
  await pressBefore(page, 8);
  await page.waitForTimeout(700);
  expect(await caretIndex(page)).toBe(8);
});

test("前の形「押しを素通しにする」（map）は、隠しの仕切りでだけ選べる（iPad で長押しのたびに前へ8字跳んだ。引継ぎ書 242章）", async ({ page }) => {
  await openRightSink(page, "map");
  await pressBefore(page, 5);
  expect(await page.locator(".ime-sink").evaluate((sink) => getComputedStyle(sink).pointerEvents)).toBe("none");
});

test("記録の並び（右 11・13・14、戻る 12・10・9）を、動き始めからの差で写す。足し上げない", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  for (const [at, caret] of [
    [11, 7],
    [13, 9],
    [14, 10],
    [12, 8],
    [10, 6],
    [9, 5],
  ] as const) {
    await moveSink(page, at);
    await expect.poll(() => caretIndex(page), { message: `受け口 ${at} → 原稿 ${caret}` }).toBe(caret);
  }
  expect(await paneText(page)).toBe(BODY);
});

test("止まって少しすると受け口を真ん中へ戻し、次の動きはそこから。原稿のカーソルは戻さない", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await moveSink(page, 13);
  await expect.poll(() => caretIndex(page)).toBe(9);
  await expect.poll(() => sinkState(page), { timeout: 3000 }).toEqual({ length: 18, start: 9, end: 9 });
  expect(await caretIndex(page)).toBe(9);
  await moveSink(page, 11);
  await expect.poll(() => caretIndex(page)).toBe(11);
});

test("指2本（シフト）の範囲は、原稿の範囲へ写す", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await moveSink(page, 9, 11, "forward");
  // 押した所は「が」の前（5）。受け口 9→11 は +2 字なので、「が届」
  await expect(page.locator("#msEditor .sel")).toHaveText(["が", "届"]);
});

test("おしりの字まで掛かった選び（17-18）は縮める。そのまま打っても原稿の字は消えない（Mac で「た」が消えた道）", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await moveSink(page, 17, 18, "forward");
  await expect.poll(() => sinkState(page)).toMatchObject({ length: 18, end: 17 });
  await page.keyboard.insertText("あ");
  await expect.poll(() => paneText(page)).toHaveLength(BODY.length + 1);
  const text = await paneText(page);
  expect(text.replace("あ", "")).toBe(BODY);
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 6000 });
  expect((await readFakeFile(page, EPISODE))!.replace("あ", "")).toBe(BODY);
});

test("変換中に受け口の選びが動いても、原稿のカーソルは写さない。確定すれば押した所に入る", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "あい", selectionStart: 2, selectionEnd: 2 });
  await moveSink(page, 4);
  await cdp.send("Input.insertText", { text: "愛" });
  await cdp.detach();
  await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 5) + "愛" + BODY.slice(5));
});

/** 0.2.45 の Mac の結果から（引継ぎ書 243章） */
test("行をまたぐ向き：受け口の真ん中から端（18・0）へいきなり飛んだ選びは写さない（縦の右・横の下で前へ8字跳んだ）", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await moveSink(page, 18);
  await expect.poll(() => sinkState(page)).toMatchObject({ end: 17 });
  await page.waitForTimeout(200);
  expect(await caretIndex(page)).toBe(5);
  await expect.poll(() => sinkState(page), { timeout: 3000 }).toEqual({ length: 18, start: 9, end: 9 });
  await moveSink(page, 0);
  await page.waitForTimeout(200);
  expect(await caretIndex(page)).toBe(5);
  // 端の近くから少しずつ着いたときは写す
  for (const [at, caret] of [
    [13, 9],
    [16, 12],
    [18, 13],
  ] as const) {
    await moveSink(page, at);
    await expect.poll(() => caretIndex(page)).toBe(caret);
  }
});

test("指2本：シフトを押した瞬間の真ん中の前後1字は範囲にせず、のばした範囲は押した所から始まる（1字前から選ばれた）", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await moveSink(page, 8, 9);
  await page.waitForTimeout(200);
  await expect(page.locator("#msEditor .sel")).toHaveCount(0);
  await moveSink(page, 8, 13);
  await expect(page.locator("#msEditor .sel")).toHaveText(["が", "届", "い", "た"]);
  await page.keyboard.insertText("あい");
  await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 5) + "あい" + BODY.slice(9));
});

/**
 * 0.2.46 の Mac の結果から（引継ぎ書 244章）：横書きで、本文を押した直後に指2本（シフト＋空白キー）を使うと、
 * 始めに全角の空白が1字入った。iPad が空白キーの押しを1字の空白として打ってから、トラックパッドに替わるため。
 * 空白1字は 0.45 秒だけ待ち、そのあいだに空白キーでの動きが始まったら入れない
 */
test("空白1字を打った直後に空白キーでの動きが始まったら、その空白は入れない（指2本の始めに全角の空白が入った）", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await page.keyboard.insertText("　");
  await moveSink(page, 11);
  await expect.poll(() => caretIndex(page)).toBe(7);
  await page.waitForTimeout(700);
  expect(await paneText(page)).toBe(BODY);
});

test("空白1字は、少し待てばそのまま入る。続けて字を打てば、空白・字の順に入る", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await page.keyboard.insertText("　");
  await expect.poll(() => paneText(page), { timeout: 2000 }).toBe(BODY.slice(0, 5) + "　" + BODY.slice(5));
  await page.keyboard.insertText(" ");
  await page.keyboard.insertText("あ");
  await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 5) + "　 あ" + BODY.slice(5));
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 6000 });
  expect(await readFakeFile(page, EPISODE)).toBe(BODY.slice(0, 5) + "　 あ" + BODY.slice(5));
});

/** 0.2.47 の Mac の結果：縦書きでは、別の所の押しが2回とも効かず、「あ」が空白のうしろに入った（横書きは正しかった。引継ぎ書 246章） */
for (const orientation of ["vertical", "horizontal"] as const) {
  test(`空白1字を打った直後に、本文の別の所を押しても、空白は打った所に入り、続けて打った字は押した所に入る（${orientation === "vertical" ? "縦書き" : "横書き"}）`, async ({ page }) => {
    await openRightSink(page);
    if (orientation === "horizontal") {
      await page.locator("#orientToggle").click();
      await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
    }
    await pressBefore(page, 5);
    await page.keyboard.insertText("　");
    // 押す点は空白が入る前に読む（人が見ている字の所）。空白が入ると、押した字は1字うしろ（11）になる
    const point = await page.locator("#msEditor").evaluate((el) => {
      const r = el.querySelector('[data-i="10"]')!.getBoundingClientRect();
      return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
    });
    await page.mouse.click(point.x, point.y);
    await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 5) + "　" + BODY.slice(5));
    await page.keyboard.insertText("あ");
    await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 5) + "　" + BODY.slice(5, 10) + "あ" + BODY.slice(10));
  });

  /**
   * 0.2.51 の Mac の記録（2026-12-04。引継ぎ書 249章）：押し始め（pointerdown）で待っていた空白を入れて描き直すと、iOS は押しの途中で
   * 画面が変わったとみて click を出さず、原稿のカーソルが動かなかった（縦3回・横3回とも）。押しているあいだは描き直さず、
   * 離して click が来てから空白を入れて置く
   */
  test(`空白1字を打った直後の押しでは、指を離すまで本文を描き直さない（${orientation === "vertical" ? "縦書き" : "横書き"}）`, async ({ page }) => {
    await openRightSink(page);
    if (orientation === "horizontal") {
      await page.locator("#orientToggle").click();
      await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
    }
    await pressBefore(page, 5);
    await page.keyboard.insertText("　");
    const point = await page.locator("#msEditor").evaluate((el) => {
      const r = el.querySelector('[data-i="10"]')!.getBoundingClientRect();
      return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
    });
    await page.mouse.move(point.x, point.y);
    // 待つ時間は、押す前（空白の待ち 0.45 秒）と押しているあいだ（長押しの 0.45 秒）の両方に余白を取る。前は 350 ミリ秒押していて、
    // CI で長押しになった（引継ぎ書 308章）
    await page.waitForTimeout(250);
    await page.mouse.down();
    // 押しているあいだ：空白の待ち（打ってから 0.45 秒）を過ぎても、本文はまだ描き直さない（長押しの 0.45 秒より短く押す）
    await page.waitForTimeout(280);
    expect(await paneText(page)).toBe(BODY);
    await page.mouse.up();
    await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 5) + "　" + BODY.slice(5));
    await expect.poll(() => caretIndex(page)).toBe(11);
  });

  test(`空白1字を打った直後に押して、欄の外で離しても、空白は入る（${orientation === "vertical" ? "縦書き" : "横書き"}）`, async ({ page }) => {
    await openRightSink(page);
    if (orientation === "horizontal") {
      await page.locator("#orientToggle").click();
      await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
    }
    await pressBefore(page, 5);
    await page.keyboard.insertText("　");
    // 字の場所は欄の中で1度に読む（`boundingBox` は、描き直しと重なると読めないことがある）
    const point = await page.locator("#msEditor").evaluate((el) => {
      const r = el.querySelector('[data-i="10"]')!.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await expect.poll(() => paneText(page), { timeout: 3000 }).toBe(BODY.slice(0, 5) + "　" + BODY.slice(5));
  });

  /**
   * 待っている空白を「いまの選び」へ入れていたので、長押しで選んだ語が空白に替わって消えた（0.2.52〜0.9.15。引継ぎ書 308章）。
   * 指は押した所（受け口）で、マウスは指の下に出たつまみの上で離れる。離れ方が違うので両方見る
   */
  for (const by of ["指", "マウス"] as const) {
    test(`空白1字を打った直後に別の語を長押ししても、空白は打った所に入り、語は消えない（${by}・${orientation === "vertical" ? "縦書き" : "横書き"}）`, async ({ page }) => {
      await openRightSink(page);
      if (orientation === "horizontal") {
        await page.locator("#orientToggle").click();
        await expect(page.locator("#msEditor")).toHaveClass(/horizontal/);
      }
      await pressBefore(page, 5);
      const pointOf = (at: number) =>
        page.locator("#msEditor").evaluate((el, i) => {
          const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
          return el.classList.contains("vertical") ? { x: r.x + r.width / 2, y: r.y + r.height * 0.2 } : { x: r.x + r.width * 0.2, y: r.y + r.height / 2 };
        }, at);
      const point = await pointOf(10);
      const cdp = await page.context().newCDPSession(page);
      await page.keyboard.insertText("　");
      if (by === "指") await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      else {
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
      }
      await page.waitForTimeout(800);
      if (by === "指") await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      else await page.mouse.up();
      const WITH_SPACE = BODY.slice(0, 5) + "　" + BODY.slice(5);
      await page.waitForTimeout(700);
      expect(await paneText(page)).toBe(WITH_SPACE);
      // 選んでいるのは、押した語のまま（空白を入れたぶんだけ後ろへずれる）
      const chosen = await page.locator("#msEditor").evaluate((el) => Array.from(el.querySelectorAll(".sink-view [data-i].sel"), (span) => span.textContent).join(""));
      expect(chosen).toBe("灯台");
      // そのあと別の所を押しても替わらず、ファイルにもそのまま入る
      const other = await pointOf(1);
      await page.mouse.click(other.x, other.y);
      await page.waitForTimeout(700);
      expect(await paneText(page)).toBe(WITH_SPACE);
      await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 6000 });
      expect(await readFakeFile(page, EPISODE)).toBe(WITH_SPACE);
    });
  }
}

/**
 * 0.2.48 の Mac の記録から（引継ぎ書 246章）：動かしている途中で端へいきなり飛び（写さない・頭の見えない字の内側 1 へ縮める）、
 * そのまま打って変換中の字を ⌫ で消すと、残っていた動きが受け口の 1 を写し、原稿のカーソルが8字前へ跳んだ（44 → 36）
 */
test("端へ飛んで縮めたあとに打ち始め、変換中の字を消しても、原稿のカーソルは跳ばない", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 12);
  await moveSink(page, 11);
  await expect.poll(() => caretIndex(page)).toBe(14);
  await moveSink(page, 0);
  await expect.poll(() => sinkState(page)).toMatchObject({ start: 1, end: 1 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await cdp.detach();
  await page.waitForTimeout(800);
  expect(await caretIndex(page)).toBe(14);
  expect(await paneText(page)).toBe(BODY);
  await page.keyboard.insertText("い");
  await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 14) + "い" + BODY.slice(14));
});

/** 原稿の画面の記録のファイル（端末の置き場の `trial-log/`。ブラウザでは IndexedDB の `/DATA/trial-log/`） */
const editorLog = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("Disc", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise<{ path: string; content?: string }[]>((resolve, reject) => {
      const all = db.transaction(["FileStorage"], "readonly").objectStore("FileStorage").getAll();
      all.onsuccess = () => resolve(all.result as { path: string; content?: string }[]);
      all.onerror = () => reject(all.error);
    });
    db.close();
    return rows
      .filter((row) => row.path.startsWith("/DATA/trial-log/") && row.content)
      .map((row) => row.content!)
      .join("\n");
  });

// 2026-12-04：0.2.49 の Mac の記録で、原稿の画面の行が「範囲」しか出ず、字が消えた順を追えなかった（引継ぎ書 248章）
test("原稿の画面の記録に、受け口の行（キー・確定・選び）を書く。打った字は伏せる", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 3);
  await page.keyboard.insertText("灯");
  await expect.poll(() => paneText(page)).toBe(BODY.slice(0, 3) + "灯" + BODY.slice(3));
  await page.keyboard.press("Backspace");
  await expect.poll(() => paneText(page)).toBe(BODY);
  await expect.poll(() => editorLog(page), { timeout: 8000 }).toContain("確定「＊1字」（受け口）");
  const log = await editorLog(page);
  expect(log).toContain("受け口の形：");
  expect(log).toContain("キー Backspace");
  expect(log).not.toContain("灯");
});

const SPACED = BODY.slice(0, 5) + "　" + BODY.slice(5);
const EPISODE2 = "灯台守_確認用/本文/第2話 返事.txt";
const BODY2 = "返事を書いた。\n";

/** 空白を待っているあいだ（0.45 秒）に離れても、打った話に入って保存される。ほかの話には入らない（引継ぎ書 308章） */
test("空白1字を打ってすぐ話の一覧へ戻り、別の話を開いても、空白は打った話に入り、別の話は替わらない", async ({ page }) => {
  await openRightSink(page, undefined, { [EPISODE2]: BODY2 });
  await pressBefore(page, 5);
  await page.keyboard.insertText("　");
  await page.evaluate(() => history.back());
  await expect(page.locator(".ep-list .ep").first()).toBeVisible();
  // 広い段では一覧がいつも横に出ているので、一覧が見えても、まだ離れ終えていないことがある。保存されるまで待つ
  await expect.poll(() => readFakeFile(page, EPISODE)).toBe(SPACED);
  await page.locator(".ep-list .ep", { hasText: "返事" }).click();
  await expect.poll(() => paneText(page)).toBe(BODY2);
  await page.waitForTimeout(700);
  expect(await paneText(page)).toBe(BODY2);
  expect(await readFakeFile(page, EPISODE2)).toBe(BODY2);
  expect(await readFakeFile(page, EPISODE)).toBe(SPACED);
});

test("空白1字を打ってすぐ［元に戻す］を押すと、空白だけが無くなり、あとから入らない。［やり直す］で入る", async ({ page }) => {
  await openRightSink(page);
  await pressBefore(page, 5);
  await page.keyboard.insertText("　");
  // ［元に戻す］は手が1つも無いと押せないので、1つめの空白が入ってから、2つめを打ってすぐ押す
  await expect.poll(() => paneText(page)).toBe(SPACED);
  await page.keyboard.insertText("　");
  await page.locator('[data-tool="undo"]').click();
  const undone = await paneText(page);
  await page.waitForTimeout(700);
  expect(await paneText(page)).toBe(undone);
  expect(undone.replaceAll("　", "")).toBe(BODY);
  await page.locator('[data-tool="redo"]').click();
  await page.waitForTimeout(700);
  expect(await paneText(page)).toBe(BODY.slice(0, 5) + "　　" + BODY.slice(5));
});
