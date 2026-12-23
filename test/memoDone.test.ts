import { afterEach, describe, expect, it } from "vitest";
import { followRemovedBulkLines, readBulkRecords, BULK_RECORDS_KEY } from "../src/app/bulkAccept";
import { memoDoneMessage } from "../src/app/memoDone";
import { followRemovedLines, proposalId, type TypoProposal } from "../src/app/typoProposals";
import { applyProposal } from "../src/platform/applyProposal";
import { removeMemoFromEpisode, type MemoDoneOptions } from "../src/platform/memoDone";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { RECOVERY_DIRECTORY_NAME, setBodyWriteGuard } from "../src/platform/textFile";
import { DEFAULT_MEMO_MARKERS, parseMemos } from "../src/shared";

/**
 * **付箋の［済み］**（引継ぎ書 159章）：付箋の行だけを本文から消す。原稿を書き換えるので、消してはいけない場面と、
 * ほかの字・改行が1バイトも変わらないことを見る。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
// 濁点の字を入れておく（字の形〈NFC・NFD〉の違いを見る）
const PATH = `${ROOT}/本文/第1話 届いた手紙がある.txt`;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const read = async (store: MemoryFileStore) => decoder.decode(await store.readFile(PATH));
const recoveries = async (store: MemoryFileStore) => {
  const dir = `${ROOT}/本文/${RECOVERY_DIRECTORY_NAME}`;
  const names = await store.listFiles(dir).catch(() => [] as string[]);
  return Promise.all(names.map(async (name) => decoder.decode(await store.readFile(`${dir}/${name}`))));
};
async function work(body: string, config?: string): Promise<MemoryFileStore> {
  const store = new MemoryFileStore();
  await store.createDirectory(`${ROOT}/本文`);
  await store.createDirectory(`${ROOT}/.aiwriter`);
  await store.writeFile(PATH, encoder.encode(body), { mode: "create" });
  if (config !== undefined) await store.writeFile(`${ROOT}/.aiwriter/config.json`, encoder.encode(config), { mode: "create" });
  return store;
}
/** 画面と同じ読み方（LF にそろえてから付箋を拾う） */
const memosOf = (body: string, markers = DEFAULT_MEMO_MARKERS) => parseMemos(body.replace(/\r\n?/g, "\n"), PATH, markers);
async function done(body: string, options: MemoDoneOptions & { nth?: number } = {}) {
  const store = await work(body);
  const outcome = await removeMemoFromEpisode(store, ROOT, PATH, memosOf(body)[options.nth ?? 0]!, options);
  return { store, outcome, text: await read(store) };
}

afterEach(() => setBodyWriteGuard(undefined));

