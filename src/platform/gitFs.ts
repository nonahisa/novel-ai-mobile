import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { AtomicFile, type AtomicPlace } from "./atomicFile";
import { base64ToBytes, bytesToBase64, saysMissing } from "./capacitorFileStore";

/**
 * isomorphic-git に渡すファイルの口（段0の試作。設計書 6章）。
 *
 * isomorphic-git は Node の `fs.promises` と同じ形の口を受け取る。端末には Node の
 * `fs` が無いので、Capacitor のファイルの読み書きで同じ形を作る。
 *
 * **失敗の種類は `code`（ENOENT など）で伝える。** isomorphic-git は「無い」「もうある」を
 * `code` で見分けて、親フォルダーを作り直したり、無視したりする。Capacitor の失敗の
 * 文言は端末ごとに違うので、文言では見分けない——失敗したら `stat` で確かめ直す
 * （`capacitorFileStore.ts` と同じ考え）。
 *
 * 下の読み書きは `GitFsBackend` に分けた。テストでは手元の入れ物
 * （`MemoryGitFsBackend`）に替えて、isomorphic-git を実際に走らせて確かめる。
 */

export interface GitFsStat {
  type: "file" | "dir";
  size: number;
  mtimeMs: number;
}

/** 下の読み書き。場所は `/` で始まる（isomorphic-git の書き方のまま） */
export interface GitFsBackend {
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  unlink(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  /** 親が無ければ ENOENT、もうあれば EEXIST */
  mkdir(path: string): Promise<void>;
  rmdir(path: string): Promise<void>;
  /** フォルダーの名前を替える（中身ごと1手で）。無い置き場もある */
  renameDirectory?(from: string, to: string): Promise<void>;
  /** 無ければ undefined */
  stat(path: string): Promise<GitFsStat | undefined>;
  /**
   * フォルダーの中の名前と、それぞれの種類・大きさ・時刻（1回の問い合わせで）。決まりは `readdir` と同じ。
   * 端末の置き場は一覧のときに同じ欄を返すので、作業の木を見比べるときのファイルごとの問い合わせを省ける（`createGitFs` の `snapshot`）
   */
  readdirStats?(path: string): Promise<{ name: string; stat: GitFsStat }[]>;
  /**
   * 一覧で名前を NFD（濁点を分けた形）で返す置き場か（iOS。2026-12-05 iPad。引継ぎ書 263章）。
   * true なら `createGitFs` が一覧の名前を NFC にそろえる。開くときは形を問わない置き場であること
   */
  readonly decomposesNames?: boolean;
}

/**
 * iOS は、アプリが作るファイルの名前を NFD で置き、一覧でもその形で返す（開くときは NFC の名前でも同じファイルが開く）。
 * 版の木の名前は NFC（PC から来た名前）なので、そのままだと濁点のある話を「版に無い新しい話」と数え、送ると
 * 見た目が同じ名前の話が2つずつできる。一覧の名前を NFC にそろえる
 */
export function devicePlatformDecomposesNames(): boolean {
  return Capacitor.getPlatform() === "ios";
}

/** Node の失敗と同じ形（`code` を持つ） */
export function fsError(code: "ENOENT" | "EEXIST" | "ENOTDIR" | "ENOTEMPTY" | "EISDIR", path: string): Error {
  return Object.assign(new Error(`${code}: ${path}`), { code });
}

/** isomorphic-git が読む stat の形 */
function toNodeStat(stat: GitFsStat) {
  const isDir = stat.type === "dir";
  return {
    type: stat.type,
    mode: isDir ? 0o40000 : 0o100644,
    size: stat.size,
    ino: 0,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.mtimeMs,
    uid: 1,
    gid: 1,
    dev: 1,
    isFile: () => !isDir,
    isDirectory: () => isDir,
    isSymbolicLink: () => false,
  };
}

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

type ReadOptions = string | { encoding?: string } | undefined;
const wantsText = (options: ReadOptions): boolean =>
  (typeof options === "string" ? options : options?.encoding) === "utf8";

/** isomorphic-git に渡す `fs`（`{ promises }` の形） */
export function createGitFs(
  backend: GitFsBackend,
  options: {
    /**
     * **1回の読み取りのあいだだけ**、見た種類・大きさ・時刻を覚えて問い合わせを省く（2026-11-27 作者「動作の高速化」）。
     * 作品一覧の「送っていない話の数」（`readWorkSync`）だけが使う。呼ぶたびに新しく作り、読み終えたら捨てる。
     * - フォルダーの一覧で返った種類・大きさ・時刻を、そのファイルの stat の答えにする（端末の置き場は同じ欄を返す）
     * - 索引（`.git/index`）の stat は1回だけ問い合わせる（isomorphic-git はファイル1件ごとに索引を見に来る）
     * - この置き場から書いた・消した・作った場所は忘れて、問い合わせ直す
     */
    snapshot?: boolean;
    /**
     * **1回の操作（［送る］［取ってくる］）のあいだだけ**、`.git` がフォルダーであることを覚える（2026-11-27 作者
     * 「動作の高速化」）。isomorphic-git は操作を呼ぶたびに `.git` を2回見に来る（60話の［送る］1回で121回）。
     * 覚えるのはフォルダーだったときだけで、この置き場からその場所を消す・書く・作ると忘れる。原稿・設定・索引の stat は
     * 毎回見る（運ぶ中身を決める所と、並んで走るほかの操作が書く索引には手を付けない）
     */
    steadyGitDir?: boolean;
  } = {}
) {
  const seen = new Map<string, GitFsStat>();
  const forget = (path: string) => seen.delete(normalizeGitPath(path));
  const statOf = async (path: string): Promise<GitFsStat | undefined> => {
    if (!options.snapshot && !options.steadyGitDir) return backend.stat(path);
    const key = normalizeGitPath(path);
    const known = seen.get(key);
    if (known) return known;
    const stat = await backend.stat(path);
    if (stat && options.snapshot && key.endsWith("/.git/index")) seen.set(key, stat);
    if (stat?.type === "dir" && key.endsWith("/.git")) seen.set(key, stat);
    return stat;
  };
  const statOrThrow = async (path: string) => {
    const stat = await statOf(path);
    if (!stat) throw fsError("ENOENT", path);
    return toNodeStat(stat);
  };
  const listed = (name: string) => (backend.decomposesNames ? name.normalize("NFC") : name);
  const readdir = async (path: string): Promise<string[]> => {
    if (!options.snapshot || !backend.readdirStats) return (await backend.readdir(path)).map(listed);
    const entries = await backend.readdirStats(path);
    const dir = normalizeGitPath(path);
    const names = entries.map((entry) => listed(entry.name));
    entries.forEach((entry, i) => seen.set(dir === "/" ? `/${names[i]}` : `${dir}/${names[i]}`, entry.stat));
    return names;
  };
  return {
    /** 名前の濁点の書き方を区別しない置き場か（`sameFileNames.ts`） */
    decomposesNames: backend.decomposesNames === true,
    promises: {
      async readFile(path: string, options?: ReadOptions): Promise<Uint8Array | string> {
        // isomorphic-git は操作を呼ぶたびに、場所を渡さずに読んで「Promise で答えるか」を確かめる（答えの中身は見ない）。
        // 端末ではそれが毎回アプリの中の口まで往復していた（［送る］1回で240回）ので、置き場へ届けずに断る
        // （2026-11-27 作者「動作の高速化」）。場所の無い読み込みは本物の読み込みになり得ない
        if (typeof path !== "string" || path === "") throw fsError("ENOENT", String(path));
        const bytes = await backend.readFile(path);
        return wantsText(options) ? utf8Decoder.decode(bytes) : bytes;
      },
      async writeFile(path: string, data: Uint8Array | string): Promise<void> {
        forget(path);
        await backend.writeFile(path, typeof data === "string" ? utf8.encode(data) : data);
      },
      unlink: (path: string) => (forget(path), backend.unlink(path)),
      readdir,
      mkdir: (path: string) => (forget(path), backend.mkdir(path)),
      rmdir: (path: string) => (forget(path), backend.rmdir(path)),
      stat: statOrThrow,
      lstat: statOrThrow,
      /*
        端末のファイルには「別の場所を指すリンク」が無い。isomorphic-git は名前があることを
        前提に読み込むので置いておき、呼ばれたら「無い」と答える（作品フォルダーにリンクは置かない）
      */
      readlink: async (path: string): Promise<never> => {
        throw fsError("ENOENT", path);
      },
      symlink: async (_target: string, path: string): Promise<never> => {
        throw fsError("ENOENT", path);
      },
    },
  };
}

/** 端末のファイルの口のうち、git の置き場が使うもの（テストで偽物に替える） */
export type DeviceFsApi = Pick<typeof Filesystem, "stat" | "readFile" | "writeFile" | "appendFile" | "deleteFile" | "readdir" | "mkdir" | "rmdir"> & Partial<Pick<typeof Filesystem, "rename">>;

/**
 * 端末とアプリのあいだを1回で通す大きさ（バイト。3の倍数なので base64 の切れ目に = が入らない）。
 * base64 で 1MB。AQUOS は 47MB の確保で落ちた（引継ぎ書 327章）
 */
export const DEVICE_PART_BYTES = 3 * 256 * 1024;

/** 場所の正規化：`/a//b/` → `/a/b` */
export function normalizeGitPath(path: string): string {
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  return `/${parts.join("/")}`;
}

const parentOf = (path: string): string => {
  const normalized = normalizeGitPath(path);
  return normalized.slice(0, normalized.lastIndexOf("/")) || "/";
};

/** `.git` の直下に置く一時ファイルの名前の頭（git は見ない） */
export const GIT_TEMP_PREFIX = "novelai-tmp-";

/**
 * 端末のファイル（`Directory.Data` の下の `root`）に置く。
 * 原稿の置き場（`CapacitorFileStore` の `works`）と同じ所に置けば、git の作業の木が
 * そのまま作品フォルダーになる。
 */
export class CapacitorGitFsBackend implements GitFsBackend {
  readonly decomposesNames = devicePlatformDecomposesNames();

