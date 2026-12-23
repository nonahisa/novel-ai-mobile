import { rememberDismissed } from "../platform/dismissedFindings";
import { isEditorWork } from "../platform/editorWorkspace";
import type { FileStore } from "../platform/fileStore";
import { kindOf, readProposals, withoutProposal, writeProposals } from "./typoProposals";

/**
 * **指摘の［見送る］**（［校正・メモ］のタブと、話の画面の横の板で同じ道）。一覧から外す。
 * 表記ゆれは、走らせ直しても出ないように作品の控えへも覚える（`platform/dismissedFindings.ts`）。ほかの検知は一覧から外すだけ。
 * 戻す道は、表記ゆれの画面の組ごとの［見送りの取り消し］（`notationScreen.ts`）
 */
export interface DismissDeps {
  store: FileStore;
  storage: Pick<Storage, "getItem" | "setItem">;
  toast: (text: string) => void;
  /** いま同期している置き場 */
  busyRepos?: () => readonly string[];
}

/** 一覧から外すのはその場で済む。返る Promise は、覚え終わるまで */
export async function dismissProposal(deps: DismissDeps, id: string): Promise<void> {
  const list = readProposals(deps.storage);
  const item = list.find((proposal) => proposal.id === id);
  if (item && kindOf(item) === "notation" && deps.busyRepos?.().includes(item.root.split("/")[0]!)) {
    return deps.toast("この作品はいま同期しています。済んでから押してください");
  }
  writeProposals(deps.storage, withoutProposal(list, id));
  if (!item || kindOf(item) !== "notation") return;
  // 編集部の作品のフォルダーには書かない（見分けられないときも書かない）
  if ((await isEditorWork(deps.store, item.root).catch(() => "unknown" as const)) !== false) return;
  if (!(await rememberDismissed(deps.store, item.root, item))) deps.toast("見送りを覚えられませんでした。もう一度表記ゆれを実行すると、また出ます");
}
