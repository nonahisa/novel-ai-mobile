import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { Directory, Filesystem } from "@capacitor/filesystem";
import {
  FileChangedError,
  FileExistsError,
  FileNotFoundError,
  normalizeStorePath,
  type FileStore,
  type StoreEntry,
  type WriteOptions,
} from "./fileStore";
import { AtomicFile } from "./atomicFile";
import { createViaTemp, replaceViaTemp, type ReplaceOps } from "./atomicReplace";
import { Capacitor } from "@capacitor/core";

/**
 * 端末の置き場：アプリ専用の領域（`Directory.Data`）の下（設計書 2.3。docs/開発の手引き.md「先に潰すべき問題」b）。
 *
 * **バイト列のまま読み書きする。** `encoding` を渡すと Capacitor が UTF-8 として読み書きし、
 * Shift_JIS の原稿や改行の形が変わる。文字コードの判定と保持は本体の部品（`textDecode`・
 * `textEncodePreserving`）がするので、ここでは base64 で生のバイトを運ぶだけにする。
 *
 * 【確かめる】端末での読み書きは、まだ実機でもエミュレーターでも通していない（テストは
 * `memoryFileStore.ts` で同じ手順を通しただけ）。
 */
/**
 * 端末の置き場に書いた所を知らせる（置き場の根からの道）。［作品］タブの一覧を覚えておき、書いた作品だけを
 * 読み直すため（`workListCache.ts`。引継ぎ書 250章）。書けなかったときも知らせる（途中まで書いたかもしれない）
 */
const changeListeners = new Set<(path: string) => void>();
export function onStoreChange(listener: (path: string) => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}
/** 消し終えた・書き終えた物を知らせる先（`deletedPaths.ts` の控え。置き場の根からの道） */
type DeletionRecorder = { deleted(path: string): Promise<void>; written(path: string): Promise<void> };
let deletionRecorder: DeletionRecorder | undefined;
export function setDeletionRecorder(record: DeletionRecorder | undefined): void {
  deletionRecorder = record;
}
function notifyChange(path: string): void {
  for (const listener of changeListeners) {
    try {
      listener(normalizeStorePath(path));
    } catch {
      // 知らせを受ける側の失敗で、書くことは止めない
    }
  }
}

/** 道ごとの、いちばんあとの書き込みを待つ口（済んだら外す）。置き場の口はいくつも作られるので、口ごとには持たない */
const turns = new Map<string, Promise<void>>();
/** 書き込みが返らないとき、次をいつまでも待たせない（保存が止まるほうが困る。待つのをやめても、中身の照らしは今までどおりで、止まっていた古いほうは端末の口が動く直前に断る） */
export const TURN_WAIT_MS = 10_000;

/**
 * 同じファイルを書く・消すのを1つずつにする。中身の照らし（`expectedHash`）から名前を替えるまでの隙に2つ重なると、どちらも「読んだときのまま」
 * と見て、先に書いた字が知らせなく消える（自動保存と、受信・［採る］など。引継ぎ書 393章）。
 *
 * 待つ長さは、並んだ時からではなく**前の1つが書き始めてから**数える。並んだ時から数えると、1つめが返らないとき、2つめと3つめが
 * ほぼ同時に待つのをやめて重なる
 */
async function inTurn(path: string, work: () => Promise<void>): Promise<void> {
  const key = path.normalize("NFC");
  const before = turns.get(key);
  let letNext!: () => void;
  const mine = new Promise<void>((resolve) => (letNext = resolve));
  turns.set(key, mine);
  await before;
  const timer = setTimeout(letNext, TURN_WAIT_MS);
  try {
    await work();
  } finally {
    clearTimeout(timer);
    letNext();
    if (turns.get(key) === mine) turns.delete(key);
  }
}

export class CapacitorFileStore implements FileStore {
  /**
   * iOS は一覧で名前を NFD（濁点を分けた形）で返す。版の木・台帳・控えと同じ NFC にそろえる（開くときは形を問わない。
   * 2026-12-05 iPad。引継ぎ書 263章。git の置き場は `gitFs.ts` の `decomposesNames`）
   */
  private readonly listed: (name: string) => string =
    Capacitor.getPlatform() === "ios" ? (name) => name.normalize("NFC") : (name) => name;

  /** 置き場はアプリ専用の領域だけ（1手で置き換える自前の口が、そこからの道しか受けない） */
  private readonly directory = Directory.Data;

