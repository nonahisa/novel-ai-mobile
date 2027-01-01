import git from "isomorphic-git";
import { AIWRITER_DIR, CONFIG_FILE } from "../shared";
import { noteFailure } from "./failureLog";
import { gitCache } from "./gitCache";
import type { createGitFs } from "./gitFs";
import { checkLearningRepo, learningPathOf, learningWorkUid, type LearningRepo } from "./learningShare";

/**
 * **学習した文字変換を、原稿と一緒に運ぶ**（辞書連携②の2つ目。`docs/辞書連携の作り方.md`）。守りは `learningShare.ts`。
 *
 * - 中身を合わせるのは Rittoku IME のエンジン。ここは運ぶだけで、写しの中身は作り替えない
 * - **端末ごとの入り切り**（はじめは切。D0329）。切のあいだは、書かない・読まない・GitHub に確かめない
 * - 読むのは、作業の木の写しでなく HEAD の版の中身（受信が途中で止まると、作業の木には取り下げられた写しが残りうる）
 * - どこで失敗しても、原稿の送信・受信は止めない
 */
export interface LearningEngine {
  /** 書き出しと受け取りができるエンジンか。できないあいだは、画面に何も出さない */
  canSync(): Promise<boolean>;
  /** この端末で学習した、作品1つの分。`device` は端末の番号、`lines` は中の行の数 */
  exportWork(workUid: string): Promise<{ device: string; text: string; lines: number }>;
  /** ほかの端末の写しを足す（自分の分・もう在る分は、エンジンが飛ばす） */
  importWork(workUid: string, text: string): Promise<void>;
}

type GitFs = ReturnType<typeof createGitFs>;

/** 入・切・まだ訊いていない */
export type LearningSwitch = "on" | "off" | undefined;
const SWITCH_KEY = "novelai.learningSync";

export function readLearningSwitch(storage: Pick<Storage, "getItem"> | undefined): LearningSwitch {
  try {
    const value = storage?.getItem(SWITCH_KEY);
    return value === "on" || value === "off" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** 覚えられなければ投げる（入にしたつもりで切のまま、切にしたつもりで入のままにしない） */
export function writeLearningSwitch(storage: Pick<Storage, "setItem">, value: "on" | "off"): void {
  storage.setItem(SWITCH_KEY, value);
}

/** 作品のリポジトリ（`prefix` は書庫の中の作品の `作品/`） */
export interface LearningPlace {
  dir: string;
  prefix: string;
  owner: string;
  repo: string;
}

/** 作品がいま同期できるか。`no_uid` は、作品の番号が `config.json` に無い */
export type LearningState = LearningRepo | "no_uid";

const uidAt = async (fs: GitFs, { dir, prefix }: Pick<LearningPlace, "dir" | "prefix">): Promise<string | undefined> => {
  try {
    return learningWorkUid((await fs.promises.readFile(`${dir}/${prefix}${AIWRITER_DIR}/${CONFIG_FILE}`, "utf8")) as string);
  } catch {
    return undefined;
  }
};

export async function learningStateOf(fs: GitFs, place: LearningPlace, token: string, check: typeof checkLearningRepo = checkLearningRepo): Promise<LearningState> {
  const repo = await check({ owner: place.owner, repo: place.repo, token });
  return repo === "private" && !(await uidAt(fs, place)) ? "no_uid" : repo;
}

/** 送る作品（書庫の同期では、中の作品の全部。`prefixes` は作品ごとの `prefix`） */
export type LearningSend = Omit<LearningPlace, "prefix"> & { prefixes: readonly string[] };

/**
 * 送る直前に、この端末の写しを作品のフォルダーへ書き直し、その道を返す（作品ごとに1つ）。同期できない作品・学習がまだ無い作品の分は無い
 * （作品のフォルダーには何も書かない）。公開範囲はリポジトリに1つなので、1回だけ確かめる
 */
export async function prepareLearning(fs: GitFs, place: LearningSend, token: string, engine: LearningEngine, check: typeof checkLearningRepo = checkLearningRepo): Promise<string[]> {
  const works: { prefix: string; uid: string }[] = [];
  for (const prefix of place.prefixes) {
    const uid = await uidAt(fs, { dir: place.dir, prefix });
    if (uid) works.push({ prefix, uid });
  }
  if (works.length === 0 || !(await engine.canSync())) return [];
  if ((await check({ owner: place.owner, repo: place.repo, token })) !== "private") return [];
  const paths: string[] = [];
  for (const { prefix, uid } of works) {
    try {
      const path = await writeOwnCopy(fs, place.dir, prefix, uid, engine);
      if (path) paths.push(path);
    } catch (error) {
      // 1つの作品で失敗しても、ほかの作品の分は送る
      noteFailure("学習した文字変換の同期（送信の準備）", error);
    }
  }
  return paths;
}

async function writeOwnCopy(fs: GitFs, dir: string, prefix: string, uid: string, engine: LearningEngine): Promise<string | undefined> {
  const { device, text, lines } = await engine.exportWork(uid);
  const path = learningPathOf(prefix, device);
  if (!path) return undefined;
  const at = `${dir}/${path}`;
  // 学習がまだ無ければ、空の写しを増やさない。前に送った写しが在れば、消去のあとの中身にそろえる
  if (lines === 0 && !(await fs.promises.stat(at).then(() => true, () => false))) return undefined;
  const folder = at.slice(0, at.lastIndexOf("/"));
  await fs.promises.mkdir(folder).catch((error: unknown) => {
    if ((error as { code?: string }).code !== "EEXIST") throw error;
  });
  await fs.promises.writeFile(at, new TextEncoder().encode(text));
  return path;
}

/** HEAD の版に在る写しを、エンジンに足す。`seen` に在る中身は飛ばす（同じ起動のあいだ、同じ物を渡し直さない）。足した写しの数を返す */
export async function receiveLearning(fs: GitFs, place: Pick<LearningPlace, "dir" | "prefix">, engine: LearningEngine, seen: Set<string>): Promise<number> {
  const uid = await uidAt(fs, place);
  if (!uid || !(await engine.canSync())) return 0;
  const head = await git.resolveRef({ fs, dir: place.dir, ref: "HEAD" }).catch(() => undefined);
  if (!head) return 0;
  const folder = `${place.prefix}${AIWRITER_DIR}/ime`;
  const found = await git.readTree({ fs, cache: gitCache(fs), dir: place.dir, oid: head, filepath: folder }).catch((error: unknown) => {
    if ((error as { code?: string }).code === "NotFoundError") return undefined;
    throw error;
  });
  let count = 0;
  for (const entry of found?.tree ?? []) {
    const key = `${uid}/${entry.oid}`;
    if (entry.type !== "blob" || seen.has(key) || learningPathOf("", entry.path.replace(/\.jsonl$/, "")) !== `${AIWRITER_DIR}/ime/${entry.path}`) continue;
    try {
      const { blob } = await git.readBlob({ fs, cache: gitCache(fs), dir: place.dir, oid: entry.oid });
      await engine.importWork(uid, new TextDecoder().decode(blob));
      seen.add(key);
      count++;
    } catch (error) {
      // 1つ読めなくても、ほかの端末の分は足す。次に開いたときに、もう一度
      noteFailure("学習した文字変換の同期（読み込み）", error);
    }
  }
  return count;
}