  constructor(
    private readonly root = "works",
    private readonly directory = Directory.Data,
    /** 端末のファイルの口（テストでは、1回の呼び出しの大きさを見張る偽物に替える） */
    private readonly fsApi: DeviceFsApi = Filesystem,
    /** 書き終えた一時ファイルを1手で置く自前の口（端末だけ。無ければ直に書く） */
    private readonly place: ((options: AtomicPlace) => Promise<void>) | undefined = Capacitor.isNativePlatform() ? (options) => AtomicFile.replace(options) : undefined
  ) {}

  private full(path: string): string {
    return `${this.root}${normalizeGitPath(path)}`.replace(/\/$/, "");
  }

  /**
   * 無ければ undefined。**調べに失敗しただけのものを「無い」と答えない**（在る話を「消した」と数え、送ると GitHub の側でも
   * 消える。2026-12-23。`capacitorFileStore.ts` の `missing` と同じ決め方）。印の無い失敗のときだけ、親の一覧で決める：
   * 名前が在れば一覧の欄（stat と同じもの）で答え、ほかの名前だけが並んでいれば無い。
   * 一覧が空のときは決めずに投げる（Android の部品は、開けなかったフォルダーも空の一覧で返す）。親が「無い」と返ったときは、
   * 親そのものを調べて確かめる（iOS の一覧は、途中で中の1つが消えると、在るフォルダーでも「無い」と返す）
   */
  async stat(path: string): Promise<GitFsStat | undefined> {
    const full = this.full(path);
    try {
      const info = await this.fsApi.stat({ path: full, directory: this.directory });
      return { type: info.type === "directory" ? "dir" : "file", size: info.size, mtimeMs: info.mtime };
    } catch (error) {
      if (saysMissing(error)) return undefined;
      const slash = full.lastIndexOf("/");
      const name = full.slice(slash + 1).normalize("NFC");
      try {
        const { files } = await this.fsApi.readdir({ path: slash < 0 ? "" : full.slice(0, slash), directory: this.directory });
        if (files.length === 0) throw error;
        const file = files.find((entry) => entry.name.normalize("NFC") === name);
        return file && { type: file.type === "directory" ? "dir" : "file", size: file.size, mtimeMs: file.mtime };
      } catch (parent) {
        if (saysMissing(parent) && normalizeGitPath(path) !== "/" && !(await this.stat(parentOf(path)))) return undefined;
        throw error;
      }
    }
  }