  constructor(private readonly root = "works") {}

  async readFile(path: string): Promise<Uint8Array> {
    let data: string | Blob;
    try {
      ({ data } = await Filesystem.readFile({ path: this.full(path), directory: this.directory }));
    } catch (error) {
      if (await this.missing(path).catch(() => false)) throw new FileNotFoundError(path);
      throw error;
    }
    // ブラウザ（段階1・2）では Blob、端末では base64 の文字列で返る
    if (typeof data !== "string") return new Uint8Array(await data.arrayBuffer());
    return base64ToBytes(data);
  }

  async writeFile(path: string, bytes: Uint8Array, options: WriteOptions): Promise<void> {
    try {
      await inTurn(this.full(path), () => this.write(path, bytes, options));
    } finally {
      notifyChange(path);
    }
    // 無かった所へ作った：前に消した控えは、もう当たらない（`overwrite` は在る物だけなので、控えは無い）
    if (options.mode === "create") await deletionRecorder?.written(normalizeStorePath(path)).catch(() => undefined);
  }

  /** いまの中身が、読んだときのままか。違えば投げる */
  private async unchanged(path: string, expectedHash: string): Promise<void> {
    if (hashBytes(await this.readFile(path)) !== expectedHash) throw new FileChangedError(path);
  }

  private async write(path: string, bytes: Uint8Array, options: WriteOptions): Promise<void> {
    // Capacitor の書き込みには「無いときだけ」が無い。直前に確かめる（本体の `create` と同じ約束にそろえる）。
    // 確かめてから書くまでの間に別の道から書かれる隙は残る——モバイル版ではこの領域へ書くのはアプリだけ
    const missing = await this.missing(path);
    if (options.mode === "create" && !missing) throw new FileExistsError(path);
    // `overwrite` は在るものだけを書き換える（消えたものを作り直さない）。Capacitor の writeFile は元を空にしてから
    // 書くので、途中で止められると原稿が半分になる。一時ファイルに書いてから名前の変更で置く（`atomicReplace.ts`）
    if (options.mode === "overwrite" && missing) throw new FileNotFoundError(path);
    if (options.mode === "overwrite") {
      const { expectedHash } = options;
      return replaceViaTemp(this.replaceOps(), path, bytes, expectedHash === undefined ? undefined : () => this.unchanged(path, expectedHash), expectedHash);
    }
    // 新しく作るファイルも、書き終えてから置く（途中で止められても、半分の話を残さない）
    return createViaTemp(
      {
        ...this.replaceOps(),
        // 一時ファイルのフォルダーを1段だけ作る。無い親までは作らない（親が無ければ、次の書き込みが今までどおり失敗する）。在っても失敗が返るので、結果は見ない
        mkdir: async (folder) => {
          await Filesystem.mkdir({ path: this.full(folder), directory: this.directory, recursive: false }).catch(() => undefined);
        },
      },
      path,
      bytes
    );
  }

  private replaceOps(): ReplaceOps {
    const where = (path: string) => ({ path: this.full(path), directory: this.directory });
    return {
      write: async (path, bytes) => {
        await Filesystem.writeFile({ ...where(path), data: bytesToBase64(bytes), recursive: false });
      },
      read: (path) => this.readFile(path),
      place: async (from, to, target, expected) => {
        const paths = { from: this.full(from), to: this.full(to) };
        // 端末の部品の rename は、置き先を消してから名前を変える2手（`atomicReplace.ts`）。自前の口で1手で置き換える
        if (Capacitor.isNativePlatform()) return AtomicFile.replace({ ...paths, target, ...(expected === undefined ? {} : { expected }) }).catch((error: unknown) => refused(error, to));
        await Filesystem.rename({ ...paths, directory: this.directory, toDirectory: this.directory });
      },
      remove: async (path) => {
        await Filesystem.deleteFile(where(path));
      },
      mkdir: (path) => this.createDirectory(path),
    };
  }

