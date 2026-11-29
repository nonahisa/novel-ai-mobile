import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ollamaCaller } from "../src/platform/localCallers";
import { checkEpisodeTypos } from "../src/platform/typoCheck";
import { DEFAULT_MEMO_MARKERS } from "../src/shared";

/**
 * **本物の Ollama に作り物の本文を1回送る試し**（引継ぎ書 222章。2026-11-30 作者の答え「寝ている間に」）。
 * ふだんは流れない（`NOVELAI_REAL_OLLAMA=1` のときだけ。CI には入れない）。作品は作り物の1行だけ。
 *
 * 手元の AI の札（本体のスキル ai-bench：`%TEMP%\novelai-ollama.lock`。フォルダーを作れたら自分のもの）を、
 * 温めの前から、モデルを下ろしたあとまで持ち続ける。札がほかの持ち物なら流さずに止める
 */
const REAL = process.env.NOVELAI_REAL_OLLAMA === "1";
const MODEL = process.env.NOVELAI_REAL_OLLAMA_MODEL ?? "gemma4:e4b";
const BASE = process.env.NOVELAI_REAL_OLLAMA_URL ?? "http://localhost:11434";
const LOCK = path.join(os.tmpdir(), "novelai-ollama.lock");

/** 端末の通信（全部そろってから返す）と同じく、node の fetch で送る */
const sent: Array<{ path: string; chars: number; numCtx?: number }> = [];
const fetcher = (url: string, init: RequestInit, timeoutMs: number) => {
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as { options?: { num_ctx?: number } }) : undefined;
  sent.push({ path: new URL(url).pathname, chars: typeof init.body === "string" ? init.body.length : 0, ...(body?.options?.num_ctx ? { numCtx: body.options.num_ctx } : {}) });
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
};

describe.skipIf(!REAL)("本物の Ollama（作り物の本文）", () => {
  let held = false;
  beforeAll(() => {
    mkdirSync(LOCK); // 作れなければ投げる（ほかが持っている。流さない）
    held = true;
    writeFileSync(path.join(LOCK, "owner.txt"), `製品：モバイル版（localCallers の本物の試し）\n${MODEL}\n${new Date().toISOString()}\n`);
  });
  afterAll(async () => {
    // モデルを下ろしてから札を返す
    await fetch(`${BASE}/api/generate`, { method: "POST", body: JSON.stringify({ model: MODEL, keep_alive: 0 }) }).catch(() => undefined);
    if (held) rmSync(LOCK, { recursive: true, force: true });
  });

  it("誤字脱字の頼みを1話（作り物の1行）送り、答えを読める", async () => {
    const call = ollamaCaller({ kind: "ollama", url: BASE }, MODEL, fetcher);
    const started = Date.now();
    const result = await checkEpisodeTypos({ path: "作り物_確認用/本文/第1話.txt", text: "姉から手紙がが届いた。\n", memoMarkers: DEFAULT_MEMO_MARKERS, properNouns: [] }, call);
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(JSON.stringify({ model: MODEL, seconds, sent, calls: result.calls, findings: result.findings.map((f) => [f.target, f.suggestion]), failures: result.failures.map((f) => f.reason) }));
    expect(result.failures).toEqual([]);
    expect(result.calls).toBe(1);
  }, 600_000);
});
