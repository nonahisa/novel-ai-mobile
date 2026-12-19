import { caretSide, keepMeasureOf } from "./orientKeep";
import { TAP_PLACED_EVENT } from "./textareaLongPress";

/**
 * **押した列が、キーボードが出たあと画面の外へ出る件の記録**（2026-12-19。引継ぎ書 336章。0.9.39 で足した）。
 *
 * 0.9.38 の直し（欄の大きさが変わったら、カーソルの所を見せる。`episodeScreen.ts` の keepCaretOnResize）のあとも、iOS の
 * シミュレーターで一部残った。× の回は送りの量が元のままなので、「こちらが送らなかった」のか「送ったのに端末が戻した」の
 * かを、記録だけで見分けられるようにする。**動きは変えない**（見るだけ。送り・選び・焦点には触らない）。
 *
 * 書くのは、押した・離した・焦点・選び・見える所・欄の大きさ・送りの出来事と、その時の数だけ（原稿の字・話の名前は書かない）。
 * `trial-log/episode-log-<日時>.txt` に入る
 */

/** 押す・焦点・大きさが変わってから、欄の送りと選びの変わりを書く間 */
export const TRACE_MS = 3000;
/** 1回の間に書く送りの行の上限（指で送っているあいだに記録を埋めない） */
export const TRACE_SCROLL_LINES = 40;
/** 大きさが変わったあと、見え方を書く時 */
export const TRACE_AFTER_MS = [200, 500, 1000, 2000] as const;

export interface CaretTrace {
  /** 欄の大きさが変わった（`since` は最後に触ってからのミリ秒。まだ触っていなければ undefined） */
  resized(since: number | undefined): void;
  /** 送り直さなかった訳 */
  skipped(why: string): void;
  /** 送り直す直前 */
  keeping(): void;
  /** 送り直した直後（送った量。0 なら見えていたので送っていない） */
  kept(delta: { dx: number; dy: number }): void;
  stop(): void;
}

/** 欄のいまの数（字は書かない）。`side` はカーソルが見える所より前（-1）・中（0）・後ろ（1） */
export function traceState(el: HTMLElement, withSide: boolean): string {
  const root = document.documentElement;
  const vv = window.visualViewport;
  const area = el instanceof HTMLTextAreaElement ? el : undefined;
  const back = el.parentElement?.querySelector<HTMLElement>(".ms-backdrop");
  const measure = withSide || !area ? keepMeasureOf(el) : undefined;
  const parts = [
    `左${Math.round(el.scrollLeft)}`,
    back ? `裏${Math.round(back.scrollLeft)}` : "",
    `幅${el.scrollWidth}/${el.clientWidth}`,
    `高${el.clientHeight}`,
    area ? `選${area.selectionStart}-${area.selectionEnd}` : `カーソル${measure?.caret() ?? "?"}`,
    area?.dataset.tapPending !== undefined ? `置く所${area.dataset.tapPending}` : "",
    area?.dataset.tapPressing !== undefined ? "指あり" : "",
    el.contains(document.activeElement) ? "焦点○" : "焦点×",
    withSide && measure ? `側${caretSide(el, measure, true)}` : "",
    `見える${vv ? `${Math.round(vv.offsetTop)}/${Math.round(vv.height)}` : "?"}`,
    `窓${window.innerHeight}`,
    root.dataset.compact ? "低い段" : "",
  ];
  return parts.filter(Boolean).join(" ");
}

export function watchCaretTrace(host: HTMLElement, log: (line: string) => void): CaretTrace {
  const editor = () => host.querySelector<HTMLElement>("#msEditor");
  let until = 0;
  let scrollLines = 0;
  /** こちらが送ったあとの送りの量（この値での送りの知らせは、こちらの分） */
  let own: number | undefined;
  let lastLeft: number | undefined;
  let lastCaret = "";
  let timers: number[] = [];
  const write = (what: string, withSide = false) => {
    const el = editor();
    log(el ? `［跡］${what} ${traceState(el, withSide)}` : `［跡］${what} 欄なし`);
  };
  const wake = () => {
    if (performance.now() > until) scrollLines = 0;
    until = performance.now() + TRACE_MS;
  };
  const note = (what: string) => () => {
    wake();
    write(what);
  };
  const onScroll = (event: Event) => {
    const el = event.target as HTMLElement | null;
    if (!el || el.id !== "msEditor" || performance.now() > until || scrollLines >= TRACE_SCROLL_LINES) return;
    const left = Math.round(el.scrollLeft);
    if (left === lastLeft) return;
    lastLeft = left;
    scrollLines += 1;
    write(own !== undefined && Math.abs(left - own) <= 1 ? "送り（こちら）" : "送り（端末か指）");
  };
  const onSelection = () => {
    const el = editor();
    if (!(el instanceof HTMLTextAreaElement) || performance.now() > until) return;
    const caret = `${el.selectionStart}-${el.selectionEnd}`;
    if (caret === lastCaret) return;
    lastCaret = caret;
    write("選び");
  };
  const hostEvents: [string, () => void][] = [
    ["pointerdown", note("押した")],
    ["pointerup", note("離した")],
    ["pointercancel", note("指の取り消し")],
    ["focusin", note("焦点が入った")],
    ["focusout", note("焦点が出た")],
    [TAP_PLACED_EVENT, note("カーソルを置く")],
  ];
  for (const [type, fn] of hostEvents) host.addEventListener(type, fn, true);
  host.addEventListener("scroll", onScroll, true);
  document.addEventListener("selectionchange", onSelection);
  const onVisible = note("見える所が変わった");
  window.visualViewport?.addEventListener("resize", onVisible);
  const clear = () => {
    for (const id of timers) window.clearTimeout(id);
    timers = [];
  };
  return {
    resized(since) {
      wake();
      own = undefined;
      write(`大きさが変わった 触ってから${since === undefined ? "（まだ）" : `${since}ms`}`);
      clear();
      timers = TRACE_AFTER_MS.map((ms) => window.setTimeout(() => write(`${ms}ms後`, true), ms));
    },
    skipped(why) {
      write(`送らない（${why}）`, true);
    },
    keeping() {
      write("送る前", true);
    },
    kept(delta) {
      const el = editor();
      own = el && delta.dx ? Math.round(el.scrollLeft) : undefined;
      write(`送ったあと 送る量${Math.round(delta.dx)},${Math.round(delta.dy)}`, true);
    },
    stop() {
      clear();
      for (const [type, fn] of hostEvents) host.removeEventListener(type, fn, true);
      host.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("selectionchange", onSelection);
      window.visualViewport?.removeEventListener("resize", onVisible);
    },
  };
}
