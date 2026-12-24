import { decodeLedger } from "./ledgerText";
import {
  acquireLockEvents,
  appendJsonlBytes,
  LEDGER_DIRECTORY,
  LOCK_DIRECTORY,
  LOCK_FILE,
  parseLockEvents,
  releaseLockEvents,
  resolveLocks,
  type FileLock,
} from "../shared";
import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { FileChangedError, FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";

/**
 * **編集部の台帳（`.aiwriter/` の下の 1行1件の `.jsonl`）へ足す**（設計書 13.4・13.5。段 4-3〜）。
 *
 * - 行の形と足し方は本体の部品（本体 1.14.7 で core・models へ移った `acquireLockEvents`・`releaseLockEvents`・`appendJsonlBytes`）。
 *   写しを持たない
 * - 台帳は**足すだけ**（書き換えない・消さない）。今ある中身はバイトのまま残し、うしろへつなぐ（本体と同じ）
 * - 鍵（校閲中）は紳士協定。作者はいつでも外せる（本体の `models/fileLock.ts`）
 * - 編集者の名前は GitHub のログイン名（設計書 13.2。送るときの著者と同じ）
 */

/** 作品フォルダーからの鍵の台帳の道 */
export const LOCKS_PATH = `${LEDGER_DIRECTORY}/${LOCK_DIRECTORY}/${LOCK_FILE}`;

/** 台帳のうしろへ行を足す。無ければ作る（フォルダーも） */
export async function appendLedger(store: FileStore, workRoot: string, relative: string, records: readonly unknown[], again = true): Promise<void> {
  if (records.length === 0) return;
  const path = joinStorePath(workRoot, relative);
  let existing: Uint8Array | undefined;
  try {
    existing = await store.readFile(path);
  } catch (error) {
    if (!(error instanceof FileNotFoundError)) throw error;
  }
  if (existing) {
    try {
      // 前の行が途中で切れていたら、改行を足してから続ける（同じ行につながると、足した件まで読めなくなる）
      const cut = existing.length > 0 && existing.at(-1) !== 0x0a;
      await store.writeFile(path, appendJsonlBytes(cut ? new Uint8Array([...existing, 0x0a]) : existing, records), { mode: "overwrite", expectedHash: hashBytes(existing) });
    } catch (error) {
      // 読んでから書くまでに行が足された：行を足すだけなので、1度だけ読み直してやり直す
      if (!again || !(error instanceof FileChangedError)) throw error;
      return appendLedger(store, workRoot, relative, records, false);
    }
    return;
  }
  const folder = path.slice(0, path.lastIndexOf("/"));
  await store.createDirectory(folder).catch(() => undefined);
  await store.writeFile(path, appendJsonlBytes(new Uint8Array(), records), { mode: "create" });
}

/** 鍵の台帳を読む。無ければ空、**在るのに読めなければ投げる**（鍵を外す側は、読めないのを「鍵は無い」と読んではいけない） */
async function readLocksOrThrow(store: FileStore, workRoot: string): Promise<Map<string, FileLock>> {
  try {
    return resolveLocks(parseLockEvents(decodeLedger(await store.readFile(joinStorePath(workRoot, LOCKS_PATH)))));
  } catch (error) {
    if (error instanceof FileNotFoundError) return new Map();
    throw error;
  }
}

/** いまかかっている鍵（作品フォルダーからの道で引く）。無い・読めなければ空 */
export async function readWorkLocks(store: FileStore, workRoot: string): Promise<Map<string, FileLock>> {
  return readLocksOrThrow(store, workRoot).catch(() => new Map());
}

/** 校閲中にする（2. 校閲範囲の選択）。`files` は作品フォルダーからの道 */
export async function takeReviewLocks(store: FileStore, workRoot: string, files: readonly string[], editor: string, now = new Date()): Promise<void> {
  await appendLedger(store, workRoot, LOCKS_PATH, acquireLockEvents(files, editor, "editor", "校閲中", now));
}

/** 自分（編集者）が押さえている鍵の道 */
export function locksHeldBy(locks: ReadonlyMap<string, FileLock>, editor: string): string[] {
  return [...locks.values()].filter((lock) => lock.holderKind === "editor" && lock.holder === editor).map((lock) => lock.file);
}

/** 自分の鍵を全部外す（6. 校閲終了）。外した道を返す */
export async function releaseOwnLocks(store: FileStore, workRoot: string, editor: string, nowMs = Date.now()): Promise<string[]> {
  const locks = await readLocksOrThrow(store, workRoot);
  const files = locksHeldBy(locks, editor);
  await appendLedger(store, workRoot, LOCKS_PATH, releaseLockEvents(files, editor, "editor", "校閲終了", locks, nowMs));
  return files;
}

/**
 * 作者が鍵を外す（作者はいつでも外せる。本体の「編集者連携を解除」と同じ考え）。誰が外したかは行に残す
 * （holder は外した作者の名前、holderKind は author）
 */
export async function releaseLockAsAuthor(store: FileStore, workRoot: string, file: string, author: string, nowMs = Date.now()): Promise<void> {
  const locks = await readLocksOrThrow(store, workRoot);
  await appendLedger(store, workRoot, LOCKS_PATH, releaseLockEvents([file], author, "author", "作者が外した", locks, nowMs));
}
