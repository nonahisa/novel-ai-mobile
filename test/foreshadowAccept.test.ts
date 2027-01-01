import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerForeshadow } from "../src/app/foreshadowAccept";
import { readProposals, writeProposals, type TypoProposal } from "../src/app/typoProposals";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { emptyForeshadow } from "../src/shared";

/** ［登録］［回収済み］を押したときの守り（書かなければ、候補は残る） */
const ROOT = "灯台守_確認用";
const DIR = `${ROOT}/設定/foreshadows`;
const FILE = `${DIR}/foreshadow_001_時計.json`;
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const base = { root: ROOT, path: `${ROOT}/本文/第1話.txt`, line: 1, original: "時計", target: "時計", suggestion: "", reason: "", confidence: "high" as const };
const planted: TypoProposal = { ...base, id: "p1", kind: "foreshadow", foreshadow: { label: "扉", note: "", quote: "扉が鳴った", chapter: 1 } };
const paidOff: TypoProposal = { ...base, id: "p2", kind: "resolution", resolution: { id: "foreshadow_001", label: "時計", quote: "時計が止まった", chapter: 2 } };

let store: MemoryFileStore;
let said: string[];
const run = (id: string, more: { busy?: string[]; undecided?: string[] } = {}) =>
  registerForeshadow({ store, toast: (text) => said.push(text), busyRepos: () => more.busy ?? [], undecidedConflicts: async () => more.undecided ?? [] }, id);

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value), removeItem: (key: string) => void saved.delete(key) });
  store = new MemoryFileStore();
  store.putExternally(`${ROOT}/.aiwriter/config.json`, encode({ workTitle: "灯台守の手紙_確認用" }));
  store.putExternally(FILE, encode({ ...emptyForeshadow("foreshadow_001", "時計"), plantedQuote: "時計を見た" }));
  said = [];
  writeProposals(globalThis.localStorage, [planted, paidOff]);
});
afterEach(() => vi.unstubAllGlobals());
const status = async () => (JSON.parse(new TextDecoder().decode(await store.readFile(FILE))) as { status: string }).status;
const left = () => readProposals(globalThis.localStorage).map((item) => item.id);

describe("伏線の［登録］と［回収済み］", () => {
  it("押せば書き、候補を外す", async () => {
    await run("p1");
    await run("p2");
    expect(said).toEqual(["伏線「扉」を登録しました", "伏線「時計」を回収済みにしました"]);
    expect(await store.listFiles(DIR)).toHaveLength(2);
    expect(await status()).toBe("resolved");
    expect(left()).toEqual([]);
  });
  it("同期の最中は、どちらも書かない", async () => {
    await run("p1", { busy: [ROOT] });
    await run("p2", { busy: [ROOT] });
    expect(said).toEqual(Array(2).fill("この作品は同期中です。完了後に、もう一度お試しください"));
    expect(await store.listFiles(DIR)).toHaveLength(1);
    expect(await status()).toBe("open");
    expect(left()).toEqual(["p1", "p2"]);
  });
  it("競合が残っている伏線は、回収済みにしない。別の伏線の競合なら書く", async () => {
    await run("p2", { undecided: [FILE] });
    expect(said[0]).toContain("競合が残っています");
    expect(await status()).toBe("open");
    expect(left()).toContain("p2");
    await run("p2", { undecided: [`${DIR}/foreshadow_002_扉.json`] });
    expect(await status()).toBe("resolved");
  });
});
