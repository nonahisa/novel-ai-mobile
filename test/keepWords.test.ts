import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepProposalWord, renderKeepWords } from "../src/app/keepWordScreen";
import { canKeepWord, parseProposals, type TypoProposal } from "../src/app/typoProposals";
import { addKeepWord, readKeepWordList, removeKeepWord } from "../src/platform/keepWords";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { readKeepWords } from "../src/platform/proofreadCheck";

/** 指摘対象外（`設定/keep_words.json`）。語の決まりは本体の部品。ここは、足す・外す・壊さないことと、指摘の［対象外］を見る。作品は作り物 */
const SETTINGS = "作品/設定";
const FILE = `${SETTINGS}/keep_words.json`;
const put = (store: MemoryFileStore, value: unknown) => store.putExternally(FILE, new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)));
const text = async (store: MemoryFileStore) => new TextDecoder().decode(await store.readFile(FILE));
const NOW = new Date(2026, 11, 24, 8, 0);

describe("足す・外す", () => {
  it("無ければ作る。本体と同じ形・端末の日付。外すと、その語だけが消える", async () => {
    const store = new MemoryFileStore();
    expect(await addKeepWord(store, SETTINGS, " はよ ", "姉の口癖", { now: NOW })).toEqual({ kind: "changed" });
    expect(await text(store)).toBe(`${JSON.stringify({ schemaVersion: 1, words: [{ word: "はよ", note: "姉の口癖", addedAt: "2026-12-24" }] }, null, 2)}\n`);
    expect(await addKeepWord(store, SETTINGS, "はよ", "")).toEqual({ kind: "same" });
    await addKeepWord(store, SETTINGS, "あらへん", "");
    expect(await removeKeepWord(store, SETTINGS, "はよ")).toEqual({ kind: "changed" });
    expect(await removeKeepWord(store, SETTINGS, "はよ")).toEqual({ kind: "same" });
    expect(await readKeepWordList(store, SETTINGS)).toMatchObject({ kind: "words", words: [{ word: "あらへん" }] });
  });
  it("1字・空・改行のある語は足さない", async () => {
    const store = new MemoryFileStore();
    for (const word of ["の", " ", "はよ\nせえ"]) expect((await addKeepWord(store, SETTINGS, word, "")).kind).toBe("refused");
    await expect(store.readFile(FILE)).rejects.toThrow();
  });
  it("手で書いた形（字だけの語）と、知らない欄を残す", async () => {
    const store = new MemoryFileStore();
    put(store, { schemaVersion: 1, memo: "残す", words: ["せやな", { word: "ほな", note: "", addedAt: "", color: "red" }] });
    await addKeepWord(store, SETTINGS, "はよ", "", { now: NOW });
    expect(JSON.parse(await text(store))).toEqual({ schemaVersion: 1, memo: "残す", words: ["せやな", { word: "ほな", note: "", addedAt: "", color: "red" }, { word: "はよ", note: "", addedAt: "2026-12-24" }] });
    await removeKeepWord(store, SETTINGS, "せやな");
    expect(JSON.parse(await text(store)).words).toHaveLength(2);
  });
  it("壊れている・新しい形の記録には書かない（作者の語を消さない）", async () => {
    for (const broken of ["{壊れ", JSON.stringify({ words: "はよ" }), JSON.stringify({ schemaVersion: 2, words: [] })]) {
      const store = new MemoryFileStore();
      put(store, broken);
      expect((await addKeepWord(store, SETTINGS, "はよ", "")).kind).toBe("refused");
      expect((await removeKeepWord(store, SETTINGS, "はよ")).kind).toBe("refused");
      expect(await text(store)).toBe(broken);
    }
  });
  it("続けて足しても両方残る。書く直前に外で変わったら、読み直して足す", async () => {
    const store = new MemoryFileStore();
    await Promise.all([addKeepWord(store, SETTINGS, "はよ", ""), addKeepWord(store, SETTINGS, "ほな", "")]);
    let changed = false;
    await addKeepWord(store, SETTINGS, "せや", "", {
      beforeWrite: async () => {
        if (changed) return;
        changed = true;
        put(store, { schemaVersion: 1, words: ["外で足した語", "はよ", "ほな"] });
      },
    });
    const list = await readKeepWordList(store, SETTINGS);
    expect(list.kind === "words" && list.words.map((entry) => entry.word)).toEqual(["外で足した語", "はよ", "ほな", "せや"]);
  });
});

describe("手で書いた、まれな形", () => {
  it("Shift_JIS の記録は、一覧でも検知でも同じに読む", async () => {
    const store = new MemoryFileStore();
    // {"words":["はよ"]} の「はよ」が 82 CD 82 E6
    const head = new TextEncoder().encode('{"words":["');
    store.putExternally(FILE, new Uint8Array([...head, 0x82, 0xcd, 0x82, 0xe6, ...new TextEncoder().encode('"]}')]));
    expect(await readKeepWordList(store, SETTINGS)).toMatchObject({ words: [{ word: "はよ" }] });
    expect(await readKeepWords(store, SETTINGS)).toMatchObject([{ word: "はよ" }]);
  });
  it("読めない訳に、部品の英語を出さない", async () => {
    for (const broken of ["", "{壊れ"]) {
      const store = new MemoryFileStore();
      put(store, broken);
      const list = await readKeepWordList(store, SETTINGS);
      expect(list).toEqual({ kind: "unreadable", detail: "書き方を読み取れません" });
      expect((await addKeepWord(store, SETTINGS, "はよ", "")).kind).toBe("refused");
      expect(await text(store)).toBe(broken);
    }
  });
});