  async readFile(path: string): Promise<Uint8Array> {
    try {
      return await this.readInParts(path);
    } catch (error) {
      const stat = await this.stat(path).catch(() => {
        throw error;
      });
      if (!stat) throw fsError("ENOENT", path);
      if (stat.type === "dir") throw fsError("EISDIR", path);
      throw error;
    }
  }

  async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    const parent = await this.stat(parentOf(path));
    if (!parent) throw fsError("ENOENT", path);
    // 大きいファイル（取得の pack）は分けて書く。1回で渡すと、端末の側で base64 の字が丸ごと確保され、
    // メモリーの少ない端末で落ちる（2026-12-13 AQUOS、34MB の pack。引継ぎ書 327章）
    const full = this.full(path);
    const gitDir = /^(.*\/\.git)\/./.exec(full)?.[1];
    // `.git` の中は、書き終えてから1手で置く。直に書くと、途中で止められたときに索引や版の印が半分・空で残り、送っていない話を
    // 数えるのも受信も、押し直しても失敗し続ける（引継ぎ書 362章）。数が多いので、記憶域への書き切りは頼まない
    if (!gitDir || !this.place) return this.writeInParts(full, bytes);
    const temp = `${gitDir}/${GIT_TEMP_PREFIX}${crypto.randomUUID()}`;
    try {
      await this.writeInParts(temp, bytes);
      await this.place({ from: temp, to: full, target: "any", sync: false });
    } catch (error) {
      await this.fsApi.deleteFile({ path: temp, directory: this.directory }).catch(() => undefined);
      throw error;
    }
  }

