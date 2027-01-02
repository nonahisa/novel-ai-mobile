import { expect, test, type Page } from "@playwright/test";
import { FAKE_WORKS, openWithWorks, readFakeFile } from "./support/fakeWorks";

/**
 * **原稿エディターの見たまま**（見たままの段2の後半。引継ぎ書 212章。2026-11-29 作者「見たましかじっそうするつもりがありません」）。
 * まだ隠しの仕切り（`novelai.debug.seeing`）の奥だけ。作品は作り物（`_確認用`）だけ。
 * 話は .txt なので、記法は投稿サイトの書き方（｜漢字《かんじ》・《《語》》）
 */
const EPISODE = "灯台守_確認用/本文/第1話 手紙.txt";
const ORIGINAL = "｜姉《あね》から《《手紙》》が届いた。\n// 付箋：ここは後で直す\n";
const WORKS = { ...FAKE_WORKS, [EPISODE]: ORIGINAL };

async function openSeeing(page: Page, on = true): Promise<void> {
  if (on) await page.addInitScript(() => window.localStorage.setItem("novelai.debug.seeing", "on"));
  await openWithWorks(page, "#/works", WORKS);
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
}

/** 見たままの欄で、本文の offset 字目（記法の字の位置）に打つ準備：欄の末へカーソル */
async function caretToEnd(page: Page): Promise<void> {
  const pane = page.locator("#msSeeing");
  await pane.click();
  await page.keyboard.press("Control+End");
}

const tool = (page: Page, label: string) => page.locator("#msTools").getByRole("button", { name: label, exact: true });

test.describe("原稿エディターの見たまま（隠しの仕切り）", () => {
  test("仕切りが無ければ、いままでの欄（textarea）のまま", async ({ page }) => {
    await openSeeing(page, false);
    await expect(page.locator("#msEditor")).toBeVisible();
    await expect(page.locator("#msSeeing")).toHaveCount(0);
  });

  test(".txt のルビ・傍点が見たままで出る。開いただけでは書かない", async ({ page }) => {
    await openSeeing(page);
    const pane = page.locator("#msSeeing");
    await expect(pane.locator(".chunk-ruby ruby")).toHaveCount(1);
    await expect(pane.locator(".chunk-ruby rt")).toHaveText("あね");
    await expect(pane.locator(".chunk-em")).toHaveCount(1);
    await expect(page.locator("#saveState")).toHaveText("保存済み");
    expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL);
    // 改行は改行のまま見せる（2026-11-30 AQUOS：pre-wrap が無く、改行が空白に見えて次の行が同じ行に続いた）
    await expect(pane).toHaveCSS("white-space", "pre-wrap");
  });

  test("末に打つと保存され、ルビ・傍点の記法は1字も変わらない。［取り消し］で戻る", async ({ page }) => {
    await openSeeing(page);
    await caretToEnd(page);
    await page.keyboard.type("あ");
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
    // 末が改行のファイルは、保存のときに末の改行を保つ（いままでの欄と同じ。`writeTextFilePreservingFormat`）
    expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL + "あ" + String.fromCharCode(10));
    await tool(page, "取り消し").click();
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
    expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL);
    await expect(page.locator("#msSeeing .chunk-ruby")).toHaveCount(1);
  });

  test("［ルビ］で .txt には ｜漢字《かんじ》 と書き、見たままで出る", async ({ page }) => {
    await openSeeing(page);
    // 「届」の直後にカーソル（記法の字の位置で ｜姉《あね》から《《手紙》》が届 の末）
    const at = "｜姉《あね》から《《手紙》》が届".length;
    await page.locator("#msSeeing").click();
    await page.locator("#msSeeing").evaluate((el, offset) => {
      // 記法の位置 offset の DOM の点を探して置く（e2e だけ。字の節を頭から数える）
      let left = offset;
      for (const node of Array.from(el.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = (node.nodeValue ?? "").split("​").join("");
          if (left <= text.length) {
            const range = document.createRange();
            range.setStart(node, left);
            range.collapse(true);
            const sel = window.getSelection()!;
            sel.removeAllRanges();
            sel.addRange(range);
            return;
          }
          left -= text.length;
        } else if (node instanceof HTMLElement && node.dataset.src !== undefined) {
          left -= node.dataset.src.length;
        }
      }
    }, at);
    await tool(page, "ルビ").click();
    await expect(page.locator(".dialog-message")).toHaveText("「届」の読み");
    await page.locator("#dialogInput").fill("とど");
    await page.locator('.dialog [data-answer="yes"]').click();
    await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 10_000 });
    expect(await readFakeFile(page, EPISODE)).toBe("｜姉《あね》から《《手紙》》が｜届《とど》いた。\n// 付箋：ここは後で直す\n");
    await expect(page.locator("#msSeeing .chunk-ruby")).toHaveCount(2);
  });
});

