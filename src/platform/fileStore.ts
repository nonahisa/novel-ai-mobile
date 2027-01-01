/**
 * ファイルの置き場（設計書 2.3「本文の読み書き」の下の層）。
 *
 * 本体の `core/textFile.ts` は `vscode.workspace.fs` で読み書きする。モバイル版では
 * その下の読み書きだけを差し替え、**上の決まり（ハッシュの照合・文字コードと改行の保持・
 * 退避）は本体と同じ部品で守る**（`textFile.ts`）。
 *
 * 置き場を口（interface）にしてあるのは、テストで端末を使わずに同じ手順を通すためである。
 * 端末では `capacitorFileStore.ts`、テストでは `memoryFileStore.ts` を渡す。
 *
 * パスは置き場の根からの相対パスで、区切りは `/`（作品フォルダーの形は本体と同じ。共通設計書 3.1）。
 */
export interface FileStore {
  /** 読む。無ければ `FileNotFoundError` を投げる */
  readFile(path: string): Promise<Uint8Array>;
  /**
   * 書く。
   *
   * - `create` は「無いときだけ作る」——在れば `FileExistsError` を投げる。
   *   本体の `atomicWriteFile(..., { mode: "create" })` と同じ約束で、黙って上書きしない
   * - `overwrite` は「在るものを1手で書き換える」——無ければ `FileNotFoundError` を投げる（消えたものを
   *   作り直さない）。自動保存の2回目からの保存（退避を作らない。設計書 5.4）だけが使う。
   *   「消してから作る」2手と違い、原稿の無い時間を作らない
   */
  writeFile(path: string, bytes: Uint8Array, options: WriteOptions): Promise<void>;
  /** 消す。無ければ `FileNotFoundError` を投げる。`expectedHash` は `writeFile` と同じ */
  deleteFile(path: string, options?: { expectedHash?: string }): Promise<void>;
  /** フォルダーを作る（途中のフォルダーも。在ってもよい） */
  createDirectory(path: string): Promise<void>;
  /** フォルダーの中のファイルの名前。フォルダーが無ければ `FileNotFoundError` */
  listFiles(path: string): Promise<string[]>;
  /**
   * フォルダーの中の名前と種類（ファイル・フォルダー）。フォルダーが無ければ `FileNotFoundError`。
   * 作品の一覧と、本文フォルダーの中を歩くのに使う（本体の走査と同じ歩き方。`workScan.ts`）
   */
  listEntries(path: string): Promise<StoreEntry[]>;
}

/**
 * フォルダーの中の1つ（名前と種類と、分かればファイルの時刻〈ミリ秒〉）。時刻は並べるついでに返るもの
 * （端末の readdir）だけを使い、1つずつ聞きには行かない（［作品］の更新の順。引継ぎ書 254章）
 */
export type StoreEntry = readonly [name: string, kind: "file" | "directory", mtimeMs?: number];

export type WriteMode = "create" | "overwrite";

export interface WriteOptions {
  mode: WriteMode;
  /**
   * **読んだときの中身のハッシュ**（`hashBytes`）。`overwrite` のとき、置き換える直前の中身と違えば `FileChangedError` を投げ、
   * 元のファイルには触れない。読んでから書くまでに、別の道（自動保存・受信・台帳）が書いた分を潰さないため（引継ぎ書 367章）
   */
  expectedHash?: string;
}

export class FileChangedError extends Error {
  constructor(readonly path: string) {
    super(`読み込んだあとで中身が変わっています: ${path}`);
    this.name = "FileChangedError";
  }
}

export class FileNotFoundError extends Error {
  constructor(readonly path: string) {
    super(`ファイルがありません: ${path}`);
    this.name = "FileNotFoundError";
  }
}

export class FileExistsError extends Error {
  constructor(readonly path: string) {
    super(`同じ名前のファイルがすでにあります: ${path}`);
    this.name = "FileExistsError";
  }
}

/** 区切りを `/` にそろえ、`./`・重ねた `/`・末尾の `/` を落とす */
export function normalizeStorePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part !== "" && part !== ".")
    .join("/");
}

export function dirname(path: string): string {
  const parts = normalizeStorePath(path).split("/");
  parts.pop();
  return parts.join("/");
}

export function joinStorePath(...parts: string[]): string {
  return normalizeStorePath(parts.join("/"));
}
