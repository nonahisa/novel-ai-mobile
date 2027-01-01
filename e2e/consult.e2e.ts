import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openWithWorks, readFakeFile, listFakeFiles } from "./support/fakeWorks";

/**
 * **AIに相談**（2026-12-23 作者の答え。`docs/AIに相談の案.md`）：入口は字を選んだときの帯と［…］の両方・送るのは本文と関わる資料
 * （印で外せる）・料金の確認は始めるときに1回（AI を替えたらもう一度）・電話と iPad の縦は全画面、iPad の横は本文の右。
 * Anthropic は偽物（どこにも送らない）。鍵は作り物。作品は作り物（`_確認用`）だけ
 *
 * 写真は `CONSULT_SHOTS=1` のときだけ `docs/画面の写真/相談/` に撮る（リポジトリには入れない）
 */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第4話 霧の夜.txt`;
const BODY = "　霧の中で、灯りが二つ見えた。\n　ミナトは霧笛の綱に手をかけたまま、動かなかった。\n// 付箋：ここは後で直す\n　舟の灯りが、ひとつ揺れて、消えた。\n";
const PICK = "ミナトは霧笛の綱に手をかけたまま、動かなかった。";
const WORKS: Record<string, string> = {
  [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
  [PATH]: BODY,
  [`${ROOT}/本文/第5話 朝.txt`]: "　朝になった。\n",
  [`${ROOT}/設定/plot.md`]: "# 灯台守\n\n## あらすじ\n\n姉が灯台を継ぎ、霧の夜に弟の船を助ける。\n",
  [`${ROOT}/設定/characters/char_001.json`]: JSON.stringify({ schemaVersion: "0.1", id: "char_001", name: "ミナト", aliases: [], summary: "灯台守の弟", updatedAt: "" }),
};
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
type Answer = { text?: string; stop?: string; wait?: Promise<void> };

/** 鍵と既定の AI を入れる。返す `bodies` は、AI へ送った中身（送った回数を見る） */
async function setUp(page: Page, answers: Answer[] = [], works = WORKS): Promise<{ bodies: { model: string; system: string; user: string }[] }> {
  const bodies: { model: string; system: string; user: string }[] = [];
  await page.route("https://api.anthropic.com/v1/models**", (route) =>
    route.fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "claude-a" }, { id: "claude-b" }] }) })
  );
  await page.route("https://api.anthropic.com/v1/messages", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers: CORS });
    const body = route.request().postDataJSON() as { model: string; system: string; messages: { content: string }[] };
    const answer = answers[bodies.length] ?? {};
    bodies.push({ model: body.model, system: body.system, user: body.messages[0]!.content });
    await answer.wait;
    return route
      .fulfill({ headers: CORS, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: answer.text ?? `答え${bodies.length}` }], stop_reason: answer.stop ?? "end_turn" }) })
      .catch(() => undefined);
  });
  await openWithWorks(page, "#/ai", works);
  await page.locator('[data-ai-set="claude"]').click();
  await page.locator("#dialogInput").fill("sk-ant-tukurimono-consult");
  await page.locator('[data-answer="yes"]').click();
  await page.locator("[data-ai-default]").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-a"]').click();
  await expect(page.locator("#aiDefault")).toContainText("claude-a");
  return { bodies };
}

async function openEpisode(page: Page, path = PATH): Promise<void> {
  await page.evaluate(([root, relative]) => (location.hash = `#/episode/${encodeURIComponent(root!)}/${encodeURIComponent(relative!)}`), [ROOT, path.slice(ROOT.length + 1)]);
  await expect(page.locator("#msEditor")).toBeVisible();
}

const select = (page: Page, text: string) =>
  page.locator("#msEditor").evaluate((el, wanted) => {
    const area = el as HTMLTextAreaElement;
    const at = area.value.indexOf(wanted);
    area.focus();
    area.setSelectionRange(at, at + wanted.length);
  }, text);

async function openFromMore(page: Page): Promise<void> {
  await page.locator("#episodeMore").click();
  await page.locator('.dialog-choices [data-choice="consult"]').click();
  await expect(page.locator("#consult")).toBeVisible();
  await expect(page.locator("#consultParts")).toBeVisible();
}

const input = (page: Page) => page.locator("#consultInput");
const send = (page: Page) => page.locator("#consultSend");
const replies = (page: Page) => page.locator(".consult-reply:not(.consult-wait)");
const paid = (page: Page) => page.locator(".paid-confirm");
const isWide = (page: Page) => page.viewportSize()!.width >= 840;

