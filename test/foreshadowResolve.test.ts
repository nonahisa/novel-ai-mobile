import { describe, expect, it } from "vitest";
import { emptyForeshadow } from "novel-ai-assistant/src/models/foreshadow";
import { checkEpisodeResolutions, openForeshadows, resolutionSendsOf } from "../src/platform/foreshadowResolve";
import { resolveForeshadow } from "../src/platform/foreshadowStore";
import { resolutionProblem } from "../src/app/typoScreen";
import { addProposals, foreshadowButton, parseProposals, renderProposalItem } from "../src/app/typoProposals";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import type { ModelCall, TypoCheckInput } from "../src/platform/typoCheck";
import { DEFAULT_MEMO_MARKERS, type Foreshadow } from "../src/shared";

/**
 * **伏線の回収確認**（本体の設計書6.35.3。引継ぎ書 311章）。頼みの文・絞り方・検算は本体の部品。ここではモバイル版の流れ（前に張った
 * 未回収だけを掛ける・1つの伏線に回収は1つ・失敗を0件にしない）と、台帳の1件を回収済みにする守りを見る。作品は作り物だけ
 */
const PATH = "灯台守_確認用/本文/第5話 時計.txt";
const SETTINGS = "灯台守_確認用/設定";
const FILE = `${SETTINGS}/foreshadows/foreshadow_001_銀の懐中時計.json`;
const BODY = "　霧が晴れた。\n　時計は、沈んだ船の船長のものだった。\n// 付箋：ここは秘密のメモ\n";
const record = (over: Partial<Foreshadow> = {}): Foreshadow => ({
  ...emptyForeshadow("foreshadow_001", "銀の懐中時計"),
  note: "人に言えない事情",
  plantedChapter: 2,
  plantedQuote: "千晴は銀の懐中時計を隠した",
  authorNotes: "第5話で明かす",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...over,
});
const input = (text = BODY, chapter: number | null = 5): TypoCheckInput => ({ path: PATH, text, chapter: { chapterStart: chapter, chapterEnd: chapter }, memoMarkers: DEFAULT_MEMO_MARKERS, properNouns: [] });
const item = (over: object = {}) => ({ id: "foreshadow_001", quote: "時計は、沈んだ船の船長のものだった", note: "持ち主が明かされた", ...over });
const answer = (items: object[]): ModelCall => async () => JSON.stringify({ resolutions: items });
const encode = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
const DRAFT = { id: "foreshadow_001", label: "銀の懐中時計", chapter: 5, quote: "時計は、沈んだ船の船長のものだった" };

describe("1話を、未回収の伏線と照らす", () => {
  it("回収済み・意図して開けたままは外す。あとの話で張った伏線は掛けず、掛けるものが無い話は送らない", async () => {
    const all = [record(), record({ id: "foreshadow_002", status: "resolved" }), record({ id: "foreshadow_003", status: "intentional" }), record({ id: "foreshadow_004", plantedChapter: 9 })];
    const open = openForeshadows(all);
    expect(open.map((entry) => entry.id)).toEqual(["foreshadow_001", "foreshadow_004"]);
    expect(resolutionSendsOf(input(), open).map((send) => send.targets.map((target) => target.id))).toEqual([["foreshadow_001"]]);
    const early = await checkEpisodeResolutions(input(BODY, 1), "第1話", open, new Set(), async () => {
      throw new Error("呼ばない");
    });
    expect(early).toEqual({ findings: [], failures: [], calls: 0, rejected: 0 });
  });
  it("候補は、張った所と回収した所を並べ、台帳へ書く中身を持つ。付箋は送らない", async () => {
    const asked: string[] = [];
    const result = await checkEpisodeResolutions(input(), "第5話", [record()], new Set(), async (request) => {
      asked.push(request.user);
      return answer([item()])(request);
    });
    expect(asked[0]).toContain("千晴は銀の懐中時計を隠した");
    expect(asked[0]).not.toContain("秘密のメモ");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      line: 2,
      suggestion: "",
      reason: "銀の懐中時計",
      explanation: "持ち主が明かされた",
      compare: [
        { label: "伏線の箇所（第2話）", text: "千晴は銀の懐中時計を隠した" },
        { label: "回収の箇所（第5話）", text: "時計は、沈んだ船の船長のものだった" },
      ],
      resolution: DRAFT,
    });
  });
  it("前の話で見つかった伏線は、あとの話では出さない", async () => {
    const found = new Set<string>();
    expect((await checkEpisodeResolutions(input(), "第5話", [record()], found, answer([item()]))).findings).toHaveLength(1);
    expect(found).toEqual(new Set(["foreshadow_001"]));
    expect((await checkEpisodeResolutions(input(BODY, 6), "第6話", [record()], found, answer([item()]))).findings).toEqual([]);
  });
  it("一覧に無い番号・本文に無い引用は捨てる。読めない答えは失敗として返す", async () => {
    const bad = await checkEpisodeResolutions(input(), "第5話", [record()], new Set(), answer([item({ id: "foreshadow_999" }), item({ quote: "船は燃えた" })]));
    expect(bad).toMatchObject({ findings: [], rejected: 2, failures: [] });
    expect((await checkEpisodeResolutions(input(), "第5話", [record()], new Set(), async () => "わかりません")).failures).toEqual([{ chunk: 1, reason: "AI の回答を読み込めませんでした" }]);
  });
});

