import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { applyOutcomeText, applyProposal } from "../src/platform/applyProposal";
import { acceptEditorProposalInFile } from "../src/platform/editorProposals";
import { SAME_LINE_OVERLAP_REASON, acceptProposalCarrying, applyFindingCarrying, recordLineChange } from "../src/platform/sameLine";
import { addProposals, parseProposals, replaceEpisodeProposals } from "../src/app/typoProposals";
import { DEFAULT_MEMO_MARKERS, LineEditJournal } from "../src/shared";

/**
 * **同じ行に指摘・提案が2件あるとき、片方を採っても、もう片方が当たる**（2026-12-08 AQUOS の実機：編集者の提案「姉→兄」を
 * 採ったら、同じ行の AI の指摘「がが→が」が外れ、本文に「がが」が残った。作者の答え「本体と合わせて直す」。引継ぎ書 281章・285章）。
 * 決まりは本体の `core/lineEditJournal.ts`（当てた1行の書き換えを起動のあいだ控え、位置から計算して付け替える。探し直さない）。
 * 作品は作り物だけ。控えはテストのあいだ共有なので、テストごとに別の話を使う
 */
const ROOT = "灯台守_確認用";
const BODY = "姉から手紙がが届いた。\n霧が出た。\n";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** 指摘・提案の時刻（当てるより少し前） */
const before = () => new Date(Date.now() - 5_000).toISOString();

let seq = 0;
async function setup(body = BODY): Promise<{ store: MemoryFileStore; path: string; read: () => Promise<string> }> {
  seq += 1;
  const store = new MemoryFileStore();
  const path = `${ROOT}/本文/第${seq}話 同じ行.txt`;
  await store.createDirectory(`${ROOT}/本文`);
  await store.writeFile(path, encoder.encode(body), { mode: "create" });
  return { store, path, read: async () => decoder.decode(await store.readFile(path)) };
}
const ai = (path: string, target: string, suggestion: string, original = "姉から手紙がが届いた。") => ({
  path,
  line: 1,
  original,
  target,
  suggestion,
  reason: "試し",
  confidence: "high" as const,
  at: before(),
});
const editor = (target: string, suggestion: string, original = "姉から手紙がが届いた。") => ({ line: 1, original, target, suggestion, time: before() });

describe("同じ行の2件（ファイルへ当てる道：下のタブ・電話の全画面）", () => {
  it("編集者の提案を採ったあと、同じ行の AI の指摘が当たる（AQUOS で起きた組）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await read()).toBe("兄から手紙が届いた。\n霧が出た。\n");
  });

  it("AI の指摘を採ったあと、同じ行の編集者の提案が採れる", async () => {
    const { store, path, read } = await setup();
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await read()).toBe("兄から手紙が届いた。\n霧が出た。\n");
  });

  it("AI の指摘を採ったあと、同じ行のもう1つの AI の指摘が当たる", async () => {
    const { store, path, read } = await setup();
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await applyProposal(store, ai(path, "届いた", "着いた"))).toEqual({ kind: "applied" });
    expect(await read()).toBe("姉から手紙が着いた。\n霧が出た。\n");
  });

  it("編集者の提案を採ったあと、同じ行のもう1つの編集者の提案が採れる", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await acceptEditorProposalInFile(store, path, editor("届いた", "着いた"), ROOT)).toBe("applied");
    expect(await read()).toBe("兄から手紙がが着いた。\n霧が出た。\n");
  });

  it("3件続けても当たる（付け替えを重ねる）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await applyProposal(store, ai(path, "届いた", "着いた"))).toEqual({ kind: "applied" });
    expect(await read()).toBe("兄から手紙が着いた。\n霧が出た。\n");
  });
});

