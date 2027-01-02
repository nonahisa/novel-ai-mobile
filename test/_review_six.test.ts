import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { MemoryGitFsBackend, createGitFs, type GitFsStat } from "../src/platform/gitFs";


import { renameEpisodeWithLedgers } from "../src/platform/episodeRename";
import { importWork } from "../src/platform/workImport";
import { noteDeleted } from "../src/platform/deletedPaths";
import { refreshWorks } from "../src/app/pullRefresh";
import { fetchWork, ledgerOutsideChanges, outcomeText } from "../src/platform/workSyncRun";

import { importResultText } from "../src/app/importScreen";
import { FakeGitHub, author } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";

/**
 * **GitHub では別の2つの名前が、端末では同じ1つのファイルになる置き場の同期**（受付 T0113。記録 432章）。
 *
 * - iPhone・iPad：濁点の書き方（「が」1字と、「か」＋濁点の2字）を区別しない
 * - Mac のシミュレーター：そのうえ、大文字と小文字も区別しない（Mac の置き場の上で動くため）
 * - Android：どちらも区別する（エミュレーターの作品の置き場で、実際に2つずつ作って見た）
 *
 * 片方が GitHub で消された回の受信で、端末の1つだけのファイルを消してはいけない。作品は作り物だけ
 */
type Kind = "ios" | "simulator" | "android";
const fold = (kind: Kind, name: string) => (kind === "android" ? name : kind === "ios" ? name.normalize("NFC") : name.normalize("NFC").toLowerCase());

/** 名前の違いを区別しない置き場のまね。在る物は、どの書き方でも開く。一覧は、作ったときの名前（iOS は濁点を分けた形） */
class FoldingBackend extends MemoryGitFsBackend {
  readonly decomposesNames: boolean;
  constructor(private readonly kind: Kind) {
    super();
    this.decomposesNames = kind !== "android";
  }
  private async at(path: string): Promise<string> {
    let here = "";
    for (const part of path.split("/").filter(Boolean)) {
      const names = await super.readdir(here || "/").catch(() => [] as string[]);
      here += `/${names.find((name) => name === part) ?? names.find((name) => fold(this.kind, name) === fold(this.kind, part)) ?? (this.decomposesNames ? part.normalize("NFD") : part)}`;
    }
    return here || "/";
  }
  override async stat(path: string): Promise<GitFsStat | undefined> {
    return super.stat(await this.at(path));
  }
  override async readFile(path: string): Promise<Uint8Array> {
    return super.readFile(await this.at(path));
  }
  override async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    return super.writeFile(await this.at(path), bytes);
  }
  override async unlink(path: string): Promise<void> {
    return super.unlink(await this.at(path));
  }
  override async mkdir(path: string): Promise<void> {
    return super.mkdir(await this.at(path));
  }
  override async rmdir(path: string): Promise<void> {
    return super.rmdir(await this.at(path));
  }
  override async readdir(path: string): Promise<string[]> {
    return super.readdir(await this.at(path));
  }
  override async renameDirectory(from: string, to: string): Promise<void> {
    return super.renameDirectory(await this.at(from), await this.at(to));
  }
}

const WORK = "works/灯台_確認用";
const DIR = `/${WORK}`;
const utf8 = (text: string) => new TextEncoder().encode(text);
type Files = Record<string, string>;

