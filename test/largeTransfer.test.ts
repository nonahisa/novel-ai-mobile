import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { bytesToBase64, base64ToBytes } from "../src/platform/capacitorFileStore";
import { CapacitorGitFsBackend, MemoryGitFsBackend, createGitFs, type DeviceFsApi } from "../src/platform/gitFs";
import { createNativeGitHttp, type NativeGitStream } from "../src/platform/gitHttp";
import { importWork, importedRoots } from "../src/platform/workImport";

/**
 * 大きい作品の取り寄せ（2026-12-13 AQUOS：novel-test-works〔GitHub で 34MB〕で、端末の側が
 * 「Failed to allocate a 47333664 byte allocation」で止まり、取り寄せが返らなくなった。引継ぎ書 327章）。
 *
 * 端末とアプリのあいだ（Capacitor の橋）を1回で通る中身が大きいと、端末の側のメモリー（AQUOS は 256MB）で落ちる。
 * 偽の端末は、1回の呼び出しが LIMIT を超えたら投げる。そのうえで大きいファイルと pack を通す
 */

const LIMIT = 1024 * 1024;

function bigBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let x = 7;
  for (let i = 0; i < size; i += 1) {
    x = (x * 1103515245 + 12345) >>> 0;
    bytes[i] = x >>> 24;
  }
  return bytes;
}

/** 偽の端末のファイルの口（橋を通る1回の中身が LIMIT を超えたら投げる） */
function fakeDeviceFs(options: { honorsRange: boolean }) {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>(["works"]);
  let largest = 0;
  const pass = (text: string) => {
    largest = Math.max(largest, text.length);
    if (text.length > LIMIT) throw new Error(`橋を通る中身が大きすぎます（${text.length}）`);
  };
  const api: DeviceFsApi = {
    async stat({ path }) {
      if (dirs.has(path)) return { type: "directory", size: 0, mtime: 1, ctime: 1, uri: path, name: path };
      const file = files.get(path);
      if (!file) throw new Error("無い");
      return { type: "file", size: file.length, mtime: 1, ctime: 1, uri: path, name: path };
    },
    async readFile({ path, offset, length }) {
      const file = files.get(path);
      if (!file) throw new Error("無い");
      const part = options.honorsRange && offset !== undefined && length !== undefined ? file.subarray(offset, offset + length) : file;
      const data = bytesToBase64(part);
      pass(data);
      return { data };
    },
    async writeFile({ path, data }) {
      pass(data as string);
      files.set(path, base64ToBytes(data as string));
      return { uri: path };
    },
    async appendFile({ path, data }) {
      pass(data as string);
      const before = files.get(path) ?? new Uint8Array(0);
      const add = base64ToBytes(data as string);
      const joined = new Uint8Array(before.length + add.length);
      joined.set(before);
      joined.set(add, before.length);
      files.set(path, joined);
    },
    async deleteFile({ path }) {
      files.delete(path);
    },
    async readdir() {
      return { files: [] };
    },
    async mkdir({ path }) {
      dirs.add(path);
    },
    async rmdir({ path }) {
      dirs.delete(path);
    },
  };
  return { api, files, largest: () => largest };
}

describe("大きいファイルを、橋を1回で通さずに読み書きする（git の置き場）", () => {
  test("8MB を書いて読み戻す。1回の呼び出しは LIMIT を超えない", async () => {
    const fake = fakeDeviceFs({ honorsRange: true });
    const backend = new CapacitorGitFsBackend("works", undefined, fake.api);
    const bytes = bigBytes(8 * 1024 * 1024);
    await backend.writeFile("/pack.pack", bytes);
    expect(fake.files.get("works/pack.pack")!.length).toBe(bytes.length);
    const back = await backend.readFile("/pack.pack");
    expect(back.length).toBe(bytes.length);
    expect(Buffer.from(back).equals(Buffer.from(bytes))).toBe(true);
    expect(fake.largest()).toBeLessThanOrEqual(LIMIT);
  });

  test("小さいファイルは今までどおり1回で", async () => {
    const fake = fakeDeviceFs({ honorsRange: true });
    const backend = new CapacitorGitFsBackend("works", undefined, fake.api);
    await backend.writeFile("/HEAD", new TextEncoder().encode("ref: refs/heads/main\n"));
    expect(new TextDecoder().decode(await backend.readFile("/HEAD"))).toBe("ref: refs/heads/main\n");
  });
});

