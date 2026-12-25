import { describe, expect, test } from "vitest";
import { createAutoFetch, type AutoFetchDeps } from "../src/app/autoFetch";
import type { SyncOutcome } from "../src/platform/workSyncRun";

/** 自動の取得の段取り（`src/app/autoFetch.ts`。引継ぎ書 66章）。作品の名前は作り物 */

function deps(overrides: Partial<AutoFetchDeps> = {}) {
  let clock = 0;
  const calls: string[] = [];
  const base: AutoFetchDeps = {
    listRepos: async () => ["灯台守_確認用", "雨の駅_確認用"],
    token: async () => "tkn",
    fetchOne: async (root): Promise<SyncOutcome> => {
      calls.push(root);
      return root === "灯台守_確認用" ? { kind: "fetched", taken: 1, kept: 0 } : { kind: "held" };
    },
    canRun: () => true,
    now: () => clock,
  };
  return { d: { ...base, ...overrides }, calls, tick: (ms: number) => (clock += ms) };
}

describe("自動の取得", () => {
  test("続きでない版・確かめられない版で取り込まなかった訳を、作品ごとに1度だけ残す", async () => {
    const held: string[] = [];
    const { d, tick } = deps({ fetchOne: async (root) => (root === "灯台守_確認用" ? { kind: "rewritten" } : { kind: "held" }), onHeld: (root, outcome) => void held.push(`${root}:${outcome.kind}`) });
    const auto = createAutoFetch(d);
    await auto.run();
    tick(6 * 60_000);
    await auto.run();
    expect(held).toEqual(["灯台守_確認用:rewritten"]);
  });
  test("作品ごとに取りに行き、取り込んだ作品を返す。5分たつまで次は走らない", async () => {
    const { d, calls, tick } = deps();
    const auto = createAutoFetch(d);
    expect(await auto.run()).toEqual({ fetched: ["灯台守_確認用"] });
    expect(calls).toEqual(["灯台守_確認用", "雨の駅_確認用"]);
    tick(4 * 60_000);
    expect(await auto.run()).toBeUndefined();
    tick(60_000);
    expect(await auto.run()).toEqual({ fetched: ["灯台守_確認用"] });
  });

  test("原稿を開いているあいだは走らない。途中で開いたら次の作品へ進まない", async () => {
    let open = true;
    const { d, calls } = deps({ canRun: () => !open });
    const auto = createAutoFetch(d);
    expect(await auto.run()).toBeUndefined();
    expect(calls).toEqual([]);
    open = false;
    const mid = deps({
      canRun: () => !open,
      fetchOne: async () => {
        open = true; // 1つ目のあいだに作者が原稿を開いた
        return { kind: "up_to_date" };
      },
    });
    const auto2 = createAutoFetch(mid.d);
    expect(await auto2.run()).toEqual({ fetched: [] });
  });

  test("サインインしていなければ何もしない（あとでサインインすれば、待たずに走る）。重ねて走らせない。失敗は黙って次へ", async () => {
    let token: string | undefined;
    const { d, calls } = deps({ token: async () => token });
    const auto = createAutoFetch(d);
    expect(await auto.run()).toBeUndefined();
    token = "tkn";
    const first = auto.run();
    expect(await auto.run()).toBeUndefined();
    expect(await first).toEqual({ fetched: ["灯台守_確認用"] });
    expect(calls).toHaveLength(2);

    const failing = deps({
      fetchOne: async (root) => {
        if (root === "灯台守_確認用") throw new Error("届かない");
        return { kind: "fetched", taken: 1, kept: 0 };
      },
    });
    expect(await createAutoFetch(failing.d).run()).toEqual({ fetched: ["雨の駅_確認用"] });
  });

  test("走っている分が済むのを待てる（全体同期は断らずに待つ）。走っていなければすぐ", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { d } = deps({ fetchOne: async () => (await gate, { kind: "up_to_date" }) });
    const auto = createAutoFetch(d);
    await auto.whenIdle();
    const running = auto.run();
    let idle = false;
    const waited = auto.whenIdle().then(() => (idle = true));
    await Promise.resolve();
    expect(auto.isRunning()).toBe(true);
    expect(idle).toBe(false);
    release();
    await waited;
    expect(auto.isRunning()).toBe(false);
    expect(await running).toEqual({ fetched: [] });
  });
});

/**
 * **待たせず、何をしているかを出す**（2026-12-05 作者「確認中はその旨を記載した上で表示し、並行して操作可能にすべき」。
 * 引継ぎ書 264章）。iPad で、自動の受信が何も出さずに3分半 novels を確かめ、そのあいだ［全体同期］が押せなかった
 */
describe("自動の取得：いまの作品を知らせ、途中で止められる", () => {
  test("いま確かめている作品を知らせる（始めと終わり）。済めば undefined", async () => {
    const seen: (string | undefined)[] = [];
    const { d } = deps({ onCurrent: (root) => seen.push(root) });
    const auto = createAutoFetch(d);
    await auto.run();
    expect(seen).toEqual(["灯台守_確認用", "雨の駅_確認用", undefined]);
    expect(auto.current()).toBeUndefined();
  });

  test("stopAfterCurrent：いまの作品が済んだら、次の作品へ進まない（全体同期が残りを受け持つ）", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const calls: string[] = [];
    const { d } = deps({
      fetchOne: async (root) => {
        calls.push(root);
        if (root === "灯台守_確認用") await gate;
        return { kind: "up_to_date" };
      },
    });
    const auto = createAutoFetch(d);
    const running = auto.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(auto.current()).toBe("灯台守_確認用");
    auto.stopAfterCurrent();
    release();
    await running;
    expect(calls).toEqual(["灯台守_確認用"]);
    expect(auto.isRunning()).toBe(false);
    // 次の回は止めの印を持ち越さない（5分たてばふつうに全部）
  });
});