it("形の違う件が混ざっていても、ほかの語は読める。足す・外すときも、その件を落とさない", async () => {
  const store = new MemoryFileStore();
  put(store, '{"words":[null,{"note":"語が無い"},"はよ"]}');
  expect(await readKeepWordList(store, SETTINGS)).toMatchObject({ kind: "words", words: [{ word: "はよ" }] });
  expect((await addKeepWord(store, SETTINGS, "ほな", "")).kind).toBe("changed");
  expect((await removeKeepWord(store, SETTINGS, "はよ")).kind).toBe("changed");
  expect(JSON.parse((await text(store))!).words).toEqual([null, { note: "語が無い" }, expect.objectContaining({ word: "ほな" })]);
});

describe("一覧の描き方", () => {
  it("無い・読めないを分ける。編集部の作品では［外す］を出さない", () => {
    expect(renderKeepWords({ kind: "words", words: [] }, true)).toContain("まだありません");
    expect(renderKeepWords({ kind: "unreadable", detail: "壊れ" }, true)).toContain("読み込めませんでした");
    const words = [{ word: "<はよ>", note: "姉", addedAt: "" }];
    expect(renderKeepWords({ kind: "words", words }, true)).toContain('data-keep-remove="&lt;はよ&gt;"');
    expect(renderKeepWords({ kind: "words", words }, false)).not.toContain("data-keep-remove");
  });
});

describe("指摘の［対象外］", () => {
  const item = (over: Partial<TypoProposal>): TypoProposal => ({ root: "作品", path: "作品/本文/第4話.txt", id: "a", line: 2, original: "「はよ帰らな」", target: "はよ", suggestion: "早く", reason: "話し言葉", confidence: "high", ...over });
  let saved = "";
  const storage = { getItem: () => saved, setItem: (_key: string, value: string) => void (saved = value) };
  const left = () => parseProposals(saved).map((proposal) => proposal.id);
  beforeEach(() => {
    saved = JSON.stringify([
      item({}),
      item({ id: "b", line: 9, kind: "proofread", original: "はよせえ、と言う", target: "はよせえ" }),
      item({ id: "c", kind: "ijidokun" }),
      item({ id: "d", root: "別の作品", path: "別の作品/本文/1.txt" }),
      item({ id: "e", original: "霧が出た", target: "霧が" }),
    ]);
  });
  const deps = (store: MemoryFileStore, over = {}) => ({ store, storage, toast: vi.fn(), undecidedConflicts: async () => [], ...over });

  it("記録に足してから、その指摘と、同じ作品でこの語を含む指摘を外す。ほかの種類・ほかの作品は残す", async () => {
    const store = new MemoryFileStore();
    const d = deps(store);
    await keepProposalWord(d, "a");
    expect(JSON.parse(await text(store)).words[0]).toMatchObject({ word: "はよ", note: "「早く」への指摘を断った（第4話.txt）" });
    expect(left()).toEqual(["c", "d", "e"]);
    expect(d.toast).toHaveBeenCalledWith("「はよ」を指摘対象外にしました（ほかの指摘 1件も外しました）");
  });
  it("書けないとき（壊れている・競合が残っている・同期中・編集部の作品）は、指摘を残して訳を言う", async () => {
    const broken = new MemoryFileStore();
    put(broken, "{壊れ");
    const editor = new MemoryFileStore();
    editor.putExternally("作品/.aiwriter/editor-share-manifest.json", new TextEncoder().encode("{}"));
    for (const d of [deps(broken), deps(new MemoryFileStore(), { undecidedConflicts: async () => [FILE] }), deps(new MemoryFileStore(), { busyRepos: () => ["作品"] }), deps(editor)]) {
      await keepProposalWord(d, "a");
      expect(left()).toHaveLength(5);
      expect(d.toast).toHaveBeenCalledTimes(1);
    }
  });
  it("表記ゆれは、同じ組のほかの書き方への指摘も外す（検知が組ごと外すため）。別の組は残す", async () => {
    const group = "よい・ヨイ → 良い";
    saved = JSON.stringify([
      item({ id: "n1", kind: "notation", original: "よい", target: "よい", suggestion: "良い", group }),
      item({ id: "n2", kind: "notation", original: "ヨイ", target: "ヨイ", suggestion: "良い", group }),
      item({ id: "n3", kind: "notation", original: "事", target: "こと", suggestion: "事", group: "こと → 事" }),
      item({ id: "n4", root: "別の作品", kind: "notation", original: "ヨイ", target: "ヨイ", suggestion: "良い", group }),
    ]);
    await keepProposalWord(deps(new MemoryFileStore()), "n1");
    expect(left()).toEqual(["n3", "n4"]);
  });
  it("確かめたあと、書く直前に同期が始まっていたら書かず、指摘を残す", async () => {
    const store = new MemoryFileStore();
    let looked = 0;
    const d = deps(store, { busyRepos: () => (++looked > 1 ? ["作品"] : []) });
    await keepProposalWord(d, "a");
    await expect(store.readFile(FILE)).rejects.toThrow();
    expect(left()).toHaveLength(5);
    expect(d.toast).toHaveBeenCalledWith("この作品は同期中です。完了後に、もう一度お試しください");
  });
  it("出すのは誤字脱字・推敲・表記ゆれの、原文に在る2〜20字だけ", () => {
    expect(["typo", "proofread", "notation"].every((kind) => canKeepWord(item({ kind: kind as never })))).toBe(true);
    expect(canKeepWord(item({ kind: "ijidokun" }))).toBe(false);
    expect(canKeepWord(item({ kind: "contradiction" }))).toBe(false);
    expect(canKeepWord(item({ target: "は" }))).toBe(false);
    expect(canKeepWord(item({ target: "同じ語が2つあります" }))).toBe(false);
    expect(canKeepWord(item({ original: "あ".repeat(30), target: "あ".repeat(21) }))).toBe(false);
  });
});
