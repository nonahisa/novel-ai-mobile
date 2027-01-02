import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { FAKE_WORKS, listFakeFiles, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **原稿エディター（C）の土台**（`src/app/episodeScreen.ts`。設計書 5.1〜5.4）。
 * 話の一覧から開き、打って2秒で置き場へ保存されるか・開いただけでは書かないか・離れる前に保存するかを見る。
 * 作品は作り物（`_確認用`）だけ。日本語入力は機械では起こせないので、字は `fill`・`type` で入れる。
 */

const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const ORIGINAL = "姉から手紙が届いた。\n// 付箋：ここは後で直す\n";

/** 同期で入れ替わったことにする（置き場の記録を直に書き換える） */
async function replaceExternally(page: Page, text: string): Promise<void> {
  await page.evaluate(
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
      record.content = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
      store.put(record);
      db.close();
    },
    { path: EPISODE, text }
  );
}

async function openEpisode(page: Page): Promise<void> {
  await openWithWorks(page, "#/works");
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
}

test.describe("原稿エディター（C）の土台", () => {
  test("開くと本文が入り、題はファイルの名前、状態は「保存済み」。下のタブは隠す。開いただけでは書かない", async ({ page }) => {
    await openEpisode(page);
    await expect(page.locator(".appbar-title")).toContainText("第1話 手紙");
    await expect(page.locator("#saveState")).toHaveText("保存済み");
    await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
    await expect(page.locator("#tabbar")).toBeHidden();
    await page.waitForTimeout(2500);
    expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL);
    expect(await listFakeFiles(page, "灯台守_確認用/本文/.novelai-recovery")).toEqual([]);
  });

  test("名前に `%41` のある話を一覧から開くと、その話に書く（符号を解いた名前の、隣の話に触れない。引継ぎ書 393章）", async ({ page }) => {
    const folder = "灯台守_確認用/本文";
    await openWithWorks(page, `#/work/${encodeURIComponent("灯台守_確認用")}`, { ...FAKE_WORKS, [`${folder}/第8話 %41.txt`]: "符号の話\n", [`${folder}/第8話 A.txt`]: "別の話\n" });
    await page.locator(".ep-list .ep", { hasText: "%41" }).click();
    const editor = page.locator("#msEditor");
    await expect(editor).toHaveValue("符号の話\n");
    await editor.fill("符号の話を直した\n");
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 5000 });
    await expect.poll(() => readFakeFile(page, `${folder}/第8話 %41.txt`)).toBe("符号の話を直した\n");
    expect(await readFakeFile(page, `${folder}/第8話 A.txt`)).toBe("別の話\n");
  });

  test("フォルダーの名前に `#` がある話を一覧から開くと、その話に書く（`#` から後ろを捨てた名前の、隣の話に触れない。引継ぎ書 393章）", async ({ page }) => {
    const folder = "灯台守_確認用/本文";
    await openWithWorks(page, `#/work/${encodeURIComponent("灯台守_確認用")}`, { ...FAKE_WORKS, [`${folder}/改稿前/第8話 甲.txt`]: "前の話\n", [`${folder}/改稿前#2/第8話 甲.txt`]: "改稿の話、長いほう\n" });
    const rows = page.locator(".ep-list .ep", { hasText: "甲" });
    await expect(rows).toHaveCount(2);
    // 2つを順に開き、開いた本文がどちらも1度ずつ出ることと、書いた字がその話だけに入ることを見る
    const seen: string[] = [];
    for (const index of [0, 1]) {
      await rows.nth(index).click();
      const editor = page.locator("#msEditor");
      await expect(editor).toHaveValue(/話/);
      const text = await editor.inputValue();
      seen.push(text);
      await editor.fill(`${text}足した\n`);
      await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 5000 });
      await page.locator(".appbar-back").click();
      await expect(rows).toHaveCount(2);
    }
    expect(seen.sort()).toEqual(["前の話\n", "改稿の話、長いほう\n"].sort());
    expect(await readFakeFile(page, `${folder}/改稿前/第8話 甲.txt`)).toBe("前の話\n足した\n");
    expect(await readFakeFile(page, `${folder}/改稿前#2/第8話 甲.txt`)).toBe("改稿の話、長いほう\n足した\n");
  });

  test("打つと「保存待ち」、止めて2秒で保存して「保存済み」。最初の保存で退避を1つ取る", async ({ page }) => {
    await openEpisode(page);
    const editor = page.locator("#msEditor");
    await editor.focus();
    await editor.press("Control+End");
    await page.keyboard.type("灯台へ。");
    await expect(page.locator("#saveState")).toHaveText("保存待ち");
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 5000 });
    // 末尾の改行は元の話にならって付く（本体の encodePreservingFormat）
    expect(await readFakeFile(page, EPISODE)).toBe(`${ORIGINAL}灯台へ。\n`);
    expect(await listFakeFiles(page, "灯台守_確認用/本文/.novelai-recovery")).toHaveLength(1);
    // 保存が済んだので控えは消えている
    expect(await listFakeFiles(page, ".novelai-drafts")).toEqual([]);
  });

  test("2秒たつ前に［←］で戻っても、保存を済ませてから話の一覧へ戻る", async ({ page }) => {
    await openEpisode(page);
    await page.locator("#msEditor").fill("書き直した。\n");
    await page.locator(".appbar-back").click();
    await expect(page).toHaveURL(/#\/work\//);
    // 話の一覧（B）の行で待つ（原稿エディターの左の一覧〔中・広い段。狭い段では隠す〕にも同じ行があるので、#episodeSlot で絞る）
    await expect(page.locator("#episodeSlot .ep")).toHaveCount(4);
    expect(await readFakeFile(page, EPISODE)).toBe("書き直した。\n");
  });

  test("外で変わって書きかけと重なれば、重なった所を選ぶ画面。［やめる］なら保存を止めたまま、本文は外の字・書きかけは控えに残す", async ({ page }) => {
    await openEpisode(page);
    await replaceExternally(page, "外で入れ替わった。\n");
    await page.locator("#msEditor").fill("この端末の書きかけ。\n");
    await expect(page.locator(".merge-title")).toHaveText("変更後のファイルと、書きかけが重なった箇所：1", { timeout: 5000 });
    await expect(page.locator(".merge-side")).toHaveCount(2);
    await expect(page.locator("[data-merge-save]")).toBeDisabled();
    await page.locator("[data-merge-cancel]").click();
    await expect(page.locator("#saveState")).toHaveText("ほかのアプリや端末で変更されました");
    expect(await readFakeFile(page, EPISODE)).toBe("外で入れ替わった。\n");
    const drafts = await listFakeFiles(page, ".novelai-drafts/");
    expect(drafts).toHaveLength(1);
    // 頭の1行はもとの本文のハッシュ（開き直したとき、本文が変わったかを見る）
    expect(await readFakeFile(page, drafts[0]!)).toMatch(/^#novelai-draft base=[0-9a-f]{64} blob=[0-9a-f]{40}\nこの端末の書きかけ。\n$/);
    // 戻ろうとすると訊く（書きかけは控えにある）
    await page.locator(".appbar-back").click();
    await expect(page.locator(".dialog-message")).toContainText("未保存の内容は端末に残っています");
    await page.locator('.dialog [data-answer="no"]').click();
    await expect(page).toHaveURL(/#\/episode\//);
  });

  test("重なった所で［あちら］を選んで［合わせて保存］：合わせた本文を保存し、入れ替わった本文は退避に、控えは消える", async ({ page }) => {
    await openEpisode(page);
    await replaceExternally(page, "外で入れ替わった。\n");
    await page.locator("#msEditor").fill("この端末の書きかけ。\n");
    await page.locator('[data-merge-pick="theirs"]').click();
    await expect(page.locator('[data-merge-pick="theirs"]')).toHaveAttribute("aria-pressed", "true");
    await page.locator("[data-merge-save]").click();
    await expect(page.locator("#toast")).toHaveText("選んだとおりに合わせて保存しました");
    await expect(page.locator("#saveState")).toHaveText("保存済み");
    await expect(page.locator("#msEditor")).toHaveValue("外で入れ替わった。\n");
    expect(await readFakeFile(page, EPISODE)).toBe("外で入れ替わった。\n");
    const recoveries = await listFakeFiles(page, "灯台守_確認用/本文/.novelai-recovery");
    expect(recoveries).toHaveLength(1);
    expect(await readFakeFile(page, recoveries[0]!)).toBe("外で入れ替わった。\n");
    expect(await listFakeFiles(page, ".novelai-drafts/")).toEqual([]);
  });

  // 2026-12-23 統合からの共有で見つけた：合わせる計算をしてから開き直すまでに打った字が、画面からも控えからも消えていた
  for (const typed of ["同じ段落", "別の段落"] as const) {
    test(`外の変更と合わせているあいだに打った字も残る（${typed}に打つ）`, async ({ page }) => {
      await page.addInitScript(() => {
        const slow = globalThis as { __slow?: number };
        const get = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (key: IDBValidKey) {
          const real = get.call(this, key);
          if (!slow.__slow) return real;
          const late = { result: undefined as unknown, error: null, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
          real.onsuccess = () => {
            late.result = real.result;
            setTimeout(() => late.onsuccess?.(), slow.__slow);
          };
          real.onerror = () => late.onerror?.();
          return late as unknown as IDBRequest;
        };
      });
      await openEpisode(page);
      await replaceExternally(page, "姉から手紙が届いた。\n// 付箋：ここは後で直す\n妹からも届いた。\n");
      const start = typed === "同じ段落" ? "姉から長い手紙が届いた。" : "姉から長い手紙が届いた。\n\n霧。";
      // 「外で変わりました」が出てから、少しずつ打ち足し続ける（合わせ終わるまで）
      await page.evaluate(() => {
        const state = document.querySelector("#saveState")!;
        const area = document.querySelector<HTMLTextAreaElement>("#msEditor")!;
        const w = window as { __typed?: number; __slow?: number };
        const watch = new MutationObserver(() => {
          if (state.textContent !== "ほかのアプリや端末で変更されました") return;
          watch.disconnect();
          w.__slow = 60;
          w.__typed = 0;
          const timer = setInterval(() => {
            if (w.__typed! >= 8) return clearInterval(timer);
            const at = area.value.indexOf("届いた。") + 4;
            area.setRangeText("あ", at, at, "end");
            area.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "あ" }));
            w.__typed! += 1;
          }, 40);
        });
        watch.observe(state, { childList: true, characterData: true, subtree: true });
      });
      await page.locator("#msEditor").fill(`${start}\n// 付箋：ここは後で直す\n`);
      await expect(page.locator("#toast")).toHaveText("外の変更と合わせて保存しました", { timeout: 15_000 });
      await page.waitForFunction(() => (window as { __typed?: number }).__typed === 8);
      await page.evaluate(() => ((window as { __slow?: number }).__slow = 0));
      const value = await page.locator("#msEditor").inputValue();
      expect(value.split("あ").length - 1).toBe(8);
      expect(value.replaceAll("あ", "")).toBe(`${start}\n// 付箋：ここは後で直す\n妹からも届いた。\n`);
      await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 8000 });
      expect(await readFakeFile(page, EPISODE)).toBe(value);
    });
  }

  test("変換しているあいだは合わせず、確定してから、確定した字と外の変更の両方を残す", async ({ page }) => {
    await openEpisode(page);
    const START = "姉から手紙が届いた。\n// 付箋：ここは後で直す\n";
    await replaceExternally(page, `${START}妹からも届いた。\n`);
    // 変換中：確定前のかなが欄の中身に入っている
    const put = (from: string, to: string, kind: "compositionstart" | "compositionend" | undefined) =>
      page.evaluate(
        ({ from, to, kind }) => {
          const area = document.querySelector<HTMLTextAreaElement>("#msEditor")!;
          area.focus();
          if (kind === "compositionstart") area.dispatchEvent(new CompositionEvent(kind, { bubbles: true }));
          area.value = area.value.replace(from, to);
          area.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertCompositionText", data: to, isComposing: true }));
          if (kind === "compositionend") area.dispatchEvent(new CompositionEvent(kind, { bubbles: true, data: to }));
        },
        { from, to, kind }
      );
    await put("姉から", "姉からきり", "compositionstart");
    await expect(page.locator("#saveState")).toHaveText("ほかのアプリや端末で変更されました", { timeout: 8000 });
    await page.waitForTimeout(1200);
    await expect(page.locator("#msEditor")).toHaveValue(START.replace("姉から", "姉からきり"));
    expect(await readFakeFile(page, EPISODE)).toBe(`${START}妹からも届いた。\n`);
    await put("姉からきり", "姉から霧の", "compositionend");
    await expect(page.locator("#toast")).toHaveText("外の変更と合わせて保存しました", { timeout: 8000 });
    const merged = `${START.replace("姉から", "姉から霧の")}妹からも届いた。\n`;
    await expect(page.locator("#msEditor")).toHaveValue(merged);
    expect(await readFakeFile(page, EPISODE)).toBe(merged);
  });

  test("外の変更と書きかけが重ならなければ、黙って両方を合わせて保存する", async ({ page }) => {
    await openEpisode(page);
    // もとの本文は2行（「姉から手紙が届いた。」「// 付箋：ここは後で直す」）。こちらは1行目を変え、あちらは3行目を足す。
    // 間に変わっていない2行目があるので重ならない（隣り合う行の変更は git と同じく「同じ場所」になる）
    await replaceExternally(page, "姉から手紙が届いた。\n// 付箋：ここは後で直す\n妹からも届いた。\n");
    await page.locator("#msEditor").fill("姉から長い手紙が届いた。\n// 付箋：ここは後で直す\n");
    await expect(page.locator("#toast")).toHaveText("外の変更と合わせて保存しました", { timeout: 5000 });
    await expect(page.locator("#msEditor")).toHaveValue("姉から長い手紙が届いた。\n// 付箋：ここは後で直す\n妹からも届いた。\n");
    expect(await readFakeFile(page, EPISODE)).toBe("姉から長い手紙が届いた。\n// 付箋：ここは後で直す\n妹からも届いた。\n");
    await expect(page.locator(".merge-backdrop")).toHaveCount(0);
  });

  // 2026-12-26 統合 1.35.0 の `core/caretFollow.ts` と照らして見つけた：字の番号のまま戻すと、上に行が足された分だけ別の行へずれ、続けて打った字がそこへ入る
  for (const line of ["left", "right"] as const) {
    test(`外の変更と合わせて上に行が足されても、カーソルは書いていた行のまま。続けて打った字もそこへ入る（${line === "left" ? "左" : "右"}の線の欄）`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("novelai.compositionLine", value), line);
      const base = "一行目の文。\n二行目の文。\n三行目の文。\n四行目の文。\n五行目の文。\n";
      await openWithWorks(page, "#/works", { ...FAKE_WORKS, [EPISODE]: base });
      await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
      await page.locator(".ep-list .ep").first().click();
      const editor = page.locator("#msEditor");
      await expect(editor).toBeVisible();
      await page.locator("#orientToggle").click(); // 横書き（右の矢印で1字ずつ進む）
      await editor.click({ position: { x: 60, y: 20 } });
      for (let n = 0; n < 8; n += 1) await page.keyboard.press("ArrowLeft");
      for (let n = 0; n < base.indexOf("三行目") + 3; n += 1) await page.keyboard.press("ArrowRight");
      await replaceExternally(page, `先に足した行。もう少し長い文。\n${base}`);
      await page.keyboard.insertText("A");
      await expect(page.locator("#toast")).toHaveText("外の変更と合わせて保存しました", { timeout: 8000 });
      await page.keyboard.insertText("B");
      await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 8000 });
      await expect.poll(() => readFakeFile(page, EPISODE), { timeout: 8000 }).toContain("B");
      expect(await readFakeFile(page, EPISODE)).toBe(`先に足した行。もう少し長い文。\n${base.replace("三行目", "三行目AB")}`);
    });
  }

  test("［横で書く］で横書きへ、押し口は［縦で書く］に替わり、開き直しても覚えている", async ({ page }) => {
    await openEpisode(page);
    const editor = page.locator("#msEditor");
    await expect(editor).toHaveCSS("writing-mode", "vertical-rl");
    await page.locator("#orientToggle").click();
    await expect(editor).toHaveCSS("writing-mode", "horizontal-tb");
    await expect(page.locator("#orientToggle")).toHaveText("縦書き");
    await page.reload();
    await expect(page.locator("#msEditor")).toHaveCSS("writing-mode", "horizontal-tb");
  });

  test("［横で書く］を押しても欄の焦点とカーソルは外れない（キーボードが閉じず、そのまま続けて打てる）", async ({ page }) => {
    // 2026-11-19 AQUOS（SH-M25）0.1.116：変換中に［横で書く］を押すと、字と位置は残ったが、焦点が押し口へ移りキーボードが閉じた
    await openEpisode(page);
    const editor = page.locator("#msEditor");
    await editor.click();
    await editor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
    await page.locator("#orientToggle").click();
    await expect(editor).toHaveCSS("writing-mode", "horizontal-tb");
    await expect(editor).toBeFocused();
    expect(await editor.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(3);
    await page.keyboard.type("長い");
    await expect(editor).toHaveValue(/^姉から長い手紙/);
  });

  test.describe("止められる前の書きかけ（本文が変わったときだけ訊く）", () => {
    const journal = `.novelai-drafts/${createHash("sha256").update(EPISODE).digest("hex")}.txt`;
    const DRAFT = "姉から手紙が届いた。止められる前の字。\n";
    const withJournal = (raw: string) => ({ ...FAKE_WORKS, [journal]: raw });
    const sha = (text: string) => createHash("sha256").update(text).digest("hex");

    test("本文が同じなら訊かずに戻す", async ({ page }) => {
      await openWithWorks(page, "#/works", withJournal(`#novelai-draft base=${sha(ORIGINAL)}\n${DRAFT}`));
      await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
      await page.locator(".ep-list .ep").first().click();
      await expect(page.locator("#msEditor")).toHaveValue(DRAFT);
      await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
      await expect(page.locator("#toast")).toHaveText("保存していない書きかけを戻しました");
    });

    test("本文が変わっていたら訊く。［書きかけを戻す］で戻す", async ({ page }) => {
      await openWithWorks(page, "#/works", withJournal(`#novelai-draft base=${sha("前の本文\n")}\n${DRAFT}`));
      await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
      await page.locator(".ep-list .ep").first().click();
      await expect(page.locator(".dialog-message")).toContainText("この話がほかのアプリや端末で変更されています");
      await expect(page.locator('.dialog [data-answer="no"]')).toHaveText("書きかけを戻す");
      await expect(page.locator('.dialog [data-answer="no"]')).toBeFocused();
      await page.locator('.dialog [data-answer="no"]').click();
      await expect(page.locator("#msEditor")).toHaveValue(DRAFT);
    });

    test("もとの本文が退避に在れば、訊かずに、書きかけとほかで変わった分の両方を残す", async ({ page }) => {
      const before = "姉から手紙が届いた。\n間の行。\n終わり。\n";
      const bak = `灯台守_確認用/本文/.novelai-recovery/${createHash("sha256").update(EPISODE).digest("hex")}-1790000000000-00000001-00000000-0000-4000-8000-000000000000.bak`;
      await openWithWorks(page, "#/works", {
        ...withJournal(`#novelai-draft base=${sha(before)}\n姉から手紙が届いた。止められる前の字。\n間の行。\n終わり。\n`),
        [EPISODE]: "姉から手紙が届いた。\n間の行。\n終わり。ほかの端末の字。\n",
        [bak]: before,
      });
      await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
      await page.locator(".ep-list .ep").first().click();
      const both = "姉から手紙が届いた。止められる前の字。\n間の行。\n終わり。ほかの端末の字。\n";
      await expect(page.locator("#msEditor")).toHaveValue(both);
      await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
      await expect(page.locator("#toast")).toHaveText("書きかけと、ほかで変更された内容を合わせました");
      await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 8000 });
      expect(await readFakeFile(page, EPISODE)).toBe(both);
    });

    test("［戻さない］なら本文のまま、控えを消す", async ({ page }) => {
      await openWithWorks(page, "#/works", withJournal(DRAFT));
      await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
      await page.locator(".ep-list .ep").first().click();
      await page.locator('.dialog [data-answer="yes"]', { hasText: "戻さない" }).click();
      await expect(page.locator("#msEditor")).toHaveValue(ORIGINAL);
      await expect(page.locator("#saveState")).toHaveText("保存済み");
      expect(await listFakeFiles(page, ".novelai-drafts/")).toEqual([]);
      expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL);
    });
  });

  test.describe("道具帯（設計書 5.6）", () => {
    const caret = (page: Page, start: number, end = start) =>
      page.locator("#msEditor").evaluate((el, [s, e]) => {
        const area = el as HTMLTextAreaElement;
        area.focus();
        area.setSelectionRange(s!, e!);
      }, [start, end]);
    const tool = (page: Page, label: string) => page.locator("#msTools").getByRole("button", { name: label, exact: true });

    test("――・「」を入れ、取り消し・やり直しで戻る。保存もされる", async ({ page }) => {
      await openEpisode(page);
      await expect(tool(page, "取り消し")).toBeDisabled();
      await caret(page, 9);
      await tool(page, "――").click();
      await expect(page.locator("#msEditor")).toHaveValue("姉から手紙が届いた――。\n// 付箋：ここは後で直す\n");
      await tool(page, "「」").click();
      await page.keyboard.type("来た");
      await expect(page.locator("#msEditor")).toHaveValue("姉から手紙が届いた――「来た」。\n// 付箋：ここは後で直す\n");
      await tool(page, "取り消し").click();
      await expect(page.locator("#msEditor")).toHaveValue("姉から手紙が届いた――「」。\n// 付箋：ここは後で直す\n");
      await tool(page, "取り消し").click();
      await expect(page.locator("#msEditor")).toHaveValue("姉から手紙が届いた――。\n// 付箋：ここは後で直す\n");
      await tool(page, "やり直し").click();
      await expect(page.locator("#msEditor")).toHaveValue("姉から手紙が届いた――「」。\n// 付箋：ここは後で直す\n");
      await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 5000 });
      expect(await readFakeFile(page, EPISODE)).toBe("姉から手紙が届いた――「」。\n// 付箋：ここは後で直す\n");
    });

    test("ルビ：カーソルの前の漢字に読みを訊いて振る。傍点：選んだ字に付ける", async ({ page }) => {
      await openEpisode(page);
      await caret(page, 5);
      await tool(page, "ルビ").click();
      await expect(page.locator(".dialog-message")).toHaveText("「手紙」の読み");
      await page.locator("#dialogInput").fill("てがみ");
      await page.locator('.dialog [data-answer="yes"]').click();
      await expect(page.locator("#msEditor")).toHaveValue("姉から｜手紙《てがみ》が届いた。\n// 付箋：ここは後で直す\n");
      await caret(page, 0, 1);
      await tool(page, "傍点").click();
      await expect(page.locator("#msEditor")).toHaveValue("《《姉》》から｜手紙《てがみ》が届いた。\n// 付箋：ここは後で直す\n");
      await caret(page, 20);
      await tool(page, "傍点").click();
      await expect(page.locator("#toast")).toHaveText("傍点を付ける字を選んでから押してください");
    });

    test("道具帯は画面からはみ出さず、横へ送れる", async ({ page }) => {
      await openEpisode(page);
      await expect(page.locator("#msTools")).toBeVisible();
      const box = await page.locator("#msTools").boundingBox();
      const viewport = page.viewportSize()!;
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  });

  test("横にはみ出さない・作品の外や隠したフォルダーは開けない", async ({ page }) => {
    await openEpisode(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    for (const bad of ["#/episode/%E7%81%AF%E5%8F%B0%E5%AE%88_%E7%A2%BA%E8%AA%8D%E7%94%A8/..%2F%E5%A3%8A.txt", "#/episode/%E7%81%AF/.aiwriter%2Fconfig.txt", "#/episode/.novelai-drafts/a.txt"]) {
      await page.goto(`/${bad}`);
      await expect(page.locator("#msEditor")).toHaveCount(0);
    }
  });
});

