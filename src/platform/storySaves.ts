import { hashBytes, sha256Text } from "novel-ai-assistant/src/core/hash";
import { JOURNAL_DIRECTORY, decodeJournal, journalPathsFor } from "../app/draftJournal";
import { countEpisodeChars, decodeBytes, parseCollectedFile, parseEpisodeMetadata } from "../shared";
import { FileNotFoundError, dirname, joinStorePath, normalizeStorePath, type FileStore, type StoreEntry } from "./fileStore";
import { putBack, type LostStory } from "./storyRoll";
import { RECOVERY_DIRECTORY_NAME, encodeForNewFile } from "./textFile";
import { readWorkMemoMarkers } from "./memoMarkers";

type MemoMarkers = Awaited<ReturnType<typeof readWorkMemoMarkers>>;

/**
 * **見つからない話の、端末に残っている保存**（D0403。記録 446章）。上書きの前に残した退避（1つの話に5つまで）と、保存していない書きかけ。
 *
 * - 退避の名前は、保存したときの道のハッシュ。前の名前と、濁点の書き方の両方で引く
 * - 中身の無い物・同じ中身の物は並べない
 * - **読めない物が在れば `unreadable`**（「残っていない」と言わない）
 */
export interface StorySave {
  /** 選ぶときの名前（置き場の道） */
  id: string;
  /** 退避を作った時刻か、書きかけを最後に書いた時刻 */
  at?: number;
  chars: number;
  head: string;
  /** 保存していない書きかけ */
  draft?: true;
  bytes: Uint8Array;
}

/** 話の一覧と同じ数え方の字数 */
export function storyChars(text: string, path: string, memoMarkers: MemoMarkers): number {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  return countEpisodeChars(text, { ext, excludeRuby: true, memoMarkers }, { collected: parseCollectedFile(text), metaBody: parseEpisodeMetadata(text).body }).net;
}

/** 空でない初めの行（30字まで） */
export function storyHead(text: string): string {
  const line = [...(parseEpisodeMetadata(text).body.split("\n").find((one) => one.trim() !== "")?.trim() ?? "")];
  return line.length > 30 ? `${line.slice(0, 30).join("")}…` : line.join("");
}

const BACKUP = /^([0-9a-f]{64})-(\d{13})-\d{8}-[0-9a-f-]{36}\.bak$/i;

async function entriesOf(store: FileStore, folder: string): Promise<{ entries: readonly StoreEntry[]; unreadable: boolean }> {
  try {
    return { entries: await store.listEntries(folder), unreadable: false };
  } catch (error) {
    return { entries: [], unreadable: !(error instanceof FileNotFoundError) };
  }
}

export async function listSaves(store: FileStore, root: string, story: LostStory): Promise<{ saves: StorySave[]; unreadable: boolean }> {
  const memoMarkers = await readWorkMemoMarkers(store, root);
  const names = [...new Set([story.path, ...(story.was ?? [])].flatMap((path) => [path, path.normalize("NFC"), path.normalize("NFD")]).map((path) => joinStorePath(root, path)))];
  let unreadable = false;
  const saves: StorySave[] = [];
  const seen = new Set<string>();
  const add = (id: string, at: number | undefined, bytes: Uint8Array, text: string, draft = false) => {
    const hash = hashBytes(bytes);
    if (text.trim() === "" || seen.has(hash)) return;
    seen.add(hash);
    saves.push({ id, ...(at === undefined ? {} : { at }), chars: storyChars(text, story.path, memoMarkers), head: storyHead(text), ...(draft ? { draft: true as const } : {}), bytes });
  };

  const backups: { file: string; at: number }[] = [];
  for (const folder of new Set(names.map((path) => joinStorePath(dirname(path), RECOVERY_DIRECTORY_NAME)))) {
    const keys = new Set(names.map((path) => sha256Text(normalizeStorePath(path))));
    const listed = await entriesOf(store, folder);
    unreadable ||= listed.unreadable;
    for (const [name] of listed.entries) {
      const match = BACKUP.exec(name);
      if (match && keys.has(match[1]!.toLowerCase())) backups.push({ file: joinStorePath(folder, name), at: Number(match[2]) });
    }
  }
  backups.sort((a, b) => b.at - a.at || b.file.localeCompare(a.file));
  const read: { file: string; at: number; bytes: Uint8Array; content: ReturnType<typeof decodeBytes> }[] = [];
  for (const { file, at } of backups) {
    try {
      const bytes = await store.readFile(file);
      read.push({ file, at, bytes, content: decodeBytes(bytes) });
    } catch {
      unreadable = true;
    }
  }

  // 書きかけは、前の保存と同じ文字コード・改行で置く（前の保存が無ければ、新しい話と同じ UTF-8・LF）
  const before = read[0]?.content;
  const drafts = new Map((await entriesOf(store, JOURNAL_DIRECTORY)).entries.map(([name, , at]) => [joinStorePath(JOURNAL_DIRECTORY, name), at]));
  // 2つめの控えは、在ればいつもの控えより新しい
  for (const file of names.flatMap((path) => journalPathsFor(path).reverse())) {
    try {
      const { text } = decodeJournal(new TextDecoder().decode(await store.readFile(file)));
      const format = before ?? { encoding: "utf8" as const, eol: "\n" as const, hasTrailingNewline: text.endsWith("\n") };
      const bytes = encodeForNewFile(text, format) ?? encodeForNewFile(text, { ...format, encoding: "utf8" });
      if (bytes) add(file, drafts.get(file), bytes, text, true);
    } catch (error) {
      if (!(error instanceof FileNotFoundError)) unreadable = true;
    }
  }
  for (const { file, at, bytes, content } of read) add(file, at, bytes, content.text);
  return { saves, unreadable };
}

export const restoreSave = (store: FileStore, root: string, story: LostStory, save: StorySave): Promise<"restored" | "exists"> => putBack(store, root, story.path, save.bytes);
