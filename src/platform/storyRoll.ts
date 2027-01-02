import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { noteFailure } from "./failureLog";
import { FileExistsError, FileNotFoundError, dirname, joinStorePath, type FileStore } from "./fileStore";
import { toStorePath } from "./paths";
import { RECOVERY_DIRECTORY_NAME } from "./textFile";
import { shownStoryName } from "./storyName";
import type { ScannedWork } from "./workScan";

/**
 * **「この端末だけ」の作品に在るはずの話の控え**（作者の決定 D0403。記録 446章）。git で持たない作品は、前の版と比べられないので、
 * 話のファイルが無くなっても気づけない。話の一覧を出すたびに在った話の道を控え、次に無ければ「見つからない話」として知らせる。
 *
 * - 置き場は作品の `.novelai-recovery/stories.json`（端末の中だけ。ZIP にも同期にも入らず、作品を外すと一緒に消える）
 * - **控えから自動では外さない。** 外すのは、名前の変更（付け替え）と［削除した話として非表示］だけ
 * - **無いと言うのは、1つずつ調べて「無い」と返ったときだけ。** 読めない・調べられないだけなら、何も言わない
 * - GitHub と連携した作品は、初めて送るまで（送っていない話は前の版にも無い）。送ったあとは {@link settleAfterPush}
 * - 控えが出来る前に無くなった話は分からない
 */
export interface StoryEntry {
  /** 最後に在るのを見た時刻（ミリ秒） */
  at: number;
  /** そのときの字数（話の一覧と同じ数え方） */
  chars: number;
  /** 話の一覧に見えていた名前（`storyName.ts`）。名前を変えたあとは、次に一覧を見るまで無い */
  name?: string;
  /** 前の名前（退避は前の名前のまま残る） */
  was?: string[];
  /** ［削除した話として非表示］ */
  hidden?: true;
}
interface Roll {
  version: 1;
  /** GitHub へ送った。見つからないままの話だけが残っていて、新しくは控えない */
  sent?: true;
  /** 鍵は作品のフォルダーからの道 */
  stories: Record<string, StoryEntry>;
}
export interface LostStory extends StoryEntry {
  /** 作品のフォルダーからの道 */
  path: string;
}

const rollPath = (root: string): string => joinStorePath(root, RECOVERY_DIRECTORY_NAME, "stories.json");
/** 在るのを見た時刻だけのために書き直す間隔（一覧を出すたびには書かない） */
const REWRITE_MS = 10 * 60_000;

async function readRoll(store: FileStore, root: string): Promise<Roll | undefined> {
  let bytes: Uint8Array;
  try {
    bytes = await store.readFile(rollPath(root));
  } catch (error) {
    if (error instanceof FileNotFoundError) return undefined;
    throw error;
  }
  const value = JSON.parse(new TextDecoder().decode(bytes)) as Partial<Roll> | null;
  // 知らない形を、空から作り直して潰さない
  if (value?.version !== 1 || typeof value.stories !== "object" || value.stories === null) throw new Error("話の記録を読み込めません");
  return value as Roll;
}

async function writeRoll(store: FileStore, root: string, roll: Roll, had: boolean): Promise<void> {
  const bytes = new TextEncoder().encode(JSON.stringify(roll));
  if (!had) await store.createDirectory(dirname(rollPath(root)));
  await store.writeFile(rollPath(root), bytes, { mode: had ? "overwrite" : "create" });
}

/** 作品ごとに1つずつ（一覧の読み直しと名前の変更が重なっても、控えを書き違えない） */
const queues = new Map<string, Promise<unknown>>();
function inOrder<T>(root: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(root) ?? Promise.resolve()).then(work, work);
  const settled = next.catch(() => undefined);
  queues.set(root, settled);
  void settled.then(() => {
    if (queues.get(root) === settled) queues.delete(root);
  });
  return next;
}

/** 無いと確かめられたか（調べられなければ false） */
const surelyGone = (store: FileStore, path: string): Promise<boolean> =>
  store.readFile(path).then(
    () => false,
    (error: unknown) => error instanceof FileNotFoundError
  );

async function goneIn(store: FileStore, root: string, roll: Roll, present: ReadonlySet<string> = new Set()): Promise<LostStory[]> {
  const lost: LostStory[] = [];
  for (const [path, entry] of Object.entries(roll.stories)) {
    if (entry.hidden || present.has(path.normalize("NFC"))) continue;
    if (await surelyGone(store, joinStorePath(root, path))) lost.push({ path, ...entry });
  }
  return lost.sort((a, b) => a.path.localeCompare(b.path, "ja", { numeric: true }));
}

