import { afterEach, describe, expect, it } from "vitest";
import { bulkGroupsOf, bulkResultText, readBulkRecords, renderBulkRows, type BulkRecord } from "../src/app/bulkAccept";
import { followLineText, parseProposals, replaceWorkProposals, type TypoProposal } from "../src/app/typoProposals";
import { applyBulk, undoBulkEpisode, type BulkEpisode } from "../src/platform/applyBulk";
import { applyProposal } from "../src/platform/applyProposal";
import type { WriteMode } from "../src/platform/fileStore";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { notationFindings, scanNotation } from "../src/platform/notationCheck";
import { setLineChangeFollower } from "../src/platform/sameLine";
import { setBodyWriteGuard } from "../src/platform/textFile";

/**
 * **組ごとにまとめて採る・元に戻す**（表記ゆれ。2026-12-11 作者の答え「まとめて採れる」。引継ぎ書 302章）。
 * 何話もの本文を一度に書き換える道なので、替えてはいけない所を替えないこと・途中で止まっても戻せることを見る。作品は作り物だけ
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let seq = 0;

async function setup(bodies: Record<string, string>, store = new MemoryFileStore()) {
  seq += 1;
  const root = `まとめ${seq}_確認用`;
  for (const dir of ["本文", "設定", ".aiwriter"]) await store.createDirectory(`${root}/${dir}`);
  const path = (name: string) => `${root}/本文/${name}.txt`;
  for (const [name, text] of Object.entries(bodies)) store.putExternally(path(name), encoder.encode(text));
  const { groups } = await scanNotation(store, root);
  const { findings } = notationFindings(groups, new Map([[groups[0]!.key, "良い"]]));
  const items = replaceWorkProposals([], root, findings, "notation", new Date(Date.now() - 5_000));
  const read = (name: string) => decoder.decode(store.peek(path(name))!);
  const run = async (options: Partial<Parameters<typeof applyBulk>[0]> = {}) => {
    const episodes: BulkEpisode[] = [];
    const prepared: string[] = [];
    const { untouched } = await applyBulk({
      store,
      items,
      prepare: (episode) => {
        prepared.push(episode.path);
        return true;
      },
      onEpisode: (episode) => episodes.push(episode),
      ...options,
    });
    return { episodes, untouched, prepared };
  };
  return { store, root, items, path, read, run };
}
const BODIES = { 第1話: "　良い風だ。\n　よい霧だ。よい夜だ。\n", 第2話: "　良い灯りだ。\n　もうよい。\n", 第3話: "　良い。\n　それでよい。\n" };

afterEach(() => {
  setBodyWriteGuard(undefined);
  setLineChangeFollower(undefined);
});

describe("まとめて採る", () => {
  it("何話でも、同じ行に2つあっても、全部替わる。書く前に控えを渡し、書く前の本文を退避する", async () => {
    const { store, items, path, read, run } = await setup(BODIES);
    expect(items).toHaveLength(4);
    const { episodes, untouched, prepared } = await run();
    expect(untouched).toBe(0);
    expect(read("第1話")).toBe("　良い風だ。\n　良い霧だ。良い夜だ。\n");
    expect(read("第2話")).toBe("　良い灯りだ。\n　もう良い。\n");
    expect(read("第3話")).toBe("　良い。\n　それで良い。\n");
    expect(prepared).toEqual(episodes.map((episode) => episode.path));
    const folder = path("第1話").replace(/[^/]+$/, ".novelai-recovery");
    expect(await store.listFiles(folder)).toHaveLength(3);
    expect(bulkResultText(episodes, untouched)).toEqual({ text: "3話・4件を直しました", complete: true });
  });

  it("CRLF と文字コードは保つ（Shift_JIS）", async () => {
    const sjis = new Uint8Array([0x97, 0xc7, 0x82, 0xa2, 0x0d, 0x0a, 0x82, 0xe6, 0x82, 0xa2, 0x0d, 0x0a]); // 良い／よい
    const store = new MemoryFileStore();
    store.putExternally(`まとめ${seq + 1}_確認用/本文/第1話.txt`, sjis);
    const { run, path } = await setup({}, store);
    await run();
    expect([...store.peek(path("第1話"))!]).toEqual([0x97, 0xc7, 0x82, 0xa2, 0x0d, 0x0a, 0x97, 0xc7, 0x82, 0xa2, 0x0d, 0x0a]);
  });

  it("見つけたあとで行が変わった所は替えずに残す。同じ語がその行に在っても替えない", async () => {
    const { store, items, path, read, run } = await setup(BODIES);
    // 上に1行足されて、2行目が別の行になった（その行にも「よい」がある）
    store.putExternally(path("第1話"), encoder.encode("　足した行。\n　ここはよい。\n　よい霧だ。よい夜だ。\n"));
    const { episodes } = await run();
    expect(read("第1話")).toBe("　足した行。\n　ここはよい。\n　よい霧だ。よい夜だ。\n");
    expect(read("第2話")).toContain("もう良い");
    const first = episodes.find((episode) => episode.path === path("第1話"))!;
    expect(first.applied).toEqual([]);
    expect(first.left).toEqual(items.filter((item) => item.path === path("第1話")).map((item) => ({ id: item.id, reason: "changed" })));
    expect(bulkResultText(episodes, 0).text).toContain("第1話：2件（行が変わっています）");
  });

  it("校閲中の話・競合の話（印あり・まだ選んでいない）は替えずに残し、ほかの話は替わる", async () => {
    const { store, path, read, run } = await setup({ ...BODIES, 第4話: "　良い。\n　よい。\n" });
    setBodyWriteGuard(async (file) => (file === path("第1話") ? "校閲中" : undefined));
    const marked = "<<<<<<< a\n　それでよい。\n=======\n>>>>>>> b\n";
    store.putExternally(path("第3話"), encoder.encode(marked));
    const { episodes } = await run({ undecidedConflicts: new Set([path("第2話")]) });
    const reasons = Object.fromEntries(episodes.map((episode) => [episode.path, episode.left[0]?.reason ?? "done"]));
    expect(reasons).toEqual({ [path("第1話")]: "locked", [path("第2話")]: "conflict", [path("第3話")]: "conflict", [path("第4話")]: "done" });
    expect(read("第1話")).toBe(BODIES.第1話);
    expect(read("第2話")).toBe(BODIES.第2話);
    expect(read("第3話")).toBe(marked);
    expect(read("第4話")).toBe("　良い。\n　良い。\n");
  });

  it("読んでから書くまでに外で変わった話は、外の字を潰さずに残す。消えた話も残す", async () => {
    const { store, path, read, run } = await setup(BODIES);
    await store.deleteFile(path("第3話"));
    const { episodes } = await run({
      prepare: (episode) => {
        if (episode.path === path("第1話")) store.putExternally(path("第1話"), encoder.encode("　外で書いた。\n"));
        return true;
      },
    });
    expect(read("第1話")).toBe("　外で書いた。\n");
    expect(episodes.map((episode) => episode.left[0]?.reason)).toEqual(["external", undefined, "external"]);
  });

  it("控えを置けなければ、その話は書かない。止めたら、次の話へ進まない", async () => {
    const { read, run } = await setup(BODIES);
    let stop = false;
    const { episodes, untouched } = await run({
      prepare: (episode) => {
        if (!episode.path.endsWith("第2話.txt")) return true;
        stop = true;
        return false;
      },
      stopped: () => stop,
    });
    expect(read("第1話")).toContain("良い霧");
    expect(read("第2話")).toBe(BODIES.第2話);
    expect(read("第3話")).toBe(BODIES.第3話);
    expect(episodes).toHaveLength(2);
    expect(untouched).toBe(1);
    expect(bulkResultText(episodes, untouched).text).toContain("手を付けていない話：1話");
  });

  it("同じ行の片方を1件ずつ採ったあとでも、残りをまとめて採れる（行の文を追って直す）", async () => {
    const { store, items, read } = await setup({ 第1話: BODIES.第1話 });
    let list: TypoProposal[] = items;
    setLineChangeFollower((path, change) => {
      const { at, removed, inserted } = change.edit;
      list = followLineText(list, path, change.line, change.lineBefore, change.lineBefore.slice(0, at) + inserted + change.lineBefore.slice(at + removed.length));
    });
    expect(await applyProposal(store, list[0]!)).toEqual({ kind: "applied" });
    list = list.slice(1);
    const done: BulkEpisode[] = [];
    await applyBulk({ store, items: list, prepare: () => true, onEpisode: (episode) => done.push(episode) });
    expect(done[0]!.left).toEqual([]);
    expect(read("第1話")).toBe("　良い風だ。\n　良い霧だ。良い夜だ。\n");
  });
});

describe("元に戻す", () => {
  it("1字も違わずに戻る。戻したあと、また採れる", async () => {
    const { store, read, run } = await setup(BODIES);
    const { episodes } = await run();
    for (const episode of episodes) expect(await undoBulkEpisode(store, episode)).toMatchObject({ left: [] });
    for (const [name, body] of Object.entries(BODIES)) expect(read(name)).toBe(body);
    await run();
    expect(read("第1話")).toBe("　良い風だ。\n　良い霧だ。良い夜だ。\n");
  });

  it("採ったあとで作者が直した行は戻さない。ほかの行を直していても、触っていない行は戻る", async () => {
    const { store, path, read, run } = await setup({ 第1話: "　良い風だ。\n　よい霧だ。\n　よい夜だ。\n　良い朝だ。\n" });
    const { episodes } = await run();
    store.putExternally(path("第1話"), encoder.encode("　書き足した風だ。\n　良い霧だったな。\n　良い夜だ。\n　良い朝だ。\n"));
    const result = await undoBulkEpisode(store, episodes[0]!);
    expect(result).toMatchObject({ restored: 1, reason: "changed" });
    expect(result.left).toHaveLength(1);
    expect(read("第1話")).toBe("　書き足した風だ。\n　良い霧だったな。\n　よい夜だ。\n　良い朝だ。\n");
  });

  it("校閲中の話は戻さない（書かない）", async () => {
    const { store, read, run } = await setup({ 第1話: BODIES.第1話 });
    const { episodes } = await run();
    setBodyWriteGuard(async () => "校閲中");
    expect(await undoBulkEpisode(store, episodes[0]!)).toMatchObject({ restored: 0, reason: "locked" });
    expect(read("第1話")).toBe("　良い風だ。\n　良い霧だ。良い夜だ。\n");
  });
});

describe("組の行", () => {
  const item = (root: string, id: string, group: string): TypoProposal => ({ root, id, path: `${root}/本文/第1話.txt`, line: 1, original: "よい", target: "よい", suggestion: "良い", reason: "表記ゆれ", confidence: "medium", kind: "notation", group, lineText: "よい" });

  it("作品と組ごとに数を出す。いまのモードの作品だけ。作品が2つ以上なら名前を頭に付ける", () => {
    const list = parseProposals(JSON.stringify([item("甲", "1", "よい → 良い"), item("甲", "2", "よい → 良い"), item("乙", "3", "事 → こと")]));
    const one = new Set(["甲"]);
    expect(bulkGroupsOf(list, one).map((group) => [group.group, group.items.length])).toEqual([["よい → 良い", 2]]);
    expect(renderBulkRows(bulkGroupsOf(list, one), [], one)).toContain("2件とも採る");
    const both = new Set(["甲", "乙"]);
    expect(renderBulkRows(bulkGroupsOf(list, both), [], both)).toContain("乙：事 → こと・1件");
    expect(renderBulkRows([], [], both)).toBe("");
  });

  it("途中で落ちた控えは、何話まで済んだかが出て、戻せる。7日を過ぎた控え・壊れた控えは出さない", () => {
    const record: BulkRecord = { id: "r1", root: "甲", group: "よい → 良い", startedAt: "2026-12-11T00:00:00Z", total: 5, done: 2, finished: false, items: [item("甲", "1", "よい → 良い")], files: [{ path: "甲/本文/第1話.txt", changes: [] }] };
    const storage = { getItem: () => JSON.stringify([record, { id: 1 }]) };
    const shown = readBulkRecords(storage, new Date("2026-12-12T00:00:00Z"));
    expect(renderBulkRows([], shown, new Set(["甲"]))).toMatch(/途中まで採用（2／5話）.*data-bulk-undo="r1"/);
    expect(readBulkRecords(storage, new Date("2026-12-19T00:00:00Z"))).toEqual([]);
    expect(readBulkRecords({ getItem: () => "{" })).toEqual([]);
  });
});

/** 置き場が書く所で落ちても、ほかの話へ進む */
class FailingStore extends MemoryFileStore {
  failOn: string | undefined;
  override async writeFile(path: string, bytes: Uint8Array, options: { mode: WriteMode }): Promise<void> {
    if (this.failOn && path.endsWith(this.failOn)) throw new Error("空きがありません");
    return super.writeFile(path, bytes, options);
  }
}
it("1話が書けなくても、元の本文は残り、ほかの話は替わる", async () => {
  const store = new FailingStore();
  const { read, run } = await setup(BODIES, store);
  store.failOn = "第2話.txt";
  const { episodes } = await run();
  expect(read("第2話")).toBe(BODIES.第2話);
  expect(read("第3話")).toContain("それで良い");
  expect(episodes.map((episode) => episode.left[0]?.reason)).toEqual([undefined, "failed", undefined]);
});
