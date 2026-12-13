import { describe, expect, test } from "vitest";
import {
  GITHUB_PENDING_SECRET,
  PENDING_MIN_LEFT_MS,
  clearPending,
  decodePending,
  encodePending,
  localPendingStore,
  readPending,
  writePending,
} from "../src/platform/githubPending";
import { MemorySecretVault } from "../src/platform/secretVault";

/** 待っている途中のサインインを覚える（引継ぎ書 326章。アプリが作り直されても続きから待つ） */

const code = { deviceCode: "d".repeat(40), userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresAt: 1_000_000, intervalMs: 5_000 };

describe("待っている途中のサインイン", () => {
  test("書いて読み戻す（取り寄せから来たかも）", async () => {
    const vault = new MemorySecretVault();
    await writePending(vault, { code, start: true });
    expect(await readPending(vault, 0)).toEqual({ code, start: true });
    await clearPending(vault);
    expect(await readPending(vault, 0)).toBeUndefined();
  });

  test("期限が近い・切れた・壊れたものは無いことにする", () => {
    const text = encodePending({ code, start: false });
    expect(decodePending(text, code.expiresAt - PENDING_MIN_LEFT_MS - 1)).toBeDefined();
    expect(decodePending(text, code.expiresAt - PENDING_MIN_LEFT_MS + 1)).toBeUndefined();
    expect(decodePending(text, code.expiresAt + 1)).toBeUndefined();
    expect(decodePending("{", 0)).toBeUndefined();
    expect(decodePending(JSON.stringify({ ...code, deviceCode: "" }), 0)).toBeUndefined();
    expect(decodePending(undefined, 0)).toBeUndefined();
  });

  test("ブラウザの置き場は読み込み直しでも残る（localStorage）。ほかの名前は扱わない", async () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    await writePending(localPendingStore(storage), { code, start: false });
    expect(await readPending(localPendingStore(storage), 0)).toEqual({ code, start: false });
    expect(await localPendingStore(storage).get("github.token")).toBeUndefined();
    expect([...map.keys()]).toEqual([`novelai.${GITHUB_PENDING_SECRET}`]);
  });
});
