import { expect, test, type Page } from "@playwright/test";
import { openWithWorks } from "./support/fakeWorks";

/** note の記事の道具帯（D0348 の案1。記録 426章） */
async function open(page: Page, body: string) {
  await openWithWorks(page, "#/works", {
    "記事_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "灯台だより_確認用", noteArticles: true }),
    "記事_確認用/本文/2027-01-01.md": body,
    "小説_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "霧の港_確認用" }),
    "小説_確認用/本文/第1話.md": "霧が出た。\n",
  });
  await page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent("記事_確認用")}/${encodeURIComponent("本文/2027-01-01.md")}`);
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  await expect(page.locator('[data-note="heading"]')).toBeVisible();
}
const text = (page: Page) => page.locator("#msEditor").evaluate((el) => [...el.children].map((line) => line.textContent).join("\n"));
const select = (page: Page, line: number, from: number, to = from) =>
  page.locator("#msEditor").evaluate(
    (el, { line, from, to }) => {
      (el as HTMLElement).focus();
      const point = (at: number): [Node, number] => {
        const walker = document.createTreeWalker(el.children[line]!, 4);
        let node = walker.nextNode();
        while (node && at > (node as Text).length) (at -= (node as Text).length), (node = walker.nextNode());
        return node ? [node, at] : [el.children[line]!, 0];
      };
      getSelection()!.setBaseAndExtent(...point(from), ...point(to));
      return new Promise((done) => setTimeout(done, 60));
    },
    { line, from, to }
  );
const note = (page: Page, id: string) => page.locator(`[data-note="${id}"]`);
const press = async (page: Page, id: string) => {
  await note(page, id).click();
  await page.waitForTimeout(40);
};

test("［見出し］は一覧から大・小を選び、付いている物に印が出て、もう一度選ぶと外れる", async ({ page }) => {
  await open(page, "用意した物\n本文\n# 題\n");
  await select(page, 0, 2);
  await press(page, "heading");
  await expect(page.getByRole("menuitemradio")).toHaveText(["大見出し", "小見出し", "見出しを解除"]);
  await page.getByRole("menuitemradio", { name: "大見出し" }).click();
  expect(await text(page)).toBe("## 用意した物\n本文\n# 題\n");
  await expect(note(page, "heading")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".note-heading-menu")).toHaveCount(0);
  await page.keyboard.type("x");
  expect(await text(page)).toBe("## 用意xした物\n本文\n# 題\n");
  await press(page, "heading");
  await expect(page.getByRole("menuitemradio", { name: "大見出し" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "小見出し" }).click();
  expect(await text(page)).toBe("### 用意xした物\n本文\n# 題\n");
  await press(page, "heading");
  await page.getByRole("menuitemradio", { name: "小見出し" }).click();
  expect(await text(page)).toBe("用意xした物\n本文\n# 題\n");
  await select(page, 2, 3);
  await press(page, "heading");
  await page.getByRole("menuitemradio", { name: "大見出し" }).click();
  expect(await text(page)).toBe("用意xした物\n本文\n題\n");
  // 外を押すと、選ばずに閉じる
  await press(page, "heading");
  await page.locator("#msEditor").click({ position: { x: 60, y: 200 } });
  await expect(page.locator(".note-heading-menu")).toHaveCount(0);
  expect(await text(page)).toBe("用意xした物\n本文\n題\n");
});

test("ボタンを押すと焦点が外れる端末（iOS）でも、［見出し］の一覧が残って選べ、続けて打てる", async ({ page }) => {
  await open(page, "用意した物\n本文\n");
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: size.height - 260 });
  // iOS の形：押し終わりに欄の焦点が外れる（click はそのあと）
  await page.evaluate(() => document.addEventListener("pointerup", () => (document.activeElement as HTMLElement | null)?.blur(), true));
  await select(page, 0, 2);
  await press(page, "heading");
  await expect(page.locator("#msEditor")).toBeFocused();
  // キーボードの出入りで画面の大きさが変わっても閉じず、ボタンの上へ付いていく
  await page.setViewportSize(size);
  await page.waitForTimeout(200);
  const menu = (await page.locator(".note-heading-menu").boundingBox())!;
  const button = (await note(page, "heading").boundingBox())!;
  expect(Math.abs(menu.y + menu.height + 8 - button.y)).toBeLessThan(2);
  await page.getByRole("menuitemradio", { name: "小見出し" }).click();
  expect(await text(page)).toBe("### 用意した物\n本文\n");
  await expect(page.locator(".note-heading-menu")).toHaveCount(0);
  await expect(page.locator("#msEditor")).toBeFocused();
  await page.keyboard.type("x");
  expect(await text(page)).toBe("### 用意xした物\n本文\n");
});

/**
 * iOS で変換中に道具を押した形。Mac のシミュレーター（iPhone）で1度だけ、変換の字が2重になり、次に打った字が入らなくなった。
 * 知らせの順は分からないので、2つ目の字が「押しているあいだ」「一覧が出たあと」「選んだあと」に届く形を、順を入れ替えて全部見る
 */
const LATE = {
  "始まり→字": ["start", "update", "input"],
  "字→終わり": ["input", "end"],
  "終わり→字": ["end", "input"],
  "字だけ": ["input"],
} as const;
/** いまのカーソルの節に「か」をもう1度入れ、知らせを順に出す */
const lateKa = (page: Page, order: readonly string[], ka = "か") =>
  page.evaluate(
    ({ order, ka }) => {
      const el = document.querySelector("#msEditor")!;
      const walker = document.createTreeWalker(el, 4);
      let node = walker.nextNode() as Text | null;
      while (node && !node.data.includes("か")) node = walker.nextNode() as Text | null;
      for (const kind of order) {
        if (kind === "input") {
          node!.insertData(node!.data.indexOf("か") + 1, ka);
          el.dispatchEvent(new InputEvent("input", { inputType: "insertCompositionText", data: ka, bubbles: true }));
        } else el.dispatchEvent(new CompositionEvent(`composition${kind}`, { data: kind === "start" ? "" : ka, bubbles: true }));
      }
    },
    { order, ka }
  );
async function openIos(page: Page, body: string) {
  await page.addInitScript(() => localStorage.setItem("novelai.debug.iosOrientSwitch", "1"));
  await open(page, body);
  await select(page, 0, 7);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
  return cdp;
}
for (const [name, order] of Object.entries(LATE))
  for (const when of ["押しているあいだ", "一覧が出たあと", "選んだあと"] as const)
    for (const tool of ["heading", "bullet"] as const) {
      if (tool === "bullet" && when === "一覧が出たあと") continue;
      test(`iOS：変換中に［${tool === "heading" ? "見出し" : "箇条書き"}］を押して、同じ字が${when}もう1度届いても、2重にならず次の字が入る（${name}）`, async ({ page }) => {
        const cdp = await openIos(page, "冬に、**紙の灯台**を作った。\n");
        expect(await text(page)).toBe("冬に、**紙のか灯台**を作った。\n");
        await note(page, tool).scrollIntoViewIfNeeded();
        const at = (await note(page, tool).boundingBox())!;
        await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
        await page.mouse.down();
        if (when === "押しているあいだ") await lateKa(page, order);
        await page.mouse.up();
        if (when === "一覧が出たあと") await lateKa(page, order);
        await page.waitForTimeout(60);
        if (tool === "heading") await page.getByRole("menuitemradio", { name: "小見出し" }).click();
        const head = tool === "heading" ? "### " : "- ";
        if (when === "選んだあと") await lateKa(page, order);
        await page.waitForTimeout(80);
        expect(await text(page)).toBe(`${head}冬に、**紙のか灯台**を作った。\n`);
        // 本文を押し直すと、続きが1度だけ入る
        await select(page, 0, head.length + 8);
        await cdp.send("Input.imeSetComposition", { text: "ぜ", selectionStart: 1, selectionEnd: 1 });
        await cdp.send("Input.insertText", { text: "ぜ" });
        await page.waitForTimeout(80);
        expect(await text(page)).toBe(`${head}冬に、**紙のかぜ灯台**を作った。\n`);
        await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 15000 });
      });
    }

test("iOS：変換を終わらせたあとに、違う字が遅れて届いたら消さない", async ({ page }) => {
  await openIos(page, "冬に、**紙の灯台**を作った。\n");
  await press(page, "heading");
  await expect(page.locator("#msEditor")).not.toBeFocused();
  await lateKa(page, ["input"], "ぜ");
  await page.getByRole("menuitemradio", { name: "小見出し" }).click();
  expect(await text(page)).toBe("### 冬に、**紙のかぜ灯台**を作った。\n");
});

test("iOS：変換中に道具を押したあと、本当にもう一度打った同じ字は捨てない", async ({ page }) => {
  const cdp = await openIos(page, "冬に、**紙の灯台**を作った。\n");
  const typeKa = async (at: number) => {
    await select(page, 0, at);
    await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.insertText", { text: "か" });
    await page.waitForTimeout(40);
  };
  await press(page, "heading");
  await page.getByRole("menuitemradio", { name: "小見出し" }).click();
  // すぐ本文を押し直して、同じ字を続けて2回
  await typeKa(12);
  await typeKa(13);
  expect(await text(page)).toBe("### 冬に、**紙のかかか灯台**を作った。\n");
  // 一覧を出したまま間をおいて届いた同じ字も、打った字として受ける
  await select(page, 0, 12);
  await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
  await press(page, "heading");
  await page.waitForTimeout(1700);
  await lateKa(page, ["start", "update", "input", "end"]);
  await page.waitForTimeout(60);
  expect(await text(page)).toBe("### 冬に、**紙のかかかかか灯台**を作った。\n");
});

/** 端末の中のファイル（試験の置き場）を、そのまま読む */
for (const ios of [false, true])
  test(`［太字］を押しただけの中身の無い記号は、保存にも控えにも書かない${ios ? "（iOS で変換中に押したとき）" : ""}`, async ({ page }) => {
    const saved = async () => {
      // アプリが閉じられた形：画面を離れる片づけをさせずに、開き直して読む
      await page.reload();
      await expect(page.locator("#msEditor.ms-note")).toBeVisible();
      return (await text(page)).trimEnd();
    };
    if (ios) await openIos(page, "冬に、**紙の灯台**を作った。\n次の行\n");
    else await open(page, "冬に、**紙の灯台**を作った。\n次の行\n");
    if (!ios) await select(page, 1, 3);
    else {
      await select(page, 1, 3);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
    }
    await press(page, "bold");
    expect(await text(page)).toContain("****");
    await page.waitForTimeout(2600);
    await expect(page.locator("#saveState")).toHaveText("保存済み");
    expect(await saved()).not.toContain("****");
  });

test("［太字］のあとで動いて片づいた記号は、［取り消し］［やり直し］でも原稿に出てこない。打てば保存される", async ({ page }) => {
  await open(page, "冬に\n次の行\n");
  await select(page, 0, 2);
  await press(page, "bold");
  await select(page, 1, 1);
  expect(await text(page)).toBe("冬に\n次の行\n");
  for (const tool of ["undo", "undo", "redo", "redo"]) {
    const button = page.locator(`[data-tool="${tool}"]`);
    if (await button.isEnabled()) await button.click();
    await page.waitForTimeout(80);
    await select(page, 1, 2);
    expect(await text(page), tool).not.toContain("****");
  }
  // 押してすぐ戻し、やり直す：打ち始められる形に戻り、ファイルには書かない
  await select(page, 0, 2);
  await press(page, "bold");
  await page.locator('[data-tool="undo"]').click();
  expect(await text(page)).toBe("冬に\n次の行\n");
  await page.locator('[data-tool="redo"]').click();
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(2600);
  await page.reload();
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  expect(await text(page)).toBe("冬に\n次の行\n");
  await select(page, 0, 2);
  await press(page, "bold");
  await page.keyboard.type("灯");
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 15000 });
  await page.reload();
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  expect(await text(page)).toBe("冬に**灯**\n次の行\n");
});

const reopened = async (page: Page) => {
  await expect(page.locator("#saveState")).toHaveText("保存済み", { timeout: 15000 });
  await page.reload();
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  return text(page);
};
test("作者が初めから書いた **** と ~~~~ は、どこを触っても消えない", async ({ page }) => {
  const own = "彼は****と言った。\n****\n伏せた~~~~名\n~~~~\nここは**字**。\n```\n****\n~~~~\n```\n終わり\n";
  await open(page, own);
  // 記号の真ん中・端にカーソルを置いて、よそへ動く
  for (const [line, at] of [[0, 4], [0, 2], [0, 6], [1, 2], [2, 5], [3, 2], [6, 2], [7, 2]] as const) {
    await select(page, line, at);
    await select(page, 9, 1);
  }
  expect(await text(page)).toBe(own);
  // 真ん中で打って、［取り消し］［やり直し］［取り消し］
  await select(page, 0, 4);
  await page.keyboard.type("x");
  for (const tool of ["undo", "redo", "undo"]) await page.locator(`[data-tool="${tool}"]`).click();
  await select(page, 9, 1);
  expect(await text(page)).toBe(own);
  // ほかの所で［太字］を押して、打たずに動く。行の書式を付けて外す
  await select(page, 9, 3);
  await press(page, "bold");
  await select(page, 0, 4);
  expect(await text(page)).toBe(own);
  await press(page, "bullet");
  await press(page, "bullet");
  await select(page, 9, 1);
  await page.keyboard.type("z");
  expect(await reopened(page)).toBe(own.replace("終わり", "終zわり"));
});

test("作者が手で打った・貼った **** は残り、［太字］が入れた分だけが片づく", async ({ page }) => {
  await open(page, "彼は\n次\n末\n");
  await select(page, 0, 2);
  await page.keyboard.type("****");
  await select(page, 1, 1);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "****");
    document.querySelector("#msEditor")!.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true }));
  });
  expect(await text(page)).toBe("彼は****\n次****\n末\n");
  for (const tool of ["undo", "redo"]) await page.locator(`[data-tool="${tool}"]`).click();
  await select(page, 1, 3);
  await select(page, 2, 1);
  await press(page, "bold");
  await press(page, "bullet");
  expect(await text(page)).toBe("彼は****\n次****\n- 末****\n");
  // ［太字］のまま間をおいても、書くのは作者の分だけ
  expect(await reopened(page)).toBe("彼は****\n次****\n- 末\n");
});

test("作者の書いた **** の間や隣で［太字］を押しても、消えも増えもしない。ふつうの太字の付け外しは変わらない", async ({ page }) => {
  const own = "彼は****と言った。\n伏せた~~~~名\n冬**灯**夏\n";
  await open(page, own);
  for (const at of [2, 3, 4, 5, 6]) {
    await select(page, 0, at);
    await expect(note(page, "bold"), `${at}`).toHaveAttribute("aria-pressed", "false");
    await press(page, "bold");
    expect(await text(page), `太字 ${at}`).toBe(own);
  }
  await expect(page.getByText("「*」の隣には太字を付けられません").first()).toBeVisible();
  for (const at of [3, 4, 5, 6, 7]) {
    await select(page, 1, at);
    await press(page, "strike");
    expect(await text(page), `取り消し線 ${at}`).toBe(own);
  }
  // 中身の無い太字のまま取り消し線を押すと、付け替わる。動けば何も残らない
  await select(page, 2, 0);
  await press(page, "bold");
  await press(page, "strike");
  expect(await text(page)).toBe(own.replace("冬", "~~~~冬"));
  await select(page, 0, 0);
  expect(await text(page)).toBe(own);
  // 別の記号なら付く。動けば、付けた分だけが片づく
  await select(page, 0, 4);
  await press(page, "strike");
  expect(await text(page)).toBe(own.replace("****", "**~~~~**"));
  await select(page, 2, 0);
  expect(await text(page)).toBe(own);
  // 太字の終わりで押すと抜ける。離れた所では、押すと入り、もう一度押すと外れる
  await select(page, 2, 4);
  await press(page, "bold");
  await page.keyboard.type("x");
  expect(await text(page)).toBe(own.replace("夏", "x夏"));
  await select(page, 2, 8);
  await press(page, "bold");
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "true");
  await press(page, "bold");
  expect(await text(page)).toBe(own.replace("夏", "x夏"));
});

test("焦点が外れる端末（iOS）で、灰色の［取り消し］やボタンの隙間を押しても、キーボードを閉じない", async ({ page }) => {
  await open(page, "冬に\n");
  await page.evaluate(() => document.addEventListener("pointerup", () => (document.activeElement as HTMLElement | null)?.blur(), true));
  await select(page, 0, 1);
  await expect(page.locator('[data-tool="undo"]')).toBeDisabled();
  const box = (await page.locator('[data-tool="undo"]').boundingBox())!;
  for (const x of [box.x + box.width / 2, box.x + box.width + 2]) {
    await page.mouse.click(x, box.y + box.height / 2);
    await expect(page.locator("#msEditor")).toBeFocused();
  }
  await page.keyboard.type("x");
  expect(await text(page)).toBe("冬xに\n");
});

/** 行をまたいで選ぶ（2度押しは、行の終わりの改行まで選ぶ） */
const selectAcross = (page: Page, from: [number, number], to: [number, number]) =>
  page.locator("#msEditor").evaluate(
    (el, { from, to }) => {
      (el as HTMLElement).focus();
      const point = ([line, at]: [number, number]): [Node, number] => {
        if (at === 0) return [el.children[line]!, 0];
        const walker = document.createTreeWalker(el.children[line]!, 4);
        let node = walker.nextNode();
        while (node && at > (node as Text).length) (at -= (node as Text).length), (node = walker.nextNode());
        return [node!, at];
      };
      getSelection()!.setBaseAndExtent(...point(from), ...point(to));
      return new Promise((done) => setTimeout(done, 200));
    },
    { from, to }
  );

test("行の終わりの改行まで選んで［太字］［取り消し線］［リンク］［引用］：次の行は変わらず、［取り消し］1回で戻る", async ({ page }) => {
  const body = "## 用意\n- 厚紙\n\n冬に、紙を\n";
  await open(page, body);
  const undo = page.locator('[data-tool="undo"]');
  for (const [id, want] of [["bold", "## **用意**\n- 厚紙\n\n冬に、紙を\n"], ["strike", "## ~~用意~~\n- 厚紙\n\n冬に、紙を\n"], ["link", "## [用意](https://)\n- 厚紙\n\n冬に、紙を\n"]] as const) {
    await selectAcross(page, [0, 3], [1, 0]);
    await press(page, id);
    expect(await text(page), id).toBe(want);
    await expect(page.locator("#msEditor > div").nth(1)).toHaveClass(/nl-bullet/);
    await undo.click();
    expect(await text(page), `${id} を戻す`).toBe(body);
    await expect(undo).toBeDisabled();
  }
  // もう一度押すと外れる
  await selectAcross(page, [0, 3], [1, 0]);
  await press(page, "bold");
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "true");
  await press(page, "bold");
  expect(await text(page)).toBe(body);
  // 何行かをまたいだら、行ごとに付く。1回で戻る
  await selectAcross(page, [0, 3], [3, 2]);
  await press(page, "bold");
  expect(await text(page)).toBe("## **用意**\n- **厚紙**\n\n**冬に**、紙を\n");
  await undo.click();
  expect(await text(page)).toBe(body);
  // 行の書式は、選んだ行だけ
  await selectAcross(page, [0, 3], [1, 2]);
  await press(page, "numbered");
  expect(await text(page)).toContain("\n- 厚紙\n");
  await undo.click();
  // リンクは1行の中だけ
  await selectAcross(page, [0, 3], [1, 4]);
  await press(page, "link");
  expect(await text(page)).toBe(body);
  await expect(page.getByText("リンクは、1行の中の文字を選んでください").first()).toBeVisible();
  // 改行だけ・次の行の隠した記号だけを選んだら、変えずに知らせる（2度押しの場所で起きる）
  for (const to of [[1, 0], [1, 2]] as const) {
    for (const [id, say] of [["bold", "太字を付けられる文字が選ばれていません"], ["strike", "取り消し線を付けられる文字が選ばれていません"], ["link", "リンクにできる文字が選ばれていません"]] as const) {
      await selectAcross(page, [0, 5], [...to]);
      await press(page, id);
      await expect(page.getByText(say).first()).toBeVisible();
      expect(await text(page), id).toBe(body);
    }
  }
});

test("［見出し］をもう一度押すと一覧が閉じる。横向きで低い画面では、上のバーに重ならない", async ({ page }) => {
  await open(page, "用意した物\n");
  await select(page, 0, 2);
  await press(page, "heading");
  await press(page, "heading");
  await expect(page.locator(".note-heading-menu")).toHaveCount(0);
  await expect(page.locator("#msEditor")).toBeFocused();
  await page.setViewportSize({ width: 844, height: 220 });
  await page.waitForTimeout(200);
  await note(page, "heading").scrollIntoViewIfNeeded();
  await press(page, "heading");
  const menu = (await page.locator(".note-heading-menu").boundingBox())!;
  const bar = (await page.locator(".appbar").first().boundingBox())!;
  expect(menu.y).toBeGreaterThanOrEqual(bar.y + bar.height);
});

test("選んで［太字］［取り消し線］、行に［箇条書き］［番号つき］［引用］。もう一度押すと外れ、［取り消し］で戻る", async ({ page }) => {
  await open(page, "紙の灯台を作る\n");
  await select(page, 0, 0, 4);
  await press(page, "bold");
  expect(await text(page)).toBe("**紙の灯台**を作る\n");
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "true");
  await press(page, "bold");
  expect(await text(page)).toBe("紙の灯台を作る\n");
  await press(page, "strike");
  expect(await text(page)).toBe("~~紙の灯台~~を作る\n");
  await page.locator('[data-tool="undo"]').click();
  expect(await text(page)).toBe("紙の灯台を作る\n");
  for (const [id, head] of [["bullet", "- "], ["numbered", "1. "], ["quote", "> "]] as const) {
    await select(page, 0, 1);
    await press(page, id);
    expect(await text(page)).toBe(`${head}紙の灯台を作る\n`);
    await expect(note(page, id)).toHaveAttribute("aria-pressed", "true");
    await press(page, id);
    expect(await text(page)).toBe("紙の灯台を作る\n");
    await expect(note(page, id)).toHaveAttribute("aria-pressed", "false");
  }
});

test("何も選ばずに［太字］：記号を見せずに太字を打ち始め、もう一度押すと抜ける。打たずに動いたら記号を残さない", async ({ page }) => {
  await open(page, "冬に\n次の行\n");
  const width = () => page.locator("#msEditor .nmk").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
  await select(page, 0, 2);
  await press(page, "bold");
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "true");
  expect(await width()).toEqual([0]);
  await page.keyboard.type("ab");
  expect(await text(page)).toBe("冬に**ab**\n次の行\n");
  await press(page, "bold");
  await expect(note(page, "bold")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.type("cd");
  expect(await text(page)).toBe("冬に**ab**cd\n次の行\n");
  // 変換で打ち始めても同じ
  await press(page, "bold");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "かみ", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.insertText", { text: "紙" });
  await page.waitForTimeout(80);
  expect(await text(page)).toBe("冬に**ab**cd**紙**\n次の行\n");
  await press(page, "bold");
  await cdp.send("Input.imeSetComposition", { text: "かみ", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.insertText", { text: "神" });
  await page.waitForTimeout(80);
  expect(await text(page)).toBe("冬に**ab**cd**紙**神\n次の行\n");
  // 打たずに動く・⌫・もう一度押す・改行
  await select(page, 1, 3);
  await press(page, "bold");
  expect(await text(page)).toContain("次の行****");
  await select(page, 0, 1);
  expect(await text(page)).toBe("冬に**ab**cd**紙**神\n次の行\n");
  for (const way of ["Backspace", "again", "Enter"]) {
    await select(page, 1, 3);
    await press(page, "strike");
    if (way === "again") await press(page, "strike");
    else await page.keyboard.press(way);
    expect(await text(page), way).toBe(`冬に**ab**cd**紙**神\n次の行\n${way === "Enter" ? "\n" : ""}`);
  }
});

test("［太字］を押しただけで話を離れても、ファイルに記号を残さない", async ({ page }) => {
  await open(page, "冬に\n");
  await select(page, 0, 2);
  await press(page, "bold");
  expect(await text(page)).toBe("冬に****\n");
  await page.locator(".appbar-back").first().click();
  await expect(page.locator("#msEditor")).toHaveCount(0);
  await page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent("記事_確認用")}/${encodeURIComponent("本文/2027-01-01.md")}`);
  await expect(page.locator("#msEditor.ms-note")).toBeVisible();
  expect(await text(page)).toBe("冬に\n");
});