// 見たままの段3（引継ぎ書 213章）：作者の手で試せるよう、動作確認ページ（「すべての機能」のいちばん下の「試し」）で入れる・切る
test("動作確認ページの［入れる］で、原稿エディターが見たままで開く。［切る］でいままでの欄に戻る", async ({ page }) => {
  await openWithWorks(page, "#/check", WORKS);
  await expect(page.locator("#seeingResult")).toHaveText("切ってあります（いままでの欄で開きます）");
  await page.locator("#seeingToggle").click();
  await expect(page.locator("#seeingToggle")).toHaveText("切る");
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msSeeing .chunk-ruby")).toHaveCount(1);
  await page.evaluate(() => (location.hash = "#/check"));
  await page.locator("#seeingToggle").click();
  await expect(page.locator("#seeingResult")).toHaveText("切ってあります（いままでの欄で開きます）");
  await page.evaluate(() => (location.hash = "#/works"));
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#msEditor")).toBeVisible();
});

// 見たままの段4（引継ぎ書 214章）：iPad と同じく、カーソルの印をこちらで描く（試しは novelai.debug.ownCaret）
test("iPad の形（自前のカーソル）でも、原稿エディターの見たままにカーソルの印を描く", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("novelai.debug.ownCaret", "on"));
  await openSeeing(page);
  await caretToEnd(page);
  await expect(page.locator(".own-caret")).toHaveCount(1);
  await expect(page.locator("#msSeeing")).toHaveClass(/own-caret-shown/);
});

// 見たままの段4（引継ぎ書 214章）：読み上げで読んでいる文を塗る（CSS の範囲の色。選びとカーソルは変えない）
test("見たままでも、読み上げで読んでいる文を塗る。ルビの塊をまたぐ文も塗る", async ({ page }) => {
  await page.addInitScript(() => {
    let current: { onend: (() => void) | null } | undefined;
    const fake = {
      getVoices: () => [{ lang: "ja-JP", name: "偽の声" }],
      addEventListener: () => undefined,
      speak(utterance: { onend: (() => void) | null }) {
        current = utterance;
      },
      cancel() {
        current = undefined;
      },
    };
    Object.defineProperty(window, "speechSynthesis", { value: fake, configurable: true });
    (window as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = class {
      text: string;
      lang = "";
      rate = 1;
      voice: unknown;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    };
    (window as unknown as { __aloud: unknown }).__aloud = { finish: () => current?.onend?.() };
  });
  await openSeeing(page);
  await page.locator("#msSeeing").click();
  await page.keyboard.press("Control+Home");
  await page.locator("#episodeMore").click();
  await page.locator(".dialog-choices button", { hasText: "読み上げ" }).click();
  await expect(page.locator("#aloudBar")).toBeVisible();
  // 1文目「｜姉《あね》から《《手紙》》が届いた。」の塗り：範囲の字は、見たままの欄に出ている字（ルビの読みも含む）
  const painted = () =>
    page.evaluate(() => {
      const h = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get("novelai-aloud");
      return h ? [...h].map((r) => r.toString()).join("") : null;
    });
  await expect.poll(painted).toContain("から");
  await expect.poll(painted).toContain("届いた。");
  await page.locator("#aloudStop").click();
  await expect.poll(painted).toBeNull();
  expect(await readFakeFile(page, EPISODE)).toBe(ORIGINAL);
});

// 見たままの段4（引継ぎ書 214章）：作品の設定資料の名前に色（CSS の範囲の色）。名前の所にカーソルを置くと札が出る
test("見たままでも、設定資料の人物の名前に色が付き、名前の所を押すと札が出る", async ({ page }) => {
  const sister = JSON.stringify({
    schemaVersion: "0.1", aliases: [], distinctFrom: [], reading: null, romaji: null, icon: null, iconSource: "none",
    id: "char_001", name: "姉", summary: "灯台に住む姉", isMob: false, autoGenerated: true, appearedChapters: [],
  });
  await page.addInitScript(() => window.localStorage.setItem("novelai.debug.seeing", "on"));
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, [EPISODE]: "姉から｜手紙《てがみ》が届いた。\n", "灯台守_確認用/設定/characters/char_001.json": sister });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  const colored = () =>
    page.evaluate(() => {
      const h = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get("term-character");
      return h ? [...h].map((r) => r.toString()) : [];
    });
  await expect.poll(colored).toEqual(["姉"]);
  // 「姉」の直後にカーソルを置いて押した形
  await page.locator("#msSeeing").evaluate((el) => {
    const node = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? "").includes("姉"))!;
    const range = document.createRange();
    range.setStart(node, (node.nodeValue ?? "").indexOf("姉") + 1);
    range.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await expect(page.locator("#termTag")).toHaveText("姉（人物） ›");
});

