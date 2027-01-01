import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

/**
 * **長く止まった古い書き込み・消去が、あとから動いて新しい字を壊さない**（引継ぎ書 404章）。
 *
 * 端末の部品は偽物。頼みを受けてから実際に動くまでを止められる（`stall`）。自前の口（`AtomicFilePlugin`）は、Java・Swift と同じく
 * **動く直前に**中身を照らす。本物は頼みを1本の列で順に動かすので、`replace` だけが長く止まって追い越されることは無い。ここではどこで
 * 追い越されても守れるかを見るため、本物より厳しく止める。部品の消去（`Filesystem.deleteFile`）は、照らしを持たない
 */
const device = vi.hoisted(() => ({
  files: new Map<string, string>(),
  /** 次に頼まれた物から順に、動く前に待つ長さ（ミリ秒） */
  stall: [] as number[],
  /** `target` の中身の移り変わり */
  history: [] as (string | undefined)[],
}));
const failed = (code: string, message: string) => Object.assign(new Error(message), { code });
const missing = () => failed("OS-PLUG-FILE-0008", "file does not exist.");
const wait = async () => {
  const ms = device.stall.shift() ?? 0;
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
};
const sha = (data: string) => createHash("sha256").update(Buffer.from(data, "base64")).digest("hex");
const noted = () => device.history.push(device.files.get(`works/${"灯台守_確認用/本文/第1話.txt"}`));
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "android", isNativePlatform: () => true },
  registerPlugin: () => ({
    replace: async ({ from, to, target, expected }: { from: string; to: string; target?: string; expected?: string }) => {
      await wait();
      const now = device.files.get(to);
      if (target === "missing" && now !== undefined) throw new Error("同じ名前のファイルがすでにあります");
      if (target === "exists" && now === undefined) throw failed("MISSING", "置き先のファイルがありません");
      if (expected !== undefined && sha(now!) !== expected) throw failed("CHANGED", "中身が変わっています");
      device.files.set(to, device.files.get(from)!);
      device.files.delete(from);
      noted();
    },
    remove: async ({ path, expected }: { path: string; expected: string }) => {
      await wait();
      const now = device.files.get(path);
      if (now === undefined) throw failed("MISSING", "ファイルがありません");
      if (sha(now) !== expected) throw failed("CHANGED", "中身が変わっています");
      device.files.delete(path);
      noted();
    },
  }),
}));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Data: "DATA" },
  Filesystem: {
    stat: async ({ path }: { path: string }) => {
      if (!device.files.has(path)) throw missing();
      return { type: "file", size: 1, mtime: 1 };
    },
    readFile: async ({ path }: { path: string }) => {
      if (!device.files.has(path)) throw missing();
      return { data: device.files.get(path) };
    },
    writeFile: async ({ path, data }: { path: string; data: string }) => void device.files.set(path, data),
    mkdir: async () => undefined,
    deleteFile: async ({ path }: { path: string }) => {
      if (!path.includes(".tmp-")) await wait();
      if (!device.files.delete(path)) throw missing();
      noted();
    },
    readdir: async () => ({ files: [] }),
  },
}));
const { CapacitorFileStore, TURN_WAIT_MS } = await import("../src/platform/capacitorFileStore");
const { hashBytes } = await import("novel-ai-assistant/src/core/hash");
const { FileChangedError, FileNotFoundError } = await import("../src/platform/fileStore");

const PATH = "灯台守_確認用/本文/第1話.txt";
const store = new CapacitorFileStore();
const bytes = (text: string) => new TextEncoder().encode(text);
const now = () => {
  const data = device.files.get(`works/${PATH}`);
  return data === undefined ? undefined : Buffer.from(data, "base64").toString("utf8");
};
const over = (text: string, read: string) => store.writeFile(PATH, bytes(text), { mode: "overwrite", expectedHash: hashBytes(bytes(read)) });

beforeEach(() => {
  device.files.clear();
  device.files.set(`works/${PATH}`, Buffer.from("元の字").toString("base64"));
  device.stall = [];
  device.history = [];
  vi.useFakeTimers();
  return () => vi.useRealTimers();
});

