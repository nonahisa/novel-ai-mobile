import type { Page } from "@playwright/test";

/** 調べ専用。main へ入れない（引継ぎ書 295章）。置き場（IndexedDB）の口・画面の止まり・誤りに、外から時刻を付ける */
export interface IdbCall {
  op: string;
  key: string;
  start: number;
  end?: number;
}
export interface Cold {
  idb: IdbCall[];
  seen: Record<string, number>;
  longTasks: { start: number; ms: number }[];
  maxFrameGap: number;
  errors: string[];
}

export async function installColdProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const cold: Cold = { idb: [], seen: {}, longTasks: [], maxFrameGap: 0, errors: [] };
    (window as unknown as { __cold: Cold }).__cold = cold;
    // 画面の誤りと、誰も受けない失敗（`void startSession()` が投げると、欄が出ないまま黙って終わる）
    window.addEventListener("error", (event) => cold.errors.push(`error ${Math.round(performance.now())} ${event.message}`));
    window.addEventListener("unhandledrejection", (event) => cold.errors.push(`rejection ${Math.round(performance.now())} ${String((event.reason as Error | undefined)?.stack ?? event.reason).slice(0, 600)}`));
    const watch = (op: string, key: unknown, request: IDBRequest) => {
      const call: IdbCall = { op, key: String(key ?? "").slice(-60), start: performance.now() };
      cold.idb.push(call);
      const done = () => (call.end = performance.now());
      request.addEventListener("success", done);
      request.addEventListener("error", done);
      return request;
    };
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      return watch("open", args[0], open.apply(this, args)) as IDBOpenDBRequest;
    };
    for (const op of ["get", "put", "delete", "getAllKeys", "getAll"] as const) {
      const original = IDBObjectStore.prototype[op] as (...args: unknown[]) => IDBRequest;
      (IDBObjectStore.prototype as unknown as Record<string, unknown>)[op] = function (this: IDBObjectStore, ...args: unknown[]) {
        const key = op === "put" ? (args[0] as { path?: string }).path : args[0];
        return watch(op, key, original.apply(this, args));
      };
    }
    for (const op of ["get", "getAllKeys", "getAll"] as const) {
      const original = IDBIndex.prototype[op] as (...args: unknown[]) => IDBRequest;
      (IDBIndex.prototype as unknown as Record<string, unknown>)[op] = function (this: IDBIndex, ...args: unknown[]) {
        return watch(`index.${op}`, args[0] instanceof IDBKeyRange ? args[0].lower : args[0], original.apply(this, args));
      };
    }
    const look = () => {
      for (const selector of [".work-card", ".ep-list .ep", "#msHost", "#msEditor"]) {
        if (cold.seen[selector] === undefined && document.querySelector(selector)) cold.seen[selector] = performance.now();
      }
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) cold.longTasks.push({ start: entry.startTime, ms: entry.duration });
    }).observe({ type: "longtask", buffered: true });
    let last = performance.now();
    const frame = () => {
      const now = performance.now();
      cold.maxFrameGap = Math.max(cold.maxFrameGap, now - last);
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

/** いまの記録と画面の形 */
export const readColdProbe = (page: Page) =>
  page.evaluate(() => {
    const cold = (window as unknown as { __cold: Cold }).__cold;
    const host = document.querySelector("#msHost");
    return { ...cold, now: performance.now(), hash: location.hash.slice(0, 20), hidden: document.hidden, busy: host?.getAttribute("aria-busy") ?? null, host: host !== null, editor: document.querySelector("#msEditor") !== null, dialog: document.querySelector(".dialog")?.textContent?.slice(0, 80) ?? null, toast: document.querySelector("#toast.shown")?.textContent ?? null };
  });

export const round = (value: number | undefined) => (value === undefined ? undefined : Math.round(value));
/** 口ごとの待ち。答えがまだのものは `pending` */
export const waits = (calls: readonly IdbCall[], now: number) =>
  calls.map((call) => ({ op: call.op, key: call.key, start: round(call.start), ms: round((call.end ?? now) - call.start), ...(call.end === undefined ? { pending: true } : {}) }));
