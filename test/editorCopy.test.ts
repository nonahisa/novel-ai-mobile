import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { copyRepoOf, mergeCopyLedgers, newProposalCount, readCopyFile, readCopyLedgers, type RawFetch } from "../src/platform/editorCopy";
import { EDIT_HISTORY_PATH, EDITOR_PROPOSALS_PATH } from "../src/platform/editorProposals";

/**
 * 作者の側：編集用の写しの提案の取り込み（設計書 13.5.1。段 4-6）。GitHub は偽物。作品は作り物だけ。合言葉も作り物
 */
const WORK = "灯台守_確認用";
const proposal = (id: string) => JSON.stringify({ kind: "proposal", id, time: "2026-12-08T05:00:00Z", proposer: "henshu", file: "本文/第1話 手紙.txt", line: 1, original: "姉から手紙が届いた。", target: "姉", suggestion: "兄", reason: "", category: "編集部の直し" });
const history = (action: string, actor = "editor") => JSON.stringify({ time: "2026-12-08T05:00:00Z", actor, actorName: "henshu", action, file: "本文/第1話 手紙.txt", detail: "" });

function fakeGitHub(files: Record<string, string>, status = 200): { fetch: RawFetch; asked: { url: string; auth: string }[] } {
  const asked: { url: string; auth: string }[] = [];
  return {
    asked,
    fetch: async (url, init) => {
      asked.push({ url, auth: init.headers.Authorization ?? "" });
      const path = decodeURIComponent(url.replace(/^.*\/contents\//, ""));
      if (status !== 200) return { status, text: async () => "" };
      return path in files ? { status: 200, text: async () => files[path]! } : { status: 404, text: async () => "" };
    },
  };
}

describe("写しの置き場", () => {
  it("github.com の https と ssh だけを写しとみなす（ほかのホストへ鍵を送らない）", () => {
    expect(copyRepoOf({ remoteUrl: "https://github.com/sakka/novel-20261208-editing.git" })).toEqual({ owner: "sakka", repo: "novel-20261208-editing" });
    expect(copyRepoOf({ remoteUrl: "https://evil.example/sakka/x.git" })).toBeUndefined();
    expect(copyRepoOf({})).toBeUndefined();
  });
});

describe("写しを読む", () => {
  it("台帳を生の中身で読み、無ければ空。鍵は Authorization にだけ載せる", async () => {
    const gh = fakeGitHub({ [EDITOR_PROPOSALS_PATH]: `${proposal("e1")}\n` });
    const read = await readCopyLedgers({ owner: "sakka", repo: "x-editing" }, "tkn", gh.fetch, "https://api.test");
    expect(read).toEqual({ ok: true, ledgers: { proposals: `${proposal("e1")}\n`, locks: "", history: "" } });
    expect(gh.asked[0]!.url).toBe("https://api.test/repos/sakka/x-editing/contents/.aiwriter/proposals/proposals.jsonl");
    expect(gh.asked.every((ask) => ask.auth === "Bearer tkn" && !ask.url.includes("tkn"))).toBe(true);
  });
  it("401 はサインインし直し、つながらなければ offline", async () => {
    expect(await readCopyFile({ owner: "a", repo: "b" }, "x", "tkn", fakeGitHub({}, 401).fetch)).toEqual({ ok: false, kind: "sign_in_again" });
    expect(await readCopyFile({ owner: "a", repo: "b" }, "x", "tkn", async () => Promise.reject(new Error("down")))).toEqual({ ok: false, kind: "offline" });
  });
});

describe("取り込む", () => {
  it("まだ取り込んでいない提案の数", () => {
    expect(newProposalCount(`${proposal("e1")}\n`, `${proposal("e1")}\n${proposal("e2")}\n`)).toBe(1);
    expect(newProposalCount("", "")).toBe(0);
  });
  it("相手にしか無い行を足すだけ。編集履歴は編集者の行だけを1回ずつ、名前を書き写して", async () => {
    const store = new MemoryFileStore();
    store.putExternally(`${WORK}/${EDITOR_PROPOSALS_PATH}`, new TextEncoder().encode(`${proposal("e1")}\n`));
    const ledgers = { proposals: `${proposal("e1")}\n${proposal("e2")}\n`, locks: "", history: `${history("修正を提案した")}\n${history("作者の行", "author")}\n` };
    expect(await mergeCopyLedgers(store, WORK, ledgers, "henshu")).toEqual({ proposals: 1, locks: 0, history: 1 });
    const text = new TextDecoder().decode(await store.readFile(`${WORK}/${EDITOR_PROPOSALS_PATH}`));
    expect(text.trim().split("\n")).toHaveLength(2);
    const lines = new TextDecoder().decode(await store.readFile(`${WORK}/${EDIT_HISTORY_PATH}`)).trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ action: "修正を提案した", editorLogin: "henshu" });
    // 2回目は何も足さない
    expect(await mergeCopyLedgers(store, WORK, ledgers, "henshu")).toEqual({ proposals: 0, locks: 0, history: 0 });
  });
});

describe("採否を返す", () => {
  it("作者の決定のうち写しにまだ無いものを数える", async () => {
    const { unreturnedDecisionCount } = await import("../src/platform/editorCopy");
    const decision = (status: string) => JSON.stringify({ kind: "decision", proposalId: "e1", time: "2026-12-08T06:00:00Z", decidedBy: "sakka", status, note: "" });
    expect(unreturnedDecisionCount(`${proposal("e1")}\n${decision("accepted")}\n`, `${proposal("e1")}\n`)).toBe(1);
    expect(unreturnedDecisionCount(`${proposal("e1")}\n${decision("accepted")}\n`, `${proposal("e1")}\n${decision("accepted")}\n`)).toBe(0);
  });
});

describe("隠しの仕切り（作者の答え「隠して入れておく」）", () => {
  it("編集部へ渡すは既定で切ってある。入れたときだけ on", async () => {
    const { readEditorShareEnabled, writeEditorShareEnabled } = await import("../src/platform/editorWorkspace");
    const memory = new Map<string, string>();
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value), removeItem: (key: string) => void memory.delete(key) };
    expect(readEditorShareEnabled(storage)).toBe(false);
    expect(readEditorShareEnabled(undefined)).toBe(false);
    writeEditorShareEnabled(storage, true);
    expect(readEditorShareEnabled(storage)).toBe(true);
    writeEditorShareEnabled(storage, false);
    expect(readEditorShareEnabled(storage)).toBe(false);
  });
  it("配る版の組み立てでは、覚えが on でも出さない（会員が動作確認ページから入れても本物の GitHub に作らない）", async () => {
    const { RELEASE_BUILD, readEditorShareEnabled } = await import("../src/platform/editorWorkspace");
    const storage = { getItem: () => "on" };
    expect(readEditorShareEnabled(storage, true)).toBe(false);
    expect(readEditorShareEnabled(storage, false)).toBe(true);
    // 試験は試しの組み立て（NOVELAI_RELEASE なし）で走る
    expect(RELEASE_BUILD).toBe(false);
  });
});