async function setup(kind: Kind, head: Files, disk: Files = head) {
  const backend = new FoldingBackend(kind);
  const fs = createGitFs(backend, { steadyGitDir: true });
  const store = new GitFsFileStore(backend);
  await fs.promises.mkdir("/works");
  await fs.promises.mkdir(DIR);
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  /** 名前の違う2つは、置き場を通さず、版の木へ直に書く */
  const commit = async (files: Files, parent: string[]): Promise<string> => {
    const tree = async (prefix: string): Promise<string> => {
      const names = new Map<string, string | undefined>();
      for (const path of Object.keys(files)) {
        if (!path.startsWith(prefix)) continue;
        const [name, ...rest] = path.slice(prefix.length).split("/");
        names.set(name!, rest.length ? undefined : path);
      }
      const entries = [];
      for (const [name, path] of names) {
        entries.push(
          path === undefined
            ? { mode: "040000", path: name, oid: await tree(`${prefix}${name}/`), type: "tree" as const }
            : { mode: "100644", path: name, oid: await git.writeBlob({ fs, dir: DIR, blob: utf8(files[path]!) }), type: "blob" as const }
        );
      }
      return git.writeTree({ fs, dir: DIR, tree: entries });
    };
    return git.writeCommit({ fs, dir: DIR, commit: { message: "版\n", tree: await tree(""), parent, author, committer: author } });
  };
  const write = async (path: string, text: string) => {
    let folder = DIR;
    for (const part of path.split("/").slice(0, -1)) await fs.promises.mkdir((folder += `/${part}`)).catch(() => undefined);
    await fs.promises.writeFile(`${DIR}/${path}`, utf8(text));
  };
  const base = await commit(head, []);
  await git.writeRef({ fs, dir: DIR, ref: "refs/heads/main", value: base, force: true });
  await git.writeRef({ fs, dir: DIR, ref: "HEAD", value: "refs/heads/main", symbolic: true, force: true });
  for (const [path, text] of Object.entries(disk)) await write(path, text);
  for (const path of Object.keys(head)) await git.resetIndex({ fs, dir: DIR, filepath: path });
  const theirs = async (files: Files) => {
    const oid = await commit(files, [base]);
    await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: oid, force: true });
  };
  const text = async (path: string) => {
    try {
      return new TextDecoder().decode((await fs.promises.readFile(`${DIR}/${path}`)) as Uint8Array);
    } catch {
      return undefined;
    }
  };
  /** 端末に在る話の中身（名前は問わない） */
  const stories = async () => {
    const out: string[] = [];
    const walk = async (folder: string): Promise<void> => {
      for (const name of await backend.readdir(folder)) {
        if (name === ".git" || name.startsWith(".")) continue;
        const path = `${folder}/${name}`;
        if ((await backend.stat(path))!.type === "dir") await walk(path);
        else out.push(new TextDecoder().decode(await backend.readFile(path)));
      }
    };
    await walk(DIR);
    return out.sort();
  };
  return { backend, fs, io: { fs, dir: DIR, store, storeDir: WORK }, theirs, text, stories, write };
}

