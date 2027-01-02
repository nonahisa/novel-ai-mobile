import { inflateSync } from "fflate";
import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { decodeBytes } from "../shared";
import { readWorkMemoMarkers } from "./memoMarkers";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { isEpisodeFileName } from "./paths";
import { storyChars } from "./storySaves";
import type { LostStory } from "./storyRoll";
import { crc32 } from "./workZip";
import { isRecoveryPath } from "./workPush";

/**
 * **［書き出す（ZIP）］で作った ZIP を読む**（D0403・D0404。記録 446章。書く側は `workZip.ts`）。
 *
 * - 末尾の目録だけを先に読み、要る物だけを切り出す（絵の入った大きい ZIP を、丸ごと抱えない）
 * - 中身は CRC を照らしてから渡す。1字でも合わなければ投げる
 * - **このアプリの書き出しと認めるのは、外のフォルダーが1つだけで、その直下の `.aiwriter/` にファイルが在る物**（投稿サイトのバックアップには無い）。
 *   外を指す名前が1つでもあれば、何も読まない
 * - 圧縮は、パソコンで固め直した物と、投稿サイトの物だけ（自分の物は無圧縮）
 */
export interface ZipSource {
  name: string;
  size: number;
  read(from: number, to: number): Promise<Uint8Array>;
}
export const fileSource = (file: File): ZipSource => ({
  name: file.name,
  size: file.size,
  read: async (from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer()),
});

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  packed: number;
  size: number;
  at: number;
  encrypted: boolean;
  /** ZIP に書いてある日時 */
  when?: number;
}
/** 画面に出す訳（使う人の言葉） */
export class WorkZipProblem extends Error {}
/** ZIP としては読めたが、このアプリの書き出しではない */
export class NotOurZip extends WorkZipProblem {}

const BROKEN = "この ZIP は読み込めません。途中までしか保存されていないか、破損しています。";
const NOT_OURS = "このアプリの［書き出す（ZIP）］で作った ZIP ではありません。";
/** 1つの話の大きさの上限（壊れた目録・膨らむ圧縮で、メモリーを使い切らない） */
const STORY_LIMIT = 20 * 1024 * 1024;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export async function exactly(source: ZipSource, from: number, length: number): Promise<Uint8Array> {
  if (from < 0 || length < 0 || from + length > source.size) throw new WorkZipProblem(BROKEN);
  const bytes = await source.read(from, from + length);
  if (bytes.length !== length) throw new WorkZipProblem(BROKEN);
  return bytes;
}

/** 目録を読む。フォルダーだけの行は返さない */
export async function readZipEntries(source: ZipSource): Promise<ZipEntry[]> {
  // 終わりの印は末尾の22バイトか、注釈（65,535バイトまで）の前
  const tailSize = Math.min(source.size, 22 + 0xffff);
  const tail = await exactly(source, source.size - tailSize, tailSize);
  const end = view(tail);
  let at = tail.length - 22;
  while (at >= 0 && !(end.getUint32(at, true) === 0x06054b50 && at + 22 + end.getUint16(at + 20, true) === tail.length)) at--;
  if (at < 0) throw new WorkZipProblem(BROKEN);
  const count = end.getUint16(at + 10, true);
  const size = end.getUint32(at + 12, true);
  const start = end.getUint32(at + 16, true);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) throw new WorkZipProblem("この ZIP は大きすぎて、読み込めません。");
  const list = await exactly(source, start, size);
  const fields = view(list);
  const entries: ZipEntry[] = [];
  for (let n = 0, p = 0; n < count; n++) {
    if (p + 46 > list.length || fields.getUint32(p, true) !== 0x02014b50) throw new WorkZipProblem(BROKEN);
    const [nameSize, extraSize, noteSize] = [fields.getUint16(p + 28, true), fields.getUint16(p + 30, true), fields.getUint16(p + 32, true)];
    if (p + 46 + nameSize > list.length) throw new WorkZipProblem(BROKEN);
    const name = new TextDecoder().decode(list.subarray(p + 46, p + 46 + nameSize)).replace(/\\/g, "/").normalize("NFC");
    const [time, date] = [fields.getUint16(p + 12, true), fields.getUint16(p + 14, true)];
    const when = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime();
    if (!name.endsWith("/")) {
      entries.push({ name, encrypted: (fields.getUint16(p + 8, true) & 1) === 1, method: fields.getUint16(p + 10, true), crc: fields.getUint32(p + 16, true), packed: fields.getUint32(p + 20, true), size: fields.getUint32(p + 24, true), at: fields.getUint32(p + 42, true), ...(date === 0 ? {} : { when }) });
    }
    p += 46 + nameSize + extraSize + noteSize;
  }
  // 4GB を超える物のための形は読まない（統合の部品が使う fflate 0.8.3 は、この形の欠けた物で止まらなくなりうる）
  if (entries.some(({ packed, size, at }) => [packed, size, at].includes(0xffffffff))) throw new WorkZipProblem("この ZIP は大きすぎて、読み込めません。");
  return entries;
}

