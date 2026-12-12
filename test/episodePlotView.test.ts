import { describe, expect, it } from "vitest";
import { episodePlotPath, manuscriptEpisodePlotChapter, readEpisodePlotView } from "../src/platform/episodePlotView";
import { MemoryFileStore } from "../src/platform/memoryFileStore";

const SETTINGS = "works/灯台守_確認用/設定";
const encoder = new TextEncoder();

async function store(files: Record<string, string | Uint8Array>): Promise<MemoryFileStore> {
  const memory = new MemoryFileStore();
  for (const [name, text] of Object.entries(files)) memory.putExternally(`${SETTINGS}/${name}`, typeof text === "string" ? encoder.encode(text) : text);
  return memory;
}

// パソコン版の雛形と同じ形。作者のメモ（見出しの前の行・知らない節）も入れる
const PLOT = [
  "# 第4話「霧の夜」の単話プロット",
  "",
  "まだ迷っている。",
  "",
  "## 語り手の視点",
  "千晴の一人称",
  "",
  "## この話の目標",
  "千晴が、手紙の差出人を疑い始める",
  "",
  "## 展開（箇条書き）",
  "- 霧の夜、灯台へ手紙が届く",
  "- 灯台守は、心当たりがないと言う",
  "",
  "## 小道具",
  "封の蝋",
].join("\r\n");

const COLLECTED = [
  "----- エピソード1開始 -----",
  "【エピソードタイトル】",
  "第1話　手紙",
  "【本文】",
  "　姉から手紙が届いた。",
  "----- エピソード2開始 -----",
  "【エピソードタイトル】",
  "第2話　霧笛",
  "【本文】",
  "　霧笛が鳴った。",
  "----- エピソード3開始 -----",
  "【エピソードタイトル】",
  "幕間",
  "【本文】",
  "　灯台の階段。",
].join("\n");

describe("単話プロットを読む", () => {
  it("置き場はパソコン版と同じ 設定/episode-plots/第N話.md", () => {
    expect(episodePlotPath(SETTINGS, 4)).toBe(`${SETTINGS}/episode-plots/第4話.md`);
  });

  it("在れば、ファイルの文を全部（改行はそろえ、作者のメモも節も消さない）と、読み取った節を返す", async () => {
    const view = await readEpisodePlotView(await store({ "episode-plots/第4話.md": PLOT }), SETTINGS, 4);
    expect(view.kind).toBe("ok");
    if (view.kind !== "ok") return;
    expect(view.text).toBe(PLOT.replace(/\r\n/g, "\n"));
    expect(view.text).toContain("まだ迷っている。");
    expect(view.text).toContain("## 小道具");
    expect(view.doc.viewpoint).toBe("千晴の一人称");
    expect(view.doc.items.map((item) => item.text)).toEqual(["霧の夜、灯台へ手紙が届く", "灯台守は、心当たりがないと言う"]);
  });

  it("無い・話数が無い・読めないを混ぜない", async () => {
    expect(await readEpisodePlotView(await store({}), SETTINGS, 4)).toEqual({ kind: "none", chapter: 4 });
    expect(await readEpisodePlotView(await store({ "episode-plots/第4話.md": PLOT }), SETTINGS, null)).toEqual({ kind: "noChapter" });
    // 別の話のプロットは引かない
    expect((await readEpisodePlotView(await store({ "episode-plots/第4話.md": PLOT }), SETTINGS, 5)).kind).toBe("none");
    // 在るのに置き場の読みが失敗する
    const failing = await store({ "episode-plots/第4話.md": PLOT });
    failing.readFile = async () => {
      throw new Error("読み取りの許しがありません");
    };
    expect(await readEpisodePlotView(failing, SETTINGS, 4)).toEqual({ kind: "unreadable", chapter: 4, reason: "読み取りの許しがありません" });
  });
});

describe("いまの話の話数", () => {
  it("合本はカーソルの行の話。話数の無い話は null（推測で埋めない）", () => {
    expect(manuscriptEpisodePlotChapter("合本.txt", COLLECTED, 5, { chapterStart: 1, chapterEnd: 2 })).toBe(1);
    expect(manuscriptEpisodePlotChapter("合本.txt", COLLECTED, 10, { chapterStart: 1, chapterEnd: 2 })).toBe(2);
    expect(manuscriptEpisodePlotChapter("合本.txt", COLLECTED, 15, { chapterStart: 1, chapterEnd: 2 })).toBeNull();
  });

  it("ばらの話は走査の結果（終わりの話数を先に）、無ければファイル名", () => {
    expect(manuscriptEpisodePlotChapter("第3話 霧笛.txt", "　霧。", 1, { chapterStart: 3, chapterEnd: 3 })).toBe(3);
    expect(manuscriptEpisodePlotChapter("第3-4話.txt", "　霧。", 1, { chapterStart: 3, chapterEnd: 4 })).toBe(4);
    expect(manuscriptEpisodePlotChapter("第7話 灯.txt", "　霧。", 1, undefined)).toBe(7);
    expect(manuscriptEpisodePlotChapter("あとがき.txt", "　霧。", 1, undefined)).toBeNull();
    expect(manuscriptEpisodePlotChapter("あとがき.txt", "　霧。", 1, { chapterStart: null, chapterEnd: null })).toBeNull();
  });
});
