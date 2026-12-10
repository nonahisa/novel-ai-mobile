import { appendFileSync, mkdirSync } from "node:fs";
import { test } from "@playwright/test";
import { installColdProbe, readColdProbe, round, waits } from "./support/coldProbe";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

/**
 * **調べ専用。main へ入れない**（引継ぎ書 295章：aiGray が落ちるのは、起こしたばかりのブラウザの最初の1件だからか）。
 *
 * 話を開くまでの各段の時刻と、置き場（IndexedDB）の口ごとの待ちを測って `cold-start-record/` に1行ずつ残す。
 * 製品のコードは変えない（ブラウザの口に外から時刻を付けるだけ）。遅くても落とさず、30秒まで待って時間を残す。
 * 名前の頭の `aa` は、並びの先頭で走らせるため。作品は作り物だけ
 */



const RECORD = "cold-start-record";
const SLOW_MS = 5_000;
// `--repeat-each` は1回ごとにブラウザを起こし直すので、「ブラウザの何件目か」では見分けられない。始めた時刻を残し、まとめの台本が走り始めからの順番で数える

test("話を開くまでの時間", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const startedAt = Date.now();
  await installColdProbe(page);
  const steps: Record<string, number> = {};
  const step = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const from = Date.now();
    try {
      return await run();
    } finally {
      steps[name] = Date.now() - from;
    }
  };
  const read = () => readColdProbe(page);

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
    errors: end?.errors,
    ...(stuck
      ? { stuck: { busy: stuck.busy, host: stuck.host, hash: stuck.hash, hidden: stuck.hidden, now: round(stuck.now), last: waits(stuck.idb, stuck.now).slice(-8), pending: waits(stuck.idb, stuck.now).filter((call) => "pending" in call) } }
      : {}),
  };
  mkdirSync(RECORD, { recursive: true });
  appendFileSync(`${RECORD}/${record.run}-w${info.workerIndex}.jsonl`, `${JSON.stringify(record)}\n`);
  if (stuck || failure) console.log(`COLD ${JSON.stringify(record)}`);
});
