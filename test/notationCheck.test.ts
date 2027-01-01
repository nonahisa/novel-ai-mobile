import { emptyCharacter } from "novel-ai-assistant/src/models/character";
import { describe, expect, it } from "vitest";
import { addProposals, kindOf, parseProposals, replaceWorkProposals, type TypoProposal } from "../src/app/typoProposals";
import { applyProposal } from "../src/platform/applyProposal";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { majorityKeep, notationFindings, notationFixCount, notationOptions, scanNotation } from "../src/platform/notationCheck";

/**
 * **表記ゆれ検知**（本体の設計書6.8.9。AI は使わない。引継ぎ書 300章）。組の見つけ方は本体の部品。ここではモバイル版の流れ
 * （作品の全話を数える・競合の話は見ない・選んだ組だけを指摘にする・同じ行の同じ語が1つずつ当たる）を見る。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function work(files: Record<string, string>): Promise<MemoryFileStore> {
  const store = new MemoryFileStore();
  for (const dir of ["本文", "設定", "設定/characters", ".aiwriter"]) await store.createDirectory(`${ROOT}/${dir}`);
  for (const [name, text] of Object.entries(files)) await store.writeFile(`${ROOT}/${name}`, encoder.encode(text), { mode: "create" });
  return store;
}
const first = `${ROOT}/本文/第1話 手紙.txt`;
const second = `${ROOT}/本文/第2話 霧.txt`;
const read = async (store: MemoryFileStore, path: string) => decoder.decode(await store.readFile(path));

describe("表記ゆれ検知", () => {
  it("作品の全話を合わせて数え、両方の書き方が出ている組だけを返す", async () => {
    const store = await work({ "本文/第1話 手紙.txt": "　今日は良い風だ。\n　良い灯りだ。\n　全ての窓を拭く。\n", "本文/第2話 霧.txt": "　よい霧だ。\n" });
    const scan = await scanNotation(store, ROOT);
    expect(scan.scanned).toBe(2);
    expect(scan.groups).toHaveLength(1);
    expect(notationOptions(scan.groups[0]!)).toEqual([
      { keep: "良い", label: "良い", count: 2, dialogueOnly: false, official: expect.any(Boolean) },
      { keep: "よい", label: "よい", count: 1, dialogueOnly: false, official: expect.any(Boolean) },
    ]);
    expect(majorityKeep(scan.groups[0]!)).toBe("良い");
    expect(notationFixCount(scan.groups[0]!, "良い")).toBe(1);
    expect(notationFixCount(scan.groups[0]!, "よい")).toBe(2);
  });

  it("競合が残っている話は数えず、名前を返す（印のある話と、まだ選んでいない話）", async () => {
    const store = await work({
      "本文/第1話 手紙.txt": "　良い風だ。\n",
      "本文/第2話 霧.txt": "<<<<<<< この端末\n　よい霧だ。\n=======\n　よい夜だ。\n>>>>>>> GitHub\n",
    });
    const marked = await scanNotation(store, ROOT);
    expect(marked.groups).toEqual([]);
    expect(marked.conflicted).toEqual([second]);
    const undecided = await scanNotation(store, ROOT, new Set([first]));
    expect(undecided.conflicted).toEqual([first, second]);
    expect(undecided.scanned).toBe(0);
  });

  it("「今後直さない」の語を含む組は出さず、数を返す", async () => {
    const store = await work({
      "本文/第1話 手紙.txt": "　良い風だ。\n　よい霧だ。\n",
      "設定/keep_words.json": JSON.stringify({ schemaVersion: 1, words: [{ word: "よい", note: "", addedAt: "2026-12-11" }] }),
    });
    const scan = await scanNotation(store, ROOT);
    expect(scan.groups).toEqual([]);
    expect(scan.keptGroupCount).toBe(1);
  });

  it("行番号は元のファイルの行（CRLF でもずれない）。選んでいない組は何も出さない", async () => {
    const store = await work({ "本文/第1話 手紙.txt": "　霧が出た。\r\n　良い風だ。\r\n　よい霧だ。\r\n　良い夜だ。\r\n" });
    const { groups } = await scanNotation(store, ROOT);
    expect(notationFindings(groups, new Map()).findings).toEqual([]);
    const { findings } = notationFindings(groups, new Map([[groups[0]!.key, "良い"]]));
    expect(findings).toEqual([expect.objectContaining({ path: first, line: 3, target: "よい", suggestion: "良い", reason: "表記ゆれ" })]);
    expect(findings[0]).toMatchObject({ group: "よい → 良い", lineText: "　よい霧だ。" });
    expect(await applyProposal(store, findings[0]!)).toEqual({ kind: "applied" });
    expect(await read(store, first)).toBe("　霧が出た。\r\n　良い風だ。\r\n　良い霧だ。\r\n　良い夜だ。\r\n");
  });

  it("投稿サイトの頭書きがある話でも、元のファイルの行で数える", async () => {
    const head = "【エピソードタイトル】\n第1話\n\n【本文】\n";
    const store = await work({ "本文/第1話 手紙.txt": `${head}　良い風だ。\n　良い灯りだ。\n　よい霧だ。\n` });
    const { groups } = await scanNotation(store, ROOT);
    const { findings } = notationFindings(groups, new Map([[groups[0]!.key, "良い"]]));
    expect(findings.map((f) => f.line)).toEqual([7]);
    expect(await applyProposal(store, findings[0]!)).toEqual({ kind: "applied" });
    expect(await read(store, first)).toBe(`${head}　良い風だ。\n　良い灯りだ。\n　良い霧だ。\n`);
  });

  it("半角の数字は、全角が無くても組になり、数字ごとに替える先が違う", async () => {
    const store = await work({ "本文/第1話 手紙.txt": "　3人と5匹。\n" });
    const { groups } = await scanNotation(store, ROOT);
    const { findings } = notationFindings(groups, new Map([[groups[0]!.key, majorityKeep(groups[0]!)!]]));
    expect(findings.map((f) => `${f.target}→${f.suggestion}`)).toEqual(["3→３", "5→５"]);
  });

  it("固有名詞は、登録した名前と別名をそのまま使う（モブも入れる）", async () => {
    const store = await work({
      "本文/第1話 手紙.txt": "　マルキオが来た。\n　まるきおは笑った。\n",
      "設定/characters/char_001.json": JSON.stringify({ ...emptyCharacter("char_001", "マルキオ"), isMob: true }),
    });
    const { groups } = await scanNotation(store, ROOT);
    expect(groups.map((group) => group.kind)).toEqual(["proper_noun"]);
  });
});

describe("同じ行に同じ語が続くとき", () => {
  const line = "　よい。よい。よい。それでよい。";
  const kept = async () => {
    const store = await work({ "本文/第1話 手紙.txt": `　良い風だ。\n${line}\n` });
    const { groups } = await scanNotation(store, ROOT);
    const { findings, unplaced } = notationFindings(groups, new Map([[groups[0]!.key, "良い"]]));
    return { store, list: replaceWorkProposals([], ROOT, findings, "notation", new Date(Date.now() - 5_000)), unplaced };
  };
  const shown = (text: string) => text.split("\n")[1];

  it("1件ずつ別の指摘になる（番号が重なって落ちない）。覚えて読み直しても残る", async () => {
    const { list, unplaced } = await kept();
    expect(list.length + unplaced).toBe(4);
    expect(new Set(list.map((item) => item.id)).size).toBe(list.length);
    expect(parseProposals(JSON.stringify(list)).map(kindOf)).toEqual(list.map(() => "notation"));
  });

  it("どれか1件だけを採ると、その所だけが替わる（別の所の同じ語を替えない）", async () => {
    const at = [1, 4, 7, 13];
    const { list } = await kept();
    expect(list.length).toBeGreaterThan(0);
    const changed: number[] = [];
    for (const item of list) {
      const { store } = await kept();
      expect(await applyProposal(store, { ...item, at: new Date().toISOString() })).toEqual({ kind: "applied" });
      const after = shown(await read(store, first))!;
      changed.push(at.find((column) => after === line.slice(0, column) + "良い" + line.slice(column + 2)) ?? -1);
    }
    expect(changed).not.toContain(-1);
    expect(new Set(changed).size).toBe(changed.length);
  });

  it("上から順に採っていくと、当たったものはどれも別の所に当たる", async () => {
    const { store, list } = await kept();
    let applied = 0;
    for (const item of list) if ((await applyProposal(store, item)).kind === "applied") applied++;
    const after = shown(await read(store, first))!;
    expect(after.split("良い").length - 1).toBe(applied);
    expect(after.replaceAll("良い", "よい")).toBe(line);
    expect(applied).toBeGreaterThanOrEqual(2);
  });
});

describe("行の終わりに同じ語が続くとき（「よい、よい、よい」）", () => {
  it("3つめは、原文を行ぜんたいにして語の位置を持つ。どれを採っても、その所だけが替わる", async () => {
    // 本体の広げ方のままだと、3つめの指摘が2つめの語を替える
    const line = "　よい、よい、よい";
    const files = { "本文/第1話 手紙.txt": `　良い風だ。\n${line}\n` };
    const { groups } = await scanNotation(await work(files), ROOT);
    const { findings, unplaced } = notationFindings(groups, new Map([[groups[0]!.key, "良い"]]));
    expect(unplaced).toBe(0);
    // 最初の語で足りるものには位置を付けない（付けると、行の別の所を1字直しただけで当たらなくなる）
    expect(findings.map((finding) => finding.targetOffset)).toEqual([undefined, undefined, 7]);
    expect(findings[2]!.original).toBe(line);
    // 覚えて読み直しても、番号も位置も残る
    const saved = parseProposals(JSON.stringify(replaceWorkProposals([], ROOT, findings, "notation")));
    expect(saved.map((item) => item.targetOffset)).toEqual([undefined, undefined, 7]);
    expect(new Set(saved.map((item) => item.id)).size).toBe(3);
    const results: string[] = [];
    for (const finding of findings) {
      const store = await work(files);
      expect(await applyProposal(store, finding)).toEqual({ kind: "applied" });
      results.push((await read(store, first)).split("\n")[1]!);
    }
    expect(results).toEqual(["　良い、よい、よい", "　よい、良い、よい", "　よい、よい、良い"]);
  });
});

describe("表記ゆれの指摘の入れ替え", () => {
  const finding = (path: string, target: string) => ({ path, line: 1, original: target, target, suggestion: "良い", reason: "表記ゆれ", confidence: "medium" as const });
  it("走らせ直すと、その作品の表記ゆれを丸ごと替える。ほかの作品と誤字脱字は残す", () => {
    let list: TypoProposal[] = addProposals([], ROOT, [finding(first, "がが")], "typo");
    list = addProposals(list, "別の作品", [finding("別の作品/本文/第1話.txt", "よい")], "notation");
    list = replaceWorkProposals(list, ROOT, [finding(first, "よい"), finding(second, "よい")], "notation");
    list = replaceWorkProposals(list, ROOT, [finding(second, "よい")], "notation");
    expect(list.map((item) => `${item.path}:${kindOf(item)}`)).toEqual([`${first}:typo`, "別の作品/本文/第1話.txt:notation", `${second}:notation`]);
  });
});
