import { hashBytes, sha1Text } from "novel-ai-assistant/src/core/hash";
import { FileNotFoundError, dirname, joinStorePath, type FileStore } from "./fileStore";

/**
 * **見送った指摘の控え**（作品の `.aiwriter/cache/typo_dismissed.json`。本体の `core/typoIssueHistory.ts` と同じ形・同じ置き場。
 * 本体のものは vscode に頼るので借りられず、写した。本体が変わったかは `test/dismissedFindings.test.ts` が見張る）。
 *
 * - 形は鍵の並び。鍵は「話のファイル名｜直す字｜直した形」の指紋。**行の番号は入らない**ので、1件見送ると、その話の同じ語への
 *   同じ直しは全部出なくなる（本体の設計書 6.96.3「それでよい」）
 * - 本体の誤字脱字・表記ゆれの検知も同じ控えを読む。モバイル版が読み書きするのは表記ゆれだけ
 * - この置き場は、ふつう GitHub へ送らない（作品の `.gitignore`）。パソコンでキャッシュの同期を入れている作品だけ、両方で効く。
 *   **「アプリが書いた話」の控え（`touchedPaths.ts`）には入れない**：名指しすると、`.gitignore` で外してある作品でも送ってしまう
 * - 読めない・壊れているときは書かない（パソコンで見送った分を消さない）
 */
export const DISMISSED_PATH = ".aiwriter/cache/typo_dismissed.json";
const MAX_DISMISSED = 500;

export interface DismissTarget {
  path: string;
  line: number;
  target: string;
  suggestion: string;
}

const fileNameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const fingerprint = (text: string) => sha1Text(text).slice(0, 24);

/** 覚える鍵。iOS の置き場の名前は NFD のことがあるので、パソコン（Windows）と同じ NFC で作る（引継ぎ書 263章） */
export function dismissKey(item: Pick<DismissTarget, "path" | "target" | "suggestion">): string {
  return fingerprint(`${fileNameOf(item.path).normalize("NFC")}|${item.target}|${item.suggestion}`);
}

/** 照らす鍵の全部：名前の字の形の違いと、本体の古い鍵（行の番号が入る） */
function keysOf(item: DismissTarget): string[] {
  const name = fileNameOf(item.path);
  return [...new Set([name.normalize("NFC"), name.normalize("NFD"), name])].flatMap((file) => [
    fingerprint(`${file}|${item.target}|${item.suggestion}`),
    fingerprint(`${file}|${item.line}|${item.target}|${item.suggestion}`),
  ]);
}

export function isDismissed(dismissed: ReadonlySet<string>, item: DismissTarget): boolean {
  return dismissed.size > 0 && keysOf(item).some((key) => dismissed.has(key));
}

/** 控えの中身。無ければ空、読めない・形が違えば undefined */
async function load(store: FileStore, root: string): Promise<{ keys: string[]; exists: boolean; hash?: string } | undefined> {
  let bytes: Uint8Array;
  try {
    bytes = await store.readFile(joinStorePath(root, DISMISSED_PATH));
  } catch (error) {
    return error instanceof FileNotFoundError ? { keys: [], exists: false } : undefined;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return Array.isArray(value) ? { keys: value.filter((item): item is string => typeof item === "string"), exists: true, hash: hashBytes(bytes) } : undefined;
  } catch {
    return undefined;
  }
}

/** 続けて押しても1件ずつ「読んで、足して、書く」（重なると、先の1件が消える） */
let queue: Promise<unknown> = Promise.resolve();

/** 見送った鍵。読めなければ空（検知は止めない。本体と同じ）。書いている途中なら、書き終えてから読む */
export async function readDismissed(store: FileStore, root: string): Promise<Set<string>> {
  await queue;
  return new Set((await load(store, root))?.keys ?? []);
}

function update(store: FileStore, root: string, change: (keys: string[]) => string[]): Promise<Set<string> | undefined> {
  const run = async () => {
    const before = await load(store, root);
    if (!before) return undefined;
    const next = change(before.keys);
    if (next.length === before.keys.length && next.every((key, index) => key === before.keys[index])) return new Set(next);
    const path = joinStorePath(root, DISMISSED_PATH);
    const bytes = new TextEncoder().encode(`${JSON.stringify(next, null, 2)}\n`);
    try {
      if (!before.exists) await store.createDirectory(dirname(path));
      await store.writeFile(path, bytes, before.exists ? { mode: "overwrite", expectedHash: before.hash } : { mode: "create" });
    } catch {
      return undefined;
    }
    return new Set(next);
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** 見送りを覚える。覚えられなければ undefined（控えが壊れている・書けない） */
export function rememberDismissed(store: FileStore, root: string, item: DismissTarget): Promise<Set<string> | undefined> {
  return update(store, root, (keys) => [...new Set([...keys, dismissKey(item)])].slice(-MAX_DISMISSED));
}

/** 見送りを取り消す（その指摘に当たる鍵だけを外す）。書けなければ undefined */
export function forgetDismissed(store: FileStore, root: string, items: readonly DismissTarget[]): Promise<Set<string> | undefined> {
  const gone = new Set(items.flatMap(keysOf));
  return update(store, root, (keys) => keys.filter((key) => !gone.has(key)));
}
