import { describe, expect, it } from "vitest";
import { emptyForeshadow } from "novel-ai-assistant/src/models/foreshadow";
import { checkEpisodeForeshadows } from "../src/platform/foreshadowCheck";
import { addForeshadow, knownForeshadows, readForeshadowLedger } from "../src/platform/foreshadowStore";
import { foreshadowNotes, typoResultText } from "../src/app/typoScreen";
import { addProposals, foreshadowButton, parseProposals, renderProposalItem } from "../src/app/typoProposals";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { TYPO_CHUNK_CHARS, type ModelCall, type TypoCheckInput } from "../src/platform/typoCheck";
import { DEFAULT_MEMO_MARKERS, parseForeshadow } from "../src/shared";

/**
 * **伏線の検知**（本体の設計書6.35.2。引継ぎ書 310章）。頼みの文・検算は本体の部品。ここではモバイル版の流れ（付箋を送らない・
 * 台帳と重ならない・元の行を指す・失敗を0件にしない）と、台帳へ1件足す守り（番号・上書きしない・二度書かない）を見る。作品は作り物だけ
 */
const PATH = "灯台守_確認用/本文/第3話 霧笛.txt";
const SETTINGS = "灯台守_確認用/設定";
const DIR = `${SETTINGS}/foreshadows`;
const BODY = "　霧が出た。\n　千晴は銀の懐中時計を見て、すぐに隠した。\n// 付箋：ここは秘密のメモ\n　鐘が鳴る。\n";
const encode = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const decode = async (store: MemoryFileStore, path: string) => new TextDecoder().decode(await store.readFile(path));
const input = (text = BODY): TypoCheckInput => ({ path: PATH, text, chapter: { chapterStart: 3, chapterEnd: 3 }, memoMarkers: DEFAULT_MEMO_MARKERS, properNouns: [] });
const item = (over: object = {}) => ({ label: "銀の懐中時計", note: "時計に、人に言えない事情がある", quote: "千晴は銀の懐中時計を見て、すぐに隠した", ...over });
const answer = (items: object[]): ModelCall => async () => JSON.stringify({ foreshadows: items });
const DRAFT = { label: "銀の懐中時計", note: "人に言えない事情", quote: "千晴は銀の懐中時計を見て、すぐに隠した", chapter: 3 };

