import { mountComposedPane } from "./composedPane";
import type { NotationMode } from "../shared";
import type { TextEdit } from "./manuscriptTools";
import type { TermFinder } from "./editContextPane";
import { TERM_KINDS } from "./termHighlight";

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
  /** iPad：カーソルの印をこちらで描く（試しの画面と同じ。2026-11-17） */
  ownCaret?: boolean;
}

export interface SeeingPane {
  setText(text: string): void;
  /** 変換中か（変換中に本文を合わせない・道具を当てない） */
  composing(): boolean;
  value(): string;
  selection(): { start: number; end: number };
  apply(edit: TextEdit): void;
  setOrientation(orientation: "vertical" | "horizontal"): void;
  placeCaret(offset: number): void;
  markReading(range: { start: number; end: number } | null): void;
  /** 用語の色（作品の設定資料の名前。CSS の `::highlight(term-<種類>)`。本文の字の形には触らない） */
  setTerms(find: TermFinder): void;
  destroy(): void;
}

/** 読み上げの塗りの名前（CSS の `::highlight(novelai-aloud)`。いままでの欄の塗りと同じ色） */
const ALOUD_HIGHLIGHT = "novelai-aloud";

/** 範囲に色を付ける仕組み（CSS Custom Highlight）。無い端末では塗らない（読み上げは止めない） */
function highlights(): { set(name: string, value: unknown): void; delete(name: string): void } | undefined {
  const css = globalThis.CSS as unknown as { highlights?: { set(name: string, value: unknown): void; delete(name: string): void } } | undefined;
  return typeof (globalThis as { Highlight?: unknown }).Highlight === "function" ? css?.highlights : undefined;
}

export function mountSeeingPane(host: HTMLElement, orientation: "vertical" | "horizontal", deps: SeeingPaneDeps): SeeingPane {
  const element = document.createElement("div");
  element.className = `ms-editor ms-seeing composed ${orientation}`;
  element.id = "msSeeing";
  element.lang = "ja";
  element.setAttribute("aria-label", "原稿");
  host.appendChild(element);
  let find: TermFinder | undefined;
  let termFrame = 0;
  /** 用語の色を塗り直す（打つたびに呼ばれるので、次の描画で1回だけ） */
  const paintTerms = () => {
    cancelAnimationFrame(termFrame);
    termFrame = requestAnimationFrame(() => {
      const registry = highlights();
      if (!registry || !find) return;
      const HighlightCtor = (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight;
      const text = pane.getText();
      const byKind = new Map<string, Range[]>();
      for (const span of find(text)) {
        if (span.end <= span.start || span.end > text.length) continue;
        byKind.set(span.kind, [...(byKind.get(span.kind) ?? []), pane.rangeOf(span.start, span.end)]);
      }
      for (const kind of TERM_KINDS) {
        const ranges = byKind.get(kind);
        if (ranges && ranges.length > 0) registry.set(`term-${kind}`, new HighlightCtor(...ranges));
        else registry.delete(`term-${kind}`);
      }
    });
  };
  const pane = mountComposedPane(element, "", (text, kind) => {
    deps.onChange(text, kind);
    paintTerms();
  }, () => undefined, () => undefined, {
    mode: deps.mode,
    onHistoryKey: deps.onHistoryKey,
    onGuard: deps.onGuard,
    ownCaret: deps.ownCaret === true,
  });
  return {
    // 開いたとき・外で変わったときに本文を入れる（手は積まない。onChange へも渡さない）
    setText(text) {
      pane.setText(text);
      paintTerms();
    },
    composing: () => pane.isComposing(),
    value: () => pane.getText(),
    selection: () => pane.selection(),
    apply(edit) {
      pane.applyEdit(edit);
      paintTerms();
    },
    setOrientation(next) {
      element.classList.toggle("vertical", next === "vertical");
      element.classList.toggle("horizontal", next === "horizontal");
    },
    placeCaret: (offset) => pane.placeCaretAt(offset),
    // 読み上げで読んでいる文を塗る（本体の設計書 6.42「追従」）。選びとカーソルには触らない。読んでいる文が見えなければ寄せる
    markReading(range) {
      const registry = highlights();
      if (!range) {
        registry?.delete(ALOUD_HIGHLIGHT);
        return;
      }
      const dom = pane.rangeOf(range.start, range.end);
      if (registry) {
        const HighlightCtor = (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight;
        registry.set(ALOUD_HIGHLIGHT, new HighlightCtor(dom));
      }
      const box = dom.getBoundingClientRect();
      const frame = element.getBoundingClientRect();
      if (box.width + box.height > 0 && (box.right < frame.left || box.left > frame.right || box.bottom < frame.top || box.top > frame.bottom)) {
        element.scrollBy({ left: box.left - frame.left - frame.width / 2, top: box.top - frame.top - frame.height / 2 });
      }
    },
    setTerms(next) {
      find = next;
      paintTerms();
    },
    destroy() {
      cancelAnimationFrame(termFrame);
      highlights()?.delete(ALOUD_HIGHLIGHT);
      for (const kind of TERM_KINDS) highlights()?.delete(`term-${kind}`);
      pane.destroy();
      element.remove();
    },
  };
}
