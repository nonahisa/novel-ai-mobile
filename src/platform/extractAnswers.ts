import { sha256Text } from "novel-ai-assistant/src/core/hash";
import { EXTRACT_VERSION, type ExtractAnswer } from "../shared";
import { FileNotFoundError, joinStorePath, normalizeStorePath, type FileStore } from "./fileStore";

/**
 * **資料の抽出で読めた答えの控え**（この端末の中だけ。作品ごとに1つ）。
 *
 * 全話の抽出は何十回も AI を呼ぶので、資料に入れる前に画面を離れたりアプリが止まったりしても、払った分を頼み直さないために置く。
 * - 置き場は作品のフォルダーの外（`.novelai-drafts`・`.novelai-consult` と同じ。同期しない・作品の一覧に出ない）
 * - 鍵は AI・モデル・頼みの文のバージョン・本文の指紋。どれかが違えば使わない
 * - 答えの控えで、作者の書いた物ではない。読めなければ無い物として頼み直し、溜まりすぎたら古い物から落とす
 */
export const EXTRACT_DIRECTORY = ".novelai-extract";
/** 1作品で残す答えの数（新しいほうから） */
export const EXTRACT_KEEP = 400;

const SCHEMA = 1;
type Entries = Record<string, ExtractAnswer>;

export interface ExtractAnswerStore {
  /** その AI で前に読めた答え（本文の指紋 → 答え） */
  load(model: string): Promise<Map<string, ExtractAnswer>>;
  /** 答えを1つ足す（1か所読めるたびに呼ぶ） */
  add(model: string, hash: string, answer: ExtractAnswer): Promise<void>;
}

export function createExtractAnswerStore(store: FileStore, workRoot: string): ExtractAnswerStore {
  const path = joinStorePath(EXTRACT_DIRECTORY, `${sha256Text(normalizeStorePath(workRoot))}.json`);
  const head = (model: string) => `${EXTRACT_VERSION}|${model}|`;
  let queue: Promise<unknown> = Promise.resolve();

  const read = async (): Promise<Entries> => {
    try {
      const raw = JSON.parse(new TextDecoder().decode(await store.readFile(path))) as { schema?: unknown; entries?: unknown };
      return raw.schema === SCHEMA && raw.entries && typeof raw.entries === "object" && !Array.isArray(raw.entries) ? (raw.entries as Entries) : {};
    } catch {
      return {};
    }
  };

  return {
    load: async (model) => {
      await queue;
      const prefix = head(model);
      return new Map(Object.entries(await read()).flatMap(([key, answer]) => (key.startsWith(prefix) ? [[key.slice(prefix.length), answer] as const] : [])));
    },
    add: (model, hash, answer) => {
      const job = queue.then(async () => {
        const entries = await read();
        const key = head(model) + hash;
        delete entries[key]; // 新しい物を後ろへ
        entries[key] = answer;
        const kept = Object.entries(entries).slice(-EXTRACT_KEEP);
        const bytes = new TextEncoder().encode(JSON.stringify({ schema: SCHEMA, entries: Object.fromEntries(kept) }));
        try {
          await store.writeFile(path, bytes, { mode: "overwrite" });
        } catch (error) {
          if (!(error instanceof FileNotFoundError)) throw error;
          await store.createDirectory(EXTRACT_DIRECTORY);
          await store.writeFile(path, bytes, { mode: "create" });
        }
      });
      queue = job.catch(() => undefined);
      return job;
    },
  };
}
