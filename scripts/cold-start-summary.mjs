// 調べ専用。main へ入れない（引継ぎ書 295章）。
// 使い方：node scripts/cold-start-summary.mjs
// `cold-start-record/*.jsonl`（aaColdStart の記録）と `cold-start-record/*.json`（Playwright の json の記録）をまとめて出す。
// 「走り始め」は、始めた時刻の早いほうから、同時に走った数（workers）だけの組
import { readdirSync, readFileSync } from "node:fs";

const DIR = "cold-start-record";
const names = readdirSync(DIR).sort();
const middle = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const most = (values) => Math.max(0, ...values);

const rows = names
  .filter((name) => name.endsWith(".jsonl"))
  .flatMap((name) => readFileSync(`${DIR}/${name}`, "utf8").trim().split("\n").map((line) => JSON.parse(line)));
for (const run of [...new Set(rows.map((row) => row.run))]) {
  const mine = rows.filter((row) => row.run === run).sort((a, b) => a.startedAt - b.startedAt);
  const workers = mine[0].workers;
  console.log(`\n■ ${run}（${mine.length} 件・同時に ${workers}・ブラウザ ${mine[0].browser}）`);
  for (const [label, group] of [[`走り始めの ${workers} 件`, mine.slice(0, workers)], ["そのあと", mine.slice(workers)]]) {
    if (group.length === 0) continue;
    const slow = group.filter((row) => row.stuck || row.failure).length;
    const steps = Object.keys(group[0].steps).map((step) => {
      const values = group.map((row) => row.steps[step] ?? 0);
      return `${step} ${middle(values)}（最長 ${most(values)}）`;
    });
    console.log(`${label}：${group.length} 件。欄が5秒で出ない・失敗 ${slow} 件。合計の中央 ${middle(group.map((row) => row.total))}ms`);
    console.log(`  段ごと（ms）：${steps.join(" / ")}`);
    const waits = group.map((row) => row.idbSlowest[0]?.ms ?? 0);
    const gaps = group.map((row) => row.maxFrameGap ?? 0);
    console.log(`  置き場のいちばん長い待ち ${middle(waits)}（最長 ${most(waits)}）・画面の最長の止まり ${middle(gaps)}（最長 ${most(gaps)}）`);
  }
  mine.forEach((row, index) => (row.order = index + 1));
  for (const row of mine.filter((entry) => entry.stuck || entry.failure).slice(0, 5)) console.log(`  遅い1件：${JSON.stringify(row)}`);
}

for (const name of names.filter((entry) => entry.endsWith(".json"))) {
  const report = JSON.parse(readFileSync(`${DIR}/${name}`, "utf8"));
  const results = [];
  const walk = (suite) => {
    for (const child of suite.suites ?? []) walk(child);
    for (const spec of suite.specs ?? []) {
      for (const entry of spec.tests) for (const result of entry.results) results.push({ at: result.startTime, status: result.status, ms: result.duration, where: `${spec.file}:${spec.line}` });
    }
  };
  for (const suite of report.suites) walk(suite);
  results.sort((a, b) => a.at.localeCompare(b.at));
  results.forEach((result, index) => (result.order = index + 1));
  const workers = report.config.workers;
  const bad = (group) => group.filter((result) => !["passed", "skipped"].includes(result.status));
  const first = results.slice(0, workers);
  const rest = results.slice(workers);
  console.log(`\n■ ${name}（${results.length} 件・同時に ${workers}）`);
  console.log(`走り始めの ${workers} 件：${bad(first).length}/${first.length} 件落ちた（中央 ${middle(first.map((r) => r.ms))}ms）。そのあと：${bad(rest).length}/${rest.length} 件落ちた（中央 ${middle(rest.map((r) => r.ms))}ms）`);
  for (const result of bad(results)) console.log(`  落ちた：${result.where} 走り始めから ${result.order} 件目・${result.ms}ms`);
}