describe("付箋の行だけを消す", () => {
  it("消すのはその行だけ。書く前の本文が控えに残る", async () => {
    const body = "姉から手紙が届いた。\n// 確認：灯台の高さ\n霧が出た。\n// 残す付箋\n";
    const touched: string[] = [];
    const { store, outcome, text } = await done(body, { beforeWrite: async (path) => void touched.push(path) });
    expect(outcome).toMatchObject({ kind: "removed", count: 1 });
    expect(text).toBe("姉から手紙が届いた。\n霧が出た。\n// 残す付箋\n");
    expect(await recoveries(store)).toEqual([body]);
    expect(touched).toEqual([PATH]);
  });
  it.each([
    ["CRLF", "一。\r\n// 付箋\r\n二。\r\n", "一。\r\n二。\r\n"],
    ["改行が混ざった話", "一。\r\n二。\n// 付箋\r\n三。\n四。\r\n", "一。\r\n二。\n三。\n四。\r\n"],
    ["末に改行の無い話の途中", "一。\n// 付箋\n二。", "一。\n二。"],
    ["末に改行の無い話の最後の行", "一。\n// 付箋", "一。"],
    ["最後の付箋の上の空行は残す", "一。\n\n\n// 付箋", "一。\n\n"],
    ["末に改行の在る話の最後の行", "一。\n\n// 付箋\n", "一。\n\n"],
    ["末の空行", "一。\n// 付箋\n\n\n", "一。\n\n\n"],
    ["付箋だけの話", "// 付箋\n", ""],
    ["BOM の在る話", "\ufeff一。\r\n// 付箋\r\n二。", "\ufeff一。\r\n二。"],
  ])("ほかの字と改行は変えない：%s", async (_name, before, after) => {
    const { store, outcome } = await done(before);
    expect(outcome.kind).toBe("removed");
    expect(await store.readFile(PATH)).toEqual(encoder.encode(after));
  });
  it("囲みの付箋は、囲みを丸ごと（CRLF の話でも）。作品の選んだ印で照らす", async () => {
    const config = JSON.stringify({ memoMarkers: ["comment"] });
    const body = "一。\r\n<!-- ここは\r\n書き直す -->\r\n// 本文の行\r\n二。\r\n";
    const store = await work(body, config);
    const { readWorkMemoMarkers } = await import("../src/platform/memoMarkers");
    const markers = await readWorkMemoMarkers(store, ROOT);
    const memos = memosOf(body, markers);
    expect(memos).toHaveLength(1);
    expect(await removeMemoFromEpisode(store, ROOT, PATH, memos[0]!)).toMatchObject({ kind: "removed", count: 2 });
    expect(await read(store)).toBe("一。\r\n// 本文の行\r\n二。\r\n");
  });
  it("続けて消しても、控えは毎回残る", async () => {
    const body = "// 一枚目\n一。\n// 二枚目\n";
    const store = await work(body);
    await removeMemoFromEpisode(store, ROOT, PATH, memosOf(body)[0]!);
    const next = await read(store);
    await removeMemoFromEpisode(store, ROOT, PATH, memosOf(next)[0]!);
    expect(await read(store)).toBe("一。\n");
    expect((await recoveries(store)).sort()).toEqual([body, next].sort());
  });
});

describe("消さない場面（本文は1字も変わらず、控えも作らない）", () => {
  const body = "一。\n// 付箋\n二。\n";
  const seen = memosOf(body)[0]!;
  const refuse = async (store: MemoryFileStore, options: MemoDoneOptions = {}) => {
    const before = await read(store);
    const outcome = await removeMemoFromEpisode(store, ROOT, PATH, seen, options);
    expect(await read(store)).toBe(before);
    expect(await recoveries(store)).toEqual([]);
    return outcome;
  };
  it.each([
    ["付箋の文が1字違う", "一。\n// 付箋。\n二。\n"],
    ["行の頭に空白が付いた", "一。\n // 付箋\n二。\n"],
    ["上に行が足されて、別の行がそこに来た", "零。\n一。\n// 付箋\n二。\n"],
    ["別の付箋がそこに来た", "一。\n// 新しい付箋\n// 付箋\n"],
  ])("見たあとで変わった：%s", async (_name, now) => {
    expect((await refuse(await work(now))).kind).toBe("changed");
  });
  it("競合の印が残っている話・まだ選んでいない話（名前の字の形が違っても）", async () => {
    expect((await refuse(await work(`${body}<<<<<<< ours\nあ\n=======\nい\n>>>>>>> theirs\n`))).kind).toBe("conflict");
    expect((await refuse(await work(body), { undecidedConflicts: new Set([PATH.normalize("NFD")]) })).kind).toBe("conflict");
  });
  it("校閲中の話", async () => {
    setBodyWriteGuard(async () => "校閲中です");
    expect(await refuse(await work(body))).toEqual({ kind: "failed", reason: "review_locked", detail: "校閲中です" });
  });
  it("作品の設定が読めない", async () => {
    expect((await refuse(await work(body, "{壊れた"))).kind).toBe("config");
  });
  it("読んでから書くまでに外で変わった", async () => {
    const store = await work(body);
    const outcome = await removeMemoFromEpisode(store, ROOT, PATH, seen, { beforeWrite: () => store.writeFile(PATH, encoder.encode(`${body}外で足した。\n`), { mode: "overwrite" }) });
    expect(outcome).toEqual({ kind: "failed", reason: "modified_externally" });
    expect(await read(store)).toBe(`${body}外で足した。\n`);
  });
});

