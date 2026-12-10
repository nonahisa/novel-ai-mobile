import { appendFileSync, mkdirSync } from "node:fs";
import { test } from "@playwright/test";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **調べ専用。main へ入れない**（引継ぎ書 295章：aiGray が落ちるのは、起こしたばかりのブラウザの最初の1件だからか）。
 *
 * 話を開くまでの各段の時刻と、置き場（IndexedDB）の口ごとの待ちを測って `cold-start-record/` に1行ずつ残す。
 * 製品のコードは変えない（ブラウザの口に外から時刻を付けるだけ）。遅くても落とさず、30秒まで待って時間を残す。
 * 名前の頭の `aa` は、並びの先頭で走らせるため。作品は作り物だけ
 */

interface IdbCall {
  op: string;
  key: string;
  start: number;
  end?: number;
}
interface Cold {
  idb: IdbCall[];
  seen: Record<string, number>;
  longTasks: { start: number; ms: number }[];
  maxFrameGap: number;
}

const RECORD = "cold-start-record";
const SLOW_MS = 5_000;
// `--repeat-each` は1回ごとにブラウザを起こし直すので、「ブラウザの何件目か」では見分けられない。始めた時刻を残し、まとめの台本が走り始めからの順番で数える

test("話を開くまでの時間", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const startedAt = Date.now();
  await page.addInitScript(() => {
    const cold: Cold = { idb: [], seen: {}, longTasks: [], maxFrameGap: 0 };
    (window as unknown as { __cold: Cold }).__cold = cold;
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

  const steps: Record<string, number> = {};
  const step = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const from = Date.now();
    try {
      return await run();
    } finally {
      steps[name] = Date.now() - from;
    }
  };
  const read = () =>
    page.evaluate(() => {
      const cold = (window as unknown as { __cold: Cold }).__cold;
      const host = document.querySelector("#msHost");
      return { ...cold, now: performance.now(), hash: location.hash.slice(0, 20), hidden: document.hidden, busy: host?.getAttribute("aria-busy") ?? null, host: host !== null };
    });

  let stuck: Awaited<ReturnType<typeof read>> | undefined;
  let failure: string | undefined;
  try {
    await step("最初の読み込み", () => page.goto("/#/other").then(() => undefined));
    await step("作品を置く", () => openWithWorks(page, "#/works", FAKE_WORKS));
    await step("作品を押す", () => page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click({ timeout: 30_000 }));
    await step("話を押す", () => page.locator(".ep-list .ep").first().click({ timeout: 30_000 }));
    await step("欄が出る", async () => {
      const editor = page.locator("#msEditor");
      try {
        await editor.waitFor({ state: "visible", timeout: SLOW_MS });
      } catch {
        // ふつうの試験ならここで落ちる。止まっている所を写してから、出るまで待つ
        stuck = await read();
        await editor.waitFor({ state: "visible", timeout: 30_000 });
      }
    });
    await step("［…］の窓が出る", async () => {
      await page.locator("#episodeMore").click({ timeout: 30_000 });
      await page.locator(".dialog-choices").waitFor({ state: "visible", timeout: 30_000 });
    });
  } catch (error) {
    failure = String(error).split("\n")[0];
  }
  const end = await read().catch(() => undefined);
  const round = (value: number | undefined) => (value === undefined ? undefined : Math.round(value));
  const waits = (calls: readonly IdbCall[], now: number) =>
    calls.map((call) => ({ op: call.op, key: call.key, start: round(call.start), ms: round((call.end ?? now) - call.start), ...(call.end === undefined ? { pending: true } : {}) }));
  const slowest = (cold: typeof end) => (cold ? waits(cold.idb, cold.now).sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0)).slice(0, 6) : []);
  const record = {
    run: process.env.COLD_RUN ?? "run",
    worker: info.workerIndex,
    startedAt,
    workers: info.config.workers,
    browser: browser.version(),
    steps,
    total: Object.values(steps).reduce((sum, ms) => sum + ms, 0),
    ...(failure ? { failure } : {}),
    seen: end ? Object.fromEntries(Object.entries(end.seen).map(([key, at]) => [key, round(at)])) : {},
    idbCalls: end?.idb.length,
    idbSlowest: slowest(end),
    longTasks: end?.longTasks.filter((task) => task.ms >= 200).map((task) => ({ start: round(task.start), ms: round(task.ms) })),
    maxFrameGap: round(end?.maxFrameGap),
    ...(stuck
      ? { stuck: { busy: stuck.busy, host: stuck.host, hash: stuck.hash, hidden: stuck.hidden, now: round(stuck.now), last: waits(stuck.idb, stuck.now).slice(-8), pending: waits(stuck.idb, stuck.now).filter((call) => "pending" in call) } }
      : {}),
  };
  mkdirSync(RECORD, { recursive: true });
  appendFileSync(`${RECORD}/${record.run}-w${info.workerIndex}.jsonl`, `${JSON.stringify(record)}\n`);
  if (stuck || failure) console.log(`COLD ${JSON.stringify(record)}`);
});
