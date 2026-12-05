import { readEditorMode, writeEditorMode } from "../platform/editorWorkspace";
import { askChoice } from "./dialog";
import { renderAppBar } from "./menuScreen";

/**
 * **［ほか］→［設定］→［編集者モード］**（設計書 13.2。2026-12-06 作者の答え「案1：［ほか］→［設定］。端末ごと」）。
 * 切り替える前に、何が変わるかを出す（本体の `describeModeChange` と同じ考え。理由を知らずに切り替えると「壊れた」と思う）。
 * 戻す道はいつも同じ所に残す
 */
export const EDITOR_MODE_ON_TEXT =
  "編集者として使うと、［作品］には編集部として受け取った作品だけが並び、上に編集者メニューが出ます。編集部の作品は読むだけで開き、本文は書き換えません。自分の作品は、切ると元どおり並びます。";
export const EDITOR_MODE_OFF_TEXT = "作者として使うと、［作品］には自分の作品だけが並びます。編集部として受け取った作品は、編集者として使うと並びます。";

export function renderEditorModeScreen(on: boolean): string {
  return (
    `${renderAppBar("編集者モード", { back: true })}` +
    `<section class="menu-section"><h2>いまの使い方</h2><p>${on ? "編集者" : "作者"}</p>` +
    `<div class="seg editor-mode-choice"><button data-editor-mode="author" aria-pressed="${!on}">作者</button><button data-editor-mode="editor" aria-pressed="${on}">編集者</button></div>` +
    `<p class="editor-hint">${on ? EDITOR_MODE_ON_TEXT : EDITOR_MODE_OFF_TEXT}</p></section>`
  );
}

export function mountEditorModeScreen(screen: HTMLElement, toast: (text: string) => void): void {
  const paint = () => (screen.innerHTML = renderEditorModeScreen(readEditorMode(globalThis.localStorage)));
  paint();
  screen.addEventListener("click", async (event) => {
    const choice = (event.target as HTMLElement).closest<HTMLElement>("[data-editor-mode]");
    if (!choice) return;
    const on = choice.dataset.editorMode === "editor";
    if (on === readEditorMode(globalThis.localStorage)) return;
    const sure = await askChoice(on ? EDITOR_MODE_ON_TEXT : EDITOR_MODE_OFF_TEXT, "切り替え", "やめる");
    if (!sure) return;
    writeEditorMode(globalThis.localStorage, on);
    paint();
    toast(on ? "編集者として使います" : "作者として使います");
  });
}
