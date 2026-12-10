// 調べ専用。main へ入れない（引継ぎ書 295章）。
// 使い方：node scripts/cold-start-summary.mjs
// `cold-start-record/*.jsonl`（aaColdStart の記録）と `cold-start-record/*.json`（Playwright の json の記録）をまとめて出す
import { readdirSync, readFileSync } from "node:fs";

const DIR = "cold-start-record";
const names = readdirSync(DIR).sort();
const middle = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

const rows = names
  .filter((name) => name.endsWith(".jsonl"))
  .flatMap((name) => readFileSync(`${DIR}/${name}`, "utf8").trim().split("\n").map((line) => JSON.parse(line)));
for (const run of [...new Set(rows.map((row) => row.run))]) {
  const mine = rows.filter((row) => row.run === run);
  console.log(`\n■ ${run}（${mine.length} 件・ブラウザ ${mine[0].browser}）`);
  for (const [label, group] of [["最初の1件", mine.filter((row) => row.nth === 1)], ["2件目から", mine.filter((row) => row.nth > 1)]]) {
    if (group.length === 0) continue;
    const slow = group.filter((row) => row.stuck || row.failure).length;
    const steps = Object.keys(group[0].steps).map((step) => `${step} ${middle(group.map((row) => row.steps[step] ?? 0))}`);
    console.log(`${label}：${group.length} 件。欄が5秒で出ない・失敗 ${slow} 件。合計の中央 ${middle(group.map((row) => row.total))}ms`);
    console.log(`  段ごとの中央（ms）：${steps.join(" / ")}`);
    console.log(`  置き場のいちばん長い待ちの中央 ${middle(group.map((row) => row.idbSlowest[0]?.ms ?? 0))}ms・画面の最長の止まりの中央 ${middle(group.map((row) => row.maxFrameGap ?? 0))}ms`);
  }
  for (const row of mine.filter((entry) => entry.stuck || entry.failure).slice(0, 5)) console.log(`  遅い1件：${JSON.stringify(row)}`);
}

for (const name of names.filter((entry) => entry.endsWith(".json"))) {
  const results = [];
  const walk = (suite) => {
    for (const child of suite.suites ?? []) walk(child);
    for (const spec of suite.specs ?? []) {
      for (const entry of spec.tests) for (const result of entry.results) results.push({ worker: result.workerIndex, at: result.startTime, status: result.status, ms: result.duration, where: `${spec.file}:${spec.line}` });
    }
  };
  for (const suite of JSON.parse(readFileSync(`${DIR}/${name}`, "utf8")).suites) walk(suite);
  results.sort((a, b) => a.at.localeCompare(b.at));
  const count = new Map();
  for (const result of results) {
    result.nth = (count.get(result.worker) ?? 0) + 1;
    count.set(result.worker, result.nth);
  }
  const bad = (group) => group.filter((result) => !["passed", "skipped"].includes(result.status));
  const first = results.filter((result) => result.nth === 1);
  const rest = results.filter((result) => result.nth > 1);
  console.log(`\n■ ${name}（${results.length} 件・起こしたブラウザ ${count.size}）`);
  console.log(`最初の1件：${bad(first).length}/${first.length} 件落ちた（中央 ${middle(first.map((r) => r.ms))}ms）。2件目から：${bad(rest).length}/${rest.length} 件落ちた（中央 ${middle(rest.map((r) => r.ms))}ms）`);
  for (const result of bad(results)) console.log(`  落ちた：${result.where} ブラウザ${result.worker} の ${result.nth} 件目・${result.ms}ms`);
}
