import { hashBytes } from "novel-ai-assistant/src/core/hash";
import {
  FileChangedError,
  FileExistsError,
  FileNotFoundError,
  dirname,
  normalizeStorePath,
  type FileStore,
  type StoreEntry,
  type WriteOptions,
} from "./fileStore";

/**
 * 端末を使わない置き場（テスト用）。
 *
 * **端末の置き場と同じ約束を守る**（無いファイルは `FileNotFoundError`、`create` で
 * 在れば `FileExistsError`）。約束が違うと、テストが通っても端末で動かない。
 */
export class MemoryFileStore implements FileStore {
  private readonly files = new Map<string, Uint8Array>();
  private readonly directories = new Set<string>([""]);
  /** ファイルの時刻（試験で決めたものだけ。決めていないファイルは時刻なし） */
  private readonly modified = new Map<string, number>();

  /** 試験で、ファイルの時刻を決める（［作品］の更新の順。引継ぎ書 254章） */
  setModifiedAt(path: string, mtimeMs: number): void {
    this.modified.set(normalizeStorePath(path), mtimeMs);
  }

  /** テストで、外の道具（パソコンの同期など）が書き換えたことにする */
  putExternally(path: string, bytes: Uint8Array): void {
    const key = normalizeStorePath(path);
    this.ensureParents(key);
    this.files.set(key, bytes.slice());
  }

  /** テストで中身を見る（無ければ `undefined`） */
  peek(path: string): Uint8Array | undefined {
    return this.files.get(normalizeStorePath(path))?.slice();
  }

  async readFile(path: string): Promise<Uint8Array> {
    const bytes = this.files.get(normalizeStorePath(path));
    if (!bytes) throw new FileNotFoundError(path);
    return bytes.slice();
  }

  async writeFile(path: string, bytes: Uint8Array, options: WriteOptions): Promise<void> {
    const key = normalizeStorePath(path);
    if (options.mode === "overwrite") {
      const before = this.files.get(key);
      if (!before) throw new FileNotFoundError(path);
      if (options.expectedHash !== undefined && hashBytes(before) !== options.expectedHash) throw new FileChangedError(path);
      this.files.set(key, bytes.slice());
      return;
    }
    if (this.files.has(key)) throw new FileExistsError(path);
    if (!this.directories.has(dirname(key))) throw new FileNotFoundError(dirname(key));
    this.files.set(key, bytes.slice());
  }

  async deleteFile(path: string, options: { expectedHash?: string } = {}): Promise<void> {
    const key = normalizeStorePath(path);
    const before = this.files.get(key);
    if (!before) throw new FileNotFoundError(path);
    if (options.expectedHash !== undefined && hashBytes(before) !== options.expectedHash) throw new FileChangedError(path);
    this.files.delete(key);
  }

  async createDirectory(path: string): Promise<void> {
    this.ensureParents(`${normalizeStorePath(path)}/_`);
  }

  async listFiles(path: string): Promise<string[]> {
    const key = normalizeStorePath(path);
    if (!this.directories.has(key)) throw new FileNotFoundError(path);
    const prefix = key === "" ? "" : `${key}/`;
    return [...this.files.keys()]
      .filter((file) => file.startsWith(prefix) && !file.slice(prefix.length).includes("/"))
      .map((file) => file.slice(prefix.length));
  }

  async listEntries(path: string): Promise<StoreEntry[]> {
    const key = normalizeStorePath(path);
    const files = (await this.listFiles(path)).map((name): StoreEntry => {
      const at = this.modified.get(key === "" ? name : `${key}/${name}`);
      return at === undefined ? [name, "file"] : [name, "file", at];
    });
    const prefix = key === "" ? "" : `${key}/`;
    const folders = [...this.directories]
      .filter((dir) => dir !== key && dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/"))
      .map((dir) => [dir.slice(prefix.length), "directory"] as const);
    return [...folders, ...files];
  }

  private ensureParents(filePath: string): void {
    const parts = filePath.split("/");
    parts.pop();
    for (let i = 0; i <= parts.length; i += 1) {
      this.directories.add(parts.slice(0, i).join("/"));
    }
  }
}
