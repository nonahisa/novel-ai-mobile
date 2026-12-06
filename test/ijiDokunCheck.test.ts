import { describe, expect, it } from "vitest";
import { checkEpisodeIjiDokun, ijiDokunCallsOf, ijiDokunCandidatesOf } from "../src/platform/ijiDokunCheck";
import type { ModelCall } from "../src/platform/typoCheck";
import { DEFAULT_MEMO_MARKERS } from "../src/shared";

/**
 * **異字同訓**（本体 v1.10.0。設計書6.9.4。2026-12-06 作者の答え「両方とも作る」）。
 * 拾い出し・頼みの文・検算は本体の部品。ここではモバイル版の流れ（20文ずつ頼む・失敗を0件にしない・直さない語は訊かない）を見る
 */
const PATH = "灯台守_確認用/本文/第1話 手紙.txt";
const TEXT = "　姉は体重を計る。\n　霧が出た。\n";
const noMarkers = DEFAULT_MEMO_MARKERS;

describe("異字同訓", () => {
  it("組の字を拾い、AI が別の字を答えたら、出典つきの指摘にする（本文は書き換えない）", async () => {
    const asked: string[] = [];
    const call: ModelCall = async (request) => {
      asked.push(request.user);
      return JSON.stringify({ answers: [{ id: 1, kanji: "量", quote: "体重を計る" }] });
    };
    const input = { path: PATH, text: TEXT, memoMarkers: noMarkers, keepWords: [] };
    expect(ijiDokunCandidatesOf(input).map((c) => c.target)).toEqual(["計る"]);
    expect(ijiDokunCallsOf(input)).toBe(1);
    const result = await checkEpisodeIjiDokun(input, call);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("【計る】");
    expect(asked[0]).not.toContain("霧が出た");
    expect(result.failures).toEqual([]);
    expect(result.findings).toEqual([
      expect.objectContaining({ path: PATH, line: 1, target: "計る", suggestion: "量る", reason: "異字同訓", confidence: "medium" }),
    ]);
    expect(result.findings[0]!.explanation).toContain("出典");
  });

  it("訊く語が無ければ AI を呼ばない。直さない語を含む所は訊かない", async () => {
    let called = 0;
    const call: ModelCall = async () => {
      called++;
      return "{}";
    };
    expect((await checkEpisodeIjiDokun({ path: PATH, text: "　霧が出た。\n", memoMarkers: noMarkers, keepWords: [] }, call)).calls).toBe(0);
    const kept = { path: PATH, text: TEXT, memoMarkers: noMarkers, keepWords: [{ word: "体重を計る" }] as never };
    expect(ijiDokunCallsOf(kept)).toBe(0);
    expect(called).toBe(0);
  });

  it("答えが読めない・頼みが失敗したら、失敗として返す（「0件」にしない）。違う字の答えは検算で落とす", async () => {
    const input = { path: PATH, text: TEXT, memoMarkers: noMarkers, keepWords: [] };
    const broken = await checkEpisodeIjiDokun(input, async () => "答えられません");
    expect(broken.failures).toEqual([{ chunk: 1, reason: "AI の答えが読めませんでした" }]);
    const thrown = await checkEpisodeIjiDokun(input, async () => {
      throw new Error("つながりません");
    });
    expect(thrown.failures).toEqual([{ chunk: 1, reason: "つながりません" }]);
    const wrong = await checkEpisodeIjiDokun(input, async () => JSON.stringify({ answers: [{ id: 1, kanji: "暑", quote: "体重を計る" }] }));
    expect(wrong.findings).toEqual([]);
    expect(wrong.rejected).toBe(1);
  });

  it("21文あれば2回に分けて頼む", () => {
    const text = Array.from({ length: 21 }, () => "　体重を計る。").join("\n");
    expect(ijiDokunCallsOf({ text, memoMarkers: noMarkers, keepWords: [] })).toBe(2);
  });
});

describe("異字同訓の指摘を［提案］へ", () => {
  it("種類「異字同訓」で覚え、読み戻せる。走らせ直すと異字同訓だけ入れ替え、同じ話の推敲の指摘は残す", async () => {
    const { addProposals, kindOf, parseProposals, renderProposalItem, replaceEpisodeProposals } = await import("../src/app/typoProposals");
    const finding = { path: PATH, line: 1, original: "姉は体重を計る", target: "計る", suggestion: "量る", reason: "異字同訓", explanation: "要点\n出典：…", confidence: "medium" as const };
    const proofread = { ...finding, target: "姉は", suggestion: "", reason: "冗長" };
    const list = addProposals(addProposals([], "灯台守_確認用", [proofread], "proofread"), "灯台守_確認用", [finding], "ijidokun");
    const back = parseProposals(JSON.stringify(list));
    expect(back.map(kindOf)).toEqual(["proofread", "ijidokun"]);
    expect(back[1]!.id).toMatch(/^異字同訓:/);
    expect(renderProposalItem(back[1]!)).toContain('data-kind="ijidokun"');
    const again = replaceEpisodeProposals(back, "灯台守_確認用", PATH, [], "ijidokun");
    expect(again.map(kindOf)).toEqual(["proofread"]);
  });
});