test("［区切り線］［目次］［リンク］［コード］が入る。画像の行には太字を付けず、知らせる", async ({ page }) => {
  await open(page, "文\n![図](a.png)\n");
  await select(page, 1, 3);
  await press(page, "bold");
  expect(await text(page)).toBe("文\n![図](a.png)\n");
  await expect(page.getByText("画像の行には書式を付けられません").first()).toBeVisible();
  await select(page, 0, 0, 1);
  await press(page, "link");
  expect(await text(page)).toBe("[文](https://)\n![図](a.png)\n");
  await page.locator('[data-tool="undo"]').click();
  for (const [id, want] of [["rule", "---"], ["toc", "[目次]"], ["code", "```"]] as const) {
    await select(page, 0, 1);
    await press(page, id);
    expect(await text(page)).toContain(want);
    await page.locator('[data-tool="undo"]').click();
    expect(await text(page)).toBe("文\n![図](a.png)\n");
  }
});

test("小説の道具帯は変わらない", async ({ page }) => {
  await open(page, "文\n");
  const names = () => page.locator("#msTools button:visible").evaluateAll((all) => all.map((el) => el.getAttribute("aria-label") ?? el.textContent));
  expect((await names()).slice(0, 7)).toEqual(["取り消し", "やり直し", "見出し", "太字", "箇条書き", "引用", "番号つき"]);
  await page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent("小説_確認用")}/${encodeURIComponent("本文/第1話.md")}`);
  await expect(page.locator("#msEditor")).toHaveClass(/vertical/);
  expect((await names()).slice(0, 4)).toEqual(["取り消し", "やり直し", "ルビ", "傍点"]);
});