/** 1つを取り出す。大きさと CRC が合わなければ投げる */
export async function readZipEntry(source: ZipSource, entry: ZipEntry, limit = STORY_LIMIT): Promise<Uint8Array> {
  if (entry.encrypted) throw new WorkZipProblem("パスワードの付いた ZIP は読み込めません。");
  if (entry.size > limit || entry.packed > limit) throw new WorkZipProblem("中のファイルが大きすぎて、読み込めません。");
  const head = await exactly(source, entry.at, 30);
  if (view(head).getUint32(0, true) !== 0x04034b50) throw new WorkZipProblem(BROKEN);
  const packed = await exactly(source, entry.at + 30 + view(head).getUint16(26, true) + view(head).getUint16(28, true), entry.packed);
  const bytes = entry.method === 0 ? packed : await inflate(packed, entry);
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new WorkZipProblem(BROKEN);
  return bytes;
}

async function inflate(packed: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.method !== 8) throw new WorkZipProblem("この ZIP の圧縮の形式には対応していません。");
  let stream: ReadableStream<Uint8Array>;
  try {
    stream = new Blob([packed as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  } catch {
    // 古い端末には、開く口が無い
    try {
      return inflateSync(packed, { out: new Uint8Array(entry.size) });
    } catch {
      throw new WorkZipProblem(BROKEN);
    }
  }
  const out = new Uint8Array(entry.size);
  let used = 0;
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // 目録の大きさより膨らむ物は、そこで止める
      if (used + value.length > out.length) throw new WorkZipProblem(BROKEN);
      out.set(value, used);
      used += value.length;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error instanceof WorkZipProblem ? error : new WorkZipProblem(BROKEN);
  }
  return out.subarray(0, used);
}

export interface WorkZip {
  source: ZipSource;
  /** 書き出した日時（ZIP に書いてある日時） */
  when?: number;
  /** 作品の題（設定ファイルに無ければ、外のフォルダーの名前） */
  title: string;
  createdAt?: string;
  /** 鍵は作品のフォルダーからの道（NFC） */
  entries: Map<string, ZipEntry>;
}

/** Mac が固め直したときに足す物は、作品の中身ではない */
export const isMacExtra = (name: string): boolean => name.startsWith("__MACOSX/") || name.endsWith("/.DS_Store") || name === ".DS_Store";

