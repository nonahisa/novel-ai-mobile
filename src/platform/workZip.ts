import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { IGNORED_PATHS } from "./newWork";
import { isRecoveryPath } from "./workPush";
import { isLearningPath } from "./learningShare";

/**
 * **作品をまるごと ZIP にする**（この端末だけの作品の［書き出す（ZIP）］。引継ぎ書 376章）。
 *
 * - 入れるのは、作品のフォルダーの中の全部。同期の記録（`.git`）・退避・作り直せる作業用の物（`IGNORED_PATHS`）・書きかけの一時ファイルは入れない
 * - **1つでも読めなければ投げる**（欠けた写しを、写しがあると思わせない）
 * - 圧縮はしない（字と小さい絵だけなので、部品を足さない）。1ファイルずつ渡すので、作品の全部を一度に抱えない
 */

const TEMPORARY = /(^|\/)\.tmp-[^/]*$/;

export interface WorkFiles {
  /** 作品のフォルダーからの道（名前の順） */
  files: string[];
  /** 空だったフォルダー。端末は、開けなかったフォルダーも空と答えることがあるので、作者に見せる */
  empty: string[];
}

/** 話の一覧に在るのに、ZIP に入れるファイルに無い話（`stories` は置き場の根からの道） */
export function missingStories(root: string, stories: readonly string[], files: readonly string[]): string[] {
  const have = new Set(files.map((path) => `${root}/${path}`.normalize("NFC")));
  return stories.filter((path) => !have.has(path.normalize("NFC")));
}

/** 新規作成が空のまま作るフォルダー */
const MADE_EMPTY = /(^|\/)icons$/;

/** ZIP に入れない物（同期の記録・退避・学習した文字変換の写し・書きかけの一時ファイル・作り直せる作業用の物）。取り込むときも、同じ物を除く。`path` は作品のフォルダーからの道 */
export function isLeftOut(path: string): boolean {
  // 学習した文字変換の写しは、人に渡ることのある ZIP に入れない（元はエンジンの記録にある）
  if (path === ".git" || path.startsWith(".git/") || isRecoveryPath(path) || isLearningPath(`${path}/`) || TEMPORARY.test(path)) return true;
  return IGNORED_PATHS.some((known) => (known.endsWith("/") ? `${path}/`.startsWith(known) : path === known));
}

/** ZIP に入れるファイル。空と返ったフォルダーは、少しおいて読み直す */
export async function listWorkFiles(store: FileStore, root: string, waitMs = 200): Promise<WorkFiles> {
  const files: string[] = [];
  const empty: string[] = [];
  const list = async (relative: string) => {
    const dir = relative ? joinStorePath(root, relative) : root;
    const entries = await store.listEntries(dir);
    if (entries.length > 0 || MADE_EMPTY.test(relative)) return entries;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    const again = await store.listEntries(dir);
    if (again.length === 0) empty.push(relative);
    return again;
  };
  const walk = async (relative: string): Promise<void> => {
    for (const [name, kind] of await list(relative)) {
      const path = relative ? `${relative}/${name}` : name;
      if (isLeftOut(path)) continue;
      if (kind === "directory") await walk(path);
      else files.push(path);
    }
  };
  await walk("");
  if (files.length === 0) throw new Error("作品の中のファイルが1つも見つからないため、書き出していません");
  return { files: files.sort(), empty };
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

/** 少しずつ足して数える CRC-32 */
export function crc32Of(): { add(bytes: Uint8Array): void; value(): number } {
  let crc = 0xffffffff;
  return {
    add(bytes) {
      for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
    },
    value: () => (crc ^ 0xffffffff) >>> 0,
  };
}

export function crc32(bytes: Uint8Array): number {
  const crc = crc32Of();
  crc.add(bytes);
  return crc.value();
}

function fields(size: number, values: readonly (readonly [offset: number, bytes: 2 | 4, value: number])[]): Uint8Array {
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  for (const [offset, bytes, value] of values) bytes === 2 ? view.setUint16(offset, value, true) : view.setUint32(offset, value, true);
  return out;
}

/** 名前が UTF-8 である印（無いと、日本語の名前がパソコンで化ける） */
const UTF8_NAME = 0x0800;
const LIMIT = 0xffffffff;

/**
 * ZIP の中身を、頭から順に少しずつ渡す。`folder` は、開いたときのいちばん外のフォルダーの名前。`read` は作品のフォルダーからの道を読む
 * （端末では、大きいファイルを分けて読む口を渡す）
 */
export async function* zipWork(read: (path: string) => Promise<Uint8Array>, folder: string, files: readonly string[], now: Date): AsyncGenerator<Uint8Array> {
  if (files.length > 0xfffe) throw new Error("ファイルが多すぎて、書き出せません");
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const directory: Uint8Array[] = [];
  let at = 0;
  for (const path of files) {
    let data: Uint8Array;
    try {
      data = await read(path);
    } catch (error) {
      throw new Error(`読み込めないファイルがあるため、書き出していません（${path}）`, { cause: error });
    }
    const name = new TextEncoder().encode(`${folder}/${path}`.normalize("NFC"));
    const crc = crc32(data);
    const common = (shift: number) =>
      [
        [shift + 4, 2, 20], [shift + 6, 2, UTF8_NAME], [shift + 10, 2, time], [shift + 12, 2, date],
        [shift + 14, 4, crc], [shift + 18, 4, data.length], [shift + 22, 4, data.length], [shift + 26, 2, name.length],
      ] as const;
    directory.push(fields(46, [[0, 4, 0x02014b50], [4, 2, 20], ...common(2), [42, 4, at]]), name);
    yield fields(30, [[0, 4, 0x04034b50], ...common(0)]);
    yield name;
    yield data;
    at += 30 + name.length + data.length;
    if (at > LIMIT) throw new Error("作品が大きすぎて、書き出せません");
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  yield* directory;
  yield fields(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, at]]);
}

export function workZipName(title: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return `${zipFolderName(title)}_${stamp}.zip`;
}

export function zipFolderName(title: string): string {
  let name = "";
  // iOS は濁点を分けて数えるので、その形で測る（1つの名前は 255 バイトまで。日時と拡張子の分を残す）
  for (const char of [...title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").normalize("NFC")].slice(0, 40)) {
    if (new TextEncoder().encode((name + char).normalize("NFD")).length > 200) break;
    name += char;
  }
  return name.replace(/^\.+|[.\s]+$/g, "").trim() || "作品";
}

/** 保存していない書きかけの控えがある話の数（ZIP には、保存した分だけが入る） */
export async function countUnsaved(store: FileStore, drafts: readonly string[]): Promise<number> {
  let count = 0;
  for (const path of drafts) {
    await store.readFile(path).then(
      () => (count += 1),
      (error: unknown) => {
        if (!(error instanceof FileNotFoundError)) count += 1;
      }
    );
  }
  return count;
}