// 2026-12-24：打つたびに待ち直すだけで、手が止まるまで控えが1度も書かれなかった
test("変換しながら止まらず打ち続けても、途中で控えが書かれる。変換は切れず、確定した字は1度だけ入る", async ({ page, context }) => {
  await openWithWorks(page, "#/works");
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const editor = page.locator("#msEditor");
  await expect(editor).toBeVisible();
  const before = await editor.inputValue();
  await editor.focus();
  await editor.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(0, 0));
  const ended = await page.evaluateHandle(() => {
    const seen = { ends: 0 };
    document.querySelector("#msEditor")!.addEventListener("compositionend", () => seen.ends++);
    return seen;
  });
  const cdp = await context.newCDPSession(page);
  const kana = "きりのなかであかりがふたつみえた";
  for (let i = 1; i <= kana.length; i++) {
    const text = kana.slice(0, i);
    await cdp.send("Input.imeSetComposition", { text, selectionStart: i, selectionEnd: i });
    await page.waitForTimeout(180);
  }
  // 1度も手を止めていないうちに、控えが在る
  const drafts = await listFakeFiles(page, ".novelai-drafts/");
  expect(drafts).toHaveLength(1);
  expect(await readFakeFile(page, drafts[0]!)).toContain("きりのなか");
  expect(await ended.evaluate((seen) => seen.ends)).toBe(0);
  await cdp.send("Input.insertText", { text: "霧の中で灯りが二つ見えた" });
  await expect(editor).toHaveValue(`霧の中で灯りが二つ見えた${before}`);
});
