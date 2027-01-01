import { beforeEach, describe, expect, it, vi } from "vitest";
import { finishMemo, type MemoDoneDeps } from "../src/app/memoDone";
import { PROPOSALS_KEY, readProposals } from "../src/app/typoProposals";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { DEFAULT_MEMO_MARKERS, parseMemos } from "../src/shared";

const dialog = vi.hoisted(() => ({ answer: true, asked: [] as string[] }));
vi.mock("../src/app/dialog", () => ({
  askChoice: async (message: string) => {
    dialog.asked.push(message);
    return dialog.answer;
  },
  tell: async () => undefined,
}));

/** **付箋の［済み］を押したとき**：確かめてから消す・編集部の作品と同期中の作品では消さない・下の指摘を詰める。作品は作り物だけ */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第1話 手紙.txt`;
const BODY = "一。\n// 付箋\n霧がが出た。\n";
const memo = parseMemos(BODY, PATH, DEFAULT_MEMO_MARKERS)[0]!;
const finding = { root: ROOT, id: "a1", path: PATH, line: 3, original: "霧がが出た。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high" };

async function setup(extra: Partial<MemoDoneDeps> = {}, files: Record<string, string> = {}) {
  const store = new MemoryFileStore();
  await store.createDirectory(`${ROOT}/本文`);
  await store.createDirectory(`${ROOT}/.aiwriter`);
  for (const [path, text] of Object.entries({ [PATH]: BODY, ...files })) await store.writeFile(path, new TextEncoder().encode(text), { mode: "create" });
  const kept: Record<string, string> = { [PROPOSALS_KEY]: JSON.stringify([finding]) };
  const storage = { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => void (kept[key] = value) };
  const toasts: string[] = [];
  const deps: MemoDoneDeps = { store, storage, toast: (text) => void toasts.push(text), busyRepos: () => [], undecidedConflicts: async () => [], ...extra };
  return { deps, storage, toasts, read: async () => new TextDecoder().decode(await store.readFile(PATH)) };
}
beforeEach(() => {
  dialog.answer = true;
  dialog.asked.length = 0;
});

describe("付箋の［済み］の流れ", () => {
  it("確かめてから消し、下の指摘の行を詰める", async () => {
    const { deps, storage, toasts, read } = await setup();
    expect(await finishMemo(deps, ROOT, PATH, memo)).toBe(true);
    expect(dialog.asked).toEqual(["「// 付箋」を本文から消します。"]);
    expect(await read()).toBe("一。\n霧がが出た。\n");
    expect(readProposals(storage).map((item) => item.line)).toEqual([2]);
    expect(toasts).toEqual(["付箋を消しました"]);
  });
  it("［やめる］なら何もしない", async () => {
    dialog.answer = false;
    const { deps, storage, read } = await setup();
    expect(await finishMemo(deps, ROOT, PATH, memo)).toBe(false);
    expect(await read()).toBe(BODY);
    expect(readProposals(storage)[0]!.line).toBe(3);
  });
  it.each<[string, Partial<MemoDoneDeps>, Record<string, string>]>([
    ["編集部の作品", {}, { [`${ROOT}/.aiwriter/editor-share-manifest.json`]: "{}" }],
    ["同期中の作品", { busyRepos: () => [ROOT] }, {}],
    ["まだ選んでいない競合の話", { undecidedConflicts: async () => [PATH] }, {}],
    ["競合を調べられない", { undecidedConflicts: async () => Promise.reject(new Error("読み込めない")) }, {}],
  ])("消さない：%s", async (_name, extra, files) => {
    const { deps, storage, toasts, read } = await setup(extra, files);
    expect(await finishMemo(deps, ROOT, PATH, memo)).toBe(false);
    expect(await read()).toBe(BODY);
    expect(readProposals(storage)[0]!.line).toBe(3);
    expect(toasts).toHaveLength(1);
  });
});
