import git from "isomorphic-git";
import type { createGitFs } from "./gitFs";
import { gitCache } from "./gitCache";
import { splitStorePath } from "./touchedPaths";

/**
 * **アプリの操作で消した物の控え**（引継ぎ書 377章。2026-12-24）。端末から無くなった物は、アプリが消したのか、保存の途中・取り寄せの途中で
 * 無くなったのか、見ただけでは分からない。アプリが消したときにここへ控え、**控えに無い物が無くなっていたら、1つでも訊いてから送る**（`workPush.ts`）。
 *
 * - 置き場はリポジトリの `.git/novelai-deleted.json`（端末の中だけ。送らない）。道と、消したときの前の版の中身の名前を対にする。
 *   前の版が進んで中身の名前が替わったら、控えは効かない（作り直した物が、あとで勝手に無くなったとき）
 * - 消し終えてから控える。控えられなければ、送るときに訊くだけ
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

async function headOid(fs: GitFs, dir: string, path: string): Promise<string | undefined> {
  try {
    const head = await git.resolveRef({ fs, dir, ref: "HEAD" });
    return (await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath: path })).oid;
  } catch {
    return undefined;
  }
}

/** 消した物を控える（前の版に無い物・git でない作品は控えない） */
export async function noteDeleted(fs: GitFs, dir: string, path: string): Promise<void> {
  const key = path.normalize("NFC");
  const oid = await headOid(fs, dir, key);
  if (!oid) return;
  await fs.promises.writeFile(`${dir}/.git/${FILE}`, JSON.stringify({ ...(await readDeleted(fs, dir)), [key]: oid }));
}

/** `paths` のうち、アプリが消した控えの無い物 */
export async function withoutRecord(fs: GitFs, dir: string, head: string, paths: readonly string[]): Promise<string[]> {
  if (paths.length === 0) return [];
  const deleted = await readDeleted(fs, dir);
  const out: string[] = [];
  for (const path of paths) {
    const noted = deleted[path.normalize("NFC")];
    const now = noted && (await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath: path }).then(({ oid }) => oid, () => undefined));
    if (!noted || noted !== now) out.push(path);
  }
  return out;
}

/** 送れたら控えを消す（`keep` が true の道は残す。書庫の中のほかの作品の分） */
export async function forgetDeleted(fs: GitFs, dir: string, keep: (path: string) => boolean = () => false): Promise<void> {
  const deleted = await readDeleted(fs, dir);
  const left = Object.fromEntries(Object.entries(deleted).filter(([path]) => keep(path)));
  if (Object.keys(left).length === Object.keys(deleted).length) return;
  if (Object.keys(left).length === 0) await fs.promises.unlink(`${dir}/.git/${FILE}`).catch(() => undefined);
  else await fs.promises.writeFile(`${dir}/.git/${FILE}`, JSON.stringify(left));
}

/** 1つずつ並べて控える係 */
export function createDeletedRecorder(fs: GitFs, base = ""): (storePath: string) => Promise<void> {
  let queue: Promise<void> = Promise.resolve();
  return (storePath) => {
    const split = splitStorePath(storePath);
    if (!split) return queue;
    const run = () => noteDeleted(fs, `${base}/${split.repo}`, split.path).catch(() => undefined);
    queue = queue.then(run, run);
    return queue;
  };
}