describe("消したあとの、下の行の指摘", () => {
  const item = (line: number, original: string, target: string, suggestion: string, over: Partial<TypoProposal> = {}): TypoProposal => {
    const base = { root: ROOT, path: PATH, line, original, target, suggestion, reason: "衍字", confidence: "high" as const, at: "2026-12-23T00:00:00.000Z", ...over };
    return { ...base, id: proposalId(base) };
  };
  it("番号を詰めるので、［採る］が正しい行に当たる。上の行とほかの話の指摘は変えない", async () => {
    const body = "霧がが出た。\n// 付箋\n霧がが出た。\n";
    const list = [item(1, "霧がが出た。", "がが", "が"), item(2, "// 付箋", "箋", "せん"), item(3, "霧がが出た。", "がが", "が"), item(3, "霧がが出た。", "がが", "が", { path: `${ROOT}/本文/第2話.txt` })];
    const store = await work(body);
    const outcome = await removeMemoFromEpisode(store, ROOT, PATH, memosOf(body)[0]!);
    if (outcome.kind !== "removed") throw new Error(outcome.kind);
    const next = followRemovedLines(list, PATH, { text: outcome.text, line: 2, count: outcome.count });
    expect(next.map((each) => `${each.path === PATH ? 1 : 2}:${each.line}`)).toEqual(["1:1", "1:2", "2:3"]);
    expect(next[0]).toBe(list[0]);
    expect(next[1]!.id).toBe(proposalId(next[1]!));
    expect((await applyProposal(store, next[1]!)).kind).toBe("applied");
    expect(await read(store)).toBe("霧がが出た。\n霧が出た。\n");
  });
  it("同じ行の片方を先に採っていても、残った指摘が当たる", async () => {
    const body = "// 付箋\n　霧がが出て、船がが戻る。\n";
    const store = await work(body);
    const first = item(2, "霧がが出て", "がが", "が");
    const second = item(2, "　霧がが出て、船がが戻る。", "船がが", "船が");
    expect((await applyProposal(store, first)).kind).toBe("applied");
    const now = await read(store);
    const outcome = await removeMemoFromEpisode(store, ROOT, PATH, memosOf(now)[0]!);
    if (outcome.kind !== "removed") throw new Error(outcome.kind);
    const [moved] = followRemovedLines([second], PATH, { text: outcome.text, line: 1, count: 1 });
    expect((await applyProposal(store, moved!)).kind).toBe("applied");
    expect(await read(store)).toBe("　霧が出て、船が戻る。\n");
  });
  it("まとめて採った控えの行も詰める（ほかの話はそのまま）", () => {
    const kept: Record<string, string> = {};
    const storage = { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => void (kept[key] = value) };
    const change = (line: number) => ({ line, lineBefore: "よい。", edit: { at: 0, removed: "よい", inserted: "良い" } });
    kept[BULK_RECORDS_KEY] = JSON.stringify([
      { id: "b1", root: ROOT, group: "よい → 良い", startedAt: new Date().toISOString(), total: 2, done: 2, finished: true, items: [item(5, "よい", "よい", "良い")], files: [{ path: PATH, changes: [change(1), change(5)] }, { path: "別", changes: [change(5)] }] },
    ]);
    followRemovedBulkLines(storage, PATH, { text: "", line: 2, count: 2 });
    const [record] = readBulkRecords(storage);
    expect(record!.files.map((file) => file.changes.map((each) => each.line))).toEqual([[1, 3], [5]]);
    expect(record!.items[0]!.line).toBe(3);
  });
});

it("確認の窓の文：囲みは1つにつなぎ、長い付箋は切る", () => {
  expect(memoDoneMessage("// 確認：灯台の高さ")).toBe("「// 確認：灯台の高さ」を本文から消します。");
  expect(memoDoneMessage("<!-- ここは\n書き直す -->")).toBe("「<!-- ここは 書き直す -->」を本文から消します。");
  expect(memoDoneMessage(`// ${"あ".repeat(80)}`)).toContain("…」");
});