  async deleteFile(path: string, options: { expectedHash?: string } = {}): Promise<void> {
    await inTurn(this.full(path), async () => {
      if (await this.missing(path)) throw new FileNotFoundError(path);
      if (options.expectedHash !== undefined) await this.unchanged(path, options.expectedHash);
      try {
        // 照らしてから消えるまでに書かれた字を消さないよう、照らしと消去を端末の口の中で続けて行う（引継ぎ書 404章）
        const expected = options.expectedHash;
        if (expected !== undefined && Capacitor.isNativePlatform()) {
          await AtomicFile.remove({ path: this.full(path), expected }).catch((error: unknown) => refused(error, path));
        } else await Filesystem.deleteFile({ path: this.full(path), directory: this.directory });
      } finally {
        notifyChange(path);
      }
    });
    await deletionRecorder?.deleted(normalizeStorePath(path)).catch(() => undefined);
  }

  async createDirectory(path: string): Promise<void> {
    notifyChange(path);
    try {
      await Filesystem.mkdir({ path: this.full(path), directory: this.directory, recursive: true });
    } catch (error) {
      // 在るときも失敗が返る。在るなら目的は果たしている
      const stat = await Filesystem.stat({ path: this.full(path), directory: this.directory }).catch(
        () => undefined
      );
      if (stat?.type !== "directory") throw error;
    }
  }

  async listFiles(path: string): Promise<string[]> {
    try {
      const { files } = await Filesystem.readdir({ path: this.full(path), directory: this.directory });
      return files.filter((file) => file.type === "file").map((file) => this.listed(file.name));
    } catch (error) {
      if (await this.missing(path).catch(() => false)) throw new FileNotFoundError(path);
      throw error;
    }
  }

  async listEntries(path: string): Promise<StoreEntry[]> {
    try {
      const { files } = await Filesystem.readdir({ path: this.full(path), directory: this.directory });
      return files.map((file): StoreEntry =>
        file.type === "directory"
          ? [this.listed(file.name), "directory"]
          : Number.isFinite(file.mtime)
            ? [this.listed(file.name), "file", Number(file.mtime)]
            : [this.listed(file.name), "file"]
      );
    } catch (error) {
      if (await this.missing(path).catch(() => false)) throw new FileNotFoundError(path);
      throw error;
    }
  }

  private full(path: string): string {
    return normalizeStorePath(`${this.root}/${path}`);
  }

  /**
   * 無いか。**調べに失敗しただけのものを「無い」と答えない**（在るのに読めない記録を、呼ぶ側が空から作り直して上書きしていた。
   * 2026-12-23）。決められなければ、調べの失敗をそのまま投げる。
   *
   * - 部品の「無い」の印（Android・iOS は `OS-PLUG-FILE-0008`、ブラウザーは「does not exist」）なら、無い
   * - ほかの失敗なら、親のフォルダーの一覧に名前が在るかで決める（印の付け方が端末や部品の版で違っても、新しいファイルを
   *   作れなくならないように。2段目を通るのは、印の無い失敗のときだけ）
   */
  private async missing(path: string): Promise<boolean> {
    try {
      await Filesystem.stat({ path: this.full(path), directory: this.directory });
      return false;
    } catch (error) {
      if (saysMissing(error)) return true;
      const full = this.full(path);
      const slash = full.lastIndexOf("/");
      const name = full.slice(slash + 1).normalize("NFC");
      try {
        const { files } = await Filesystem.readdir({ path: slash < 0 ? "" : full.slice(0, slash), directory: this.directory });
        // 一覧が空のときは決めない（Android の部品は、開けなかったフォルダーも空の一覧で返す）
        if (files.length > 0 && !files.some((file) => file.name.normalize("NFC") === name)) return true;
      } catch (parent) {
        // iOS の一覧は、途中で中の1つが消えると、在るフォルダーでも「無い」と返す。親そのものを調べて確かめる
        const at = normalizeStorePath(path).lastIndexOf("/");
        if (saysMissing(parent) && at > 0 && (await this.missing(normalizeStorePath(path).slice(0, at)).catch(() => false))) return true;
      }
      throw error;
    }
  }
}

/** 自前の口（`AtomicFile`）が断った訳を、置き場の失敗に直して投げる */
function refused(error: unknown, path: string): never {
  const { code } = (error ?? {}) as { code?: unknown };
  if (code === "CHANGED") throw new FileChangedError(path);
  if (code === "MISSING") throw new FileNotFoundError(path);
  throw error;
}

/** 端末の部品の失敗が「無い」の印を持つか（git の置き場の口 `gitFs.ts` も同じ決め方を使う） */
export function saysMissing(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === "OS-PLUG-FILE-0008" || (typeof message === "string" && /does not exist/i.test(message));
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