/** 書き出した ZIP として開く。違えば、訳を持った {@link WorkZipProblem} を投げる */
export async function openWorkZip(source: ZipSource): Promise<WorkZip> {
  const list = await readZipEntries(source);
  const real = list.filter(({ name }) => !isMacExtra(name));
  if (real.some(({ name }) => /^(\/|[A-Za-z]:)/.test(name) || name.includes("\0") || name.split("/").some((part) => part === ".." || part === "." || part === ""))) throw new WorkZipProblem("作品のフォルダーの外を指すファイルが入っているため、読み込みません。");
  const folders = new Set(real.map(({ name }) => (name.includes("/") ? name.slice(0, name.indexOf("/")) : "")));
  const folder = [...folders][0];
  if (folders.size !== 1 || !folder || !real.some(({ name }) => name.startsWith(`${folder}/.aiwriter/`))) throw new NotOurZip(NOT_OURS);
  const entries = new Map<string, ZipEntry>();
  for (const entry of real) {
    const path = entry.name.slice(folder.length + 1);
    if (entries.has(path)) throw new WorkZipProblem(BROKEN);
    entries.set(path, entry);
  }
  const config = entries.get(".aiwriter/config.json");
  const setting: { workTitle?: unknown; createdAt?: unknown } = {};
  if (config) {
    const bytes = await readZipEntry(source, config);
    try {
      Object.assign(setting, JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      // 設定が壊れていても、話は戻せる
    }
  }
  const when = real.reduce<number | undefined>((newest, one) => (one.when !== undefined && (newest === undefined || one.when > newest) ? one.when : newest), undefined);
  return {
    source,
    entries,
    title: typeof setting.workTitle === "string" && setting.workTitle.trim() ? setting.workTitle.trim() : folder,
    ...(typeof setting.createdAt === "string" ? { createdAt: setting.createdAt } : {}),
    ...(when === undefined ? {} : { when }),
  };
}

/** 別の作品の ZIP か（題も、作った日時も違う）。どちらかが同じなら、題を変えた・作り直しただけかもしれないので、そうは言わない */
export function isOtherWork(zip: Pick<WorkZip, "title" | "createdAt">, work: { title: string; createdAt?: string }): boolean {
  return zip.title !== work.title && (zip.createdAt === undefined || zip.createdAt !== work.createdAt);
}

export interface ZipStory {
  story: LostStory;
  entry: ZipEntry;
  chars: number;
}
export interface ZipPlan {
  /** ZIP に在る、見つからない話 */
  found: ZipStory[];
  /** ZIP にも無い、見つからない話 */
  absent: LostStory[];
  /** 端末に在る話（変えない） */
  present: { path: string; same: boolean }[];
  /** ZIP の中の話の数 */
  stories: number;
}

const isStoryIn = (path: string, folders: ReadonlySet<string>): boolean => isEpisodeFileName(path) && !isRecoveryPath(path) && !path.split("/").some((part) => part.startsWith(".")) && folders.has(path.slice(0, path.indexOf("/") + 1));

/** 見つからない話を ZIP の中で探し、端末に在る話と比べる。何も書かない */
export async function planFromZip(store: FileStore, root: string, zip: WorkZip, lost: readonly LostStory[]): Promise<ZipPlan> {
  const memoMarkers = await readWorkMemoMarkers(store, root);
  const found: ZipStory[] = [];
  const absent: LostStory[] = [];
  const used = new Set<string>();
  for (const story of lost) {
    const path = [story.path, ...(story.was ?? []).slice().reverse()].map((one) => one.normalize("NFC")).find((one) => zip.entries.has(one));
    if (path === undefined) {
      absent.push(story);
      continue;
    }
    used.add(path);
    const entry = zip.entries.get(path)!;
    found.push({ story, entry, chars: storyChars(decodeBytes(await readZipEntry(zip.source, entry)).text, story.path, memoMarkers) });
  }
  // 本文のフォルダーは、見つからない話の置き場で見分ける（設定資料の .md を話に数えない）
  const folders = new Set(lost.map(({ path }) => path.slice(0, path.indexOf("/") + 1)));
  const present: ZipPlan["present"] = [];
  let stories = used.size;
  for (const [path, entry] of zip.entries) {
    if (used.has(path) || !isStoryIn(path, folders)) continue;
    stories++;
    try {
      const mine = await store.readFile(joinStorePath(root, path));
      present.push({ path, same: mine.length === entry.size && crc32(mine) === entry.crc && hashBytes(mine) === hashBytes(await readZipEntry(zip.source, entry)) });
    } catch (error) {
      if (!(error instanceof FileNotFoundError)) present.push({ path, same: false });
    }
  }
  present.sort((a, b) => a.path.localeCompare(b.path, "ja", { numeric: true }));
  return { found, absent, present, stories };
}
