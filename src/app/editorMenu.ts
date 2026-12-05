import { EDITOR_STEP_DEFS } from "../shared";
import { escapeHtml } from "./menuScreen";

/**
 * **編集者メニュー**（設計書 13.3。本体の設計書 5.6.6「上から順に押せば校閲が終わる」）。編集者モードのとき、［作品］の一覧の上に出す。
 * 手順の名前と順は本体の `EDITOR_STEP_DEFS` から読む（字を写さない）。
 *
 * 段 4-1 では並びだけを出す。まだ作っていない手順は灰色で、押すと「まだ作っていません」（作った段から押せるようにする）
 */
export type EditorStepKey = (typeof EDITOR_STEP_DEFS)[number]["key"];

export interface EditorMenuView {
  /** 押せる手順（作った段のもの） */
  ready: ReadonlySet<string>;
  /** 編集部の作品の数（0 なら「招待から作品を追加」だけを先に出す） */
  works: number;
}

export function renderEditorMenu(view: EditorMenuView): string {
  const steps = EDITOR_STEP_DEFS.map((step) => {
    const ready = view.ready.has(step.key);
    return `<li><button type="button" class="editor-step${ready ? "" : " planned"}" data-editor-step="${escapeHtml(step.key)}"${ready ? "" : ' aria-disabled="true"'}>${escapeHtml(step.label)}</button></li>`;
  }).join("");
  const join = `<button type="button" class="editor-join" data-editor-join>招待から作品を追加</button>`;
  const note = view.works === 0 ? `<p class="editor-hint">まだ編集部の作品がありません。「招待から作品を追加」で、作者から届いた招待の作品を受け取ります</p>` : "";
  return `<section class="editor-menu" aria-label="編集者メニュー"><h2>編集者メニュー</h2>${join}${note}<ol class="editor-steps">${steps}</ol></section>`;
}
