import git from "isomorphic-git";
import type { createGitFs } from "./gitFs";
import { gitCache } from "./gitCache";
import { RECOVERY_DIRECTORY_NAME } from "./textFile";
import { splitStorePath } from "./touchedPaths";

/**
 * **アプリの操作で消した物の控え**（引継ぎ書 377章。2026-12-24）。端末から無くなった物は、アプリが消したのか、保存の途中・取り寄せの途中で
 * 無くなったのか、見ただけでは分からない。アプリが消したときにここへ控え、**控えに無い物が無くなっていたら、1つでも訊いてから送る**（`workPush.ts`）。
 *
 * - 置き場はリポジトリの `.git/novelai-deleted.json`（端末の中だけ。送らない）。道と、消したときの版（HEAD）の名前を対にする。
 *   送るときに、その版と今の版で中身が同じかを照らし、違えば効かない（作り直して送った物が、あとで勝手に無くなったとき）
 * - **同じ道にもう一度書いたら、控えを消す**（［GitHub から戻す］などで戻した物が、あとで勝手に無くなったとき）
 * - 消し終えてから控える。控えられなければ、送るときに訊くだけ。控えるときは中身を読まない（書庫の大きい pack をメモリーに載せない）
 */
type GitFs = ReturnType<typeof createGitFs>;

const FILE = "novelai-deleted.json";

export async function readDeleted(fs: GitFs, dir: string): Promise<Record<string, string>> {
  try {
    const parsed = JSON.parse((await fs.promises.readFile(`${dir}/.git/${FILE}`, "utf8")) as string) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

/** 消した物を控える（版の無い作品・git でない作品は控えない） */
export async function noteDeleted(fs: GitFs, dir: string, path: string): Promise<void> {
  if (path.split("/").includes(RECOVERY_DIRECTORY_NAME)) return; // 退避は送らない。保存のたびに古い物を片づけるので、ここで抜ける
  const head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  await writeDeleted(fs, dir, { ...(await readDeleted(fs, dir)), [path.normalize("NFC")]: head });
}

async function writeDeleted(fs: GitFs, dir: string, deleted: Record<string, string>): Promise<void> {
  if (Object.keys(deleted).length > 0) await fs.promises.writeFile(`${dir}/.git/${FILE}`, JSON.stringify(deleted));
  else await fs.promises.unlink(`${dir}/.git/${FILE}`).catch(() => undefined);
}

/** `paths` のうち、アプリが消した控えの無い物 */
export async function withoutRecord(fs: GitFs, dir: string, head: string, paths: readonly string[]): Promise<string[]> {
  if (paths.length === 0) return [];
  const deleted = await readDeleted(fs, dir);
  const out: string[] = [];
  for (const path of paths) {
    const commit = deleted[path.normalize("NFC")];
    const at = (oid: string) => git.readBlob({ fs, cache: gitCache(fs), dir, oid, filepath: path }).then((found) => found.oid, () => undefined);
    const then = commit && (await at(commit));
    if (!then || then !== (await at(head))) out.push(path);
  }
  return out;
}

/** 送れたら控えを消す（`keep` が true の道は残す。書庫の中のほかの作品の分） */
export async function forgetDeleted(fs: GitFs, dir: string, keep: (path: string) => boolean = () => false): Promise<void> {
  const deleted = await readDeleted(fs, dir);
  const left = Object.fromEntries(Object.entries(deleted).filter(([path]) => keep(path)));
  if (Object.keys(left).length === Object.keys(deleted).length) return;
  await writeDeleted(fs, dir, left);
}

/**
 * 1つずつ並べて控える係。`makeFs` は控えるたびに呼ぶ（置き場を持ち続けると、読んだ物もアプリを閉じるまで残る）
 */
export function createDeletedRecorder(makeFs: () => GitFs, base = ""): { deleted(storePath: string): Promise<void>; written(storePath: string): Promise<void> } {
  let queue: Promise<void> = Promise.resolve();
  /** リポジトリごとの、控えが在るかもしれない道（起こしてから1度だけ読む。書くたびにファイルを見に行かない） */
  const noted = new Map<string, Set<string>>();
  const run = (storePath: string, work: (fs: GitFs, dir: string, path: string, known: Set<string>) => Promise<void>) => {
    const split = splitStorePath(storePath);
    if (!split) return queue;
    const step = async () => {
      const fs = makeFs();
      const dir = `${base}/${split.repo}`;
      const known = noted.get(split.repo) ?? new Set(Object.keys(await readDeleted(fs, dir)));
      noted.set(split.repo, known);
      await work(fs, dir, split.path.normalize("NFC"), known);
    };
    queue = queue.then(step, step).catch(() => undefined);
    return queue;
  };
  return {
    deleted: (storePath) =>
      run(storePath, async (fs, dir, path, known) => {
        known.add(path);
        await noteDeleted(fs, dir, path);
      }),
    written: (storePath) =>
      run(storePath, async (fs, dir, path, known) => {
        if (!known.has(path)) return;
        await forgetDeleted(fs, dir, (one) => one !== path);
        known.delete(path);
      }),
  };
}