describe("1話から伏線の候補を見つける", () => {
  it("登録済みの名前を添えて頼み、付箋は送らない。候補は元の行と、登録する中身を持つ", async () => {
    const asked: string[] = [];
    const result = await checkEpisodeForeshadows(input(), "第3話 霧笛", [{ label: "開かない扉", plantedQuote: "扉は開かなかった" }], async (request) => {
      asked.push(request.user);
      return answer([item()])(request);
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("開かない扉");
    expect(asked[0]).not.toContain("秘密のメモ");
    expect(result).toMatchObject({ calls: 1, rejected: 0, duplicates: 0, failures: [] });
    expect(result.findings).toEqual([
      {
        path: PATH,
        line: 2,
        original: "千晴は銀の懐中時計を見て、すぐに隠した",
        target: "千晴は銀の懐中時計を見て、すぐに隠した",
        suggestion: "",
        reason: "銀の懐中時計",
        explanation: "時計に、人に言えない事情がある",
        confidence: "medium",
        foreshadow: { label: "銀の懐中時計", note: "時計に、人に言えない事情がある", quote: "千晴は銀の懐中時計を見て、すぐに隠した", chapter: 3 },
      },
    ]);
  });
  it("行をまたぐ引用は、頭の行を指す", async () => {
    const result = await checkEpisodeForeshadows(input("　朝。\n　扉は開かなかった。\n　鍵も無かった。\n"), "第3話", [], answer([item({ label: "開かない扉", quote: "扉は開かなかった。\n　鍵も無かった。" })]));
    expect(result.findings.map((finding) => finding.line)).toEqual([2]);
  });
  it("台帳に在るもの・本文に無い引用は出さず、数を分けて返す", async () => {
    const known = await checkEpisodeForeshadows(input(), "第3話", [{ label: "別の名前", plantedQuote: "千晴は銀の懐中時計を見て、すぐに隠した" }], answer([item()]));
    expect(known).toMatchObject({ findings: [], duplicates: 1, rejected: 0 });
    const made = await checkEpisodeForeshadows(input(), "第3話", [], answer([item({ quote: "千晴は船を燃やした" })]));
    expect(made).toMatchObject({ findings: [], duplicates: 0, rejected: 1 });
  });
  it("前の区切りで見つけたものを、次の区切りの頼みに添え、二度出さない", async () => {
    const asked: string[] = [];
    const filler = "　波の音だけが続いていた。\n".repeat(Math.ceil(TYPO_CHUNK_CHARS / 14) + 50);
    const result = await checkEpisodeForeshadows(input(BODY + filler + "　千晴はまた銀の懐中時計を隠した。\n"), "第3話", [], async (request) => {
      asked.push(request.user);
      return JSON.stringify({ foreshadows: [item({ quote: asked.length === 1 ? item().quote : "千晴はまた銀の懐中時計を隠した" })] });
    });
    expect(asked.length).toBeGreaterThan(1);
    expect(asked[1]).toContain("銀の懐中時計");
    expect(asked[0]!.split("【既に登録されている伏線】")[1]).toContain("まだ登録されていません");
    expect(result.findings).toHaveLength(1);
    expect(result.duplicates).toBe(asked.length - 1);
  });
  it("読めない答え・断りは失敗として返す。中止したら次の区切りを頼まない", async () => {
    expect((await checkEpisodeForeshadows(input(), "第3話", [], async () => "わかりません")).failures).toEqual([{ chunk: 1, reason: "AI の回答を読み込めませんでした" }]);
    const refused = await checkEpisodeForeshadows(input(), "第3話", [], async () => {
      throw new Error("鍵が違います");
    });
    expect(refused).toMatchObject({ calls: 1, findings: [], failures: [{ chunk: 1, reason: "鍵が違います" }] });
    const stop = new AbortController();
    stop.abort();
    expect((await checkEpisodeForeshadows(input(), "第3話", [], answer([item()]), stop.signal)).calls).toBe(0);
  });
});

describe("台帳へ1件足す", () => {
  it("台帳が無ければ作る。本体が読める形で、AI の読みだと分かる印が付く", async () => {
    const store = new MemoryFileStore();
    const result = await addForeshadow(store, SETTINGS, DRAFT, { now: new Date("2026-12-12T00:00:00Z") });
    expect(result).toMatchObject({ kind: "added", path: `${DIR}/foreshadow_001_銀の懐中時計.json` });
    const text = await decode(store, `${DIR}/foreshadow_001_銀の懐中時計.json`);
    expect(text.endsWith("}\n")).toBe(true);
    expect(parseForeshadow(JSON.parse(text))).toMatchObject({
      id: "foreshadow_001",
      label: "銀の懐中時計",
      note: "人に言えない事情",
      plantedChapter: 3,
      plantedQuote: DRAFT.quote,
      status: "open",
      source: "ai",
      autoGenerated: true,
      authorNotes: "",
      createdAt: "2026-12-12T00:00:00.000Z",
    });
  });
  it("番号は在るものの次。読めない記録・番号の重なった記録が1件でもあれば足さず、どのファイルにも触らない", async () => {
    const store = new MemoryFileStore();
    store.putExternally(`${DIR}/foreshadow_002_開かない扉.json`, encode(emptyForeshadow("foreshadow_002", "開かない扉")));
    expect(await addForeshadow(store, SETTINGS, DRAFT)).toMatchObject({ kind: "added", record: { id: "foreshadow_003" } });
    for (const [name, text] of [["foreshadow_007_壊れた一件.json", "{ 壊れ"], ["foreshadow_002_重なった一件.json", JSON.stringify(emptyForeshadow("foreshadow_002", "重なった一件"))]] as const) {
      store.putExternally(`${DIR}/${name}`, encode(text));
      expect(await addForeshadow(store, SETTINGS, { ...DRAFT, label: "新しい一件", quote: "新しい引用" })).toEqual({ kind: "unreadable", count: 1 });
      expect(await decode(store, `${DIR}/${name}`)).toBe(text);
      expect(await store.listFiles(DIR)).toHaveLength(3);
      await store.deleteFile(`${DIR}/${name}`);
    }
  });
  it("続けて押しても、番号は重ならず、全部が残る", async () => {
    const store = new MemoryFileStore();
    await Promise.all(["一", "二", "三"].map((name) => addForeshadow(store, SETTINGS, { ...DRAFT, label: `伏線${name}`, quote: `引用${name}` })));
    const { records, errors } = await readForeshadowLedger(store, SETTINGS);
    expect(errors).toEqual([]);
    expect(records.map((record) => record.id)).toEqual(["foreshadow_001", "foreshadow_002", "foreshadow_003"]);
  });
  it("もう在る（名前か引用が同じ）なら書かず、在るものを返す", async () => {
    const store = new MemoryFileStore();
    await addForeshadow(store, SETTINGS, DRAFT);
    expect(await addForeshadow(store, SETTINGS, { ...DRAFT, label: "別の名前" })).toMatchObject({ kind: "already", record: { id: "foreshadow_001" } });
    expect(await addForeshadow(store, SETTINGS, { ...DRAFT, quote: "別の引用" })).toMatchObject({ kind: "already" });
    expect(await store.listFiles(DIR)).toHaveLength(1);
  });
  it("書く直前に同じ番号の1件が届いたら、上書きせずに番号を取り直す", async () => {
    const store = new MemoryFileStore();
    const arrived = JSON.stringify({ ...emptyForeshadow("foreshadow_001", "銀の懐中時計！"), plantedQuote: "届いた引用" });
    let first = true;
    const result = await addForeshadow(store, SETTINGS, DRAFT, {
      beforeWrite: async (path) => {
        if (first) store.putExternally(path, encode(arrived));
        first = false;
      },
    });
    expect(result).toMatchObject({ kind: "added", record: { id: "foreshadow_002" } });
    expect(await decode(store, `${DIR}/foreshadow_001_銀の懐中時計.json`)).toBe(arrived);
  });
  it("検算に渡すのは、名前と引用", async () => {
    const store = new MemoryFileStore();
    await addForeshadow(store, SETTINGS, DRAFT);
    expect(knownForeshadows(await readForeshadowLedger(store, SETTINGS))).toEqual([{ label: DRAFT.label, plantedQuote: DRAFT.quote }]);
  });
});

describe("画面に出す形", () => {
  it("候補に［採る］は無く、［登録］が出る。覚え直しても登録する中身が残る。形の崩れた候補は読まない", async () => {
    const result = await checkEpisodeForeshadows(input(), "第3話", [], answer([item()]));
    const saved = parseProposals(JSON.stringify(addProposals([], "灯台守_確認用", result.findings, "foreshadow")));
    expect(saved).toHaveLength(1);
    expect(saved[0]!.foreshadow).toEqual({ label: "銀の懐中時計", note: "時計に、人に言えない事情がある", quote: item().quote, chapter: 3 });
    const html = renderProposalItem(saved[0]!);
    expect(html).toContain("data-foreshadow=");
    expect(foreshadowButton({ id: "x" })).toBe("");
    expect(html).toContain("2行・伏線・</span>銀の懐中時計：時計に、人に言えない事情がある");
    expect(html).not.toContain("data-accept");
    expect(parseProposals(JSON.stringify([{ ...saved[0], foreshadow: { label: 1 } }]))).toEqual([]);
  });
  it("もう在るもの・読めない台帳を、候補の数と分けて言う", () => {
    expect(foreshadowNotes({ duplicates: 0, unreadable: 0 })).toBe("");
    expect(foreshadowNotes({ duplicates: 2, unreadable: 1 })).toContain("2件は表示していません");
    expect(typoResultText({ findings: [], failures: [], calls: 1, rejected: 0 }, undefined, "候補")).toBe("候補はありませんでした");
  });
});
