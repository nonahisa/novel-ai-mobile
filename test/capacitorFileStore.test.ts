import { beforeEach, describe, expect, it, vi } from "vitest";

/** 端末の口：「無い」と「在るのに調べられない」を分ける（2026-12-23）。端末の部品は偽物 */
const device = vi.hoisted(() => ({ files: new Map<string, string>(), statError: undefined as unknown, readError: undefined as unknown, dirError: undefined as unknown, emptyDir: false, replaced: [] as { from: string; to: string; target?: string }[], replaceError: undefined as unknown, touched: [] as string[], hangOnce: false }));
const missing = () => Object.assign(new Error("'stat' failed because file does not exist."), { code: "OS-PLUG-FILE-0008" });
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "ios", isNativePlatform: () => true },
  // 自前の口（`AtomicFilePlugin`）
  registerPlugin: () => ({
    replace: async (paths: { from: string; to: string; target?: string }) => {
      if (device.replaceError) throw device.replaceError;
      device.replaced.push(paths);
      device.files.set(paths.to, device.files.get(paths.from)!);
      device.files.delete(paths.from);
    },
  }),
}));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Data: "DATA" },
  Filesystem: {
    stat: async ({ path }: { path: string }) => {
      if (device.statError) throw device.statError;
      if (!device.files.has(path)) throw missing();
      return { type: "file", size: 1, mtime: 1 };
    },
    readFile: async ({ path }: { path: string }) => {
      if (device.readError) throw device.readError;
      if (!device.files.has(path)) throw missing();
      return { data: device.files.get(path) };
    },
    writeFile: async ({ path, data }: { path: string; data: string }) => {
      if (device.hangOnce) {
        device.hangOnce = false;
        await new Promise(() => undefined);
      }
      device.files.set(path, data);
    },
    mkdir: async () => undefined,
    // 端末の部品の名前の変更は、置き先を消してから替える2手。使ってはいけない
    rename: async ({ to }: { to: string }) => void device.touched.push(`rename ${to}`),
    deleteFile: async ({ path }: { path: string }) => {
      device.touched.push(`delete ${path}`);
      device.files.delete(path);
    },
    readdir: async ({ path }: { path: string }) => {
      if (device.dirError) throw device.dirError;
      if (device.emptyDir) return { files: [] };
      const inside = [...device.files.keys()].filter((file) => file.startsWith(`${path}/`)).map((file) => file.slice(path.length + 1));
      if (inside.length === 0) throw missing();
      const names = [...new Set(inside.map((name) => name.split("/")[0]!))];
      return { files: names.map((name) => ({ name: name.normalize("NFD"), type: inside.includes(name) ? "file" : "directory", mtime: 1 })) };
    },
  },
}));
const { CapacitorFileStore, TURN_WAIT_MS } = await import("../src/platform/capacitorFileStore");
const { hashBytes } = await import("novel-ai-assistant/src/core/hash");
const { FileChangedError, FileExistsError, FileNotFoundError } = await import("../src/platform/fileStore");

const RECORD = "灯台守_確認用/記録が.json";
const BUSY = Object.assign(new Error("'stat' failed with: いま開けません"), { code: "OS-PLUG-FILE-0013" });
const store = new CapacitorFileStore();
beforeEach(() => {
  device.files.clear();
  device.files.set(`works/${RECORD}`, btoa("a"));
  device.statError = device.readError = device.dirError = undefined;
  device.emptyDir = false;
  device.replaced = [];
  device.touched = [];
  device.replaceError = undefined;
});

describe("在るファイルの書き換え（引継ぎ書 360章）", () => {
  it("端末では、自前の口で1手で置き換える。元の道を消さず、部品の名前の変更も使わない", async () => {
    await store.writeFile(RECORD, new Uint8Array([98]), { mode: "overwrite" });
    expect(device.files).toEqual(new Map([[`works/${RECORD}`, btoa("b")]]));
    expect(device.replaced).toEqual([{ from: expect.stringMatching(/^works\/灯台守_確認用\/\.novelai-recovery\/\.tmp-/), to: `works/${RECORD}`, target: "exists" }]);
    expect(device.touched).toEqual([]);
  });
  it("新しいファイルも、書き終えてから「無いときだけ」置く。置けなければ何も残さない", async () => {
    await store.writeFile("灯台守_確認用/第2話.txt", new Uint8Array([98]), { mode: "create" });
    expect(device.replaced).toEqual([{ from: expect.stringMatching(/\.novelai-recovery\/\.tmp-/), to: "works/灯台守_確認用/第2話.txt", target: "missing" }]);
    device.replaceError = new Error("置けない（作り物）");
    await expect(store.writeFile("灯台守_確認用/第3話.txt", new Uint8Array([98]), { mode: "create" })).rejects.toThrow("置けない（作り物）");
    expect([...device.files.keys()].sort()).toEqual(["works/灯台守_確認用/第2話.txt", `works/${RECORD}`].sort());
  });
  it("置き換えられなければ、元のファイルに触れずに失敗を投げる（消すのは一時ファイルだけ）", async () => {
    device.replaceError = new Error("置き換えられない（作り物）");
    await expect(store.writeFile(RECORD, new Uint8Array([98]), { mode: "overwrite" })).rejects.toThrow("置き換えられない（作り物）");
    expect(device.files).toEqual(new Map([[`works/${RECORD}`, btoa("a")]]));
    expect(device.touched).toEqual([expect.stringMatching(/^delete works\/灯台守_確認用\/\.novelai-recovery\/\.tmp-/)]);
  });
});

