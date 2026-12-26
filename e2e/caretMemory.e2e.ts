import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **最後の話を、最後のカーソルの位置で開く**（2026-12-18 作者の答え「最後の話をカーソル位置で」。閉じ方は
 * 「ほかのアプリへ切り替えて戻った」・iPad。引継ぎ書 331章。`src/app/episodeCaret.ts`）。
 *
 * - 話を閉じて開き直すと、前のカーソルの所にカーソルがあり、その字が欄の見える所にある。焦点は当てない（キーボードを出さない）
 * - 話の画面にいるあいだにアプリが作り直されたら（端末のメモリーが足りず止められる）、立ち上げで作品の一覧でなくその話へ戻る
 * - 一覧にいて作り直されたら、一覧のまま
 *
 * 左傍線（textarea）と右傍線（受け口）で見る。作品は作り物（`_確認用`）だけ
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
/** 欄に入りきらない長さの本文（行ごとに違う字にして、どこを見せているか分かるように）。1行は、キーボードで欄が縮むと列が組み直される長さ */
const LONG = Array.from({ length: 80 }, (_, n) => `${String(n).padStart(2, "0")}行目の文。姉から手紙が届いた、灯台の階段をのぼる。窓の外では霧笛が鳴り、港の灯りがひとつずつ消えていくのを、足を止めて数え直した。`).join("\n") + "\n";
const MIDDLE = LONG.indexOf("60行目") + 3;

type Kind = "left" | "sink";

async function openLong(page: Page, kind: Kind): Promise<void> {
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
  await openEpisode(page, kind);
}

async function openEpisode(page: Page, kind: Kind): Promise<void> {
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expectLoaded(page, kind);
}

async function expectLoaded(page: Page, kind: Kind): Promise<void> {
  if (kind === "left") await expect(page.locator("#msEditor")).toHaveValue(LONG);
  else await expect(page.locator("#msEditor [data-i]").first()).toBeVisible();
}

/** カーソルを本文の位置 `offset` のあたりに置き、置けた位置を返す（左は textarea の選び、右はその字を押す。押した字のどちら側かで1つずれる） */
async function putCaret(page: Page, kind: Kind, offset: number): Promise<number> {
  if (kind === "left") {
    // 作者と同じく欄を押してから（押す・打つまでは覚えない作り）、位置を替える
    await page.locator("#msEditor").click();
    await page.locator("#msEditor").evaluate((el, at) => {
      const area = el as HTMLTextAreaElement;
      area.setSelectionRange(at, at);
    }, offset);
  } else {
    // 右傍線：欄の中でその字を見える所へ送ってから、字の真ん中を押す（span は描き直されるので、座標で押す）
    const point = await page.locator("#msEditor").evaluate((el, at) => {
      const span = el.querySelector<HTMLElement>(`[data-i="${at}"]`)!;
      span.scrollIntoView({ block: "center", inline: "center" });
      window.scrollTo(0, 0);
      const r = span.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, offset);
    await page.mouse.click(point.x, point.y);
  }
  await expect.poll(async () => Math.abs((await caretState(page, kind)).at - offset)).toBeLessThanOrEqual(1);
  return (await caretState(page, kind)).at;
}

/** いまのカーソルの位置と、その所が欄の見える所にあるか・欄に焦点があるか */
const caretState = (page: Page, kind: Kind) =>
  page.locator("#msEditor").evaluate((el, which) => {
    const r = el.getBoundingClientRect();
    const box = { left: r.left + el.clientLeft, top: r.top + el.clientTop, right: r.left + el.clientLeft + el.clientWidth, bottom: r.top + el.clientTop + el.clientHeight };
    let at: number;
    let q: DOMRect;
    if (which === "left") {
      const area = el as HTMLTextAreaElement;
      at = area.selectionStart;
      const mirror = document.createElement("div");
      const style = getComputedStyle(area);
      for (const name of Array.from(style)) mirror.style.setProperty(name, style.getPropertyValue(name));
      Object.assign(mirror.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, margin: "0", visibility: "hidden", whiteSpace: "pre-wrap" });
      const marker = document.createElement("span");
      marker.textContent = "​";
      mirror.append(area.value.slice(0, at), marker, area.value.slice(at));
      document.body.appendChild(mirror);
      mirror.scrollTop = area.scrollTop;
      mirror.scrollLeft = area.scrollLeft;
      q = marker.getBoundingClientRect();
      mirror.remove();
    } else {
      const caret = el.querySelector<HTMLElement>(".caret")!;
      const next = caret.nextElementSibling as HTMLElement | null;
      at = next?.dataset.i !== undefined ? Number(next.dataset.i) : -1;
      q = caret.getBoundingClientRect();
    }
    const shown = q.right >= box.left - 1 && q.left <= box.right + 1 && q.bottom >= box.top - 1 && q.top <= box.bottom + 1;
    return { at, shown, focused: el.contains(document.activeElement) };
  }, kind);

