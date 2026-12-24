import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { decodeLedger } from "./ledgerText";
import { decideLockRefresh, mergeProposalJsonl } from "../shared";
import { copyRepoOf, readCopyFile, readEditingSite, type RawFetch } from "./editorCopy";
import { LOCKS_PATH, readWorkLocks } from "./editorLedger";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { lockOfFile } from "./reviewLockGate";

/**
 * **話を開いたときに、編集者の鍵の台帳だけを写しへ取りに行く**（作者の側。本体の `features/editorLockRefresh.ts`・
 * `refreshEditorLocksQuietly` と同じ。作者の裁定 2026-11-07。引継ぎ書 290章）。
 *
 * 前は、鍵が作者の端末に届くのは［取り込み］を押したときだけだった。編集者が範囲を選んだ直後に作者が話を開くと「校閲中」が出ず、
 * 関所（`reviewLockGate.ts`）も効かなかった（287章の2）。
 *
 * - 取りに行くかは本体の `decideLockRefresh`（渡した作品だけ・編集者モードでは行かない・同じ作品は5分に1回まで。
 *   通らなかった回も数える）
 * - 読むのは写しの鍵の台帳1つだけ。提案・編集履歴には触らない（［取り込み］の道に任せる）
 * - 作品の台帳へは、無い行を足すだけ（`mergeProposalJsonl`）。足す行が無ければ書かない
 * - 読めないとき（圏外など）は手元の台帳のまま。画面には出さず、`onFailure` へ渡す
 */
export interface LockRefreshOptions {
  store: FileStore;
  editorMode(): boolean;
  token(): Promise<string | undefined>;
  onFailure?(workRoot: string, reason: string): void;
  now?(): number;
  fetcher?: RawFetch;
  apiBase?: string;
}

/** 足した行の数を返す口を作る（作品ごとに、最後に試した時刻を覚える） */
export function createEditorLockRefresher(options: LockRefreshOptions): (workRoot: string) => Promise<number> {
  const lastAttemptAt = new Map<string, number>();
  return async (workRoot) => {
    const site = await readEditingSite(options.store, workRoot);
    const ref = copyRepoOf(site);
    if (!ref) return 0;
    const token = await options.token();
    if (!token) return 0;
    const now = (options.now ?? Date.now)();
    const decision = decideLockRefresh({
      editorLogin: site.editorLogin,
      editorMode: options.editorMode(),
      canRunProcesses: true, // 端末では git を起こさず、GitHub の API で読む
      lastAttemptAt: lastAttemptAt.get(workRoot),
      now,
    });
    if (!decision.go) return 0;
    lastAttemptAt.set(workRoot, now);
    const copy = await readCopyFile(ref, LOCKS_PATH, token, options.fetcher, options.apiBase);
    if (!copy.ok) {
      options.onFailure?.(workRoot, copy.kind);
      return 0;
    }
    if (copy.text.trim() === "") return 0;
    return mergeLocks(options.store, workRoot, copy.text);
  };
}

async function mergeLocks(store: FileStore, workRoot: string, incoming: string): Promise<number> {
  const path = joinStorePath(workRoot, LOCKS_PATH);
  let current: { text: string; hash: string } | undefined;
  try {
    const bytes = await store.readFile(path);
    current = { text: decodeLedger(bytes), hash: hashBytes(bytes) };
  } catch (error) {
    if (!(error instanceof FileNotFoundError)) throw error;
  }
  const merged = mergeProposalJsonl(current?.text ?? "", incoming);
  if (merged.added === 0) return 0;
  const bytes = new TextEncoder().encode(merged.text);
  if (current !== undefined) await store.writeFile(path, bytes, { mode: "overwrite", expectedHash: current.hash });
  else {
    await store.createDirectory(path.slice(0, path.lastIndexOf("/"))).catch(() => undefined);
    await store.writeFile(path, bytes, { mode: "create" });
  }
  return merged.added;
}

/** その話に編集者の鍵がかかっているか（取りに行く前と後を比べる）。`file` は作品フォルダーからの道 */
export async function isUnderReview(store: FileStore, workRoot: string, file: string): Promise<boolean> {
  return lockOfFile(await readWorkLocks(store, workRoot), file)?.holderKind === "editor";
}
