import { sha256Text } from "novel-ai-assistant/src/core/hash";
import { FileNotFoundError, joinStorePath, normalizeStorePath, type FileStore } from "./fileStore";

/**
 * **相談のやり取りの控え**（AIに相談）。この端末の中だけに、作品ごとに1つ置く。
 *
 * - 置き場は {@link CONSULT_DIRECTORY}（書きかけの控え `.novelai-drafts` と同じく、作品のフォルダーの外。同期しない。
 *   `.` で始まるので作品の一覧にも出ない）。名前は作品の置き場のハッシュ
 * - **壊れている・知らない新しい形なら、直さず止める**（読むのも足すのも投げる）。作者が消すと決めたときだけ `clear()`
 * - 溜まりすぎたら、古いやり取りから落とす（{@link CONSULT_KEEP_EXCHANGES}・{@link CONSULT_KEEP_CHARS}）。
 *   AI へ送る数は別に絞る（`consult.ts` の `historyToSend`）
 */

export const CONSULT_DIRECTORY = ".novelai-consult";
export const CONSULT_SCHEMA_VERSION = 1;
export const CONSULT_KEEP_EXCHANGES = 100;
export const CONSULT_KEEP_CHARS = 200_000;

/** 1往復。問いと答えは必ず組で持つ（答えの無い問いは残らない） */
export interface ConsultExchange {
  /** 答えが届いた時刻（ミリ秒） */
  at: number;
  /** 相談したときに開いていた所（「第4話 霧の夜」） */
  place: string;
  /** そのとき選んでいた所の頭（「この一文」が何を指すかを、あとの相談と画面で分かるように） */
  quote?: string;
  question: string;
  reply: string;
}

export class ConsultHistoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConsultHistoryError";
  }
}

export interface ConsultHistory {
  /** 古いほうから。無ければ空 */
  load(): Promise<ConsultExchange[]>;
  append(exchange: ConsultExchange): Promise<void>;
  /** 全部消す（壊れていても消せる） */
  clear(): Promise<void>;
}

/** 作品の置き場（根からの道）に対する控えのパス */
export function consultPathFor(workRoot: string): string {
  return joinStorePath(CONSULT_DIRECTORY, `${sha256Text(normalizeStorePath(workRoot))}.json`);
}

/** 新しいほうから、数と字数に収まるだけ残す。いちばん新しい1つは必ず残す */
export function keepRecent(exchanges: readonly ConsultExchange[]): ConsultExchange[] {
  let chars = 0;
  let from = exchanges.length;
  while (from > 0 && exchanges.length - from < CONSULT_KEEP_EXCHANGES) {
    const next = exchanges[from - 1]!;
    chars += next.question.length + next.reply.length;
    if (chars > CONSULT_KEEP_CHARS && from < exchanges.length) break;
    from--;
  }
  return exchanges.slice(from);
}

function isExchange(value: unknown): value is ConsultExchange {
  if (typeof value !== "object" || value === null) return false;
  const { at, place, quote, question, reply } = value as Record<string, unknown>;
  return (quote === undefined || typeof quote === "string") && typeof at === "number" && typeof place === "string" && typeof question === "string" && typeof reply === "string";
}

function parse(bytes: Uint8Array): ConsultExchange[] {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ConsultHistoryError("これまでの相談を読み込めませんでした（記録が破損しています）");
  }
  const { schemaVersion, exchanges } = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof schemaVersion === "number" && schemaVersion > CONSULT_SCHEMA_VERSION) {
    throw new ConsultHistoryError("これまでの相談は、新しいバージョンのアプリで書かれています。アプリを更新してください");
  }
  if (schemaVersion !== CONSULT_SCHEMA_VERSION || !Array.isArray(exchanges) || !exchanges.every(isExchange)) {
    throw new ConsultHistoryError("これまでの相談を読み込めませんでした（記録が破損しています）");
  }
  return exchanges;
}

/** 同じ控えへの読み書きを1つずつにする（画面を開き直して口が2つになっても、片方の1往復が消えない） */
const queues = new WeakMap<FileStore, Map<string, Promise<unknown>>>();

function inTurn<T>(store: FileStore, path: string, job: () => Promise<T>): Promise<T> {
  const byPath = queues.get(store) ?? new Map<string, Promise<unknown>>();
  queues.set(store, byPath);
  const run = (byPath.get(path) ?? Promise.resolve()).then(job, job);
  byPath.set(path, run);
  return run;
}

export function createConsultHistory(store: FileStore, workRoot: string): ConsultHistory {
  const path = consultPathFor(workRoot);
  const read = async (): Promise<ConsultExchange[] | undefined> => {
    try {
      return parse(await store.readFile(path));
    } catch (error) {
      if (error instanceof FileNotFoundError) return undefined;
      throw error;
    }
  };
  return {
    load: () => inTurn(store, path, async () => (await read()) ?? []),
    append: (exchange) =>
      inTurn(store, path, async () => {
        const before = await read();
        const { at, place, quote, question, reply } = exchange;
        const exchanges = keepRecent([...(before ?? []), { at, place, ...(quote ? { quote } : {}), question, reply }]);
        const bytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: CONSULT_SCHEMA_VERSION, exchanges }));
        if (before) return store.writeFile(path, bytes, { mode: "overwrite" });
        await store.createDirectory(CONSULT_DIRECTORY);
        await store.writeFile(path, bytes, { mode: "create" });
      }),
    clear: () =>
      inTurn(store, path, async () => {
        try {
          await store.deleteFile(path);
        } catch (error) {
          if (!(error instanceof FileNotFoundError)) throw error;
        }
      }),
  };
}
