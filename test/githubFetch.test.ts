import { afterEach, describe, expect, it, vi } from "vitest";
import { GITHUB_WAIT_MS, githubFetch } from "../src/platform/githubFetch";
import { pushViaGitHubApi } from "../src/platform/githubCommitApi";

/** 答えが来ない `fetch`（止められたら断る） */
const silent: typeof fetch = (_url, init) =>
  new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("止めた", "AbortError"))));

describe("githubFetch：GitHub の答えを待ち続けない（引継ぎ書 403章）", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("答えが来なければ、時間で切って断る。大きい本文は長く待つ", async () => {
    vi.useFakeTimers();
    const ended: string[] = [];
    void githubFetch("https://api.github.com/a", {}, silent).catch(() => ended.push("小さい"));
    void githubFetch("https://api.github.com/b", { method: "POST", body: "あ".repeat(600_000) }, silent).catch(() => ended.push("大きい"));
    await vi.advanceTimersByTimeAsync(GITHUB_WAIT_MS - 1);
    expect(ended).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toEqual(["小さい"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ended).toEqual(["小さい", "大きい"]);
  });

  it("送信は、答えが来なければ「通信できない」で終わる（同期中のまま残らない）", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", silent);
    const pushed = pushViaGitHubApi({
      owner: "o", repo: "r", branch: "main", token: "t", baseCommit: "a".repeat(40), baseTree: "b".repeat(40), message: "m",
      author: { name: "n", email: "e@example.invalid" }, changes: [{ path: "本文/第1話.txt", bytes: new Uint8Array([1]) }],
    });
    await vi.advanceTimersByTimeAsync(GITHUB_WAIT_MS);
    expect(await pushed).toEqual({ kind: "failed", error: { kind: "offline", step: "ref" } });
  });
});
