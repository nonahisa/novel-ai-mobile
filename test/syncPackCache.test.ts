import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { planIncoming } from "../src/platform/syncConflict";
import { collectChanges } from "../src/platform/workPush";
import { readWorkSync } from "../src/platform/workSync";

/**
 * **書庫の下調べで pack を読み直さない**（2026-12-05 iPad 0.2.59。引継ぎ書 261章）。
 *
 * iPad で［全体同期］を押すと「同期しています…」のまま26分終わらなかった。開いたときの自動の取得が novels（18作品の書庫）を
 * 受信したあと、取り込みの下調べ（`planIncoming`）から先へ進まず、どのファイルも書かれなかった。
 *
 * isomorphic-git は、呼ぶたびに `cache` を渡さないと、pack の索引（.idx）と中身（.pack）を呼ぶたびに読み直す。下調べは版の木を
 * 1つずつ開く（`readTree` を木の数だけ呼ぶ）ので、作品が多いほど、pack の数 × 木の数だけ読み直す。端末ではファイルを1つ読むたびに
 * 橋を渡るので、これが何十分にもなる。1回の仕事のあいだは同じ `cache` を渡し、pack を読むのを数回に収める。
 * 作品は作り物（`_確認用`）だけ
 */

type Fs = ReturnType<typeof createGitFs>;
const DIR = "/works/書庫_確認用";
const WORKS = 18;
const enc = (text: string) => new TextEncoder().encode(text);

/** pack・索引を読んだ回数を数える fs */
function counting(fs: Fs): { fs: Fs; reads: () => number; reset: () => void } {
  let count = 0;
  const readFile = fs.promises.readFile.bind(fs.promises);
  const promises = new Proxy(fs.promises, {
    get(target, key, receiver) {
      if (key === "readFile")
        return (path: string, options?: unknown) => {
          if (/\/objects\/pack\/pack-[0-9a-f]+\.(pack|idx)$/.test(path)) count += 1;
          return (readFile as (p: string, o?: unknown) => Promise<unknown>)(path, options);
        };
      return Reflect.get(target, key, receiver);
    },
  });
  return { fs: { ...fs, promises } as Fs, reads: () => count, reset: () => (count = 0) };
}

async function write(fs: Fs, path: string, text: string): Promise<void> {
  const parts = path.split("/");
  let folder = DIR;
  for (const part of parts.slice(0, -1)) {
    folder = `${folder}/${part}`;
    await fs.promises.mkdir(folder).catch(() => undefined);
  }
  await fs.promises.writeFile(`${DIR}/${path}`, enc(text));
}

async function commitAll(fs: Fs, message: string): Promise<string> {
  for (const [path, , work] of await git.statusMatrix({ fs, dir: DIR })) {
    if (work === 0) await git.remove({ fs, dir: DIR, filepath: path });
    else await git.add({ fs, dir: DIR, filepath: path });
  }
  return git.commit({ fs, dir: DIR, message, author: { name: "試し", email: "t@example.com" } });
}

/** ばらの中身を全部1つの pack にまとめ、ばらを消す（取得のあとの端末の .git と同じく、中身は pack にしか無い） */
async function packEverything(fs: Fs, oids: string[]): Promise<void> {
  const { filename } = await git.packObjects({ fs, dir: DIR, oids, write: true });
  await git.indexPack({ fs, dir: DIR, filepath: `.git/objects/pack/${filename}` });
  for (const dir of (await fs.promises.readdir(`${DIR}/.git/objects`)) as string[]) {
    if (!/^[0-9a-f]{2}$/.test(dir)) continue;
    for (const file of (await fs.promises.readdir(`${DIR}/.git/objects/${dir}`)) as string[]) await fs.promises.unlink(`${DIR}/.git/objects/${dir}/${file}`);
  }
}

async function allOids(fs: Fs, commit: string): Promise<string[]> {
  const out = new Set<string>([commit]);
  const { commit: body } = await git.readCommit({ fs, dir: DIR, oid: commit });
  const walk = async (tree: string): Promise<void> => {
    out.add(tree);
    for (const entry of (await git.readTree({ fs, dir: DIR, oid: tree })).tree) {
      if (entry.type === "tree") await walk(entry.oid);
      else out.add(entry.oid);
    }
  };
  await walk(body.tree);
  return [...out];
}

/** 18作品の書庫。手元の版（HEAD）と、あちらで1話だけ書き足した版（refs/remotes/origin/main）。どちらも pack の中だけ */
async function library(): Promise<Fs> {
  const fs = createGitFs(new MemoryGitFsBackend());
  await fs.promises.mkdir("/works").catch(() => undefined);
  await fs.promises.mkdir(DIR);
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  for (let n = 1; n <= WORKS; n++) {
    const work = `作品${n}_確認用`;
    await write(fs, `${work}/.aiwriter/config.json`, JSON.stringify({ workTitle: work }));
    await write(fs, `${work}/本文/第1章/第1話.txt`, `第${n}作の一話。\n`);
    await write(fs, `${work}/本文/第1章/第2話.txt`, `第${n}作の二話。\n`);
    await write(fs, `${work}/設定/characters/人物.json`, "{}\n");
  }
  const base = await commitAll(fs, "手元");
  await write(fs, "作品1_確認用/本文/第1章/第2話.txt", "第1作の二話。パソコンで書き足した。\n");
  const theirs = await commitAll(fs, "GitHub");
  // 作業の木と HEAD は手元の版へ戻し、あちらの版は取ってきた版として置く
  await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: theirs, force: true });
  await git.writeRef({ fs, dir: DIR, ref: "refs/heads/main", value: base, force: true });
  await git.checkout({ fs, dir: DIR, ref: "main", force: true });
  await packEverything(fs, [...new Set([...(await allOids(fs, base)), ...(await allOids(fs, theirs))])]);
  return fs;
}

describe("書庫の下調べで pack を読み直さない（2026-12-05 iPad の全体同期が終わらなかった）", () => {
  test("取り込みの下調べ（planIncoming）が pack を読むのは数回まで（作品の数・木の数に比例しない）", async () => {
    const { fs, reads } = counting(await library());
    const plan = await planIncoming({ fs, dir: DIR });
    expect(plan.entries.map((entry) => [entry.path, entry.kind])).toEqual([["作品1_確認用/本文/第1章/第2話.txt", "theirs_only"]]);
    // .idx と .pack を1回ずつ（念のため幾らか余らせる）。前は木の数（約 18 × 5 × 2）だけ読み直していた
    expect(reads()).toBeLessThanOrEqual(6);
  });

  test("送っていない変更の数え（collectChanges・readWorkSync）も、pack を読むのは数回まで", async () => {
    const lib = counting(await library());
    await write(lib.fs, "作品3_確認用/本文/第1章/第1話.txt", "第3作の一話。書き足した。\n");
    lib.reset();
    expect((await collectChanges(lib.fs, DIR)).map((change) => change.path)).toEqual(["作品3_確認用/本文/第1章/第1話.txt"]);
    expect(lib.reads()).toBeLessThanOrEqual(6);
    lib.reset();
    const state = await readWorkSync(lib.fs, "書庫_確認用/作品3_確認用", "/works");
    expect(state?.unsent.map((file) => file.path)).toEqual(["書庫_確認用/作品3_確認用/本文/第1章/第1話.txt"]);
    expect(lib.reads()).toBeLessThanOrEqual(6);
  });
});
