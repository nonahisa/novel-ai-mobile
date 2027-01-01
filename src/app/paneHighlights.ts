import type { TermFinder } from "./editContextPane";
import { TERM_KINDS } from "./termHighlight";

/** 範囲に色を付ける仕組み（CSS Custom Highlight）で、欄の字に色を塗る。字の形・選び・カーソルには触らない（`seeingPane.ts`・`notePane.ts`） */
const ALOUD_HIGHLIGHT = "novelai-aloud";
type Registry = { set(name: string, value: unknown): void; delete(name: string): void };

/** 無い端末では塗らない（読み上げは止めない） */
function highlights(): Registry | undefined {
  const css = globalThis.CSS as unknown as { highlights?: Registry } | undefined;
  return typeof (globalThis as { Highlight?: unknown }).Highlight === "function" ? css?.highlights : undefined;
}
const highlightOf = (ranges: readonly Range[]): unknown => new (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight(...ranges);

export interface PaneHighlights {
  /** 用語の色を塗り直す（打つたびに呼ばれるので、次の描画で1回だけ） */
  paintTerms(): void;
  setTerms(find: TermFinder): void;
  /** 読み上げで読んでいる文を塗る。見えなければ寄せる */
  markReading(range: { start: number; end: number } | null): void;
  destroy(): void;
}

export function createPaneHighlights(element: HTMLElement, text: () => string, rangeOf: (start: number, end: number) => Range): PaneHighlights {
  let find: TermFinder | undefined;
  let frame = 0;
  const paintTerms = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const registry = highlights();
      if (!registry || !find) return;
      const now = text();
      const byKind = new Map<string, Range[]>();
      for (const span of find(now)) {
        if (span.end <= span.start || span.end > now.length) continue;
        byKind.set(span.kind, [...(byKind.get(span.kind) ?? []), rangeOf(span.start, span.end)]);
      }
      for (const kind of TERM_KINDS) {
        const ranges = byKind.get(kind);
        if (ranges && ranges.length > 0) registry.set(`term-${kind}`, highlightOf(ranges));
        else registry.delete(`term-${kind}`);
      }
    });
  };
  return {
    paintTerms,
    setTerms(next) {
      find = next;
      paintTerms();
    },
    markReading(range) {
      const registry = highlights();
      if (!range) return registry?.delete(ALOUD_HIGHLIGHT);
      const dom = rangeOf(range.start, range.end);
      registry?.set(ALOUD_HIGHLIGHT, highlightOf([dom]));
      const box = dom.getBoundingClientRect();
      const frameBox = element.getBoundingClientRect();
      if (box.width + box.height > 0 && (box.right < frameBox.left || box.left > frameBox.right || box.bottom < frameBox.top || box.top > frameBox.bottom)) {
        element.scrollBy({ left: box.left - frameBox.left - frameBox.width / 2, top: box.top - frameBox.top - frameBox.height / 2 });
      }
    },
    destroy() {
      cancelAnimationFrame(frame);
      highlights()?.delete(ALOUD_HIGHLIGHT);
      for (const kind of TERM_KINDS) highlights()?.delete(`term-${kind}`);
    },
  };
}