/** 話の一覧を読んだあと：在る話を控え、見つからない話を返す。`git`：GitHub と連携しているか（分からないときは呼ばない） */
export function checkStories(store: FileStore, work: ScannedWork, git: boolean, now = Date.now()): Promise<LostStory[]> {
  const { root } = work;
  return inOrder(root, async () => {
    const before = await readRoll(store, root);
    if (git && !before) return [];
    const stories: Record<string, StoryEntry> = { ...before?.stories };
    const keys = new Map(Object.keys(stories).map((path) => [path.normalize("NFC"), path]));
    const present = new Set<string>();
    let changed = false;
    for (const episode of work.episodes) {
      const full = toStorePath(episode.filePath);
      if (!full?.startsWith(`${root}/`)) continue;
      const path = full.slice(root.length + 1);
      present.add(path.normalize("NFC"));
      const key = keys.get(path.normalize("NFC")) ?? path;
      const old = stories[key];
      if (before?.sent && !old) continue;
      // 名前の変更と重なった一覧は、前の名前の話を持っていることがある。新しく控える物は、いま在るのを確かめる
      if (before && !old && (await surelyGone(store, full))) continue;
      // 読めなかった話は0字で並ぶので、字数は前のまま
      const chars = work.unreadable ? (old?.chars ?? episode.counts.net) : episode.counts.net;
      const name = work.unreadable && old?.name ? old.name : shownStoryName(episode, work.format);
      if (old && !old.hidden && old.chars === chars && old.name === name && Math.abs(now - old.at) < REWRITE_MS) continue;
      stories[key] = { at: now, chars, name, ...(old?.was ? { was: old.was } : {}) };
      changed = true;
    }
    const roll: Roll = { ...before, version: 1, stories };
    if (changed) await writeRoll(store, root, roll, before !== undefined);
    return goneIn(store, root, roll, present);
  });
}

/** いま見つからない話（画面を開いたとき） */
export function listLost(store: FileStore, root: string): Promise<LostStory[]> {
  return inOrder(root, async () => {
    const roll = await readRoll(store, root);
    return roll ? goneIn(store, root, roll) : [];
  });
}

/**
 * いま見つからない話の数（［作品］の一覧の印）。話の中身は読まず、フォルダーに並ぶ名前で見て、無い物だけを1つずつ確かめる。
 * 並びを調べられないフォルダーの話は、無いと言わない
 */
export function countLost(store: FileStore, root: string): Promise<number> {
  return inOrder(root, async () => {
    const roll = await readRoll(store, root);
    if (!roll) return 0;
    const paths = Object.keys(roll.stories).filter((path) => !roll.stories[path]!.hidden);
    const present = new Set<string>();
    for (const folder of new Set(paths.map((path) => dirname(path)))) {
      const names = await store.listFiles(folder ? joinStorePath(root, folder) : root).then(
        (list) => new Set(list.map((name) => name.normalize("NFC"))),
        (error: unknown) => (error instanceof FileNotFoundError ? new Set<string>() : undefined)
      );
      for (const path of paths) if (dirname(path) === folder && (!names || names.has(path.slice(path.lastIndexOf("/") + 1).normalize("NFC")))) present.add(path.normalize("NFC"));
    }
    return (await goneIn(store, root, roll, present)).length;
  });
}

/** 話の名前を変えた（`from`・`to` は作品のフォルダーからの道）。付け替えないと、前の名前の話が「見つからない」になる */
export function followStoryRename(store: FileStore, root: string, from: string, to: string): Promise<void> {
  return change(store, root, (stories) => {
    const key = Object.keys(stories).find((path) => path.normalize("NFC") === from.normalize("NFC"));
    if (key === undefined) return false;
    const { was = [], name: _name, ...entry } = stories[key]!;
    delete stories[key];
    stories[to] = { ...entry, was: [...new Set([...was, key])].filter((path) => path !== to).slice(-5) };
    return true;
  });
}

/** ［削除した話として非表示］。控えには残す（同じ名前の話がまた出来たら、ふつうの話に戻る） */
export function hideLost(store: FileStore, root: string, path: string): Promise<void> {
  return change(store, root, (stories) => {
    if (!stories[path]) return false;
    stories[path] = { ...stories[path], hidden: true };
    return true;
  });
}

function change(store: FileStore, root: string, edit: (stories: Roll["stories"]) => boolean): Promise<void> {
  return inOrder(root, async () => {
    const roll = await readRoll(store, root);
    if (!roll) return;
    const stories = { ...roll.stories };
    if (edit(stories)) await writeRoll(store, root, { ...roll, stories }, true);
  });
}

/** GitHub へ送れた：これからは git の履歴が元になる。見つからないままの話だけを残す（ほかの端末で消した話を、見つからないと言わない） */
export function settleAfterPush(store: FileStore, root: string): Promise<void> {
  return inOrder(root, async () => {
    const roll = await readRoll(store, root);
    if (!roll || roll.sent) return;
    const lost = new Set((await goneIn(store, root, roll)).map(({ path }) => path));
    if (lost.size === 0) await store.deleteFile(rollPath(root));
    else await writeRoll(store, root, { version: 1, sent: true, stories: Object.fromEntries(Object.entries(roll.stories).filter(([path]) => lost.has(path))) }, true);
  }).catch((error: unknown) => noteFailure("話の記録の更新（送信）", error, { 作品: root }));
}

/** 無いときだけ、元の所へ置く。置いた中身を読み戻して確かめる。`exists`：もう在るので触らなかった */
export async function putBack(store: FileStore, root: string, path: string, bytes: Uint8Array): Promise<"restored" | "exists"> {
  const target = joinStorePath(root, path);
  await store.createDirectory(dirname(target));
  try {
    await store.writeFile(target, bytes, { mode: "create" });
  } catch (error) {
    if (error instanceof FileExistsError) return "exists";
    throw error;
  }
  if (hashBytes(await store.readFile(target)) !== hashBytes(bytes)) throw new Error("復元した内容が、元の内容と一致しませんでした");
  return "restored";
}
