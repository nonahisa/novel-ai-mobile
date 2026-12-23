import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sha1Text } from "novel-ai-assistant/src/core/hash";
import { dismissProposal } from "../src/app/dismissProposal";
import { notationFixTotal, renderNotation } from "../src/app/notationScreen";
import { PROPOSALS_KEY, readProposals, replaceWorkProposals } from "../src/app/typoProposals";
import { DISMISSED_PATH, dismissKey, forgetDismissed, isDismissed, readDismissed, rememberDismissed } from "../src/platform/dismissedFindings";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { dismissedInGroup, notationFindings, scanNotation } from "../src/platform/notationCheck";

/**
 * **表記ゆれの［見送る］を覚える**（引継ぎ書 302章の「まだ無いもの」）：形と置き場は本体の `core/typoIssueHistory.ts` と同じ。
 * 見送った所だけが走らせ直しても出ず、取り消すと戻ること・壊れた控えを消さないことを見る。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const FILE = `${ROOT}/${DISMISSED_PATH}`;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
async function work(files: Record<string, string>): Promise<MemoryFileStore> {
  const store = new MemoryFileStore();
  for (const dir of ["本文", "設定", ".aiwriter", ".aiwriter/cache"]) await store.createDirectory(`${ROOT}/${dir}`);
  for (const [name, text] of Object.entries(files)) await store.writeFile(`${ROOT}/${name}`, encoder.encode(text), { mode: "create" });
  return store;
}
const kept = async (store: MemoryFileStore) => JSON.parse(decoder.decode(await store.readFile(FILE))) as string[];
const target = (path = `${ROOT}/本文/第1話.txt`, over = {}) => ({ path, line: 1, target: "よい", suggestion: "良い", ...over });
const EPISODES = { "本文/第1話.txt": "　良い風だ。良い灯りだ。\n　よい霧だ。\n　よい夜だ。\n", "本文/第2話.txt": "　よい船だ。\n" };

describe("控え（本体と同じ形）", () => {
  it("鍵は本体の作り方と同じ（本体が変わったらここが落ちる）", () => {
    const source = readFileSync("node_modules/novel-ai-assistant/src/core/typoIssueHistory.ts", "utf8");
    for (const part of [
      'const DISMISSED_FILE = "typo_dismissed.json"',
      "const MAX_DISMISSED = 500",
      'path.join(workPaths(this.work).aiwriter, "cache", DISMISSED_FILE)',
      "`${fileNameOf(filePath)}|${issue.target}|${issue.suggestion}`",
      "`${fileNameOf(filePath)}|${issue.line}|${issue.target}|${issue.suggestion}`",
      ").slice(0, 24)",
    ]) expect(source).toContain(part);
    expect(dismissKey(target())).toBe(sha1Text("第1話.txt|よい|良い").slice(0, 24));
  });
  it("無ければ作り、在れば足す。パソコンで見送った分は残る。取り消すとその分だけ外れる", async () => {
    const store = await work({});
    await rememberDismissed(store, ROOT, target());
    expect(decoder.decode(await store.readFile(FILE))).toBe(`[\n  "${dismissKey(target())}"\n]\n`);
    await store.writeFile(FILE, encoder.encode(JSON.stringify(["pc", dismissKey(target())])), { mode: "overwrite" });
    await rememberDismissed(store, ROOT, target(undefined, { target: "事", suggestion: "こと" }));
    expect(await kept(store)).toHaveLength(3);
    await forgetDismissed(store, ROOT, [target()]);
    expect(await kept(store)).toEqual(["pc", dismissKey(target(undefined, { target: "事", suggestion: "こと" }))]);
  });
  it("続けて押しても1件も落とさない。500件を越えたら古いものから", async () => {
    const store = await work({});
    await Promise.all(Array.from({ length: 5 }, (_, index) => rememberDismissed(store, ROOT, target(undefined, { target: `語${index}` }))));
    expect(await kept(store)).toHaveLength(5);
    await store.writeFile(FILE, encoder.encode(JSON.stringify(Array.from({ length: 500 }, (_, index) => `k${index}`))), { mode: "overwrite" });
    await rememberDismissed(store, ROOT, target());
    const keys = await kept(store);
    expect(keys).toHaveLength(500);
    expect([keys[0], keys.at(-1)]).toEqual(["k1", dismissKey(target())]);
  });
  it.each(["[壊れた", '{"a":1}', '<<<<<<< ours\n["a"]\n=======\n[]\n>>>>>>> theirs\n'])("壊れた控えは書き換えない（検知は空として進む）：%s", async (broken) => {
    const store = await work({ [DISMISSED_PATH]: broken });
    expect(await rememberDismissed(store, ROOT, target())).toBeUndefined();
    expect(await forgetDismissed(store, ROOT, [target()])).toBeUndefined();
    expect(decoder.decode(await store.readFile(FILE))).toBe(broken);
    expect(await readDismissed(store, ROOT)).toEqual(new Set());
  });
  it("行の番号の入った古い鍵でも、名前の字の形が違っても照らす。取り消しも同じ", async () => {
    const old = sha1Text("第1話.txt|1|よい|良い").slice(0, 24);
    expect(isDismissed(new Set([old]), target())).toBe(true);
    expect(isDismissed(new Set([old]), target(undefined, { line: 2 }))).toBe(false);
    const path = `${ROOT}/本文/第3話 灯台が見える.txt`;
    expect(isDismissed(new Set([dismissKey(target(path))]), target(path.normalize("NFD")))).toBe(true);
    expect(dismissKey(target(path.normalize("NFD")))).toBe(dismissKey(target(path)));
    const store = await work({ [DISMISSED_PATH]: JSON.stringify([old]) });
    await forgetDismissed(store, ROOT, [target()]);
    expect(await kept(store)).toEqual([]);
  });
});

describe("表記ゆれを走らせ直す", () => {
  const choose = (scan: Awaited<ReturnType<typeof scanNotation>>) => new Map([[scan.groups[0]!.key, "良い"]]);
  async function first() {
    const store = await work(EPISODES);
    const scan = await scanNotation(store, ROOT);
    const { findings } = notationFindings(scan.groups, choose(scan), scan.dismissed);
    const saved: Record<string, string> = { [PROPOSALS_KEY]: JSON.stringify(replaceWorkProposals([], ROOT, findings, "notation")) };
    const storage = { getItem: (key: string) => saved[key] ?? null, setItem: (key: string, value: string) => void (saved[key] = value) };
    const toasts: string[] = [];
    return { store, storage, toasts, deps: { store, storage, toast: (text: string) => void toasts.push(text) }, list: readProposals(storage) };
  }
  it("見送った話のその直しは出ず、数にも入らない。ほかの話の同じ語は出る。取り消すと戻る", async () => {
    const { store, storage, deps, list } = await first();
    expect(list).toHaveLength(3);
    await dismissProposal(deps, list.find((item) => item.path.endsWith("第1話.txt"))!.id);
    expect(readProposals(storage)).toHaveLength(2);

    const again = await scanNotation(store, ROOT);
    const { findings, unplaced } = notationFindings(again.groups, choose(again), again.dismissed);
    expect(findings.map((item) => item.path)).toEqual([`${ROOT}/本文/第2話.txt`]);
    expect(unplaced).toBe(0);
    expect(notationFixTotal(again.groups, choose(again), again.dismissed)).toBe(1);
    const html = renderNotation(again, choose(again));
    expect(html).toContain("1件を校正・メモへ");
    expect(html).toContain("見送り 2件の取り消し");

    const left = await forgetDismissed(store, ROOT, dismissedInGroup(again.groups[0]!, again.dismissed));
    expect(notationFindings(again.groups, choose(again), left).findings).toHaveLength(3);
    expect(renderNotation({ ...again, dismissed: left! }, choose(again))).not.toContain("data-restore");
    expect((await scanNotation(store, ROOT)).dismissed.size).toBe(0);
  });
  it("表記ゆれのほかの見送りは覚えない", async () => {
    const { store, deps, storage, list } = await first();
    storage.setItem(PROPOSALS_KEY, JSON.stringify([{ ...list[0]!, kind: "proofread" }]));
    await dismissProposal(deps, list[0]!.id);
    expect(readProposals(storage)).toEqual([]);
    await expect(store.readFile(FILE)).rejects.toThrow();
  });
  it("編集部の作品では一覧から外すだけで、作品のフォルダーに書かない", async () => {
    const { store, deps, storage, list } = await first();
    await store.writeFile(`${ROOT}/.aiwriter/editor-share-manifest.json`, encoder.encode("{}"), { mode: "create" });
    await dismissProposal(deps, list[0]!.id);
    expect(readProposals(storage)).toHaveLength(2);
    await expect(store.readFile(FILE)).rejects.toThrow();
  });
  it("同期中は見送らずに残す。覚えられなければ、そう知らせる", async () => {
    const { store, deps, storage, toasts, list } = await first();
    await dismissProposal({ ...deps, busyRepos: () => [ROOT] }, list[0]!.id);
    expect(readProposals(storage)).toHaveLength(3);
    await store.writeFile(FILE, encoder.encode("[壊れた"), { mode: "create" });
    await dismissProposal(deps, list[0]!.id);
    expect(toasts).toEqual(["この作品はいま同期しています。済んでから押してください", "見送りを覚えられませんでした。もう一度表記ゆれを実行すると、また出ます"]);
  });
});