describe("`.git` の中は、書き終えてから1手で置く（引継ぎ書 362章）", () => {
  const withGit = async () => {
    const fake = fakeDeviceFs({ honorsRange: true });
    await fake.api.mkdir({ path: "works/.git" } as never);
    return fake;
  };
  const placing = (fake: ReturnType<typeof fakeDeviceFs>, fail = false) => {
    const placed: { from: string; to: string; target?: string; sync?: boolean }[] = [];
    const backend = new CapacitorGitFsBackend("works", undefined, fake.api, async (options) => {
      if (fail) throw new Error("置けない（作り物）");
      placed.push(options);
      fake.files.set(options.to, fake.files.get(options.from)!);
      fake.files.delete(options.from);
    });
    return { backend, placed };
  };
  const utf8 = (text: string) => new TextEncoder().encode(text);

  test("索引・版の印・pack は一時ファイルを通る。作業の木のファイルは、今までどおり直に", async () => {
    const fake = await withGit();
    const { backend, placed } = placing(fake);
    await backend.writeFile("/.git/index", utf8("索引"));
    await backend.writeFile("/.git/index", bigBytes(3 * 1024 * 1024));
    await backend.writeFile("/第1話.txt", utf8("本文"));
    expect(placed).toHaveLength(2);
    for (const one of placed) expect(one).toEqual({ from: expect.stringMatching(/^works\/\.git\/novelai-tmp-/), to: "works/.git/index", target: "any", sync: false });
    expect([...fake.files.keys()].sort()).toEqual(["works/.git/index", "works/第1話.txt"]);
    expect(fake.files.get("works/.git/index")!.length).toBe(3 * 1024 * 1024);
  });

  test("書いている途中で止まっても・置けなくても、前の中身のまま", async () => {
    const fake = await withGit();
    fake.files.set("works/.git/index", utf8("前の索引"));
    await expect(placing(fake, true).backend.writeFile("/.git/index", utf8("新しい索引"))).rejects.toThrow("置けない");
    expect([...fake.files.keys()]).toEqual(["works/.git/index"]);
    const append = fake.api.appendFile;
    fake.api.appendFile = async () => Promise.reject(new Error("途中で止まった"));
    await expect(placing(fake).backend.writeFile("/.git/index", bigBytes(3 * 1024 * 1024))).rejects.toThrow("途中で止まった");
    fake.api.appendFile = append;
    expect(new TextDecoder().decode(fake.files.get("works/.git/index"))).toBe("前の索引");
  });
});

