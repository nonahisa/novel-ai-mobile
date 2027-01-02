import { localOutlineOf, planChapterImport, type LocalOutlineSource } from "novel-ai-assistant/src/core/chapterOutline";
import { CHAPTERS_SCHEMA_VERSION, chapterFileBody, type Chapter } from "novel-ai-assistant/src/models/chapter";
import { AIWRITER_DIR, CHAPTERS_FILE, decodeBytes } from "../shared";
import type { OwnBackup, SiteBackup } from "./backupImport";
import type { BackupSplit } from "./backupSplit";
import { noteFailure } from "./failureLog";
import { dirname, joinStorePath, type FileStore } from "./fileStore";
import { removeTree } from "./git";
import type { GitFsBackend } from "./gitFs";
import { localFolderName, makeWork } from "./localWork";
import { scaffoldNewWork } from "./newWork";
import { toStorePath } from "./paths";
import { RECOVERY_DIRECTORY_NAME } from "./textFile";
import { renameWork } from "./workRename";
import { findWorkRoots, readWorkLayout, scanWorkFolder, type ScannedWork } from "./workScan";
import { readZipEntry } from "./workZipRead";

/**
 * **［バックアップ取込］で読んだ物を、「この端末だけ」の新しい作品として置く**（D0404。記録 451章。読む側は `backupImport.ts`）。
 *
 * - **今ある作品には触れない。** 同じ題か同じ名前のフォルダーがあれば「○ 2」として別に足す
 * - 隠しフォルダーに全部を置き、作品として開けることを見てから、名前を替えて出す。途中で失敗したら何も残さない
 * - このアプリの書き出しは、ファイルを1バイトも変えない（名前を替えたときの題だけが違う）
 * - 全話が1つのファイルの物は、作者が選べば話ごとに分けて置く（D0417。`backupSplit.ts`）。分けたときは章立ても作る
 * - 投稿サイトの物は `本文/` に置く。作品情報のファイルも捨てない（話には数えない）。章立てを作れなくても、取り込みは止めない
 */
export interface BackupPlace {
  root: string;
  title: string;
  /** 同じ名前の作品があったので、番号を付けた */
  numbered: boolean;
}
export interface AddedBackup extends BackupPlace {
  /** 置いたあとに数えた話の数 */
  stories: number;
  /** 作った章の数（投稿サイトの物だけ） */
  chapters: number;
  /**
   * 章の見出しは在るが、章立てを作らなかった訳。`inside`：1つのファイルの途中から始まる章がある（章立てはファイルしか指せない）／
   * `unmatched`：どの話から始まるかを決められない・書けなかった
   */
  noChapters?: "inside" | "unmatched";
}

/** iPhone・iPad は、大文字と小文字・濁点の書き方を区別しない */
const same = (name: string) => name.normalize("NFC").toLowerCase();

/** 置く所と題を決める（画面に出す分。何も書かない） */
export async function planBackupPlace(backend: Pick<GitFsBackend, "readdir">, store: FileStore, title: string, base = ""): Promise<BackupPlace> {
  const folders = new Set((await backend.readdir(base || "/")).map(same));
  const titles = new Set<string>();
  for (const root of await findWorkRoots(store)) {
    // 設定を読めない作品は、一覧にフォルダーの名前で並ぶ
    titles.add(same(await readWorkLayout(store, root).then(
      (layout) => layout.title,
      () => root.slice(root.lastIndexOf("/") + 1)
    )));
  }
  const folder = localFolderName(title);
  for (let n = 1; ; n++) {
    const tail = n === 1 ? "" : ` ${n}`;
    if (folders.has(same(folder + tail)) || titles.has(same(title + tail))) continue;
    return { root: folder + tail, title: title + tail, numbered: n > 1 };
  }
}

export async function addBackup(input: {
  backend: GitFsBackend;
  store: FileStore;
  backup: OwnBackup | SiteBackup;
  /** 話ごとに分けて置く（`backup.split` が在る物だけ） */
  split?: boolean;
  base?: string;
  now?: Date;
  onProgress?: (done: number, all: number) => void;
}): Promise<AddedBackup> {
  const { backend, store, backup } = input;
  const base = input.base ?? "";
  const place = await planBackupPlace(backend, store, backup.title, base);
  const split = input.split && backup.kind === "site" ? (backup.split ?? undefined) : undefined;
  if (input.split && !split) throw new Error("話ごとに分けられないバックアップです");
  let result: AddedBackup | undefined;
  await makeWork({ backend, base, root: place.root }, async (making) => {
    if (backup.kind === "own") await putOwn(input, backup, making);
    const names = backup.kind === "site" ? await putSite(input, backup, making, place.title, split) : undefined;
    if ((await readWorkLayout(store, making)).title !== place.title) {
      const renamed = await renameWork(store, making, place.title, input.now);
      if (renamed.kind === "failed") throw new Error(renamed.message);
      // 題を替える前の控えは残さない。元は ZIP に在る
      const { settings } = await readWorkLayout(store, making);
      for (const folder of [joinStorePath(making, AIWRITER_DIR), settings]) await removeTree(backend, `${base}/${joinStorePath(folder, RECOVERY_DIRECTORY_NAME)}`).catch(() => undefined);
    }
    const work = await scanWorkFolder(store, making);
    if (work.unreadable) throw new Error(`置いた話を読み込めません（${work.unreadable}）`);
    // 数え方の小さな違い（深すぎるフォルダーなど）では止めない。1話も見えない作品は出さない
    if (backup.stories > 0 && work.stats.episodeCount === 0) throw new Error(`置いた話が見つかりません（${backup.stories}）`);
    // 分けた話は、1つでも一覧に並ばなければ出さない
    if (split && work.stats.episodeCount !== split.files.length) throw new Error(`分けた話の数が合いません（${split.files.length}・${work.stats.episodeCount}）`);
    result = { ...place, stories: work.stats.episodeCount, ...(backup.kind === "site" ? split ? await putSplitChapters(store, backup, split, making, names!) : await putChapters(store, backup, making, work) : { chapters: work.chapters.length }) };
  });
  return result!;
}

