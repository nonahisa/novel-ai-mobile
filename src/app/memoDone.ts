import { isEditorWork } from "../platform/editorWorkspace";
import { noteFailure } from "../platform/failureLog";
import { memoDoneText, removeMemoFromEpisode } from "../platform/memoDone";
import type { FileStore } from "../platform/fileStore";
import type { SceneMemo } from "../shared";
import { followRemovedBulkLines } from "./bulkAccept";
import { askChoice, tell } from "./dialog";
import { followRemovedLines, readProposals, writeProposals } from "./typoProposals";

/**
 * **付箋の［済み］の流れ**（［校正・メモ］の1件の画面）：確認の窓 → 本文から行を消す（`platform/memoDone.ts`）→ 下の行の指摘を詰める。
 * 本体は確認を出さず、消したあとに戻す帯を出す。モバイル版には帯が無いので、消す前に1回確かめる
 */
export interface MemoDoneDeps {
  store: FileStore;
  storage: Pick<Storage, "getItem" | "setItem">;
  toast: (text: string) => void;
  beforeWrite?: (path: string) => Promise<void>;
  /** いま同期している置き場 */
  busyRepos: () => readonly string[];
  undecidedConflicts: (root: string) => Promise<readonly string[]>;
}

const MESSAGE_CHARS = 60;

/** 窓に出す付箋の文（囲みは1つにつなぎ、長ければ切る） */
export function memoDoneMessage(raw: string): string {
  const flat = raw.replace(/\s*\n\s*/g, " ").trim();
  return `「${flat.length > MESSAGE_CHARS ? `${flat.slice(0, MESSAGE_CHARS)}…` : flat}」を本文から消します。`;
}

/** 消したら true。やめた・消せなかったら false */
export async function finishMemo(deps: MemoDoneDeps, root: string, path: string, memo: SceneMemo): Promise<boolean> {
  if (!(await askChoice(memoDoneMessage(memo.raw), "消す", "やめる"))) return false;
  try {
    // 編集部の作品の本文には書かない（見分けられないときも書かない）
    if ((await isEditorWork(deps.store, root)) !== false) {
      deps.toast("編集部として受け取った作品なので、本文の付箋は消せません");
      return false;
    }
    const undecided = new Set(await deps.undecidedConflicts(root));
    if (deps.busyRepos().includes(root.split("/")[0]!)) {
      deps.toast("この作品はいま同期しています。済んでから押してください");
      return false;
    }
    const outcome = await removeMemoFromEpisode(deps.store, root, path, memo, { undecidedConflicts: undecided, ...(deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {}) });
    if (outcome.kind === "removed") {
      const gone = { text: outcome.text, line: memo.line, count: outcome.count };
      writeProposals(deps.storage, followRemovedLines(readProposals(deps.storage), path, gone));
      followRemovedBulkLines(deps.storage, path, gone);
    }
    // 校閲中の断りは長いので、窓で出す
    if (outcome.kind === "failed" && outcome.reason === "review_locked") void tell(memoDoneText(outcome));
    else deps.toast(memoDoneText(outcome));
    return outcome.kind === "removed";
  } catch (error) {
    noteFailure("付箋の［済み］", error);
    deps.toast("付箋を消せませんでした。もう一度押してください");
    return false;
  }
}
