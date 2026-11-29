import { mountComposedPane } from "./composedPane";
import type { NotationMode } from "../shared";
import type { TextEdit } from "./manuscriptTools";

/**
 * **見たままの欄を原稿エディターに載せる包み**（見たままの段2の後半。引継ぎ書 212章。2026-11-29 作者「見たましかじっそうするつもりがありません」）。
 *
 * 見たままの欄（`composedPane.ts`。ルビ・傍点を見た目のまま打つ）を、原稿エディターの欄の形（`episodeScreen.ts` の `WritingPane`）に合わせる。
 * - 位置はいつも記法の字の位置（本文の何字目）。取り消しの手は原稿エディターの側だけが持ち、ブラウザの取り消しのキーもそちらへ渡す
 * - 記法は話のファイルの名前で決める（`.txt` は `｜漢字《かんじ》`・`《《語》》`）
 * - 往復で1字でも変わるとき・打った字が思わぬ所まで変えたときは、見たままにせず記法のまま出す（守り。選ぶ形ではない）
 *
 * **まだ隠しの仕切りの奥だけ**（`SEEING_DEBUG_KEY`）。読み上げの塗り・用語の色と札・打った字が届いたかの確かめ・iOS の自前のカーソルは、
 * 既定にする前（段4）にそろえる
 */
export const SEEING_DEBUG_KEY = "novelai.debug.seeing";

export function wantsSeeingPane(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(SEEING_DEBUG_KEY) === "on";
  } catch {
    return false;
  }
}

export interface SeeingPaneDeps {
  onChange(text: string, kind: "type" | "other"): void;
  /** ブラウザの取り消しのキー（原稿エディターの手で戻す） */
  onHistoryKey(which: "undo" | "redo"): void;
  /** 守りで止めたときの1行 */
  onGuard(message: string): void;
  mode: NotationMode;
}

export interface SeeingPane {
  setText(text: string): void;
  value(): string;
  selection(): { start: number; end: number };
  apply(edit: TextEdit): void;
  setOrientation(orientation: "vertical" | "horizontal"): void;
  placeCaret(offset: number): void;
  destroy(): void;
}

export function mountSeeingPane(host: HTMLElement, orientation: "vertical" | "horizontal", deps: SeeingPaneDeps): SeeingPane {
  const element = document.createElement("div");
  element.className = `ms-editor ms-seeing composed ${orientation}`;
  element.id = "msSeeing";
  element.lang = "ja";
  element.setAttribute("aria-label", "原稿");
  host.appendChild(element);
  const pane = mountComposedPane(element, "", (text, kind) => deps.onChange(text, kind), () => undefined, () => undefined, {
    mode: deps.mode,
    onHistoryKey: deps.onHistoryKey,
    onGuard: deps.onGuard,
  });
  return {
    // 開いたとき・外で変わったときに本文を入れる（手は積まない。onChange へも渡さない）
    setText: (text) => pane.setText(text),
    value: () => pane.getText(),
    selection: () => pane.selection(),
    apply: (edit) => pane.applyEdit(edit),
    setOrientation(next) {
      element.classList.toggle("vertical", next === "vertical");
      element.classList.toggle("horizontal", next === "horizontal");
    },
    placeCaret: (offset) => pane.placeCaretAt(offset),
    destroy() {
      pane.destroy();
      element.remove();
    },
  };
}