describe("長く止まった物が、あとから動いたとき", () => {
  it("置き換え：次の書き込みが済んでいたら、「変わっていた」と断り、新しい字を残す", async () => {
    device.stall = [TURN_WAIT_MS * 3];
    const late = over("古い字", "元の字");
    late.catch(() => undefined);
    const next = over("新しい字", "元の字");
    await vi.advanceTimersByTimeAsync(TURN_WAIT_MS + 1);
    await next;
    expect(now()).toBe("新しい字");
    await vi.advanceTimersByTimeAsync(TURN_WAIT_MS * 3);
    await expect(late).rejects.toBeInstanceOf(FileChangedError);
    expect(now()).toBe("新しい字");
    // 一時ファイルも残さない
    expect([...device.files.keys()]).toEqual([`works/${PATH}`]);
  });

  it("置き換え：止まっているあいだに消えていたら、「無い」と断り、作り直さない", async () => {
    device.stall = [100];
    const late = over("古い字", "元の字");
    late.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(50);
    device.files.delete(`works/${PATH}`);
    await vi.advanceTimersByTimeAsync(100);
    await expect(late).rejects.toBeInstanceOf(FileNotFoundError);
    expect(device.files.size).toBe(0);
  });

  it("消去：次の書き込みが済んでいたら、「変わっていた」と断り、新しい字を消さない", async () => {
    device.stall = [TURN_WAIT_MS * 3];
    const late = store.deleteFile(PATH, { expectedHash: hashBytes(bytes("元の字")) });
    late.catch(() => undefined);
    const next = over("新しい字", "元の字");
    await vi.advanceTimersByTimeAsync(TURN_WAIT_MS + 1);
    await next;
    await vi.advanceTimersByTimeAsync(TURN_WAIT_MS * 3);
    await expect(late).rejects.toBeInstanceOf(FileChangedError);
    expect(now()).toBe("新しい字");
  });

  it("消去：もう無ければ「無い」と断る。変わっていなければ消す", async () => {
    device.stall = [100];
    const late = store.deleteFile(PATH, { expectedHash: hashBytes(bytes("元の字")) });
    late.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(50);
    device.files.delete(`works/${PATH}`);
    await vi.advanceTimersByTimeAsync(100);
    await expect(late).rejects.toBeInstanceOf(FileNotFoundError);
    device.files.set(`works/${PATH}`, Buffer.from("元の字").toString("base64"));
    await store.deleteFile(PATH, { expectedHash: hashBytes(bytes("元の字")) });
    expect(now()).toBeUndefined();
  });
});

describe("字の照らし：書けたと答えた字が、抜けも巻き戻りもしない", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])("でたらめに止まる中で、6つの書き手が10回ずつ書き足す（種 %i）", async (seed) => {
    let state = seed * 7919;
    const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
    device.files.set(`works/${PATH}`, Buffer.from("頭").toString("base64"));
    // 5回に1回は、順番待ちを追い越されるほど長く止まる
    device.stall = Array.from({ length: 5_000 }, () => (random() < 0.2 ? TURN_WAIT_MS * (1 + random() * 3) : random() * 300));
    const written: string[] = [];
    const writer = async (name: string) => {
      for (let n = 0; n < 10; n += 1) {
        const mark = `［${name}${n}］`;
        for (;;) {
          const read = Buffer.from(await store.readFile(PATH)).toString("utf8");
          await new Promise((resolve) => setTimeout(resolve, random() * 200));
          try {
            await over(read + mark, read);
            written.push(mark);
            break;
          } catch (error) {
            if (!(error instanceof FileChangedError)) throw error;
          }
        }
      }
    };
    const all = Promise.all(["a", "b", "c", "d", "e", "f"].map(writer));
    let done = false;
    void all.then(() => (done = true));
    while (!done) await vi.advanceTimersByTimeAsync(5_000);
    await all;
    const end = now()!;
    expect(written).toHaveLength(60);
    expect(written.filter((mark) => end.split(mark).length !== 2)).toEqual([]);
    // 置いた中身は、いつも1つ前の中身に書き足した物（前の字へ戻った回が無い）
    const texts = device.history.map((data) => Buffer.from(data!, "base64").toString("utf8"));
    expect(texts.filter((text, i) => i > 0 && !text.startsWith(texts[i - 1]!))).toEqual([]);
  });
});
