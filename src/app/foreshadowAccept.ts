import { isEditorWork } from "../platform/editorWorkspace";
import { noteFailure } from "../platform/failureLog";
import type { FileStore } from "../platform/fileStore";
import { addForeshadow } from "../platform/foreshadowStore";
import { readWorkLayout } from "../platform/workScan";
import { canRegisterForeshadow, readProposals, withoutProposal, writeProposals } from "./typoProposals";

/**
 * **伏線の候補の［登録］**（引継ぎ書 310章）。押した1件だけを、作品の伏線の台帳（`設定/foreshadows/`）へ書く。本文は替えない。
 * ［校正・メモ］のタブと、話の画面の横の板で同じ道を通す
 */
export interface RegisterForeshadowDeps {
  store: FileStore;
  toast: (text: string) => void;
  beforeWrite?: (path: string) => Promise<void>;
  /** いま同期している置き場（この作品なら書かない。同期と重なると、番号が重なりうる） */
  busyRepos?: () => readonly string[];
}

/** 書けた・もう在ったら、候補を一覧から外す。書けなかったら残す。終わったら（どちらでも）返る */
export async function registerForeshadow(deps: RegisterForeshadowDeps, id: string): Promise<void> {
  const item = readProposals(globalThis.localStorage).find((proposal) => proposal.id === id);
  // 閉じているあいだは、釦が残っていても書かない（`canRegisterForeshadow`）
  if (!item?.foreshadow || !canRegisterForeshadow()) return;
  try {
    // 編集部の作品の台帳には書かない（見分けられないときも書かない）
    if ((await isEditorWork(deps.store, item.root)) !== false) return deps.toast("編集部として受け取った作品なので、伏線は登録できません");
    if (deps.busyRepos?.().includes(item.root.split("/")[0]!)) return deps.toast("この作品はいま同期しています。済んでから押してください");
    const { settings } = await readWorkLayout(deps.store, item.root);
    const result = await addForeshadow(deps.store, settings, item.foreshadow, deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {});
    writeProposals(globalThis.localStorage, withoutProposal(readProposals(globalThis.localStorage), id));
    deps.toast(result.kind === "added" ? `伏線「${result.record.label}」を登録しました` : `もう登録されています（伏線「${result.record.label}」）`);
  } catch (error) {
    noteFailure("伏線の登録", error);
    deps.toast("伏線を登録できませんでした。もう一度押してください");
  }
}
