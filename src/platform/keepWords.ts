import { KEEP_WORD_SCHEMA_VERSION, parseKeepWordSet, validateKeepWord, type KeepWord } from "../shared";
import { FileNotFoundError, dirname, joinStorePath, type FileStore } from "./fileStore";
import { ledgerShapeProblem } from "./ledgerShapeGate";
import { KEEP_WORDS_FILE } from "./proofreadCheck";
import { readTextFile, writeTextFilePreservingFormat, type TextFileContent } from "./textFile";

/**
 * **指摘対象外の語**（作品の `設定/keep_words.json`）を読む・足す・外す。本体の `core/keepWordStore.ts` と同じ置き場・同じ形
 * （本体のものは vscode に頼るので借りられない。語の決まり `validateKeepWord`・読み方 `parseKeepWordSet` は本体のまま）。
 *
 * - 効き方は本体と同じで、この語を**含んでいれば**出さない（`isKeptWord`）：誤字脱字は直す字、推敲と異字同訓は文ぜんたい、表記ゆれは組の
 *   書き方のどれか
 * - **無いのと、在るのに読めないのを分ける**：壊れていれば書かない（作者が書き足した語を消さない）
 * - ほかの語・手で書いた形（字だけの語）・知らない欄は、そのまま残す
 * - 読んでから書くまでに外で変わっていたら、1回だけ読み直してやり直す（足す語・外す語は、いまの中身に依らない。本体と同じ）
 */
export type KeepWordList = { kind: "words"; words: KeepWord[] } | { kind: "unreadable"; detail: string };

export type KeepWordChange =
  | { kind: "changed" }
  /** 足す語がもう在る・外す語がもう無い */
  | { kind: "same" }
  | { kind: "refused"; detail: string };

interface Loaded {
  content?: TextFileContent;
  raw: Record<string, unknown>;
  words: KeepWord[];
}

const pathOf = (settingsDir: string) => joinStorePath(settingsDir, KEEP_WORDS_FILE);

/** 無ければ空。読めない・壊れているなら投げる */
async function load(store: FileStore, settingsDir: string): Promise<Loaded> {
  let content: TextFileContent;
  try {
    content = await readTextFile(store, pathOf(settingsDir));
  } catch (error) {
    if (error instanceof FileNotFoundError) return { raw: { schemaVersion: KEEP_WORD_SCHEMA_VERSION, words: [] }, words: [] };
    throw error;
  }
  const raw = JSON.parse(content.text) as Record<string, unknown>;
  return { content, raw, words: parseKeepWordSet(raw).words };
}

/** 作者に見せる訳。部品の英語の誤りは、そのまま出さない */
const messageOf = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  return /[ぁ-ん]/u.test(message) ? message : "書き方を読み取れません";
};

export async function readKeepWordList(store: FileStore, settingsDir: string): Promise<KeepWordList> {
  try {
    return { kind: "words", words: (await load(store, settingsDir)).words };
  } catch (error) {
    return { kind: "unreadable", detail: messageOf(error) };
  }
}

/** 続けて押しても1件ずつ「読んで、直して、書く」（重なると、先の1件が消える） */
let queue: Promise<unknown> = Promise.resolve();

const wordOf = (entry: unknown): string => {
  const word = typeof entry === "string" ? entry : (entry as { word?: unknown } | null)?.word;
  return typeof word === "string" ? word.trim() : "";
};

interface Options {
  beforeWrite?: (path: string) => Promise<void>;
}

function change(store: FileStore, settingsDir: string, next: (loaded: Loaded) => unknown[] | undefined, options: Options): Promise<KeepWordChange> {
  const once = async (): Promise<KeepWordChange | "again"> => {
    const path = pathOf(settingsDir);
    let loaded: Loaded;
    try {
      loaded = await load(store, settingsDir);
    } catch (error) {
      return { kind: "refused", detail: `指摘対象外の記録を読み込めないため、保存しませんでした：${messageOf(error)}` };
    }
    const newer = ledgerShapeProblem("指摘対象外", loaded.content?.text, KEEP_WORD_SCHEMA_VERSION);
    if (newer) return { kind: "refused", detail: newer };
    const words = next(loaded);
    if (!words) return { kind: "same" };
    const text = `${JSON.stringify({ ...loaded.raw, words }, null, 2)}\n`;
    await options.beforeWrite?.(path);
    if (!loaded.content) {
      await store.createDirectory(dirname(path));
      // 読んでから書くまでに同じ名前ができていたら（同期が届いた）、上書きせずに投げる
      await store.writeFile(path, new TextEncoder().encode(text), { mode: "create" });
      return { kind: "changed" };
    }
    const written = await writeTextFilePreservingFormat(store, path, text, loaded.content, loaded.content.hash);
    if (written.ok) return { kind: "changed" };
    if (written.reason === "modified_externally") return "again";
    return { kind: "refused", detail: written.detail ?? "指摘対象外の記録を保存できませんでした" };
  };
  const run = async (): Promise<KeepWordChange> => {
    const first = await once();
    const result = first === "again" ? await once() : first;
    return result === "again" ? { kind: "refused", detail: "読み込んだあとで指摘対象外の記録が変わったため、保存しませんでした。もう一度お試しください" } : result;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** 1語足す。`addedAt` は端末の日付（本体と同じ。UTC の日付にすると、朝は前の日になる） */
export async function addKeepWord(store: FileStore, settingsDir: string, word: string, note: string, options: Options & { now?: Date } = {}): Promise<KeepWordChange> {
  const problem = validateKeepWord(word);
  if (problem) return { kind: "refused", detail: problem };
  const body = word.trim();
  const now = options.now ?? new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  const addedAt = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return change(store, settingsDir, ({ raw, words }) => (words.some((entry) => entry.word === body) ? undefined : [...(raw.words as unknown[]), { word: body, note: note.trim(), addedAt }]), options);
}

export function removeKeepWord(store: FileStore, settingsDir: string, word: string, options: Options = {}): Promise<KeepWordChange> {
  return change(
    store,
    settingsDir,
    ({ raw }) => {
      const before = raw.words as unknown[];
      const after = before.filter((entry) => wordOf(entry) !== word);
      return after.length === before.length ? undefined : after;
    },
    options
  );
}
