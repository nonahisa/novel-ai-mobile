import { describe, expect, it } from "vitest";
import { addProposals, parseProposals, renderProposalItem, replaceEpisodeProposals } from "../src/app/typoProposals";
import { typoResultText } from "../src/app/typoScreen";
import { checkEpisodeDeviation, deviationSourcesOf, deviationTypesFor, readDeviationGround, type DeviationInput } from "../src/platform/deviationCheck";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import type { ModelCall } from "../src/platform/typoCheck";
import { DEFAULT_MEMO_MARKERS, type EpisodeFile } from "../src/shared";

/**
 * **プロット逸脱**（本体の設計書6.10.2。引継ぎ書 304章）。頼みの文・検算は本体の部品。ここではモバイル版の流れ（プロットが無ければ
 * 走らせない・付箋を送らない・元の行へ戻す・失敗を0件にしない・2行を並べて見せる）を見る。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第3話 霧笛.txt`;
const SETTINGS = `${ROOT}/設定`;
const PLOT = "# 灯台守\n\n## あらすじ\n\n姉が灯台を継ぎ、霧の夜に弟の船を助ける。\n";
const encoder = new TextEncoder();
const episode = { fileName: "第3話 霧笛.txt", chapterStart: 3, chapterEnd: 3, kind: "本編" } as EpisodeFile;
const input = (text: string): DeviationInput => ({ path: PATH, text, memoMarkers: DEFAULT_MEMO_MARKERS, episode });
const answer = (items: object[]): ModelCall => async () => JSON.stringify({ deviations: items });
const item = (over: object = {}) => ({ lineStart: 2, lineEnd: 2, excerpt: "姉は町で菓子屋を開いた", type: "逸脱", reason: "灯台を継ぐ筋と離れています", plotReference: "姉が灯台を継ぎ", severity: "medium", confidence: "high", ...over });
const BODY = "　霧が出た。\n　姉は町で菓子屋を開いた。\n// 付箋：ここは秘密のメモ\n　鐘が鳴る。\n";

async function store(files: Record<string, string>): Promise<MemoryFileStore> {
  const memory = new MemoryFileStore();
  for (const [name, text] of Object.entries(files)) memory.putExternally(`${SETTINGS}/${name}`, encoder.encode(text));
  return memory;
}
const ground = { plot: PLOT, synopses: [{ chapter: 2, synopsis: "姉が鍵を受け取る" }, { chapter: 9, synopsis: "遠い話" }] };

describe("照らすプロット", () => {
  it("プロットが無い・見出しだけ・ジャンルだけなら undefined（走らせない）", async () => {
    expect(await readDeviationGround(await store({}), SETTINGS)).toBeUndefined();
    expect(await readDeviationGround(await store({ "plot.md": "# 灯台守\n\n## あらすじ\n\n## 形式\n\n長編\n\n## ジャンル\n\n- 現代\n" }), SETTINGS)).toBeUndefined();
  });

  it("書いてあれば読む。あらすじの台帳は無くても・壊れていてもよい。長いプロットは切って、切ったことを言う", async () => {
    expect(await readDeviationGround(await store({ "plot.md": PLOT }), SETTINGS)).toEqual({ plot: PLOT, synopses: [] });
    expect((await readDeviationGround(await store({ "plot.md": PLOT, "chapter_synopses.json": "{ 壊れ" }), SETTINGS))?.synopses).toEqual([]);
    const long = await readDeviationGround(await store({ "plot.md": `${PLOT}${"灯台の明かりを守る。\n".repeat(4000)}` }), SETTINGS);
    expect(long!.plot.length).toBeLessThanOrEqual(30_000);
    expect(long!.trimmedNote).toContain("プロットが長いため先頭");
  });
});

describe("1話を見る", () => {
  it("プロット・本文・前後2話のあらすじを1回で送る。付箋と遠い話は送らない。指摘は元の行で、2つを並べる", async () => {
    const asked: string[] = [];
    const result = await checkEpisodeDeviation(input(BODY), ground, deviationTypesFor("claude", "claude-a"), async (request) => {
      asked.push(request.user);
      return answer([item()])(request);
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("霧の夜に弟の船を助ける");
    expect(asked[0]).toContain("2: 　姉は町で菓子屋を開いた。");
    expect(asked[0]).toContain("第2話: 姉が鍵を受け取る");
    expect(asked[0]).not.toContain("遠い話");
    expect(asked[0]).not.toContain("秘密のメモ");
    expect(result).toMatchObject({ calls: 1, rejected: 0, failures: [] });
    expect(result.findings).toEqual([
      expect.objectContaining({ path: PATH, line: 2, target: "姉は町で菓子屋を開いた", suggestion: "", reason: "逸脱", explanation: "灯台を継ぐ筋と離れています", compare: [{ label: "プロットでは", text: "姉が灯台を継ぎ" }, { label: "この話では", text: "姉は町で菓子屋を開いた" }] }),
    ]);
  });

  it("投稿サイトの頭書きがある話でも、元のファイルの行を指す", async () => {
    const head = "【エピソードタイトル】\n第3話\n\n【本文】\n";
    const result = await checkEpisodeDeviation(input(head + BODY), ground, ["逸脱"], answer([item()]));
    expect(result.findings[0]!.line).toBe(6);
  });

  it("本文に無い引用・プロットに無い語句は外して数える。「該当なし」の埋め草は、外した数にも入れない", async () => {
    const result = await checkEpisodeDeviation(input(BODY), ground, ["逸脱"], answer([item({ excerpt: "姉は空を飛んだ" }), item({ plotReference: "宇宙船の修理" }), item({ excerpt: "該当箇所なし", lineStart: 0 })]));
    expect(result).toMatchObject({ findings: [], rejected: 2, failures: [] });
    expect(typoResultText(result, "本文やプロット")).toBe("指摘はありませんでした（本文やプロットと合わない 2件は除外しました）");
  });

  it("読めない答え・つながらないときは失敗にする。「ありませんでした」とは言わない", async () => {
    const broken = await checkEpisodeDeviation(input(BODY), ground, ["逸脱"], async () => "答えられません");
    expect(typoResultText(broken)).toBe("AI に見てもらえませんでした：AI の回答を読み込めませんでした");
    const thrown = await checkEpisodeDeviation(input(BODY), ground, ["逸脱"], async () => {
      throw new Error("接続できません");
    });
    expect(typoResultText(thrown)).toBe("AI に見てもらえませんでした：接続できません");
    const partly = { findings: [], failures: [{ chunk: 1, reason: "接続できません" }], calls: 3, rejected: 0 };
    expect(typoResultText(partly)).toBe("指摘はありませんでした。3回のうち1回は AI に見てもらえませんでした：接続できません");
  });

  it("空の話は送らない（回数は0）。小さいモデルには「間延び」を見せない", () => {
    expect(deviationSourcesOf(input("\n\n"))).toEqual([]);
    expect(deviationSourcesOf(input(BODY)).map((source) => source.label)).toEqual(["第3話"]);
    expect(deviationTypesFor("ollama", "gemma4:e4b")).toEqual(["逸脱"]);
    expect(deviationTypesFor("ollama", "gemma4:latest")).toEqual(["逸脱"]);
    expect(deviationTypesFor("ollama", "gemma4:26b")).toEqual(["逸脱", "間延び"]);
    expect(deviationTypesFor("gemini", "gemini-a")).toEqual(["逸脱", "間延び"]);
  });
});

describe("［校正・メモ］の札", () => {
  const finding = { path: PATH, line: 2, original: "姉は町で<b>菓子屋", target: "姉は町で<b>菓子屋", suggestion: "", reason: "逸脱", explanation: "筋と離れています", confidence: "high" as const, compare: [{ label: "プロットでは", text: "姉が灯台を継ぎ" }, { label: "この話では", text: "姉は町で<b>菓子屋" }] };

  it("2つを並べ、［採る］は出さない。覚えて読み直しても残る。走らせ直すと、その話の逸脱だけ入れ替わる", () => {
    const list = parseProposals(JSON.stringify(addProposals([], ROOT, [finding], "deviation")));
    const html = renderProposalItem(list[0]!);
    expect(html).toContain("<dt>プロットでは</dt><dd>姉が灯台を継ぎ</dd><dt>この話では</dt><dd>姉は町で&lt;b&gt;菓子屋</dd>");
    expect(html).toContain("2行・</span>逸脱：筋と離れています");
    expect(html).not.toContain("data-accept");
    const mixed = addProposals(list, ROOT, [{ ...finding, target: "がが", suggestion: "が" }], "typo");
    expect(replaceEpisodeProposals(mixed, ROOT, PATH, [], "deviation").map((p) => p.target)).toEqual(["がが"]);
  });

  it("形の崩れた覚えは読まない", () => {
    const [saved] = addProposals([], ROOT, [finding], "deviation");
    expect(parseProposals(JSON.stringify([{ ...saved, compare: [{ label: 1 }] }]))).toEqual([]);
  });
});