type Input = Pick<Parameters<typeof addBackup>[0], "store" | "now" | "onProgress">;

async function putOwn({ store, onProgress }: Input, backup: OwnBackup, making: string): Promise<void> {
  const made = new Set<string>();
  await store.createDirectory(making);
  let done = 0;
  for (const [path, entry] of backup.files) {
    await put(store, made, joinStorePath(making, path), await readZipEntry(backup.zip.source, entry, Infinity));
    onProgress?.(++done, backup.files.size);
  }
}

async function putSite({ store, now, onProgress }: Input, backup: SiteBackup, making: string, title: string, split?: BackupSplit): Promise<Map<string, string>> {
  await scaffoldNewWork(store, making, title, now, false);
  const made = new Set<string>();
  const used = new Set<string>();
  /** 元の名前 → 置いた名前（作品のフォルダーからの道） */
  const names = new Map<string, string>();
  const files = split ? [...backup.inspection.files.filter(({ name }) => name !== split.from), ...(split.info ? [split.info] : []), ...split.files] : backup.inspection.files;
  for (const [index, file] of files.entries()) {
    const path = joinStorePath("本文", freeName(file.name, used));
    names.set(file.name, path);
    await put(store, made, joinStorePath(making, path), file.bytes);
    onProgress?.(index + 1, files.length);
  }
  return names;
}

async function put(store: FileStore, made: Set<string>, path: string, bytes: Uint8Array): Promise<void> {
  const folder = dirname(path);
  if (!made.has(folder)) await store.createDirectory(folder);
  made.add(folder);
  await store.writeFile(path, bytes, { mode: "create" });
}

/** 端末の1つの名前は 255 バイトまで（iOS は濁点を分けて数える）。番号と作業用の印を足す分を空けておく */
const NAME_BYTES = 200;
const bytesOf = (text: string) => new TextEncoder().encode(text.normalize("NFD")).length;

/** 投稿サイトの話のファイルの名前。長すぎる分を詰め、端末では同じファイルになる名前には番号を付ける（どちらの話も残す） */
function freeName(name: string, used: Set<string>): string {
  const parts = name.normalize("NFC").split("/");
  const last = parts.pop()!;
  const dot = last.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [last.slice(0, dot), last.slice(dot)] : [last, ""];
  const folder = parts.map((part) => `${shorten(part)}/`).join("");
  for (let n = 1; ; n++) {
    const path = `${folder}${shorten(stem)}${n === 1 ? "" : ` ${n}`}${ext}`;
    if (used.has(same(path))) continue;
    used.add(same(path));
    return path;
  }
}

function shorten(name: string): string {
  if (bytesOf(name) <= NAME_BYTES) return name;
  let short = "";
  for (const char of name) {
    if (bytesOf(short + char) > NAME_BYTES) break;
    short += char;
  }
  return short.trimEnd();
}

async function writeChapters(store: FileStore, making: string, chapters: readonly Chapter[]): Promise<void> {
  const body = chapterFileBody({ schemaVersion: CHAPTERS_SCHEMA_VERSION, chapters: [...chapters] });
  await store.writeFile(joinStorePath(making, "設定", CHAPTERS_FILE), new TextEncoder().encode(JSON.stringify(body, null, 2)), { mode: "create" });
}

/** 話ごとに分けたときの章立て。書けなくても、取り込みは止めない */
async function putSplitChapters(store: FileStore, backup: SiteBackup, split: BackupSplit, making: string, names: ReadonlyMap<string, string>): Promise<Pick<AddedBackup, "chapters" | "noChapters">> {
  try {
    const chapters = split.chaptersFor((name) => names.get(name)!);
    if (chapters.length > 0) await writeChapters(store, making, chapters);
    return { chapters: chapters.length };
  } catch (error) {
    noteFailure("バックアップの章立て", error, { 作品: backup.title });
    return { chapters: 0, noChapters: "unmatched" };
  }
}

/** 章立て（決め方は統合の `chapterOutline.ts`。推測で割り当てない） */
async function putChapters(store: FileStore, backup: SiteBackup, making: string, work: ScannedWork): Promise<Pick<AddedBackup, "chapters" | "noChapters">> {
  if (backup.chapters === 0) return { chapters: 0 };
  try {
    const sources: LocalOutlineSource[] = [];
    for (const episode of work.episodes) {
      const path = toStorePath(episode.filePath)!;
      sources.push({ relPath: path.slice(making.length + 1), label: episode.fileName, fileNumber: episode.chapterStart, fileSubtitle: episode.subtitle, text: decodeBytes(await store.readFile(path)).text });
    }
    const plan = planChapterImport({ outline: backup.inspection.outline, locals: localOutlineOf(sources), existing: [] });
    if (plan.kind !== "create") return { chapters: 0, noChapters: plan.kind === "insideCollected" ? "inside" : "unmatched" };
    await writeChapters(store, making, plan.chapters);
    return { chapters: plan.chapters.length };
  } catch (error) {
    noteFailure("バックアップの章立て", error, { 作品: backup.title });
    return { chapters: 0, noChapters: "unmatched" };
  }
}
