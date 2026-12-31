import { describe, expect, it } from "vitest";
import { KeyboardConversion, workUidOf } from "../src/app/keyboardConversion";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import type { RittokuBridge } from "../src/platform/rittoku";
import { MODELS_BYTES, RITTOKU_MODELS } from "../src/platform/rittokuModels";

/** 作り物の端末。取り寄せた物の大きさと、エンジンへの頼みを覚える */
function device(options: { engine?: boolean; failOn?: string } = {}) {
  const sizes = new Map<string, number>();
  const asked: Record<string, unknown>[] = [];
  const state = { failOn: options.failOn };
  const bridge: RittokuBridge = {
    available: async () => ({ available: options.engine ?? true }),
    modelSizes: async ({ paths }) => ({ sizes: paths.map((path) => sizes.get(path) ?? -1) }),
    fetchModel: async ({ to, bytes }) => {
      if (to === state.failOn) throw new Error("切れた");
      sizes.set(to, bytes);
    },
    call: async ({ line }) => {
      const request = JSON.parse(line) as Record<string, unknown>;
      asked.push(request);
      return { answer: JSON.stringify(request.op === "ask" ? { candidates: ["風", "風邪"], learn_key: "c-1" } : { ok: true }) };
    },
  };
  return { sizes, asked, state, conversion: new KeyboardConversion(bridge) };
}

describe("モデルの取り寄せ", () => {
  it("取り寄せるまでは変換しない。済むと変換でき、次からは訊かずに使える", async () => {
    const { conversion, asked } = device();
    expect(await conversion.open()).toBe("needsModels");
    expect(await conversion.convert("かぜ", "")).toEqual([]);
    expect(asked).toEqual([]);
    const seen: number[] = [];
    await conversion.fetch((percent) => seen.push(percent));
    expect([seen[0], seen.at(-1)]).toEqual([0, 100]);
    expect(await conversion.convert("かぜ", "")).toEqual(["風", "風邪"]);
    expect(await conversion.open()).toBe("ready");
  });
  it("途中で失敗しても済んだ物は残り、もう一度で足りない物だけを取り寄せる", async () => {
    const broken = RITTOKU_MODELS[3]!.to;
    const { conversion, sizes, state } = device({ failOn: broken });
    await conversion.open();
    await expect(conversion.fetch(() => {})).rejects.toThrow("切れた");
    expect(sizes.size).toBe(3);
    expect(await conversion.open()).toBe("needsModels");
    state.failOn = undefined;
    const seen: number[] = [];
    await conversion.fetch((percent) => seen.push(percent));
    expect(seen[0]).toBeGreaterThan(0);
    expect(sizes.size).toBe(RITTOKU_MODELS.length);
  });
  it("データがそろっていれば、打つ前に起こせる。そのあとの変換では起こし直さない", async () => {
    const { conversion, asked } = device();
    await conversion.open();
    await conversion.wake();
    expect(asked).toEqual([]);
    await conversion.fetch(() => {});
    await conversion.wake();
    await conversion.convert("かぜ", "");
    expect(asked.map((one) => one.op)).toEqual(["start", "ask"]);
  });
  it("エンジンの無い端末では何もしない", async () => {
    expect(await device({ engine: false }).conversion.open()).toBe("none");
  });
  it("一覧：合計は約28MB。取り寄せ先は決まった版の https だけ", () => {
    expect(Math.round(MODELS_BYTES / 1e6)).toBe(28);
    for (const file of RITTOKU_MODELS) {
      expect(file.url).toMatch(/^https:\/\/huggingface\.co\/esehe\/[^/]+\/resolve\/[0-9a-f]{40}\//);
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

describe("選んだ候補を覚える", () => {
  it("エンジンの2番目からの候補だけ。1番目・かな・別の読みの答えでは覚えない", async () => {
    const { conversion, asked } = device();
    await conversion.open();
    await conversion.fetch(() => {});
    await conversion.convert("かぜ", "");
    for (const [reading, text] of [["かぜ", "風"], ["かぜ", "かぜ"], ["かせ", "風邪"]] as const) conversion.picked(reading, text);
    conversion.picked("かぜ", "風邪");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked.filter((request) => request.op === "learn")).toEqual([{ op: "learn", reading: "かぜ", text: "風邪", key: "c-1" }]);
  });
});

describe("作品の番号", () => {
  const read = async (config?: unknown) => {
    const store = new MemoryFileStore();
    if (config !== undefined) store.putExternally("灯台守_確認用/.aiwriter/config.json", new TextEncoder().encode(JSON.stringify(config)));
    return workUidOf(store, "灯台守_確認用");
  };
  it("番号があればそれ。無ければ作った時刻から（同じ時刻なら同じ番号）、どちらも無ければ場所から", async () => {
    expect(await read({ workTitle: "手紙", workUid: "c-0123456789abcdef" })).toEqual({ id: "c-0123456789abcdef", title: "手紙" });
    const [a, b] = [await read({ createdAt: "2026-12-01T00:00:00+09:00" }), await read({ createdAt: "2026-11-30T15:00:00Z" })];
    expect(a.id).toBe(b.id);
    expect(a.title).toBe("灯台守_確認用");
    expect((await read()).id).toBe((await read()).id);
    expect((await read()).id).not.toBe(a.id);
  });
});
