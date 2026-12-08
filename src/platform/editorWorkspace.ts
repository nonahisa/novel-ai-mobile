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

/**
 * 招待から受け取った作品（この端末で覚える。同期しない）。編集部の作品は、ふつうの取り寄せと同じく置き場の根に置く
 * （`編集部/` の下に置くと、作品の道のはじめの名前をリポジトリとみなす今の同期の作りと食い違う）。写しの印の無い古い写し
 * （2026-10-01 より前に渡したまま）でも、招待から受け取ったものはこの覚えで見分ける
 */
export const EDITOR_WORKS_KEY = "novelai.editorWorks";

export function readEditorWorks(storage: Pick<Storage, "getItem"> | undefined): Set<string> {
  try {
    const value = JSON.parse(storage?.getItem(EDITOR_WORKS_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(value) ? value.filter((root): root is string => typeof root === "string") : []);
  } catch {
    return new Set();
  }
}

export function rememberEditorWork(storage: Pick<Storage, "getItem" | "setItem"> | undefined, root: string, keep = true): void {
  const works = readEditorWorks(storage);
  if (keep) works.add(root);
  else works.delete(root);
  try {
    storage?.setItem(EDITOR_WORKS_KEY, JSON.stringify([...works]));
  } catch {
    /* 覚えられなければ、写しの印で見分ける */
  }
}

/** 編集部の作品か。`unknown` は印の組がありえない・読めない（どちらの一覧にも出さない） */
export async function isEditorWork(
  store: FileStore,
  root: string,
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage
): Promise<boolean | "unknown"> {
  if (root === EDITING_HOME_FOLDER || root.startsWith(`${EDITING_HOME_FOLDER}/`)) return true;
  if (readEditorWorks(storage).has(root)) return true;
  const mode = workModeFromMarks({
    editorCopy: await markState(store, joinStorePath(root, LEDGER_DIRECTORY, EDITOR_SHARE_MANIFEST_FILE)),
    authorSite: await markState(store, joinStorePath(root, LEDGER_DIRECTORY, EDITING_SITE_FILE)),
  });
  return mode === "unknown" ? "unknown" : mode === "editor";
}

/** 作品を作者の作品と編集部の作品に分ける（並びはそのまま。見分けられない作品はどちらにも入れない） */
export async function classifyWorks(
  store: FileStore,
  roots: readonly string[],
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage
): Promise<{ author: string[]; editor: string[] }> {
  const kinds = await Promise.all(roots.map((root) => isEditorWork(store, root, storage)));
  return {
    author: roots.filter((_, index) => kinds[index] === false),
    editor: roots.filter((_, index) => kinds[index] === true),
  };
}

/**
 * **作者の側の「編集部へ渡す」（段 4-6）の隠しの仕切り**（2026-12-08 作者の答え「隠して入れておく」。母艦経由）。
 * 本物の GitHub でリポジトリを作る・招くを一度通すまで、会員には［編集部へ渡す］・「編集部の提案：N件［取り込み］」・
 * 「採否を編集部へ返す［返す］」を出さない。試しのときだけ、動作確認ページの「13. 編集部へ渡す（試し）」で入れる（端末ごと。同期しない）
 */
export const EDITOR_SHARE_DEBUG_KEY = "novelai.debug.editorShare";

/** 配る版の組み立てか。配る版では隠しの仕切りも効かない（会員が動作確認ページから入れても出さない） */
export const RELEASE_BUILD: boolean = typeof __RELEASE_BUILD__ !== "undefined" && __RELEASE_BUILD__;

export function readEditorShareEnabled(storage: Pick<Storage, "getItem"> | undefined, release = RELEASE_BUILD): boolean {
  if (release) return false;
  try {
    return storage?.getItem(EDITOR_SHARE_DEBUG_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeEditorShareEnabled(storage: Pick<Storage, "setItem" | "removeItem"> | undefined, on: boolean): void {
  try {
    if (on) storage?.setItem(EDITOR_SHARE_DEBUG_KEY, "on");
    else storage?.removeItem(EDITOR_SHARE_DEBUG_KEY);
  } catch {
    /* 覚えられなければ隠したまま */
  }
}
