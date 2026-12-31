/**
 * 変換のエンジン（native/rittoku）に入る部品の許諾の全文を集めて、public/licenses/rittoku.txt を作り直す。
 * エンジンのコミットか Cargo.lock を変えたら流す（古いままなら test/rittokuLicenses.test.ts が落ちる）。要る物：Rust
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const run = spawnSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", "aarch64-linux-android"], {
  cwd: path.resolve("native/rittoku"),
  encoding: "utf8",
  maxBuffer: 1 << 28,
  env: { ...process.env, CARGO_NET_GIT_FETCH_WITH_CLI: "true" },
});
if (run.status !== 0) throw new Error(run.stderr);
const meta = JSON.parse(run.stdout);
const nodes = new Map(meta.resolve.nodes.map((node) => [node.id, node]));
const packages = new Map(meta.packages.map((item) => [item.id, item]));
const used = new Set();
const next = [meta.resolve.root];
while (next.length > 0) {
  const id = next.pop();
  if (used.has(id)) continue;
  used.add(id);
  for (const dep of nodes.get(id).deps) if (dep.dep_kinds.some((kind) => kind.kind === null)) next.push(dep.pkg);
}
used.delete(meta.resolve.root);
const text = (file) => readFileSync(file, "utf8").replace(/\r\n?/g, "\n").trim();

/** 同じ文は1度だけ載せて、使っている部品を並べる */
const texts = new Map();
const plain = [];
let engine;
const crates = [...used].map((id) => packages.get(id)).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
for (const item of crates) {
  const folder = path.dirname(item.manifest_path);
  if (item.name === "novel-ime-core") {
    engine = folder;
    while (!existsSync(path.join(engine, "THIRD_PARTY_NOTICES.md")) || !existsSync(path.join(engine, "version.json"))) {
      if (path.dirname(engine) === engine) throw new Error("Rittoku IME の許諾の一覧が見つかりません");
      engine = path.dirname(engine);
    }
  }
  const name = `${item.name} ${item.version}`;
  const files = readdirSync(folder, { withFileTypes: true }).filter((file) => file.isFile() && /^(licen[sc]e|copying|notice|unlicense)/i.test(file.name));
  if (files.length === 0) {
    plain.push(`${name}（${item.license}）`);
    continue;
  }
  for (const file of files) {
    const body = text(path.join(folder, file.name));
    const key = body.replace(/\s+/g, " ");
    const found = texts.get(key) ?? { body, names: new Set() };
    found.names.add(name);
    texts.set(key, found);
  }
}
const revision = readFileSync("native/rittoku/Cargo.toml", "utf8").match(/rittoku-ime", rev = "([0-9a-f]+)"/)[1];
const line = "=".repeat(60);
const out = [
  `Rittoku IME のエンジン（https://github.com/nonahisa/rittoku-ime 、コミット ${revision}）`,
  text(path.join(engine, "LICENSE")),
  line,
  text(path.join(engine, "THIRD_PARTY_NOTICES.md")),
  line,
  "エンジンに組み込まれている部品",
  crates.map((item) => `${item.name} ${item.version}：${item.license}`).join("\n"),
  ...(plain.length > 0 ? [`許諾の文のファイルが付いていない部品（上の Rittoku IME・setsuna-ime の許諾か、ここに書いた許諾のとおり）：\n${plain.join("\n")}`] : []),
  ...[...texts.values()].map(({ body, names }) => `${line}\n${[...names].join("、")}\n\n${body}`),
].join("\n\n");
writeFileSync("public/licenses/rittoku.txt", `${out}\n`);
console.log(`${crates.length} の部品、許諾の文 ${texts.size} 種類、${out.length} 字`);