describe("git の取得の答え（pack）を、橋を1回で通さずに受け取る", () => {
  function fakeStream(body: Uint8Array, status = 200) {
    let largest = 0;
    const posted: unknown[] = [];
    const removed: string[] = [];
    const stream: NativeGitStream = {
      async post(options) {
        posted.push(options);
        return { status, url: options.url, headers: { "Content-Type": "application/x-git-upload-pack-result" }, path: "git-http/1.bin", size: body.length };
      },
      async read(path, offset, length) {
        expect(path).toBe("git-http/1.bin");
        const part = body.subarray(offset, offset + length);
        const data = bytesToBase64(part);
        largest = Math.max(largest, data.length);
        if (data.length > LIMIT) throw new Error("橋を通る中身が大きすぎます");
        return part;
      },
      async remove(path) {
        removed.push(path);
      },
    };
    return { stream, posted, removed, largest: () => largest };
  }

  test("POST（upload-pack）は流しの口で受け、分けて読む。読み終えたら一時のファイルを消す", async () => {
    const body = bigBytes(6 * 1024 * 1024);
    const fake = fakeStream(body);
    const http = createNativeGitHttp(
      async () => {
        throw new Error("POST の大きい答えを、橋を1回で通す道へ回してはいけない");
      },
      fake.stream
    );
    const response = await http.request({
      url: "https://github.com/x/y.git/git-upload-pack",
      method: "POST",
      headers: { "content-type": "application/x-git-upload-pack-request" },
      body: (async function* () {
        yield new TextEncoder().encode("0032want abc\n0000");
      })(),
    });
    expect(response.statusCode).toBe(200);
    const parts: Uint8Array[] = [];
    for await (const part of response.body!) parts.push(part);
    expect(Buffer.concat(parts).equals(Buffer.from(body))).toBe(true);
    expect(fake.largest()).toBeLessThanOrEqual(LIMIT);
    expect(fake.posted[0]).toMatchObject({ data: "0032want abc\n0000" });
    expect(fake.removed).toEqual(["git-http/1.bin"]);
  });

  test("流しの口でも、断られた番号はそのまま git へ（素の文字の本文）", async () => {
    const fake = fakeStream(new TextEncoder().encode("Repository not found."), 404);
    const http = createNativeGitHttp(async () => {
      throw new Error("使わない");
    }, fake.stream);
    const response = await http.request({ url: "https://github.com/x/y.git/git-upload-pack", method: "POST", headers: {} });
    expect(response.statusCode).toBe(404);
  });

  test("GET（info/refs）は小さいので、今までの口のまま", async () => {
    const fake = fakeStream(new Uint8Array(0));
    let asked = 0;
    const http = createNativeGitHttp(async (options) => {
      asked += 1;
      return { status: 200, url: options.url, headers: {}, data: "" };
    }, fake.stream);
    await http.request({ url: "https://github.com/x/y.git/info/refs?service=git-upload-pack", method: "GET", headers: {} });
    expect(asked).toBe(1);
    expect(fake.posted).toHaveLength(0);
  });
});

describe("止まった取り寄せの作りかけ（空の .git だけのフォルダー）", () => {
  test("作りかけは「取り寄せ済み」に数えず、取り寄せ直せる。中身のあるフォルダーには取り寄せない", async () => {
    const backend = new MemoryGitFsBackend();
    const fs = createGitFs(backend);
    // 止まった取り寄せの残り：.git だけ・版が無い（AQUOS の novel-test-works と同じ形）
    await fs.promises.mkdir("/half");
    await git.init({ fs, dir: "/half", defaultBranch: "master" });
    // 中身のある作品
    await fs.promises.mkdir("/real");
    await fs.promises.writeFile("/real/本文.txt", "作者の原稿\n");
    expect([...(await importedRoots(backend))].sort()).toEqual(["real"]);

    let cloned = 0;
    const repo = (name: string) => ({ owner: "sakka", name, defaultBranch: "main", private: true });
    const half = await importWork({
      backend,
      repo: repo("half"),
      token: "t",
      clone: async ({ fs: cloneFs, dir }) => {
        cloned += 1;
        await cloneFs.promises.mkdir(dir).catch(() => undefined);
        await cloneFs.promises.writeFile(`${dir}/本文.txt`, "取り寄せた\n");
      },
    });
    expect(half.kind).toBe("imported");
    expect(cloned).toBe(1);
    expect(await backend.stat("/half/.git")).toBeUndefined();

    const real = await importWork({ backend, repo: repo("real"), token: "t", clone: async () => void (cloned += 1) });
    expect(real.kind).toBe("exists");
    expect(cloned).toBe(1);
    expect(new TextDecoder().decode(await backend.readFile("/real/本文.txt"))).toBe("作者の原稿\n");
  });
});
