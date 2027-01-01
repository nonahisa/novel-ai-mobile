import { describe, expect, it } from "vitest";
import { renderForeshadowList } from "../src/app/foreshadowListScreen";
import { foreshadowsHash, parseRoute } from "../src/app/shell";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { readForeshadowLedger } from "../src/platform/foreshadowStore";
import { emptyForeshadow, type Foreshadow } from "../src/shared";

/** **伏線一覧**：台帳の並べ方と、「無い」と「在るのに読めない」の分け方。作品は作り物だけ */
const SETTINGS = "灯台守_確認用/設定";
const record = (no: string, label: string, over: Partial<Foreshadow> = {}): Foreshadow => ({ ...emptyForeshadow(`foreshadow_${no}`, label), ...over });
const encode = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
async function listOf(files: Record<string, unknown>): Promise<string> {
  const store = new MemoryFileStore();
  for (const [name, value] of Object.entries(files)) store.putExternally(`${SETTINGS}/foreshadows/${name}`, encode(value));
  return renderForeshadowList(await readForeshadowLedger(store, SETTINGS));
}
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("並べ方", () => {
  it("未回収 → 意図して開けたまま → 回収済み。中は張った話の早い順で、話数不明は最後。空の見出しは出さない", async () => {
    const html = await listOf({
      "foreshadow_001_a.json": record("001", "話数不明の扉"),
      "foreshadow_002_b.json": record("002", "五話の鍵", { plantedChapter: 5 }),
      "foreshadow_003_c.json": record("003", "二話の時計", { plantedChapter: 2 }),
      "foreshadow_004_d.json": record("004", "済んだ手紙", { status: "resolved", plantedChapter: 1, resolvedChapter: 3 }),
      "foreshadow_005_e.json": record("005", "開けた窓", { status: "intentional" }),
    });
    expect([...html.matchAll(/<h[23]>([^<]+)</g)].map((found) => found[1])).toEqual(["未回収・3件", "二話の時計", "五話の鍵", "話数不明の扉", "意図して開けたまま・1件", "開けた窓", "回収済み・1件", "済んだ手紙"]);
    expect(await listOf({ "foreshadow_001.json": record("001", "扉") })).not.toContain("回収済み");
  });
  it("引用・回収予定（未回収だけ）・回収した所・作者メモを出す。書いていない欄は出さない。印は字のまま", async () => {
    const all = { plantedChapter: 2, plantedQuote: "時計を隠した", plannedResolveChapter: 8, authorNotes: "第8話で\n明かす <b>" };
    const open = text(await listOf({ "foreshadow_001.json": record("001", "時計", { ...all, note: "人に言えない事情" }) }));
    expect(open).toContain("|時計|人に言えない事情|伏線の箇所（第2話）|時計を隠した|回収予定|第8話|作者メモ|第8話で\n明かす &lt;b&gt;|");
    const done = text(await listOf({ "foreshadow_001.json": record("001", "時計", { ...all, status: "resolved", resolvedChapter: 5, resolvedQuote: "船長の時計だ" }) }));
    expect(done).toContain("|回収の箇所（第5話）|船長の時計だ|");
    expect(done).not.toContain("回収予定");
    expect(text(await listOf({ "foreshadow_001.json": record("001", "扉") }))).toBe("|未回収・1件|扉|伏線の箇所|話数不明|");
  });
});

describe("「無い」と「在るのに読めない」", () => {
  it("無い・どれも読めない・何件かだけ読めない、を分け、読めない件は名前と訳を出す", async () => {
    expect(await listOf({})).toBe('<p class="menu-empty">登録済みの伏線はありません</p>');
    const none = await listOf({ "foreshadow_001_時計.json": "{ 壊れ", "foreshadow_002_扉.json": "[]" });
    expect(none).toContain("登録済みの伏線 2件が、どれも読み込めません");
    expect(none).not.toContain("まだありません");
    const some = await listOf({ "foreshadow_001_時計.json": "{ 壊れ", "foreshadow_002_扉.json": record("002", "扉") });
    expect(some).toContain("ほかに、読み込めない伏線が 1件あります");
    expect(some).toContain("<code>foreshadow_001_時計.json</code>");
    expect(some).toContain("未回収・1件");
  });
  it("番号の重なった2つめも、読めない件として出す", async () => {
    const html = await listOf({ "foreshadow_005_扉.json": record("005", "扉"), "foreshadow_005_時計.json": record("005", "時計") });
    expect(html).toContain("ほかに、読み込めない伏線が 1件あります");
    expect(html).toContain("「扉」と番号（foreshadow_005）が同じです。消えてはいません");
  });
  it("台帳のフォルダーごと読めないときは「無い」にせず投げる（画面は「読めませんでした」と出す）", async () => {
    const store = new MemoryFileStore();
    store.listFiles = async () => Promise.reject(new Error("端末の置き場を読み込めない"));
    await expect(readForeshadowLedger(store, SETTINGS)).rejects.toThrow("端末の置き場を読み込めない");
  });
});

it("画面の行き先", () => {
  expect(parseRoute(foreshadowsHash("書庫/灯台守_確認用"))).toEqual({ kind: "foreshadows", root: "書庫/灯台守_確認用" });
  expect(parseRoute("#/foreshadows/..")).toMatchObject({ kind: "tab" });
});