describe("端末の置き場", () => {
  it("無ければ FileNotFoundError。部品の印でも、印の無い失敗でも（親の一覧に名前が無い・親ごと無い）", async () => {
    await expect(store.readFile("灯台守_確認用/無い.json")).rejects.toBeInstanceOf(FileNotFoundError);
    device.statError = BUSY;
    await expect(store.readFile("灯台守_確認用/無い.json")).rejects.toBeInstanceOf(FileNotFoundError);
    await expect(store.readFile("無い作品/無い.json")).rejects.toBeInstanceOf(FileNotFoundError);
  });

  it("在るのに読めないときは、もとの失敗を投げる（「無い」と言わない）。名前の濁点の形が違っても見分ける", async () => {
    device.statError = BUSY;
    device.readError = new Error("読み込めない（作り物）");
    await expect(store.readFile(RECORD)).rejects.toThrow("読み込めない（作り物）");
    device.dirError = BUSY;
    await expect(store.readFile(RECORD)).rejects.toThrow("読み込めない（作り物）");
  });

  it("調べられず、一覧も空・または「無い」と返る在るフォルダーでは、「無い」と決めない。在る記録を作り直さない", async () => {
    device.statError = BUSY;
    device.emptyDir = true;
    await expect(store.writeFile(RECORD, new Uint8Array([98]), { mode: "create" })).rejects.toThrow("いま開けません");
    device.emptyDir = false;
    device.dirError = missing();
    await expect(store.writeFile(RECORD, new Uint8Array([98]), { mode: "create" })).rejects.toThrow("いま開けません");
    expect(device.files.get(`works/${RECORD}`)).toBe(btoa("a"));
  });

  it("新しいファイルは、印の無い失敗を返す端末でも作れる。在るファイルは、調べられなくても作り直さない", async () => {
    device.statError = BUSY;
    await store.writeFile("灯台守_確認用/新しい.txt", new Uint8Array([97]), { mode: "create" });
    expect(device.files.get("works/灯台守_確認用/新しい.txt")).toBe(btoa("a"));
    await expect(store.writeFile(RECORD, new Uint8Array([98]), { mode: "create" })).rejects.toThrow("いま開けません");
    device.statError = undefined;
    await expect(store.writeFile(RECORD, new Uint8Array([98]), { mode: "create" })).rejects.toBeInstanceOf(FileExistsError);
    expect(device.files.get(`works/${RECORD}`)).toBe(btoa("a"));
  });
});

describe("同じファイルへの書き込みは1つずつ（引継ぎ書 393章）", () => {
  const read = new Uint8Array([97]);
  const over = (byte: number) => new CapacitorFileStore().writeFile(RECORD, new Uint8Array([byte]), { mode: "overwrite", expectedHash: hashBytes(read) });
  it("同じ中身を読んだ2つが重なったら、先の1つだけが書け、あとは「変わっていた」と断る（先の字が黙って消えない）", async () => {
    const [first, second] = await Promise.allSettled([over(98), over(99)]);
    expect(first.status).toBe("fulfilled");
    expect((second as PromiseRejectedResult).reason).toBeInstanceOf(FileChangedError);
    expect(device.files.get(`works/${RECORD}`)).toBe(btoa("b"));
  });
  it("書き込みと削除が重なっても、書いたばかりの字を消さない", async () => {
    const [, gone] = await Promise.allSettled([over(98), store.deleteFile(RECORD, { expectedHash: hashBytes(read) })]);
    expect((gone as PromiseRejectedResult).reason).toBeInstanceOf(FileChangedError);
    expect(device.files.get(`works/${RECORD}`)).toBe(btoa("b"));
  });
  it("1つめが返らないとき、待っていた2つめと3つめは重ならない（2つめが済んでから3つめが照らす）", async () => {
    vi.useFakeTimers();
    try {
      device.hangOnce = true;
      void over(98).catch(() => undefined);
      const second = over(99);
      await vi.advanceTimersByTimeAsync(5);
      const third = over(100);
      const results = Promise.allSettled([second, third]);
      await vi.advanceTimersByTimeAsync(TURN_WAIT_MS * 2);
      const [two, three] = await results;
      expect(two.status).toBe("fulfilled");
      expect((three as PromiseRejectedResult).reason).toBeInstanceOf(FileChangedError);
      expect(device.files.get(`works/${RECORD}`)).toBe(btoa("c"));
    } finally {
      vi.useRealTimers();
    }
  });
  it("前の書き込みがしくじっても、次は書ける。前が返らないときも、待つのをやめて書く", async () => {
    device.replaceError = new Error("置けない（作り物）");
    await expect(over(98)).rejects.toThrow("置けない");
    device.replaceError = undefined;
    vi.useFakeTimers();
    try {
      device.hangOnce = true;
      void over(98).catch(() => undefined);
      const next = over(99);
      await vi.advanceTimersByTimeAsync(TURN_WAIT_MS - 1);
      expect(device.files.get(`works/${RECORD}`)).toBe(btoa("a"));
      await vi.advanceTimersByTimeAsync(1);
      await next;
      expect(device.files.get(`works/${RECORD}`)).toBe(btoa("c"));
    } finally {
      vi.useRealTimers();
    }
  });
});