  private async writeInParts(path: string, bytes: Uint8Array): Promise<void> {
    const where = { path, directory: this.directory };
    await this.fsApi.writeFile({ ...where, data: bytesToBase64(bytes.subarray(0, DEVICE_PART_BYTES)) });
    for (let at = DEVICE_PART_BYTES; at < bytes.length; at += DEVICE_PART_BYTES) {
      await this.fsApi.appendFile({ ...where, data: bytesToBase64(bytes.subarray(at, at + DEVICE_PART_BYTES)) });
    }
  }

  /**
   * 分けて読む。初めの1回で小さいファイルは読み終わる（呼び出しの数は今までと同じ）。ちょうど1切れ分が返ったときだけ、
   * 大きさを訊いて残りを読み、合わなければ投げる。範囲を見ない口（ブラウザ）は丸ごと返すので、それはそのまま使う
   */
  private async readInParts(path: string): Promise<Uint8Array> {
    const where = { path: this.full(path), directory: this.directory };
    const first = await this.readPart(where, 0);
    if (first.length !== DEVICE_PART_BYTES) return first;
    const info = await this.fsApi.stat(where);
    if (info.size <= first.length) return first;
    const all = new Uint8Array(info.size);
    all.set(first);
    let at = first.length;
    while (at < info.size) {
      const part = await this.readPart(where, at);
      if (part.length === 0 || at + part.length > info.size) throw new Error(`${path} を分けて読み込めませんでした（${at}/${info.size}）`);
      all.set(part, at);
      at += part.length;
    }
    return all;
  }

  private async readPart(where: { path: string; directory: Directory }, offset: number): Promise<Uint8Array> {
    const result = await this.fsApi.readFile({ ...where, offset, length: DEVICE_PART_BYTES });
    return typeof result.data === "string" ? base64ToBytes(result.data) : new Uint8Array(await result.data.arrayBuffer());
  }

  async renameDirectory(from: string, to: string): Promise<void> {
    if (!this.fsApi.rename) throw new Error("名前を変えられない保存先です");
    await this.fsApi.rename({ from: this.full(from), to: this.full(to), directory: this.directory, toDirectory: this.directory });
  }

  async unlink(path: string): Promise<void> {
    const stat = await this.stat(path);
    if (!stat) throw fsError("ENOENT", path);
    await this.fsApi.deleteFile({ path: this.full(path), directory: this.directory });
  }

  async readdir(path: string): Promise<string[]> {
    const stat = await this.stat(path);
    if (!stat) throw fsError("ENOENT", path);
    if (stat.type !== "dir") throw fsError("ENOTDIR", path);
    const result = await this.fsApi.readdir({ path: this.full(path), directory: this.directory });
    return result.files.map((file) => file.name);
  }

  async readdirStats(path: string): Promise<{ name: string; stat: GitFsStat }[]> {
    const stat = await this.stat(path);
    if (!stat) throw fsError("ENOENT", path);
    if (stat.type !== "dir") throw fsError("ENOTDIR", path);
    const result = await this.fsApi.readdir({ path: this.full(path), directory: this.directory });
    // 一覧の欄は stat と同じもの（種類・大きさ・時刻）
    return result.files.map((file) => ({
      name: file.name,
      stat: { type: file.type === "directory" ? "dir" : "file", size: file.size, mtimeMs: file.mtime },
    }));
  }

  async mkdir(path: string): Promise<void> {
    if (await this.stat(path)) throw fsError("EEXIST", path);
    if (!(await this.stat(parentOf(path)))) throw fsError("ENOENT", path);
    try {
      await this.fsApi.mkdir({ path: this.full(path), directory: this.directory, recursive: false });
    } catch (error) {
      /*
        isomorphic-git は作業の木を出すとき、同じフォルダーを並んで作りに来る
        （2026-11-06 エミュレーターで踏んだ）。確かめてから作るまでの間に、
        ほかが作り終えていたら「もうある」と答える（isomorphic-git はそれを無視する）
      */
      if (await this.stat(path)) throw fsError("EEXIST", path);
      throw error;
    }
  }