async function ask(page: Page, question: string, confirm = false): Promise<void> {
  await input(page).fill(question);
  await send(page).click();
  if (confirm) await paid(page).locator('[data-answer="yes"]').click();
}

async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.CONSULT_SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  const dir = `docs/画面の写真/相談/${test.info().project.name}`;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png` });
}

test("［…］から：選んだ所だけを送り、料金の確認は始めに1回だけ。押すまで・やめたときは1回も送らない", async ({ page }) => {
  const { bodies } = await setUp(page, [{ text: "迷っていることは伝わると思います。" }, { text: "引きとして働くと思います。" }]);
  await openEpisode(page);
  await select(page, PICK);
  await openFromMore(page);
  await expect(page.locator("#consultAi")).toHaveText("Claude（有料）");
  await expect(page.locator("#consultParts")).toContainText(/送信する内容約[\d,]+字/);
  await expect(send(page)).toBeDisabled();

  await ask(page, "動かない理由、伝わりますか？");
  await expect(paid(page)).toContainText("AIへの相談を実行しますか");
  await expect(paid(page)).toContainText("本文・資料・これまでの会話");
  await shot(page, "1_料金の確認");
  await paid(page).locator('[data-answer="no"]').click();
  expect(bodies).toHaveLength(0);
  await expect(input(page)).toHaveValue("動かない理由、伝わりますか？");

  await send(page).click();
  await paid(page).locator('[data-answer="yes"]').click();
  await expect(replies(page)).toHaveText(["迷っていることは伝わると思います。"]);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]!.user).toContain(`【画面の内容】\n（作者が選んだ範囲です。ここについての相談だと考えてください。）\n${PICK}`);
  expect(bodies[0]!.user).not.toContain("舟の灯りが");
  expect(bodies[0]!.user).toContain("霧の夜に弟の船を助ける");
  expect(bodies[0]!.user).toContain("灯台守の弟");
  await expect(input(page)).toHaveValue("");

  // 2回目は確認なし。前のやり取りも送る
  await ask(page, "わざとぼかしています");
  await expect(replies(page)).toHaveCount(2);
  await expect(paid(page)).toHaveCount(0);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]!.user).toContain("迷っていることは伝わると思います。");
  // 選んだ所の引用は、替わらなければ1度だけ
  await expect(page.locator(".consult-ask blockquote")).toHaveCount(1);
  await shot(page, "2_やり取り");
  // 本文は1字も替わらない。控えは作品のフォルダーの外
  expect(await readFakeFile(page, PATH)).toBe(BODY);
  expect(await listFakeFiles(page, ".novelai-consult/")).toHaveLength(1);
});

test("選んでいなければ話の本文を送る。メモの行は送らない。保存前に打った字は送る", async ({ page }) => {
  const { bodies } = await setUp(page);
  await openEpisode(page);
  await page.locator("#msEditor").fill(`${BODY}　打ったばかりの一文。\n`);
  await openFromMore(page);
  await ask(page, "どう読めますか？", true);
  await expect(replies(page)).toHaveCount(1);
  expect(bodies[0]!.user).toContain("舟の灯りが");
  expect(bodies[0]!.user).toContain("打ったばかりの一文");
  expect(bodies[0]!.user).not.toContain("ここは後で直す");
});

test("AI を替えたら、送る前にもう一度料金を確かめる。その AI へ送る", async ({ page }) => {
  const { bodies } = await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  await ask(page, "一", true);
  await expect(replies(page)).toHaveCount(1);
  await page.locator("#consultAi").click();
  await page.locator('[data-choice="claude"]').click();
  await page.locator('[data-choice="claude-b"]').click();
  await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
  await ask(page, "二");
  await expect(paid(page)).toBeVisible();
  expect(bodies).toHaveLength(1);
  await paid(page).locator('[data-answer="yes"]').click();
  await expect(replies(page)).toHaveCount(2);
  expect(bodies.map((body) => body.model)).toEqual(["claude-a", "claude-b"]);
});

test("［送る物］：中身と字数が見え、印を外した物は送らない。字数も減る", async ({ page }) => {
  const { bodies } = await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  await input(page).fill("プロットと合っていますか？");
  const total = page.locator(".consult-total span").last();
  await page.locator("#consultParts").click();
  await expect(page.locator(".consult-part-name")).toHaveText(["この話の本文", "プロット", "登場人物の名前", "設定資料ミナト", "質問", "AI への頼み方"]);
  await shot(page, "3_送る物");
  // あらすじの台帳が無いのは「読めなかった」ではない
  await expect(page.locator(".consult-sheet")).not.toContainText("読み込めなかった");
  await page.locator('[data-consult-part="plot"]').click();
  await expect(page.locator('[data-consult-part="plot"]')).not.toBeChecked();
  await page.locator('[data-consult-part="settings"]').click();
  await expect(page.locator(".consult-part.out")).toHaveCount(2);
  const less = await total.textContent();
  await page.evaluate(() => document.dispatchEvent(new Event("backbutton")));
  await expect(page.locator(".consult-sheet")).toHaveCount(0);
  await expect(page.locator("#consultParts")).toContainText(less!);
  await send(page).click();
  await paid(page).locator('[data-answer="yes"]').click();
  await expect(replies(page)).toHaveCount(1);
  expect(bodies[0]!.user).not.toContain("【プロット】");
  expect(bodies[0]!.user).not.toContain("灯台守の弟");
  expect(bodies[0]!.user).toContain("【登場人物の名前】");
});

test("途中で切れた答えは見せず、訳を出して問いを欄に残す。控えにも残さない", async ({ page }) => {
  const { bodies } = await setUp(page, [{ text: "途中までの", stop: "max_tokens" }]);
  await openEpisode(page);
  await openFromMore(page);
  await ask(page, "伝わりますか？", true);
  await expect(page.locator("#consultNote")).toHaveText("AI の回答が途中で終了しました");
  await expect(page.locator("#consultList")).not.toContainText("途中までの");
  await expect(input(page)).toHaveValue("伝わりますか？");
  expect(await listFakeFiles(page, ".novelai-consult/")).toEqual([]);
  await shot(page, "4_失敗");
  await send(page).click();
  await expect(replies(page)).toHaveCount(1);
  await expect(page.locator("#consultNote")).toBeHidden();
  expect(bodies).toHaveLength(2);
});

test("待つあいだに話を離れても答えは届き、別の話で開くと続きが見える", async ({ page }) => {
  let release!: () => void;
  const { bodies } = await setUp(page, [{ text: "遅れて届いた答え", wait: new Promise((resolve) => (release = resolve)) }]);
  await openEpisode(page);
  await openFromMore(page);
  await ask(page, "霧の夜について", true);
  await expect(page.locator(".consult-wait")).toBeVisible();
  await expect(send(page)).toHaveText("中止");
  await openEpisode(page, `${ROOT}/本文/第5話 朝.txt`);
  await openFromMore(page);
  await expect(page.locator(".consult-wait")).toBeVisible();
  release();
  await expect(replies(page)).toHaveText(["遅れて届いた答え"]);
  await expect(page.locator(".consult-place")).toHaveText(["第4話 霧の夜", "第5話 朝"]);
  expect(bodies).toHaveLength(1);
});

test("［中止］：答えを捨てて、問いを欄に戻す", async ({ page }) => {
  await setUp(page, [{ wait: new Promise(() => undefined) }]);
  await openEpisode(page);
  await openFromMore(page);
  await ask(page, "やめる問い", true);
  await expect(page.locator(".consult-wait")).toBeVisible();
  await send(page).click();
  await expect(input(page)).toHaveValue("やめる問い");
  await expect(page.locator(".consult-reply")).toHaveCount(0);
  await expect(send(page)).toHaveText("送信");
});

test("閉じても打ちかけの問いとやり取りが残る。［やり取りの消去］で消え、次は料金をもう一度確かめる", async ({ page }) => {
  await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  await ask(page, "一", true);
  await expect(replies(page)).toHaveCount(1);
  await input(page).fill("打ちかけ");
  // 端末の［戻る］：相談だけを閉じ、話は離れない
  await page.evaluate(() => document.dispatchEvent(new Event("backbutton")));
  await expect(page.locator("#consult")).toBeHidden();
  await expect(page).toHaveURL(/#\/episode\//);
  await openFromMore(page);
  await expect(input(page)).toHaveValue("打ちかけ");
  await expect(replies(page)).toHaveCount(1);
  await page.locator("#consultMore").click();
  await page.locator('[data-choice="clear"]').click();
  await page.locator('.dialog [data-answer="yes"]').click();
  await expect(replies(page)).toHaveCount(0);
  expect(await listFakeFiles(page, ".novelai-consult/")).toEqual([]);
  await send(page).click();
  await expect(paid(page)).toBeVisible();
});

test("形：電話と iPad の縦は全画面、iPad の横は本文の右に並ぶ。回しても、打ちかけの問いは残る", async ({ page }) => {
  await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  await input(page).fill("回す前の問い");
  const size = page.viewportSize()!;
  const check = async () => {
    const box = (await page.locator("#consult").boundingBox())!;
    const now = page.viewportSize()!;
    if (now.width < 840) {
      expect(box).toEqual({ x: 0, y: 0, width: now.width, height: now.height });
      return;
    }
    const editor = (await page.locator("#msEditor").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(editor.x + editor.width);
    expect(box.x + box.width).toBeLessThanOrEqual(now.width);
    expect(box.y + box.height).toBeLessThanOrEqual(now.height);
    expect(editor.width).toBeGreaterThan(box.width);
  };
  await check();
  await page.setViewportSize({ width: size.height, height: size.width });
  await check();
  await page.setViewportSize(size);
  await check();
  await expect(input(page)).toHaveValue("回す前の問い");
  // 横に送れない（はみ出しが無い）
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("幅 320 でも、［…］と［送信］が右で切れない", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  for (const id of ["#consultMore", "#consultSend", "#consultParts"]) {
    const box = (await page.locator(id).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
});

test("iPad の横：相談を開いたまま本文の別の所を選ぶと、次はそこを送る", async ({ page }) => {
  test.skip(!isWide(page), "本文が見えているのは横だけ");
  const { bodies } = await setUp(page);
  await openEpisode(page);
  await select(page, PICK);
  await openFromMore(page);
  // 焦点が相談へ移っても、選んだ所の色が残る。本文へ戻ると、端末の選びの色に任せる
  await expect(page.locator("#chosenMarks mark")).toHaveText(PICK);
  await ask(page, "一", true);
  await expect(replies(page)).toHaveCount(1);
  await select(page, "灯りが二つ見えた");
  await expect(page.locator("#chosenMarks")).toHaveCount(0);
  await ask(page, "二");
  await expect(replies(page)).toHaveCount(2);
  expect(bodies[1]!.user).toContain("\n灯りが二つ見えた\n");
  await expect(page.locator(".consult-ask blockquote")).toHaveCount(2);
  await page.locator("#consultClose").click();
  await expect(page.locator("#consult")).toBeHidden();
  await expect(page.locator("#msSide")).toBeVisible();
});

test("iPad の横：板を開いた覚えのまま相談を並べても、名前の資料は見える所に出る", async ({ page }) => {
  test.skip(!isWide(page), "板があるのは広い段だけ");
  await page.addInitScript(() => localStorage.setItem("novelai.episodeBoard", "open"));
  await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  await expect(page.locator("#msBoard")).toBeHidden();
  await expect(page.locator("#boardToggle")).toBeHidden();
  const at = await page.locator("#msEditor").evaluate((el, i) => {
    const area = el as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(i, i);
    area.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    return area.selectionStart;
  }, BODY.indexOf("ミナト") + 1);
  expect(at).toBeGreaterThan(0);
  await page.locator("#termTag").click();
  await expect(page.locator("#termSheetTitle")).toBeVisible();
});

test("AI が無ければ［…］の［AIに相談］は灰色。押すと訳と［AIの設定］", async ({ page }) => {
  await openWithWorks(page, "#/works", WORKS);
  await openEpisode(page);
  await page.locator("#episodeMore").click();
  const entry = page.locator('.dialog-choices [data-choice="consult"]');
  await expect(entry).toHaveClass(/\boff\b/);
  await entry.click({ force: true });
  await expect(page.locator(".dialog")).toContainText("相談に使う AI がありません。");
  await page.locator('.dialog [data-answer="yes"]', { hasText: "AIの設定" }).click();
  await expect(page).toHaveURL(/#\/ai$/);
});

test("左傍線の欄は道具帯から：選んだ所について開く。押しても選びは外れず、送らずに見える", async ({ page }) => {
  const { bodies } = await setUp(page);
  await openEpisode(page);
  await select(page, PICK);
  const tool = page.locator('#msTools [data-tool="consult"]');
  await expect(tool).toBeVisible();
  await expect(tool).not.toHaveClass(/\boff\b/);
  const box = (await tool.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // 右に続きがあると分かるように、次の押し口が端からのぞく
  const next = (await page.locator('#msTools [data-tool="brackets"]').boundingBox())!;
  expect(next.x).toBeLessThanOrEqual(page.viewportSize()!.width - 12);
  await shot(page, "0_道具帯");
  await tool.click();
  await expect(page.locator("#consult")).toBeVisible();
  await ask(page, "ここは？", true);
  await expect(replies(page)).toHaveCount(1);
  expect(bodies[0]!.user).toContain(`作者が選んだ範囲です`);
  expect(bodies[0]!.user).toContain(PICK);
  expect(bodies[0]!.user).not.toContain("舟の灯りが");
  expect(await readFakeFile(page, PATH)).toBe(BODY);
});

test("AI が無ければ、道具帯の［AIに相談］も灰色。押すと訳", async ({ page }) => {
  await openWithWorks(page, "#/works", WORKS);
  await openEpisode(page);
  const tool = page.locator('#msTools [data-tool="consult"]');
  await expect(tool).toHaveClass(/\boff\b/);
  await tool.click({ force: true });
  await expect(page.locator(".dialog")).toContainText("相談に使う AI がありません。");
});

test("控えが壊れていれば送らず、訳を出す。書き直しもしない", async ({ page }) => {
  const { bodies } = await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  await ask(page, "一", true);
  await expect(replies(page)).toHaveCount(1);
  const [kept] = await listFakeFiles(page, ".novelai-consult/");
  await page.evaluate(async (path) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("Disc", 1);
      request.onsuccess = () => resolve(request.result);
    });
    const store = db.transaction(["FileStorage"], "readwrite").objectStore("FileStorage");
    await new Promise<void>((resolve) => {
      const get = store.get(`/DATA/works/${path}`);
      get.onsuccess = () => {
        store.put({ ...(get.result as object), content: btoa("{ broken") }).onsuccess = () => resolve();
      };
    });
    db.close();
  }, kept!);
  await openEpisode(page, `${ROOT}/本文/第5話 朝.txt`);
  await openFromMore(page);
  await expect(page.locator("#consultNote")).toContainText("記録が破損しています");
  await input(page).fill("二");
  await expect(send(page)).toBeDisabled();
  expect(bodies).toHaveLength(1);
  expect(await readFakeFile(page, kept!)).toBe("{ broken");
});

test.describe("右傍線の欄の帯", () => {
  const longPress = async (page: Page, index: number) => {
    const at = await page.locator("#msEditor").evaluate((el, i) => {
      const r = el.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, index);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await expect(page.locator(".sel-band")).toBeVisible();
  };
  const useRight = (page: Page) => page.addInitScript(() => localStorage.setItem("novelai.compositionLine", "right"));

  test("帯の［AIに相談］：選んだ字について開く", async ({ page }) => {
    await useRight(page);
    const { bodies } = await setUp(page);
    await openEpisode(page);
    await longPress(page, 1);
    const band = page.locator('.sel-band [data-band="consult"]');
    await expect(band).toHaveText("AIに相談");
    await expect(band).not.toHaveClass(/\boff\b/);
    // 帯がある欄では、道具帯に同じ押し口を出さない
    await expect(page.locator('#msTools [data-tool="ruby"]')).toBeVisible();
    await expect(page.locator('#msTools [data-tool="consult"]')).toBeHidden();
    await shot(page, "0_帯");
    await band.click();
    await ask(page, "この字は？", true);
    await expect(replies(page)).toHaveCount(1);
    expect(bodies[0]!.user).toContain("作者が選んだ範囲です");
    expect(bodies[0]!.user).not.toContain("舟の灯りが");
  });

  test("AI が無ければ帯も灰色。押すと訳", async ({ page }) => {
    await useRight(page);
    await openWithWorks(page, "#/works", WORKS);
    await openEpisode(page);
    await longPress(page, 1);
    const band = page.locator('.sel-band [data-band="consult"]');
    await expect(band).toHaveClass(/\boff\b/);
    await band.click({ force: true });
    await expect(page.locator(".dialog")).toContainText("相談に使う AI がありません。");
  });
});

test("長いやり取り（写真と、答えの読み始めが見えること）", async ({ page }) => {
  const long = "迷っていることは伝わると思います。綱に「手をかけたまま」なので、鳴らすつもりはあった、と読めるからです。".repeat(8);
  await setUp(page, Array.from({ length: 4 }, () => ({ text: long })));
  await openEpisode(page);
  await openFromMore(page);
  for (let i = 0; i < 4; i++) {
    await ask(page, `長い問い${i}。この場面で、ミナトが何を迷っているのかは、読む人に伝わっていますか？`, i === 0);
    await expect(replies(page)).toHaveCount(i + 1);
  }
  await expect(page.locator(".consult-ask").last()).toBeInViewport();
  await input(page).fill("一行目\n二行目\n三行目\n四行目\n五行目\n六行目\n七行目");
  await expect(send(page)).toBeInViewport();
  await shot(page, "5_長いやり取り");
});

test("打ちかけの質問は、アプリが落ちても次に開いたとき欄へ戻る", async ({ page }) => {
  await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  await input(page).fill("打ちかけの質問");
  await page.reload();
  // 試験の画面では、鍵は開き直すと消えるので入れ直す
  await setUp(page);
  await openEpisode(page);
  await openFromMore(page);
  await expect(input(page)).toHaveValue("打ちかけの質問");
});