describe("台帳の1件を回収済みにする", () => {
  const setup = (value: unknown = record(), path = FILE) => {
    const store = new MemoryFileStore();
    store.putExternally(path, encode(value));
    return store;
  };
  const read = async (store: MemoryFileStore, path = FILE) => JSON.parse(new TextDecoder().decode(await store.readFile(path))) as Record<string, unknown>;

  it("替えるのは状態・回収の話数と引用・時刻だけ。作者のメモも、モバイル版の知らない欄も残る", async () => {
    const before = { ...record(), futureField: { keep: true } };
    const store = setup(before);
    expect(await resolveForeshadow(store, SETTINGS, DRAFT, { now: new Date("2026-12-12T00:00:00Z") })).toEqual({ kind: "resolved", label: "銀の懐中時計" });
    expect(await read(store)).toEqual({ ...before, status: "resolved", resolvedChapter: 5, resolvedQuote: DRAFT.quote, updatedAt: "2026-12-12T00:00:00.000Z" });
  });
  it("もう未回収でなければ書かない（意図して開けたままも）", async () => {
    for (const status of ["resolved", "intentional"] as const) {
      const store = setup(record({ status }));
      const bytes = await store.readFile(FILE);
      expect(await resolveForeshadow(store, SETTINGS, DRAFT)).toMatchObject({ kind: "notOpen" });
      expect(await store.readFile(FILE)).toEqual(bytes);
    }
  });
  it("無い・壊れている・同じ番号が2つあるときは、どれも書き換えない", async () => {
    expect(await resolveForeshadow(new MemoryFileStore(), SETTINGS, DRAFT)).toEqual({ kind: "missing" });
    // 番号の持ち主が替わっていたら、別の伏線を回収済みにしない
    expect(await resolveForeshadow(setup(), SETTINGS, { ...DRAFT, label: "まったく別の伏線" })).toMatchObject({ kind: "refused" });
    expect(await resolveForeshadow(setup("{ 壊れ"), SETTINGS, DRAFT)).toEqual({ kind: "missing" });
    const twice = setup();
    const other = `${SETTINGS}/foreshadows/foreshadow_001_開かない扉.json`;
    twice.putExternally(other, encode(record({ label: "開かない扉" })));
    expect(await resolveForeshadow(twice, SETTINGS, DRAFT)).toEqual({ kind: "missing" });
    expect(await read(twice)).toMatchObject({ status: "open" });
    expect(await read(twice, other)).toMatchObject({ status: "open" });
  });
  it("番号の頭が同じだけの別の伏線（001 と 0012）は取り違えない", async () => {
    const store = setup();
    store.putExternally(`${SETTINGS}/foreshadows/foreshadow_0012_別.json`, encode(record({ id: "foreshadow_0012" })));
    expect(await resolveForeshadow(store, SETTINGS, DRAFT)).toMatchObject({ kind: "resolved" });
  });
  it("形の版が新しい・読んだあとで外で変わったときは書かない", async () => {
    const newer = setup({ ...record(), schemaVersion: "9.0" });
    expect(await resolveForeshadow(newer, SETTINGS, DRAFT)).toMatchObject({ kind: "refused" });
    expect(await read(newer)).toMatchObject({ status: "open" });
    const store = setup();
    const arrived = record({ authorNotes: "パソコンで直した" });
    const result = await resolveForeshadow(store, SETTINGS, DRAFT, { beforeWrite: async (path) => store.putExternally(path, encode(arrived)) });
    expect(result).toMatchObject({ kind: "refused" });
    expect(await read(store)).toMatchObject({ status: "open", authorNotes: "パソコンで直した" });
  });
});

describe("画面に出す形", () => {
  it("［回収済み］は閉じている。覚え直しても書く中身が残り、形の崩れた候補は読まない", async () => {
    const result = await checkEpisodeResolutions(input(), "第5話", [record()], new Set(), answer([item()]));
    const saved = parseProposals(JSON.stringify(addProposals([], "灯台守_確認用", result.findings, "resolution")));
    expect(saved).toHaveLength(1);
    expect(saved[0]!.resolution).toEqual(DRAFT);
    const html = renderProposalItem(saved[0]!);
    expect(html).toContain("data-foreshadow=");
    expect(html).not.toContain("data-accept");
    expect(html).toContain("2行・伏線の回収・</span>銀の懐中時計：持ち主が明かされた");
    expect(foreshadowButton(saved[0]!)).toContain("回収済み");
    expect(parseProposals(JSON.stringify([{ ...saved[0], resolution: { ...DRAFT, id: 1 } }]))).toEqual([]);
  });
  it("1つの文が2つの伏線を回収していても、片方を落とさない", async () => {
    const two = [record(), record({ id: "foreshadow_002", label: "開かない扉" })];
    const result = await checkEpisodeResolutions(input(), "第5話", two, new Set(), answer([item(), item({ id: "foreshadow_002" })]));
    expect(addProposals([], "灯台守_確認用", result.findings, "resolution").map((entry) => entry.resolution?.id)).toEqual(["foreshadow_001", "foreshadow_002"]);
  });
  it("走らせない訳は、無い・読めない・未回収が無い・まだ張っていない、を分ける", () => {
    const broken = [{ path: FILE, message: "壊れ" }] as never;
    expect(resolutionProblem({ records: [], errors: [] }, 0, 0)).toContain("登録済みの伏線がありません");
    expect(resolutionProblem({ records: [], errors: broken }, 0, 0)).toContain("どれも読み込めません");
    expect(resolutionProblem({ records: [record({ status: "resolved" })], errors: broken }, 0, 0)).toContain("ほかに 1件は読み込めません");
    expect(resolutionProblem({ records: [record()], errors: [] }, 1, 0)).toContain("選んだ話までに張った");
    expect(resolutionProblem({ records: [record()], errors: [] }, 1, 1)).toBeUndefined();
  });
});