  async rmdir(path: string): Promise<void> {
    const stat = await this.stat(path);
    if (!stat) throw fsError("ENOENT", path);
    if (stat.type !== "dir") throw fsError("ENOTDIR", path);
    const inside = await this.fsApi.readdir({ path: this.full(path), directory: this.directory });
    if (inside.files.length > 0) throw fsError("ENOTEMPTY", path);
    await this.fsApi.rmdir({ path: this.full(path), directory: this.directory });
  }
}

/**
 * テスト用の手元の入れ物。決まり（ENOENT・EEXIST など）は端末用と同じ。
 *
 * 書いた時刻は、書くたびに `msPerWrite` だけ進む時計で付ける（既定1秒）。0 にすると
 * 「同じ秒のうちに書き換えた」ときを作れる（isomorphic-git が見分けられない場合。`git.test.ts`）。
 */
export class MemoryGitFsBackend implements GitFsBackend {
  private readonly files = new Map<string, Uint8Array>();
  private readonly times = new Map<string, number>();
  private readonly dirs = new Set<string>(["/"]);
  private clock = 1_000;

  constructor(private readonly msPerWrite = 1_000) {}

  async stat(path: string): Promise<GitFsStat | undefined> {
    const key = normalizeGitPath(path);
    if (this.dirs.has(key)) return { type: "dir", size: 0, mtimeMs: 0 };
    const bytes = this.files.get(key);
    return bytes ? { type: "file", size: bytes.length, mtimeMs: this.times.get(key) ?? 0 } : undefined;
  }

  async readFile(path: string): Promise<Uint8Array> {
    const key = normalizeGitPath(path);
    if (this.dirs.has(key)) throw fsError("EISDIR", path);
    const bytes = this.files.get(key);
    if (!bytes) throw fsError("ENOENT", path);
    return bytes.slice();
  }

  async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    const key = normalizeGitPath(path);
    if (!this.dirs.has(parentOf(key))) throw fsError("ENOENT", path);
    if (this.dirs.has(key)) throw fsError("EISDIR", path);
    this.clock += this.msPerWrite;
    this.files.set(key, bytes.slice());
    this.times.set(key, this.clock);
  }

  async unlink(path: string): Promise<void> {
    if (!this.files.delete(normalizeGitPath(path))) throw fsError("ENOENT", path);
  }

  async readdir(path: string): Promise<string[]> {
    const key = normalizeGitPath(path);
    if (this.files.has(key)) throw fsError("ENOTDIR", path);
    if (!this.dirs.has(key)) throw fsError("ENOENT", path);
    const prefix = key === "/" ? "/" : `${key}/`;
    const names = new Set<string>();
    for (const entry of [...this.files.keys(), ...this.dirs]) {
      if (entry !== key && entry.startsWith(prefix)) names.add(entry.slice(prefix.length).split("/")[0]);
    }
    return [...names];
  }

  async readdirStats(path: string): Promise<{ name: string; stat: GitFsStat }[]> {
    const names = await this.readdir(path);
    const key = normalizeGitPath(path);
    return Promise.all(names.map(async (name) => ({ name, stat: (await this.stat(key === "/" ? `/${name}` : `${key}/${name}`))! })));
  }

  async mkdir(path: string): Promise<void> {
    const key = normalizeGitPath(path);
    if (this.dirs.has(key) || this.files.has(key)) throw fsError("EEXIST", path);
    if (!this.dirs.has(parentOf(key))) throw fsError("ENOENT", path);
    this.dirs.add(key);
  }

  async renameDirectory(from: string, to: string): Promise<void> {
    const source = normalizeGitPath(from);
    const target = normalizeGitPath(to);
    if (!this.dirs.has(source) || !this.dirs.has(parentOf(target))) throw fsError("ENOENT", from);
    if (this.dirs.has(target) || this.files.has(target)) throw fsError("EEXIST", to);
    const moved = (key: string) => (key === source || key.startsWith(`${source}/`) ? target + key.slice(source.length) : undefined);
    for (const key of [...this.dirs]) {
      const next = moved(key);
      if (next === undefined) continue;
      this.dirs.delete(key);
      this.dirs.add(next);
    }
    for (const [key, bytes] of [...this.files]) {
      const next = moved(key);
      if (next === undefined) continue;
      this.files.delete(key);
      this.files.set(next, bytes);
      this.times.set(next, this.times.get(key) ?? 0);
    }
  }

  async rmdir(path: string): Promise<void> {
    const key = normalizeGitPath(path);
    if (!this.dirs.has(key)) throw fsError("ENOENT", path);
    if ((await this.readdir(key)).length > 0) throw fsError("ENOTEMPTY", path);
    this.dirs.delete(key);
  }
}
