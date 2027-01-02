import "./bufferShim";
import git, { Errors } from "isomorphic-git";
import { FileNotFoundError, dirname, joinStorePath, normalizeStorePath, type FileStore } from "./fileStore";
import { withoutRecord } from "./deletedPaths";
import { gitCache } from "./gitCache";
import type { createGitFs } from "./gitFs";
import { isKeptPath } from "./keptFiles";
import { forgetReceived } from "./receivedNote";
import type { RescueResult } from "./rescueLost";
import { readTouched } from "./touchedPaths";
import { isRecoveryPath } from "./workPush";
import { isLearningPath } from "./learningShare";

/**
 * **この端末から無くなったファイルを、前に同期したときの中身で戻す**（引継ぎ書 366章。2026-12-24 作者の答え「窓と同期の画面の両方」）。
 *
 * - 中身は、端末の git の最後の版（HEAD＝前に同期した GitHub の版）に在る。通信しない
 * - **戻すのは無くなった物だけ**。いま在る物には触れない（無いときだけ作る）
 * - 名前を替えただけの物は、無くなった物に数えない（同じ中身が、前の版に無く、アプリが書いた控えに在る名前で在る。［両方残す］の
 *   別ファイルは控えに無いので、これに当たらない）
 * - 在るかを調べられないときは投げる（在る話を「無い」とみなさない）
 */
type GitFs = ReturnType<typeof createGitFs>;

interface Where {
  store: FileStore;
  fs: GitFs;
  /** 作品か書庫（`作品`・`書庫`・`書庫/作品`）。この下だけを見る */
  root: string;
  base?: string;
}

const split = (root: string) => {
  const [repo = "", ...rest] = normalizeStorePath(root).split("/");
  return { repo, inside: rest.length > 0 ? `${rest.join("/")}/` : "" };
};

/** 無くなったファイル（リポジトリの中の道。名前の順）。git で持っていない・まだ版の無い作品は空 */
export async function listDeleted({ store, fs, root, base = "" }: Where): Promise<string[]> {
  const { repo, inside } = split(root);
  const dir = `${base}/${repo}`;
  let head: string;
  try {
    head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  } catch {
    return [];
  }
  const before = (await git.listFiles({ fs, cache: gitCache(fs), dir, ref: head })).filter((path) => path.startsWith(inside) && !isRecoveryPath(path) && !isLearningPath(path));
  const folders = new Map<string, string[]>();
  for (const path of before) {
    const folder = dirname(joinStorePath(repo, path));
    folders.set(folder, [...(folders.get(folder) ?? []), path]);
  }
  const known = new Set(before.map((path) => path.normalize("NFC")));
  const touched = new Set((await readTouched(fs, dir)).map((path) => path.normalize("NFC")));
  const gone: string[] = [];
  const added: string[] = [];
  for (const [folder, paths] of folders) {
    let names: string[];
    try {
      names = [...(await store.listFiles(folder))];
    } catch (error) {
      if (!(error instanceof FileNotFoundError)) throw error;
      names = [];
    }
    const present = new Set(names.map((name) => name.normalize("NFC")));
    for (const path of paths) {
      if (present.has(path.slice(path.lastIndexOf("/") + 1).normalize("NFC"))) continue;
      if (await missing(store, joinStorePath(repo, path))) gone.push(path);
    }
    const prefix = folder === repo ? "" : `${folder.slice(repo.length + 1)}/`;
    for (const name of names) if (!known.has(`${prefix}${name}`.normalize("NFC")) && touched.has(`${prefix}${name}`.normalize("NFC"))) added.push(`${folder}/${name}`);
  }
  if (gone.length === 0 || added.length === 0) return gone.sort();
  const renamed = new Set<string>();
  for (const path of added) renamed.add((await git.hashBlob({ object: await store.readFile(path) })).oid);
  const kept: string[] = [];
  for (const path of gone) if (!renamed.has((await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath: path })).oid)) kept.push(path);
  return kept.sort();
}

