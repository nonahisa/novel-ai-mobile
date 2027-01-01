import { isEditorWork } from "../platform/editorWorkspace";
import { noteFailure } from "../platform/failureLog";
import type { FileStore } from "../platform/fileStore";
import { addForeshadow, resolveForeshadow } from "../platform/foreshadowStore";
import { readWorkLayout } from "../platform/workScan";
import { hasForeshadowConflict } from "./foreshadowListScreen";
import { readProposals, withoutProposal, writeProposals } from "./typoProposals";

/**
 * **伏線の候補の［登録］**（引継ぎ書 310章）と、**回収の候補の［回収済み］**（313章）。押した1件だけを、作品の伏線の台帳
 * （`設定/foreshadows/`）へ書く。［回収済み］は、在る1件の状態と回収の記録だけを替える。本文は替えない。
 * ［校正・メモ］のタブと、話の画面の横の板で同じ道を通す
 */
export interface RegisterForeshadowDeps {
  store: FileStore;
  toast: (text: string) => void;
  beforeWrite?: (path: string) => Promise<void>;
  /** いま同期している置き場（この作品なら書かない。同期と重なると、番号が重なりうる） */
  busyRepos: () => readonly string[];
  /** 取ってきた版と競合していて、まだ選んでいないファイル */
  undecidedConflicts: (root: string) => Promise<readonly string[]>;
}

/** 書けた・もう在ったら、候補を一覧から外す。書けなかったら残す。終わったら（どちらでも）返る */
export async function registerForeshadow(deps: RegisterForeshadowDeps, id: string): Promise<void> {
  const item = readProposals(globalThis.localStorage).find((proposal) => proposal.id === id);
  if (!item || (!item.foreshadow && !item.resolution)) return;
  try {
    // 編集部の作品の台帳には書かない（見分けられないときも書かない）
    if ((await isEditorWork(deps.store, item.root)) !== false) return deps.toast("編集部として受信した作品のため、伏線の記録は書き換えられません");
    if (deps.busyRepos().includes(item.root.split("/")[0]!)) return deps.toast("この作品は同期中です。完了後に、もう一度お試しください");
    const { settings } = await readWorkLayout(deps.store, item.root);
    if (item.resolution) {
      const { resolution, root } = item;
      if (hasForeshadowConflict(await deps.undecidedConflicts(root), settings, resolution.id)) return deps.toast("この伏線は競合が残っています。同期の画面で選んでから、もう一度お試しください");
      const result = await resolveForeshadow(deps.store, settings, resolution, deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {});
      if (result.kind === "missing") return deps.toast(`伏線「${resolution.label}」の記録が見つからないか読み込めないため、保存しませんでした`);
      if (result.kind === "refused") return deps.toast(result.detail);
      // 前に走らせた分に、同じ伏線の別の候補が残っていることがある。1つの伏線に回収は1つなので、まとめて外す
      writeProposals(
        globalThis.localStorage,
        readProposals(globalThis.localStorage).filter((other) => other.root !== root || other.resolution?.id !== resolution.id)
      );
      return deps.toast(result.kind === "resolved" ? `伏線「${result.label}」を回収済みにしました` : `伏線「${result.label}」は、すでに未回収ではありません`);
    }
    if (!item.foreshadow) return;
    const result = await addForeshadow(deps.store, settings, item.foreshadow, deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {});
    if (result.kind === "unreadable") return deps.toast(`読み込めない伏線の記録が ${result.count}件あるため、登録しませんでした。どの記録かは、伏線一覧に出ます`);
    writeProposals(globalThis.localStorage, withoutProposal(readProposals(globalThis.localStorage), id));
    deps.toast(result.kind === "added" ? `伏線「${result.record.label}」を登録しました` : `すでに登録されています（伏線「${result.record.label}」）`);
  } catch (error) {
    noteFailure(item.resolution ? "伏線の回収済み" : "伏線の登録", error);
    deps.toast(item.resolution ? "伏線を回収済みにできませんでした。もう一度お試しください" : "伏線を登録できませんでした。もう一度お試しください");
  }
}