/** 欄の頭（縦書きの右の端）の列の、いちばん上と下の字の本文の位置。作りの測り方とは別に、その点を押したときの位置で見る */
const headColumn = (page: Page, kind: Kind) =>
  page.locator("#msEditor").evaluate((el, which) => {
    const r = el.getBoundingClientRect();
    const x = r.left + el.clientLeft + el.clientWidth - parseFloat(getComputedStyle(el).lineHeight || "28") / 2;
    const at = (y: number) => {
      if (which === "left") {
        const hit = (document as unknown as { caretPositionFromPoint(x: number, y: number): { offset: number } }).caretPositionFromPoint(x, y);
        return hit.offset;
      }
      let best = { far: Infinity, i: -1 };
      for (const span of el.querySelectorAll<HTMLElement>("[data-i]")) {
        const q = span.getBoundingClientRect();
        if (q.right < x - 60 || q.left > x + 60) continue;
        const far = Math.abs((q.left + q.right) / 2 - x) * 10 + Math.abs((q.top + q.bottom) / 2 - y);
        if (far < best.far) best = { far, i: Number(span.dataset.i) };
      }
      return best.i;
    };
    const top = r.top + el.clientTop;
    return { top: at(top + 4), bottom: at(top + el.clientHeight - 4) };
  }, kind);

/** 端末に書いた記録（`trial-log/episode-log-*.txt`）を全部つなげて読む（ブラウザでは Filesystem が IndexedDB に書く） */
const readEpisodeLog = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("Disc");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise<{ path: string; content?: string }[]>((resolve, reject) => {
      const request = db.transaction("FileStorage").objectStore("FileStorage").getAll();
      request.onsuccess = () => resolve(request.result as { path: string; content?: string }[]);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return rows.filter((row) => row.path.includes("/trial-log/episode-log-")).map((row) => row.content ?? "").join("\n");
  });

