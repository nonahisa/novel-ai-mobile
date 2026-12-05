import { EDITING_HOME_FOLDER, EDITING_SITE_FILE, EDITOR_SHARE_MANIFEST_FILE, LEDGER_DIRECTORY, workModeFromMarks, type FolderMarkState } from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";

/**
 * **編集者モードの土台**（設計書 13章。2026-12-06 作者の答え）。
 *
 * - モードは端末ごとの設定（［ほか］→［設定］→「編集者として使う」。同期しない）
 * - 一覧はモードでまるごと替える：作者モードは作者の作品だけ、編集者モードは編集部の作品だけ（作者の答え「編集者画面では編集のために
 *   受け取った作品だけ、作者モードでは自分の作品だけ」）
 * - 編集部の作品：本体の編集用の写しの印（`.aiwriter/editor-share-manifest.json`。本体の設計書 5.6.5・`workModeFromMarks`）がある作品と、
 *   「招待から作品を追加」で取り寄せた `編集部/` の下の作品。写しの印と作者の印（`.aiwriter/editing.json`）の両方がある
 *   ありえない組は、どちらの一覧にも出さない（迷ったときに、作者の作品を編集者として閉じ込めず、編集部の作品を作者として書き換えない）
 */
export const EDITOR_MODE_KEY = "novelai.editorMode";

export function readEditorMode(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(EDITOR_MODE_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeEditorMode(storage: Pick<Storage, "setItem" | "removeItem"> | undefined, on: boolean): void {
  try {
    if (on) storage?.setItem(EDITOR_MODE_KEY, "on");
    else storage?.removeItem(EDITOR_MODE_KEY);
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}

async function markState(store: FileStore, path: string): Promise<FolderMarkState> {
  try {
    await store.readFile(path);
    return "present";
  } catch (error) {
    return error instanceof FileNotFoundError ? "absent" : "unreadable";
  }
}

/** 編集部の作品か。`unknown` は印の組がありえない・読めない（どちらの一覧にも出さない） */
export async function isEditorWork(store: FileStore, root: string): Promise<boolean | "unknown"> {
  if (root === EDITING_HOME_FOLDER || root.startsWith(`${EDITING_HOME_FOLDER}/`)) return true;
  const mode = workModeFromMarks({
    editorCopy: await markState(store, joinStorePath(root, LEDGER_DIRECTORY, EDITOR_SHARE_MANIFEST_FILE)),
    authorSite: await markState(store, joinStorePath(root, LEDGER_DIRECTORY, EDITING_SITE_FILE)),
  });
  return mode === "unknown" ? "unknown" : mode === "editor";
}

/** 作品を作者の作品と編集部の作品に分ける（並びはそのまま。見分けられない作品はどちらにも入れない） */
export async function classifyWorks(store: FileStore, roots: readonly string[]): Promise<{ author: string[]; editor: string[] }> {
  const kinds = await Promise.all(roots.map((root) => isEditorWork(store, root)));
  return {
    author: roots.filter((_, index) => kinds[index] === false),
    editor: roots.filter((_, index) => kinds[index] === true),
  };
}