const NFC = "本文/第1話_がけの灯.txt".normalize("NFC");
const NFD = "本文/第1話_がけの灯.txt".normalize("NFD");
const OTHER = "本文/第2話.txt";
/** 置き場の種類ごとの、同じファイルになる2つの名前（話の名前・フォルダーの名前） */
const PAIRS: [string, Kind, string, string][] = [
  ["濁点の書き方（iPad）", "ios", NFC, NFD],
  ["大文字と小文字（シミュレーター）", "simulator", "本文/Ep1.txt", "本文/ep1.txt"],
  ["フォルダーの濁点（iPad）", "ios", "がけ/第1話.txt".normalize("NFC"), "がけ/第1話.txt".normalize("NFD")],
  ["フォルダーの大文字と小文字（シミュレーター）", "simulator", "Text/第1話.txt", "text/第1話.txt"],
];
const both = PAIRS.flatMap(([name, kind, a, b]) => [[name, kind, a, b], [`${name}・逆`, kind, b, a]] as [string, Kind, string, string][]);
import * as NC from "../src/platform/syncConflict"; import * as NP from "../src/platform/workPush"; import * as NS from "../src/platform/workSync";
import * as OC from "./_review_oc.test"; import * as OP from "./_review_op.test"; import * as OS from "./_review_os.test";
import { checkRemovable } from "../src/platform/workRemove"; import { readTouched, noteTouched, forgetTouched } from "../src/platform/touchedPaths";
const V2 = { new: { c: NC, p: NP, s: NS }, old: { c: OC as unknown as typeof NC, p: OP as unknown as typeof NP, s: OS as unknown as typeof NS } };
const rt = globalThis.setTimeout; globalThis.setTimeout = ((f: () => void, ms?: number, ...a: unknown[]) => rt(f, ms === 200 ? 0 : ms, ...(a as []))) as never;
const log = (...a: unknown[]) => console.log("##", ...a.map((x) => (typeof x === "string" ? x : JSON.stringify(x) ?? "-").replace(/\n/g, "⏎")));
const show = (f: Files) => Object.entries(f).map(([p, t]) => `${p === p.normalize("NFC") ? "C" : "D"}:${p.normalize("NFC").split("/").slice(-1)}=${t.trim()}`).sort().join(" | ");
const keyOf = (kind: Kind) => (p: string) => fold(kind, p);
async function mk(kind: Kind, head: Files, v: (typeof V2)["new"]) {
  const gh = new FakeGitHub(); await gh.init(head); const backend = new FoldingBackend(kind), fs = createGitFs(backend, { steadyGitDir: true }), store = new GitFsFileStore(backend);
  await fs.promises.mkdir("/works"); await fs.promises.mkdir(DIR); await git.init({ fs, dir: DIR, defaultBranch: "main" }); const fetch = () => gh.serveFetch(fs as never, DIR, undefined); await fetch();
  await git.writeRef({ fs, dir: DIR, ref: "refs/heads/main", value: gh.head, force: true }); await git.writeRef({ fs, dir: DIR, ref: "HEAD", value: "refs/heads/main", symbolic: true, force: true });
  await git.checkout({ fs, dir: DIR, ref: "main", force: true }); // 本物の取り寄せと同じ部品で置く
  const io = { fs, dir: DIR, store, storeDir: WORK };
  const text = (p: string) => fs.promises.readFile(`${DIR}/${p}`, "utf8").catch(() => undefined) as Promise<string | undefined>;
  const write = async (p: string, t: string) => { await noteTouched(fs, DIR, p); await fs.promises.writeFile(`${DIR}/${p}`, utf8(t)); };
  const del = async (p: string) => { await fs.promises.unlink(`${DIR}/${p}`); await noteDeleted(fs, DIR, p); };
  const send = async (filter?: (p: string) => boolean) => { const r = await v.p.pushWork({ fs, dir: DIR, owner: "o", repo: "r", branch: "main", token: "tkn", message: "m", author, touched: await readTouched(fs, DIR), ...(filter ? { filter } : {}), fetcher: gh.fetch, apiBase: "https://api.test", adopt: fetch, confirmMassDelete: async () => true }).catch((e) => ({ kind: "投げた " + e.message }) as never); if (r.kind === "pushed" && (r as { adopted: boolean }).adopted) await forgetTouched(fs, DIR); return r; };
  const receive = async () => v.c.integrateIncoming({ ...io, touched: await readTouched(fs, DIR) });
  const headFiles = async () => { const out = new Map<string, string>(); const h = await git.resolveRef({ fs, dir: DIR, ref: "HEAD" }); for (const p of await git.listFiles({ fs, dir: DIR, ref: h })) out.set(p, new TextDecoder().decode((await git.readBlob({ fs, dir: DIR, oid: h, filepath: p })).blob)); return out; };
  const disk = async () => { const out = new Map<string, string>(); const walk = async (rel: string): Promise<void> => { for (const n of await fs.promises.readdir(`${DIR}${rel && "/" + rel}`) as string[]) { if (n.startsWith(".")) continue; const p = rel ? `${rel}/${n}` : n; if ((await fs.promises.stat(`${DIR}/${p}`)).isDirectory()) await walk(p); else out.set(p, (await text(p))!); } }; await walk(""); return out; };
  const stale = async () => { const s: string[] = []; await git.walk({ fs, dir: DIR, trees: [git.TREE({ ref: "HEAD" }), git.STAGE()], map: async (p, [a, b]) => { if (p === "." || (await a?.type()) === "tree" || (await b?.type()) === "tree") return; if ((await a?.oid()) !== (await b?.oid())) s.push(p); } }); return s; };
  return { gh, backend, fs, store, io, fetch, text, write, del, send, receive, headFiles, disk, stale, state: () => v.s.readWorkSync(fs, "灯台_確認用", "/works") };
}
const P2S: [Kind, string, string][] = [["ios", NFC, NFD], ["simulator", "本文/Ep1.txt", "本文/ep1.txt"], ["ios", "がけ/第1話.txt".normalize("NFC"), "がけ/第1話.txt".normalize("NFD")]];
const O = ["本文/第2話.txt", "本文/第3話.txt", "他/第4話.txt"].map((p) => p.normalize("NFC"));
test("U1 ほかの話を足す・直す・消す・改名、失敗→やり直し", async () => {
  for (const [kind, a, b] of P2S) for (const op of ["足す", "直す", "消す", "改名", "同じフォルダーへ足す"]) for (const fail of ["", "blob", "tree", "update_ref", "mangle", "adopt"]) {
    const head: Files = { [a]: "あ\n", [b]: "び\n", [O[0]!]: "二\n", [O[1]!]: "三\n" }; const w = await mk(kind, head, V2.new); const want = { ...head };
    if (op === "足す") { await w.write("本文/新.txt", "新\n").catch(async () => { await w.fs.promises.mkdir(`${DIR}/本文`); await w.write("本文/新.txt", "新\n"); }); want["本文/新.txt"] = "新\n"; }
    if (op === "同じフォルダーへ足す") { const p = a.slice(0, a.lastIndexOf("/")) + "/新.txt"; await w.write(p, "新\n"); want[p] = "新\n"; }
    if (op === "直す") { await w.write(O[0]!, "二直\n"); want[O[0]!] = "二直\n"; } if (op === "消す") { await w.del(O[0]!); delete want[O[0]!]; }
    if (op === "改名") { await w.write("本文/改.txt", "二\n"); await w.del(O[0]!); delete want[O[0]!]; want["本文/改.txt"] = "二\n"; }
    const out: string[] = []; if (fail) { if (fail === "mangle") w.gh.mangleBlob = (x) => new Uint8Array([...x, 32]); else if (fail !== "adopt") w.gh.failAt = { [fail]: 500 }; out.push((await w.send()).kind); w.gh.mangleBlob = undefined; w.gh.failAt = {}; }
    const r = await w.send(); out.push(r.kind); const got = await w.gh.files(); const ok = JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want).sort());
    const again = (await w.send()).kind, st = await w.stale(), s = await w.state();
    if (!ok || st.length || again !== "nothing_to_push" || s!.unsent.length + s!.otherCount) log("U1悪", kind, op, fail, out, again, "古い索引", st, show(got), s); }
  log("U1 済み");
}, 120000);
let seed = 1; const pick = <T,>(from: readonly T[]): T => from[(seed = (seed * 1103515245 + 12345) % 2147483648) % 9973 % from.length]!;
test("U2 でたらめ", async () => {
  const sum: Record<string, number[]> = {}, ex: string[] = []; const ends: Record<string, number> = {};
  for (let n = 0; n < 1600; n++) { const s0 = (5 * 7919 + n * 104729) % 2147483648; const res: string[][] = [];
    for (const [vi, v] of [V2.new, V2.old].entries()) { seed = s0; const tags: string[] = []; res.push(tags); const [kind, a, b] = pick(P2S); const k = keyOf(kind); const VV = ["い\n", "ろ\n", "は\n"];
      let gh: Files = { [a]: pick(VV), [b]: pick(VV), [O[0]!]: "二\n", [O[1]!]: "三\n", [O[2]!]: "四\n" }; if (pick([0, 0, 0, 1])) delete gh[pick([a, b])]; const w = await mk(kind, gh, v); const ids: string[] = [show(gh), "端末=" + (await w.text(a))]; let j = 0;
      const check = async (at: string) => { const s = (await w.state())!; const d = await w.disk(), h = await w.headFiles(); const lost: string[] = [];
        for (const [p, t] of d) { const hs = [...h].filter(([q]) => k(q) === k(p)); if (!hs.some(([, x]) => x === t)) lost.push("未送信 " + p.normalize("NFC")); } for (const q of h.keys()) if (![...d.keys()].some((p) => k(p) === k(q))) lost.push("消した " + q.normalize("NFC"));
        const c = s.unsent.length + s.otherCount; if (lost.length && c === 0) tags.push("送っていない字があるのに0件"); if (new Set(lost).size > c) tags.push("数え落とし"); if (new Set([...d.keys()].map(k)).size && new Set(lost.map((x) => k(x))).size < c) tags.push("数えすぎ");
        const rm = await checkRemovable({ ...w.store, readFile: (p: string) => w.store.readFile(`works/${p}`), listFiles: (p: string) => w.store.listFiles(`works/${p}`), listEntries: (p: string) => w.store.listEntries(`works/${p}`) } as never, w.fs, "灯台_確認用", "/works").catch(() => ({ ok: false })); if (vi === 0 && rm.ok && lost.length) tags.push("未送信があるのに外せる"); if (vi === 0 && rm.ok) ends["外せる"] = (ends["外せる"] ?? 0) + 1; void at; };
      const steps = 2 + pick([0, 1, 2, 3, 4]);
      for (let i = 0; i < steps; i++) { const op = pick(["組を書く", "組をもう片方に", "組を消す", "ほか直す", "ほか消す", "ほか足す", "送る", "送る", "失敗して送る", "GHほか→受信", "GH組→受信", "受信中断", "フォルダーだけ送る"]); ids.push(op); const now = await w.text(a);
        if (op === "組を書く" && now !== undefined) await w.write(a, `書${i}\n`); if (op === "組をもう片方に" && now !== undefined) await w.write(a, [...Object.entries(gh)].filter(([p]) => k(p) === k(a)).map(([, t]) => t).find((t) => t !== now) ?? now); if (op === "組を消す" && now !== undefined) await w.del(a);
        const o = pick(O); if (op === "ほか直す") await w.write(o, `他${i}\n`); if (op === "ほか消す" && (await w.text(o)) !== undefined) await w.del(o); if (op === "ほか足す") await w.write(`本文/新${i}.txt`, "新\n").catch(() => undefined);
        if (op.includes("送る")) { if (op.startsWith("失敗")) w.gh.failAt = { [pick(["blob", "tree", "update_ref"])]: 500 } as never; const before = await w.gh.files(), d0 = await w.text(a); const f = op.startsWith("フォルダー") ? (p: string) => p.startsWith("本文/") : undefined; const r = await w.send(f); w.gh.failAt = {}; ids.push("=" + r.kind); ends[r.kind + (vi ? "・前" : "・今")] = (ends[r.kind + (vi ? "・前" : "・今")] ?? 0) + 1;
          if (/投げた/.test(r.kind) || (r.kind === "failed" && !op.startsWith("失敗"))) tags.push("送信の失敗 " + JSON.stringify((r as { error?: unknown }).error ?? r.kind)); const after = await w.gh.files();
          const pair = [a, b].filter((p) => p in before); const clash = new Set(pair.map((p) => before[p])).size > 1; if (r.kind === "pushed" && clash && pair.some((p) => after[p] !== before[p])) tags.push("違う2つが替わった"); if (!clash && r.kind === "pushed" && pair.some((p) => after[p] !== before[p] && after[p] !== d0)) tags.push("組が別の中身"); if (r.kind === "pushed") { gh = after; const st = await w.stale(); if (st.length) tags.push("古い索引"); } }
        if (op.includes("受信")) { const nx: Record<string, string | null> = op.startsWith("GH組") ? (pick([0, 1]) ? { [pick([a, b])]: null } : { [pick([a, b])]: pick(VV) }) : { [pick(O)]: `G${++j}\n`, ...(op === "受信中断" ? { [pick([a, b])]: pick([...VV, null]), "話/終.txt": `終${j}\n` } : {}) }; for (const p of Object.keys(nx)) if (nx[p] === null && !(p in (await w.gh.files()))) delete nx[p]; if (!Object.keys(nx).length) continue; await w.gh.commitFiles(nx); await w.fetch(); gh = await w.gh.files(); ids.push(show(gh));
          const ow = w.store.writeFile.bind(w.store); if (op === "受信中断") w.store.writeFile = (async (p: string, x: never, y: never) => { if (p.includes("終")) throw new Error("止"); return ow(p, x, y); }) as never;
          const d0 = await w.disk(), h0 = await w.headFiles(); let r = await w.receive().catch(() => ({ kind: "止" }) as never) as Awaited<ReturnType<typeof w.receive>>; w.store.writeFile = ow as never; let q = 0, asked = false; while (r.kind === "conflicts" && q++ < 8) { asked = true; const m = (await v.c.readConflict({ ...w.io, touched: await readTouched(w.fs, DIR), path: r.plan.undecided[0]!.path }))!; await v.c.applyConflictChoice({ ...w.io, touched: await readTouched(w.fs, DIR), material: m, choice: pick(["ours", "theirs"] as const) }); r = await w.receive(); } ids.push("=" + r.kind); ends["受" + r.kind + (vi ? "・前" : "・今")] = (ends["受" + r.kind + (vi ? "・前" : "・今")] ?? 0) + 1;
          if (r.kind === "integrated" && (await w.stale()).length) tags.push("受信後の古い索引");
          if (!asked) { const d1 = await w.disk(); for (const [p, t] of d0) if (![...h0].some(([q2, x]) => k(q2) === k(p) && x === t) && d1.get(p) !== t) tags.push("訊かずに書きかけが消えた"); } }
        await check(op); }
      if (vi === 0 && tags.length) ex.push([...new Set(tags)].join("・") + " :: " + ids.join(" → ")); for (const t of new Set(tags)) (sum[t] ??= [0, 0])[vi]!++; }
    if (res[0]!.some((t) => !res[1]!.includes(t))) { const t = res[0]!.find((x) => !res[1]!.includes(x))!; ex[ex.length - 1] = "【新しく " + t + "】" + ex[ex.length - 1]; } }
  log("U2 [今,前]", sum, ends); const fresh = ex.filter((x) => x.startsWith("【")); log("新しく", String(fresh.length)); for (const x of fresh.slice(0, 8)) log(x); for (const x of ex.filter((y) => !y.startsWith("【")).slice(0, 5)) log("前にも", x);
}, 900000);
test("U3 組の無い作品", async () => {
  const names = ["がけ/第1話.txt", "がけ/第2話.txt", "がけ/ぷろ.txt", "設定/が.json", "他/本文/第1話.txt"].map((p) => p.normalize("NFC")); let diff = 0, c = 0; seed = 1; let first = "";
  for (let n = 0; n < 200; n++) { const start = seed, outs: string[] = [];
    for (const [kind, v] of [["android", V2.old], ["android", V2.new], ["ios", V2.new], ["ios", V2.old], ["simulator", V2.new]] as const) { seed = start; const some = (): Files => Object.fromEntries(names.flatMap((p) => (pick([true, true, false]) ? [[p, pick(['{"a":1}\n', '{"b":2}\n'])]] : []))); const head = { ...some(), "x.txt": "x\n" }; const w = await mk(kind, head, v); const res: unknown[] = [];
      for (const p of names) { const a = pick(["無", "無", "書", "消"]); if (a === "書") await w.write(p, '{"z":9}\n').catch(() => undefined); if (a === "消" && (await w.text(p)) !== undefined) await w.del(p); }
      const st = async () => { const s = (await w.state())!; return [s.unsent.map((u) => [u.path, u.deleted]), s.otherCount]; }; res.push(await st()); if (pick([true, false])) { const now = await w.gh.files(); await w.gh.commitFiles({ ...Object.fromEntries(Object.keys(now).map((p) => [p, null])), ...some(), "x.txt": "y\n" }); await w.fetch(); let r = await w.receive(), q = 0; res.push(r.kind); while (r.kind === "conflicts" && q++ < 9) { c++; const m = (await v.c.readConflict({ ...w.io, path: r.plan.undecided[0]!.path }))!; await v.c.applyConflictChoice({ ...w.io, material: m, choice: pick(["ours", "theirs"] as const) }); r = await w.receive(); } res.push(r.kind, await st()); }
      res.push((await w.send()).kind, await st(), Object.entries(await w.gh.files()).sort(), [...(await w.disk())].sort(), await w.stale()); outs.push(JSON.stringify(res)); }
    if (new Set(outs).size > 1) { diff++; first ||= outs.join("\n"); } }
  log("U3 競合", String(c), "違い", String(diff), first.slice(0, 1500));
}, 900000);