/** `paths` のうち、アプリの中で自分で削除した「別に残した内容」。復元の一覧で、初めは選ばない */
export async function keptDeletedHere({ fs, root, base = "" }: Omit<Where, "store">, paths: readonly string[]): Promise<Set<string>> {
  const kept = paths.filter(isKeptPath);
  if (kept.length === 0) return new Set();
  const dir = `${base}/${split(root).repo}`;
  const unknown = new Set(await withoutRecord(fs, dir, await git.resolveRef({ fs, dir, ref: "HEAD" }), kept));
  return new Set(kept.filter((path) => !unknown.has(path)));
}

/** 前に同期した版に在るファイルか（`path` は `root` から）。git で持っていない・まだ版の無い作品は false。調べられなければ投げる */
export async function wasSynced({ fs, root, base = "" }: Omit<Where, "store">, path: string): Promise<boolean> {
  const { repo, inside } = split(root);
  const dir = `${base}/${repo}`;
  let head: string;
  try {
    head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  } catch (error) {
    if (error instanceof Errors.NotFoundError) return false;
    throw error;
  }
  const wanted = `${inside}${path}`.normalize("NFC");
  return (await git.listFiles({ fs, cache: gitCache(fs), dir, ref: head })).some((one) => one.normalize("NFC") === wanted);
}

async function missing(store: FileStore, path: string): Promise<boolean> {
  try {
    await store.readFile(path);
    return false;
  } catch (error) {
    if (error instanceof FileNotFoundError) return true;
    throw error;
  }
}

/** 端末に残った新しい中身の調べ（`rescueLost.ts`）のあとで、前に同期した中身で戻してよい物を分ける。道はリポジトリの中の道 */
export interface RestorePlan {
  /** 残っていた中身で、もう戻った */
  back: string[];
  /** ［あとで］と答えた。戻さない */
  later: string[];
  /** 残っている中身を、書けない・読めなかった。古い中身で戻すと、残っている新しい字が二度と訊かれなくなるので、戻さない */
  stuck: string[];
  /** 前に同期した中身で戻す */
  wanted: string[];
}
export function planRestore(repo: string, paths: readonly string[], rescued: RescueResult, postponed: ReadonlySet<string>): RestorePlan {
  const plan: RestorePlan = { back: [], later: [], stuck: [], wanted: [] };
  for (const path of paths) {
    const full = `${repo}/${path}`.normalize("NFC");
    if (rescued.restored.includes(full)) plan.back.push(path);
    else if (postponed.has(full)) plan.later.push(path);
    else if (rescued.failed?.includes(full) || (rescued.again && rescued.unsure.includes(full))) plan.stuck.push(path);
    else plan.wanted.push(path);
  }
  return plan;
}

/** 戻したあとの1行。`unsent`：送っていない変更が残っているか（前に同期した中身で戻しただけなら、送る物は無い） */
export function restoredText(count: { restored: number; failed: number; later: number; stuck: number }, unsent: boolean): string {
  return [
    `${count.restored}件を戻しました`,
    ...(count.failed > 0 ? [`${count.failed}件は戻せませんでした`] : []),
    ...(count.later > 0 ? [`${count.later}件は［あとで］を選んだため、復元していません`] : []),
    ...(count.stuck > 0 ? [`${count.stuck}件は、端末に残っている内容を読み込めないか保存できないため、復元していません。もう一度お試しください`] : []),
    ...(unsent ? ["未送信の変更があります"] : []),
  ].join("。");
}

export interface RestoreResult {
  restored: string[];
  /** 戻せなかった物（書けない・その間に在るようになった） */
  failed: string[];
}

/** 渡した道（リポジトリの中の道）だけを戻す。`beforeWrite` は、アプリが書いたファイルの控え（`touchedPaths.ts`） */
export async function restoreDeleted({ store, fs, root, base = "" }: Where, paths: readonly string[], beforeWrite?: (storePath: string) => Promise<void>): Promise<RestoreResult> {
  const { repo } = split(root);
  const dir = `${base}/${repo}`;
  const head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  const result: RestoreResult = { restored: [], failed: [] };
  for (const path of paths) {
    const target = joinStorePath(repo, path);
    try {
      const { blob } = await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath: path });
      await store.createDirectory(dirname(target));
      await beforeWrite?.(target);
      await forgetReceived(fs, dir, head, path);
      await store.writeFile(target, blob, { mode: "create" });
      result.restored.push(path);
    } catch {
      result.failed.push(path);
    }
  }
  return result;
}
