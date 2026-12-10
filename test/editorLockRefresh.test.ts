import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import type { RawFetch } from "../src/platform/editorCopy";
import { LOCKS_PATH } from "../src/platform/editorLedger";
import { createEditorLockRefresher, isUnderReview } from "../src/platform/editorLockRefresh";
import { LOCK_REFRESH_INTERVAL_MS } from "../src/shared";

/**
 * 作者の側：話を開いたときに、編集者の鍵の台帳だけを写しへ取りに行く（引継ぎ書 290章。本体の作者の裁定 2026-11-07）。
 * GitHub は偽物。作品は作り物だけ。合言葉も作り物
 */
const WORK = "灯台守_確認用";
const FILE = "本文/第1話 手紙.txt";
const LEDGER = `${WORK}/${LOCKS_PATH}`;
const SITE = { [`${WORK}/.aiwriter/editing.json`]: JSON.stringify({ editorLogin: "henshu", remoteUrl: "https://github.com/sakka/novel-editing" }) };
const event = (kind: string, time: string) => `${JSON.stringify({ kind, file: FILE, holder: "henshu", holderKind: "editor", time, note: "" })}\n`;
const ACQUIRE = event("acquire", "2026-12-10T01:00:00.000Z");
const RELEASE = event("release", "2026-12-10T02:00:00.000Z");

function setup(files: Record<string, string>, options: { editorMode?: boolean; token?: string | undefined } = {}) {
  const store = new MemoryFileStore();
  for (const [path, text] of Object.entries(files)) store.putExternally(path, new TextEncoder().encode(text));
  const state = { copy: ACQUIRE, status: 200, now: 1_000_000 };
  const asked: { url: string; cache?: string }[] = [];
  const failures: string[] = [];
  const fetcher: RawFetch = async (url, init) => {
    asked.push({ url, ...(init.cache ? { cache: init.cache } : {}) });
    if (state.status === 0) throw new Error("down");
    return { status: state.status, text: async () => state.copy };
  };
  const refresh = createEditorLockRefresher({
    store,
    editorMode: () => options.editorMode ?? false,
    token: async () => ("token" in options ? options.token : "tkn"),
    now: () => state.now,
    onFailure: (_work, reason) => failures.push(reason),
    fetcher,
    apiBase: "https://api.test",
  });
  const ledger = async () => new TextDecoder().decode(await store.readFile(LEDGER));
  return { store, state, asked, failures, refresh, ledger };
}

describe("編集者の鍵の取り寄せ", () => {
  it("［取り込み］を押さなくても鍵が届き、校閲中になる。読むのは鍵の台帳だけ（端末に覚えさせない）", async () => {
    const env = setup(SITE);
    expect(await isUnderReview(env.store, WORK, FILE)).toBe(false);
    expect(await env.refresh(WORK)).toBe(1);
    expect(await isUnderReview(env.store, WORK, FILE)).toBe(true);
    expect(env.asked).toEqual([{ url: "https://api.test/repos/sakka/novel-editing/contents/.aiwriter/locks/locks.jsonl", cache: "no-store" }]);
  });

  it("同じ作品は5分に1回まで。5分たてば、外した行も届いて書けるようになる", async () => {
    const env = setup(SITE);
    await env.refresh(WORK);
    env.state.copy = ACQUIRE + RELEASE;
    env.state.now += LOCK_REFRESH_INTERVAL_MS - 1;
    expect(await env.refresh(WORK)).toBe(0);
    expect(env.asked.length).toBe(1);
    env.state.now += 1;
    expect(await env.refresh(WORK)).toBe(1);
    expect(await isUnderReview(env.store, WORK, FILE)).toBe(false);
  });

  it("手元の行は消さずに足す。作者が外した鍵は、写しに前の行が残っていても掛け直されない", async () => {
    const mine = ACQUIRE + `${JSON.stringify({ kind: "release", file: FILE, holder: "sakka", holderKind: "author", time: "2026-12-10T01:30:00.000Z", note: "作者が外した" })}\n`;
    const env = setup({ ...SITE, [LEDGER]: mine });
    expect(await env.refresh(WORK)).toBe(0);
    expect(await env.ledger()).toBe(mine);
    expect(await isUnderReview(env.store, WORK, FILE)).toBe(false);
  });

  it("つながらないときは手元の台帳のまま。通らなかった回も数え、続けて聞きに行かない", async () => {
    const env = setup({ ...SITE, [LEDGER]: ACQUIRE });
    env.state.status = 0;
    expect(await env.refresh(WORK)).toBe(0);
    expect(env.failures).toEqual(["offline"]);
    expect(await env.ledger()).toBe(ACQUIRE);
    await env.refresh(WORK);
    expect(env.asked.length).toBe(1);
  });

  it("渡していない作品・編集者モード・サインインしていないときは、聞きに行かない", async () => {
    for (const env of [setup({}), setup(SITE, { editorMode: true }), setup(SITE, { token: undefined })]) {
      expect(await env.refresh(WORK)).toBe(0);
      expect(env.asked).toEqual([]);
    }
  });
});
