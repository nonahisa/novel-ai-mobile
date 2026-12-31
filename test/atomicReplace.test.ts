import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { ReplaceError, createViaTemp, replaceViaTemp, tempPathFor, type ReplaceOps } from "../src/platform/atomicReplace";

/**
 * 在るファイルを、途中で止められても半分にならず・無くならない形で書き換える（`src/platform/atomicReplace.ts`。引継ぎ書 62章・360章）。
 * 置き場は偽物（Map）。1手ごとに、元の道に「前の原稿か新しい原稿の全部」が在るかを見る
 */
const PATH = "灯台守_確認用/本文/第1話.txt";
const utf8 = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : undefined);
const [OLD, NEW] = ["前の原稿\n", "新しい原稿\n"];

function fakeStore(options: { failWrite?: boolean; failReplace?: boolean; mangle?: boolean } = {}) {
  const files = new Map<string, Uint8Array>([[PATH, utf8(OLD)]]);
  /** 1手ごとの、元の道の中身（どこで止められても、このどれかが残る） */
  const seen: (string | undefined)[] = [];
  const step = <T>(run: () => T): T => {
    try {
      return run();
    } finally {
      seen.push(text(files.get(PATH)));
    }
  };
  const ops: ReplaceOps = {
    write: async (path, bytes) =>
      step(() => {
        files.set(path, options.failWrite ? bytes.slice(0, 2) : bytes);
        if (options.failWrite) throw new Error("止められた");
      }),
    read: async (path) =>
      step(() => {
        const bytes = files.get(path);
        if (!bytes) throw new Error("無い");
        return options.mangle ? utf8("化けた") : bytes;
      }),
    place: async (from, to, target) =>
      step(() => {
        if (options.failReplace) throw new Error("置き換えられない");
        if (files.has(to) !== (target === "exists")) throw new Error("置き先の在る・無いが違う");
        files.set(to, files.get(from)!);
        files.delete(from);
      }),
    remove: async (path) => step(() => void files.delete(path)),
    mkdir: async () => undefined,
  };
  return { files, ops, seen };
}

describe("途中で止められても、原稿が半分にならず・無くならない書き換え", () => {
  test("一時ファイルは同じフォルダーの退避のフォルダー（送らない・数えない）", () => {
    expect(tempPathFor(PATH, ".tmp-x")).toBe("灯台守_確認用/本文/.novelai-recovery/.tmp-x");
    // 退避そのものを作るときは、その中（退避の中に退避のフォルダーを作らない）
    expect(tempPathFor("灯台守_確認用/本文/.novelai-recovery/第1話.bak", ".tmp-x")).toBe("灯台守_確認用/本文/.novelai-recovery/.tmp-x");
  });

  test("書き換わり、一時ファイルは残らない。どの1手のあとに止められても、前か新しい原稿の全部が元の道に在る", async () => {
    const { files, ops, seen } = fakeStore();
    await replaceViaTemp(ops, PATH, utf8(NEW));
    expect([...files.keys()]).toEqual([PATH]);
    expect(text(files.get(PATH))).toBe(NEW);
    expect(seen.length).toBeGreaterThan(2);
    for (const at of seen) expect([OLD, NEW]).toContain(at);
  });

  test("書いている途中・書いた中身が化けた・置き換えられない：どれも元の原稿に触れず、失敗を投げ、一時ファイルを残さない", async () => {
    for (const [options, message] of [[{ failWrite: true }, "止められた"], [{ mangle: true }, "違います"], [{ failReplace: true }, "置き換えられない"]] as const) {
      const { files, ops, seen } = fakeStore(options);
      const error = await replaceViaTemp(ops, PATH, utf8(NEW)).catch((e: unknown) => e);
      expect((error as Error).message).toContain(message);
      expect(error instanceof ReplaceError).toBe(message === "違います");
      expect(new Set(seen)).toEqual(new Set([OLD]));
      expect([...files.keys()]).toEqual([PATH]);
    }
  });
});

test("新しく作る：どの1手のあとに止められても、無いか、全部が在るか。失敗したら何も残さない", async () => {
  const fresh = "灯台守_確認用/本文/第2話.txt";
  for (const options of [{}, { failWrite: true }, { mangle: true }, { failReplace: true }]) {
    const { files, ops } = fakeStore(options);
    const between: (string | undefined)[] = [];
    for (const key of ["write", "read", "place", "remove"] as const) {
      const run = ops[key] as (...args: unknown[]) => Promise<unknown>;
      (ops as unknown as Record<string, unknown>)[key] = async (...args: unknown[]) => run(...args).finally(() => between.push(text(files.get(fresh))));
    }
    const done = await createViaTemp(ops, fresh, utf8(NEW)).then(() => true, () => false);
    expect(done).toBe(Object.keys(options).length === 0);
    for (const at of between) expect([undefined, NEW]).toContain(at);
    expect([...files.keys()]).toEqual(done ? [PATH, fresh] : [PATH]);
  }
  // 在る物には重ねない
  const { files, ops } = fakeStore();
  await expect(createViaTemp(ops, PATH, utf8(NEW))).rejects.toThrow();
  expect(text(files.get(PATH))).toBe(OLD);
});

test("自前の口が、両方の端末で登録してある（登録が抜けると、保存が全部失敗する）", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  expect(read("android/app/src/main/java/com/nonahisa/novelai/AtomicFilePlugin.java")).toContain('@CapacitorPlugin(name = "AtomicFile")');
  // 一時ファイルが無いのに開くと空のファイルができ、原稿が空で置き換わる
  expect(read("android/app/src/main/java/com/nonahisa/novelai/AtomicPlacer.java")).toMatch(/!source\.isFile\(\)[\s\S]*new RandomAccessFile\(source/);
  expect(read("android/app/src/main/java/com/nonahisa/novelai/MainActivity.java")).toContain("registerPlugin(AtomicFilePlugin.class)");
  expect(read("ios/App/App/AtomicFilePlugin.swift")).toContain('jsName = "AtomicFile"');
  // 消去の口は、iOS では一覧に並べないと呼べない（引継ぎ書 404章）
  expect(read("ios/App/App/AtomicFilePlugin.swift")).toContain('CAPPluginMethod(name: "remove"');
  expect(read("ios/App/App/MainViewController.swift")).toContain("registerPluginInstance(AtomicFilePlugin())");
  expect(read("ios/App/App.xcodeproj/project.pbxproj")).toContain("AtomicFilePlugin.swift in Sources */,");
});