for (const kind of ["left", "sink"] as const) {
  test.describe(kind === "left" ? "左傍線（textarea）" : "右傍線（受け口）", () => {
    test("話を閉じて開き直すと、前のカーソルの所が見えていて、焦点は当たっていない", async ({ page }) => {
      await openLong(page, kind);
      const placed = await putCaret(page, kind, MIDDLE);
      // 一覧へ戻って開き直す
      await page.locator(".appbar-back").click();
      // 中・広い段は話の画面にも左に話の一覧がある。［戻る］は保存を済ませるあいだ URL を話の画面へ戻すので、
      // URL でなく話の一覧の画面（#episodeSlot）が出たのを待つ
      await expect(page.locator("#episodeSlot .ep-list .ep").first()).toBeVisible();
      await page.locator(".ep-list .ep").first().click();
      await expectLoaded(page, kind);
      await expect.poll(async () => caretState(page, kind)).toEqual({ at: placed, shown: true, focused: false });
      // 欄の中を送っただけで、ページごと送られていない（上のバーが見えている）
      await expect(page.locator(".appbar-back")).toBeInViewport();
    });

    test("開いて触らずに閉じただけなら覚えない（textarea は本文を入れるとカーソルが終わりへ行く）", async ({ page }) => {
      await openLong(page, kind);
      await page.waitForTimeout(1200);
      await page.locator(".appbar-back").click();
      // 中・広い段は話の画面にも左に話の一覧がある。［戻る］は保存を済ませるあいだ URL を話の画面へ戻すので、
      // URL でなく話の一覧の画面（#episodeSlot）が出たのを待つ
      await expect(page.locator("#episodeSlot .ep-list .ep").first()).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem("novelai.episodeCaret"))).toBeNull();
      await page.locator(".ep-list .ep").first().click();
      await expectLoaded(page, kind);
      await page.waitForTimeout(300);
      const state = await caretState(page, kind);
      expect(state.at === 0 || state.at === LONG.length || state.at === -1, `開き直しで前の所へ置いた：${state.at}`).toBe(true);
    });

    test("話の画面にいるあいだにアプリが作り直されたら、その話のその所へ戻る", async ({ page }) => {
      await openLong(page, kind);
      const placed = await putCaret(page, kind, MIDDLE);
      // カーソルが止まってから覚える（0.8秒）。待たずに作り直すと覚えていない
      await page.waitForTimeout(1200);
      // 作り直し：アプリの頭（画面の指定なし）から読み込み直す
      await page.goto("/");
      await expect(page).toHaveURL(/#\/episode\//);
      await expectLoaded(page, kind);
      await expect.poll(async () => caretState(page, kind)).toEqual({ at: placed, shown: true, focused: false });
      await expect(page.locator(".appbar-back")).toBeInViewport();
    });

    test("行を押してキーボードが出る（欄が縮んで列が組み直される）と、押した所が見えたまま。触っていなければ動かさない", async ({ page }) => {
      await page.setViewportSize({ width: 744, height: 1133 });
      await openLong(page, kind);
      // 話の途中まで送ってから、見えている左の端のほうの列を押す（組み直すと、左の列ほど左へずれる）
      const at = await page.locator("#msEditor").evaluate((el) => {
        el.scrollLeft = -(el.scrollWidth - el.clientWidth) / 2;
        const r = el.getBoundingClientRect();
        return { x: r.left + 40, y: r.top + r.height * 0.4 };
      });
      await page.mouse.click(at.x, at.y);
      expect((await caretState(page, kind)).shown).toBe(true);
      await page.setViewportSize({ width: 744, height: 600 });
      await page.waitForTimeout(400);
      expect(await caretState(page, kind)).toMatchObject({ shown: true, focused: true });
      // 指で送って離れて読んでいるあいだは、大きさが変わってもカーソルへ飛ばさない
      const scroll = () => page.locator("#msEditor").evaluate((el) => Math.round(el.scrollLeft));
      const before = await scroll();
      const cdp = await page.context().newCDPSession(page);
      const finger = (type: "touchStart" | "touchMove" | "touchEnd", x: number) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 300 }] });
      for (let sweep = 0; sweep < 2; sweep += 1) {
        await finger("touchStart", at.x + 350);
        for (let step = 1; step <= 10; step += 1) await finger("touchMove", at.x + 350 - step * 35);
        await page.waitForTimeout(60);
        await finger("touchEnd", at.x);
      }
      await expect.poll(scroll).toBeGreaterThan(before + 550);
      // 指を離したあとの惰性は1〜1.6秒続くことがある（2026-12-19 に測った）。止まってから、読んでいる所とみなす
      let last = Number.NaN;
      await expect
        .poll(async () => {
          const now = await scroll();
          const still = now === last;
          last = now;
          return still;
        }, { intervals: [300] })
        .toBe(true);
      expect((await caretState(page, kind)).shown).toBe(false);
      // カーソルへは飛ばず、読んでいた所（頭の列）が見えたまま（2026-12-20。前は送りの量がそのままで、32〜40段目が 10〜13段目になった）
      const reading = await headColumn(page, kind);
      for (const size of [{ width: 744, height: 640 }, { width: 1133, height: 744 }, { width: 1133, height: 330 }, { width: 1133, height: 744 }, { width: 744, height: 1133 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(500);
        const now = await headColumn(page, kind);
        const note = `${size.width}×${size.height}：前 ${JSON.stringify(reading)} 今 ${JSON.stringify(now)}`;
        // 見えていた頭の字が、いまの頭の列にある
        expect(now.top, note).toBeLessThanOrEqual(reading.bottom + 1);
        expect(now.bottom, note).toBeGreaterThanOrEqual(reading.top - 1);
      }
    });

    // 2026-12-19 Mac の 0.9.39 の記録：× の4回は全部、欄が縮むのが押して2秒を過ぎていた（引継ぎ書 336章）
    test("押して3秒あとに欄が縮んでも、閉じて広がっても、横へ回しても、押した所が見えたまま", async ({ page }) => {
      await page.setViewportSize({ width: 744, height: 1133 });
      await openLong(page, kind);
      const at = await page.locator("#msEditor").evaluate((el) => {
        el.scrollLeft = -(el.scrollWidth - el.clientWidth) / 2;
        const r = el.getBoundingClientRect();
        return { x: r.left + 40, y: r.top + r.height * 0.4 };
      });
      await page.mouse.click(at.x, at.y);
      await page.waitForTimeout(3000);
      for (const size of [{ width: 744, height: 600 }, { width: 744, height: 1133 }, { width: 1133, height: 744 }, { width: 1133, height: 330 }, { width: 1133, height: 744 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(400);
        expect(await caretState(page, kind), `${size.width}×${size.height}`).toMatchObject({ shown: true, focused: true });
      }
    });

    // 2026-12-20 Mac の 0.9.43：［提案］で板を開け閉めすると焦点が外れ、欄の幅が変わってカーソルの所を見失った（引継ぎ書 342章）
    for (const [width, full] of [[1133, 744], [744, 1133]] as const) {
      test(`${width === 744 ? "中" : "広い"}段で、板を開け閉めして欄の幅が変わっても、押した所が見えたまま`, async ({ page }) => {
        await page.setViewportSize({ width, height: full });
        await openLong(page, kind);
        const toggle = page.locator("#boardToggle");
        if ((await toggle.getAttribute("aria-pressed")) === "true") await toggle.click();
        const at = await page.locator("#msEditor").evaluate((el) => {
          el.scrollLeft = -(el.scrollWidth - el.clientWidth) / 2;
          const r = el.getBoundingClientRect();
          return { x: r.left + 40, y: r.top + r.height * 0.4 };
        });
        await page.mouse.click(at.x, at.y);
        const placed = (await caretState(page, kind)).at;
        for (const height of [full, 400, full]) {
          await toggle.click();
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(400);
          expect(await caretState(page, kind), `高さ ${height}`).toMatchObject({ at: placed, shown: true });
        }
      });
    }

    test("iOS の記録：送り直した訳と数が残り、原稿の字は入らない。動きは同じ", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("novelai.test.iosTextarea", "1"));
      await page.setViewportSize({ width: 744, height: 1133 });
      await openLong(page, kind);
      const at = await page.locator("#msEditor").evaluate((el) => {
        el.scrollLeft = -(el.scrollWidth - el.clientWidth) / 2;
        const r = el.getBoundingClientRect();
        return { x: r.left + 40, y: r.top + r.height * 0.4 };
      });
      await page.mouse.click(at.x, at.y);
      await page.waitForTimeout(500);
      await page.setViewportSize({ width: 744, height: 600 });
      await page.waitForTimeout(400);
      expect(await caretState(page, kind)).toMatchObject({ shown: true, focused: true });
      await expect.poll(() => readEpisodeLog(page), { timeout: 10_000 }).toMatch(/［跡］1000ms後 .*側0/);
      const log = await readEpisodeLog(page);
      expect(log).toMatch(/［跡］離した /);
      expect(log).toMatch(/［跡］大きさが変わった 触ってから\d+ms /);
      expect(log).toMatch(/［跡］送る前 .*側1/);
      expect(log).toMatch(/［跡］送ったあと 送る量-\d+,0 .*側0/);
      expect(log).not.toMatch(/灯台|手紙|霧笛|行目の文/);
    });

    test("一覧にいて作り直されたら、一覧のまま", async ({ page }) => {
      await openLong(page, kind);
      await page.locator(".appbar-back").click();
      // 中・広い段は話の画面にも左に話の一覧がある。［戻る］は保存を済ませるあいだ URL を話の画面へ戻すので、
      // URL でなく話の一覧の画面（#episodeSlot）が出たのを待つ
      await expect(page.locator("#episodeSlot .ep-list .ep").first()).toBeVisible();
      await page.goto("/");
      await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" })).toBeVisible();
      await page.waitForTimeout(500);
      expect(page.url()).not.toMatch(/#\/episode\//);
    });
  });
}