/** 見たままの欄で、記法の字の位置 offset にカーソルを置く（e2e だけ。字の節を頭から数える。塊は記法の字の数） */
async function placeAt(page: Page, offset: number): Promise<void> {
  await page.locator("#msSeeing").click();
  await page.locator("#msSeeing").evaluate((el, at) => {
    let left = at;
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        const raw = node.nodeValue ?? "";
        const visible = raw.split("​").join("");
        if (left <= visible.length) {
          let index = 0;
          let count = 0;
          while (count < left) {
            if (raw[index] !== "​") count += 1;
            index += 1;
          }
          const range = document.createRange();
          range.setStart(node, index);
          range.collapse(true);
          window.getSelection()!.removeAllRanges();
          window.getSelection()!.addRange(range);
          return;
        }
        left -= visible.length;
      } else if (node instanceof HTMLElement && node.dataset.src !== undefined) {
        left -= node.dataset.src.length;
      }
    }
  }, offset);
}

/** 見たままの欄の本文（記法の字のまま。支えの字は除く） */
const seeingText = (page: Page) =>
  page.locator("#msSeeing").evaluate((el) => {
    let out = "";
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) out += (node.nodeValue ?? "").split("​").join("");
      else if (node instanceof HTMLElement && node.dataset.src !== undefined) out += node.dataset.src;
    }
    return out;
  });

// 見たままの段4の2本目（引継ぎ書 215章）：外で変わったときの合わせと、書きかけの控えは画面の側の作り。見たままでも働くか
test("見たままでも、外の変更と書きかけが重ならなければ、黙って両方を合わせて保存する", async ({ page }) => {
  await openSeeing(page);
  await expect(page.locator("#msSeeing .chunk-ruby")).toHaveCount(1);
  // あちら：3行目を足す。こちら：1行目の「届いた」の前に「やっと」を打つ（間に変わっていない2行目がある）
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
    { path: EPISODE, text: ORIGINAL + "妹からも届いた。\n" }
  );
  await placeAt(page, "｜姉《あね》から《《手紙》》が".length);
  await page.keyboard.type("やっと");
  await expect(page.locator("#toast")).toHaveText("外の変更と合わせて保存しました", { timeout: 10_000 });
  const merged = "｜姉《あね》から《《手紙》》がやっと届いた。\n// 付箋：ここは後で直す\n妹からも届いた。\n";
  expect(await readFakeFile(page, EPISODE)).toBe(merged);
  await expect.poll(() => seeingText(page)).toBe(merged);
  await expect(page.locator("#msSeeing .chunk-ruby")).toHaveCount(1);
});

test("見たままでも、止められる前の書きかけを戻す（本文が同じなら訊かずに）", async ({ page }) => {
  const { createHash } = await import("node:crypto");
  const journal = `.novelai-drafts/${createHash("sha256").update(EPISODE).digest("hex")}.txt`;
  const draft = "｜姉《あね》から《《手紙》》が届いた。止められる前の字。\n";
  await page.addInitScript(() => window.localStorage.setItem("novelai.debug.seeing", "on"));
  await openWithWorks(page, "#/works", { ...WORKS, [journal]: `#novelai-draft base=${createHash("sha256").update(ORIGINAL).digest("hex")}\n${draft}` });
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await expect(page.locator("#toast")).toHaveText("保存していない書きかけを戻しました");
  await expect.poll(() => seeingText(page)).toBe(draft);
  await expect(page.locator("#msSeeing .chunk-em")).toHaveCount(1);
});