describe("原稿を壊さない側の決まり", () => {
  it("2つの直しが重なるときは、当てずに残す（「姉→兄」のあとの「姉から→姉より」）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await applyProposal(store, ai(path, "姉から", "姉より"))).toEqual({ kind: "overlap" });
    expect(await acceptEditorProposalInFile(store, path, editor("姉から", "姉より"), ROOT)).toBe("overlap");
    expect(await read()).toBe("兄から手紙がが届いた。\n霧が出た。\n");
    expect(applyOutcomeText({ kind: "overlap" })).toBe(SAME_LINE_OVERLAP_REASON);
  });

  // 4つの枝のうち、外れると別の字を書き換えるのはここだけ：原文は行に在るが、先に採った直しで前に同じ句ができている
  it("原文がまだ在っても、先に採った直しで前に同じ句ができていたら、当てない（1つ目の「姉は」へ当てない）", async () => {
    const TWO = "兄は来た。姉は言う。\n霧が出た。\n";
    const { store, path, read } = await setup(TWO);
    expect(await acceptEditorProposalInFile(store, path, editor("兄", "姉", "兄は来た。"), ROOT)).toBe("applied");
    expect(await read()).toBe("姉は来た。姉は言う。\n霧が出た。\n");
    // 覚えたときの「姉は」は2つ目。いまは1つ目にも同じ句があり、最初に見つかるのは1つ目
    expect(await applyProposal(store, ai(path, "姉", "妹", "姉は"))).toEqual({ kind: "overlap" });
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "妹", "姉は"), ROOT)).toBe("overlap");
    expect(await read()).toBe("姉は来た。姉は言う。\n霧が出た。\n");
  });

  it("片方を採ったあと、作者が手でその行を直していたら、付け替えない（今までどおり外れる）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    await store.writeFile(path, encoder.encode("兄からの手紙がが届いた。\n霧が出た。\n"), { mode: "overwrite" });
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "stale" });
    expect(await read()).toBe("兄からの手紙がが届いた。\n霧が出た。\n");
  });

  it("覚えた時刻の無い AI の指摘（前のバージョンで覚えたもの）は付け替えない", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    const { at: _at, ...old } = ai(path, "がが", "が");
    expect(await applyProposal(store, old)).toEqual({ kind: "stale" });
    expect(await read()).toBe("兄から手紙がが届いた。\n霧が出た。\n");
  });

  it("採ったあとに覚えた指摘は、前の控えをたどらない（いまの本文の原文でそのまま当たる）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    const later = { ...ai(path, "がが", "が", "兄から手紙がが届いた。"), at: new Date(Date.now() + 5_000).toISOString() };
    expect(await applyProposal(store, later)).toEqual({ kind: "applied" });
    expect(await read()).toBe("兄から手紙が届いた。\n霧が出た。\n");
  });

  it("書けなかった直しは控えない（次の指摘は、いまの本文でそのまま照らす）", async () => {
    const { store, path, read } = await setup("<<<<<<< HEAD\n姉から手紙がが届いた。\n");
    expect(await applyProposal(store, { ...ai(path, "がが", "が"), line: 2 })).toEqual({ kind: "conflict" });
    expect(await read()).toBe("<<<<<<< HEAD\n姉から手紙がが届いた。\n");
  });

  it("別の行の直しは響かない", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, { line: 2, original: "霧が出た。", target: "霧", suggestion: "靄", time: before() }, ROOT)).toBe("applied");
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await read()).toBe("姉から手紙が届いた。\n靄が出た。\n");
  });
});

describe("当てる計算（原稿の板も同じ部品を通る）", () => {
  const TEXT = "霧が出た。\n姉から手紙がが届いた。\n";
  const finding = (target: string, suggestion: string) => ({ line: 2, original: "姉から手紙がが届いた。", target, suggestion });

  it("当てた位置は全文の中の位置で返す（2行目より下でもカーソルがずれない）", () => {
    const journal = new LineEditJournal();
    const applied = applyFindingCarrying("作品/本文/板.txt", finding("がが", "が"), before(), TEXT, journal);
    expect(applied).toMatchObject({ kind: "applied", text: "霧が出た。\n姉から手紙が届いた。\n", offset: "霧が出た。\n姉から手紙".length });
    if (applied.kind !== "applied") return;
    expect(applied.change).toEqual({ line: 2, lineBefore: "姉から手紙がが届いた。", edit: { at: 5, removed: "がが", inserted: "が" } });
  });

  it("欄へ入れたあとに控えると、同じ行の編集者の提案が付け替えで当たる（板で AI の指摘 → 編集者の提案）", () => {
    const journal = new LineEditJournal();
    const first = applyFindingCarrying("作品/本文/板.txt", finding("がが", "が"), before(), TEXT, journal);
    if (first.kind !== "applied") throw new Error("1件目が当たらない");
    // 控える前は、今までどおり見つからない
    expect(acceptProposalCarrying("作品/本文/板.txt", finding("姉", "兄"), before(), first.text, DEFAULT_MEMO_MARKERS, journal)).toEqual({ kind: "stale" });
    recordLineChange("作品/本文/板.txt", first.change, journal);
    expect(acceptProposalCarrying("作品/本文/板.txt", finding("姉", "兄"), before(), first.text, DEFAULT_MEMO_MARKERS, journal)).toMatchObject({ kind: "applied", text: "霧が出た。\n兄から手紙が届いた。\n" });
  });

  it("道の字の形が違っても（iOS の置き場は NFD、台帳は NFC）、同じ話として控えを引く", () => {
    const journal = new LineEditJournal();
    const nfc = "作品/本文/第1話 ガラスの灯台.txt".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(nfd).not.toBe(nfc);
    const first = applyFindingCarrying(nfd, finding("がが", "が"), before(), TEXT, journal);
    if (first.kind !== "applied") throw new Error("1件目が当たらない");
    recordLineChange(nfd, first.change, journal);
    expect(acceptProposalCarrying(nfc, finding("姉", "兄"), before(), first.text, DEFAULT_MEMO_MARKERS, journal)).toMatchObject({ kind: "applied" });
  });
});

describe("AI の指摘の覚え", () => {
  it("覚えるときに時刻を付ける。前のバージョンの覚え（時刻なし）も読める。時刻が字でない覚えは読まない", () => {
    const now = new Date("2026-12-09T01:00:00.000Z");
    const found = { path: "作品/本文/第1話.txt", line: 1, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high" as const };
    const added = addProposals([], "作品", [found], "typo", now);
    expect(added[0]).toMatchObject({ at: "2026-12-09T01:00:00.000Z" });
    expect(replaceEpisodeProposals([], "作品", found.path, [found], "typo", now)[0]).toMatchObject({ at: "2026-12-09T01:00:00.000Z" });
    const { at: _at, ...old } = added[0]!;
    expect(parseProposals(JSON.stringify([old, added[0]]))).toHaveLength(2);
    expect(parseProposals(JSON.stringify([{ ...old, at: 123 }]))).toHaveLength(0);
  });
});
