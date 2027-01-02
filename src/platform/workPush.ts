import "./bufferShim";
import { hasLongMarkerLines } from "novel-ai-assistant/src/core/conflictMarkers";
import { gitCache } from "./gitCache";
import { fetchIncrementally } from "./fetchIncremental";
import git from "isomorphic-git";
import {
  pushViaGitHubApi,
  type ApiFetch,
  type CommitIdentity,
  type FileChange,
  type PushResult,
  type RepoRef,
} from "./githubCommitApi";
import { gitHttp } from "./gitHttp";
import { noteFailure } from "./failureLog";
import { isKeptPath } from "./keptFiles";
import { isLearningPath } from "./learningShare";
import { clashingNames, nameKeyOf } from "./sameFileNames";
import { noteSameStories, readSameStories } from "./sameStory";
import { withoutRecord } from "./deletedPaths";
import { massDeletion, type MassDeletion } from "./massDelete";
import { RECOVERY_DIRECTORY_NAME } from "./textFile";
import type { createGitFs } from "./gitFs";

/**
 * 手元の作品（isomorphic-git のリポジトリ）を、GitHub の API で送る（原稿を持ち帰る道 A。引継ぎ書 11章）。
 *
 * 1. 変わった話を集める（`collectChanges`）。手元の HEAD（＝最後に向こうとそろえた版）と作業の木を比べる
 * 2. 索引に足し、手元の git で木の名前を数える（版は作るが枝は動かさない。`noUpdateBranch`）
 * 3. `pushViaGitHubApi` で送る。中身と木の名前は手元と照らされる
 * 4. 送れたら、向こうの版を手元へ取り込み（`adopt`。ふつうは git の取得）、手元の枝をその版に合わせる。
 *    木が同じなので、作業の木と索引はそのまま
 *
 * ## isomorphic-git の見落としに備える
 *
 * isomorphic-git は「変わったか」を大きさと時刻（秒まで）で先に見る。同じ秒に同じ大きさで
 * 書き換えると見落とす（`test/git.test.ts` の【限界】）。だから**アプリが書いた話は `touched` で名指しし**、
 * 中身を読んで HEAD の中身の名前と比べる。
 *
 * 向こうが先へ進んでいた（`behind`）ときは、何も動かさずに返す。受け取って見比べるのは
 * 食い違いの扱い（`syncConflict.ts`。取ってきて `integrateIncoming` で取り込んでから、もう一度送る）。
 */

/** 書き戻しの退避の中か（どの深さのフォルダーでも） */
export function isRecoveryPath(path: string): boolean {
  return path.split("/").includes(RECOVERY_DIRECTORY_NAME);
}

/** isomorphic-git の `fs` の形（`createGitFs` が返すもの） */
type GitFs = ReturnType<typeof createGitFs>;

/** 手元の HEAD の版と、その中の道の中身の名前（無ければ undefined） */
async function headBlobOid(fs: GitFs, dir: string, head: string, filepath: string): Promise<string | undefined> {
  try {
    return (await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath })).oid;
  } catch {
    return undefined;
  }
}

/** 版の中の、道と中身の名前 */
async function headFiles(fs: GitFs, dir: string, ref: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  await git.walk({
    fs,
    cache: gitCache(fs),
    dir,
    trees: [git.TREE({ ref })],
    map: async (path, [entry]) => {
      if ((await entry?.type()) === "blob") files.set(path, (await entry!.oid())!);
      return undefined;
    },
  });
  return files;
}

/** 最後に同期した版に、この端末では同じファイルになり、中身の違う名前が並んでいれば、その名前 */
export async function clashingInHead(fs: GitFs, dir: string, touches?: (path: string, key: (path: string) => string) => boolean): Promise<string[]> {
  const key = await nameKeyOf(fs, dir);
  if (!key) return [];
  // 版が1つも無ければ、比べる物も無い
  const head = await git.resolveRef({ fs, dir, ref: "HEAD" }).catch((error: unknown) => {
    if ((error as { code?: string }).code === "NotFoundError") return undefined;
    throw error;
  });
  if (!head) return [];
  // 1つの話と分かっている組は、両方を同じ中身にそろえて送る（`sameStory.ts`）
  const stories = new Set((await readSameStories(fs, dir, head)).map((one) => key(one.names[0]!)));
  return clashingNames(await headFiles(fs, dir, head), key, touches && ((path) => touches(path, key))).filter((path) => !stories.has(key(path)));
}

/** 消した話と決める前に待つ長さ（保存の名前の変更が済むまで） */
const DELETED_RECHECK_MS = 200;

/** 在るか。無い（ENOENT）のほかの失敗は投げる（「消した話」として送らない） */
async function exists(fs: GitFs, path: string): Promise<boolean> {
  try {
    await fs.promises.stat(path);
    return true;
  } catch (error) {
    if ((error as { code?: unknown } | undefined)?.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * 手元の HEAD から変わった話を集める。中身は作業の木から読み、名前（`oid`）も数えて添える。
 * `touched` はアプリが書いた道（isomorphic-git が見落としても拾う）。
 *
 * **書き戻しの退避（`.novelai-recovery/`）はいつも外す**。端末の中だけの、開く前の本文の写しで、
 * 作品の `.gitignore` で外していない作品でも送らない（作者の古い控えを GitHub へ出さない。2026-11-16 母艦）。
 * 前の版に入っていた退避も、消したことにしない（手を付けない）
 *
 * **そろえ待ちの名前（`waiting`）は、送るときだけ一緒に送る物**。端末では何も書いていないので、数える所・編集部の「本文が変わっている」の見分けでは除く
 *
 * **学習した文字変換の写し（`.aiwriter/ime/`）も外す**（`learningShare.ts`）。`learningPaths` で名指しした物だけを拾う
 */
export async function collectChanges(
  fs: GitFs,
  dir: string,
  touched: readonly string[] = [],
  /** 数える道を絞る（書庫の中の1つの作品だけなど） */
  filter?: (path: string) => boolean,
  learningPaths: readonly string[] = []
): Promise<FileChange[]> {
  // `.gitignore` で外してある写しは送らない（`git.add` が黙って飛ばすので、木の名前が合わず、原稿ごと送れなくなる）
  const learning = new Set<string>();
  for (const path of learningPaths) if (!(await git.isIgnored({ fs, dir, filepath: path }))) learning.add(path);
  const keep = (path: string) => !isRecoveryPath(path) && (!isLearningPath(path) || learning.has(path)) && (!filter || filter(path));
  const head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  const matrix = await git.statusMatrix({ fs, cache: gitCache(fs), dir, filter: keep });
  const candidates = new Set<string>();
  for (const [path, headState, workdirState] of matrix) {
    // 1 と 2 の違い＝書き換え、0 と 2＝新しい話、1 と 0＝消した話
    if (headState !== workdirState) candidates.add(path);
  }
  // 控えは置き場の一覧の名前のまま残っていることがある（iOS の NFD。引継ぎ書 263章）。版の木と同じ NFC で比べる
  for (const path of touched.map((path) => path.normalize("NFC"))) if (keep(path)) candidates.add(path);

  // この端末では同じファイルになる名前で GitHub に在る話は、GitHub の名前で見る。端末の名前のままだと「新しい話」に見え、送ると2つずつになる
  const key = candidates.size > 0 ? await nameKeyOf(fs, dir) : undefined;
  /** 同じファイルになる名前が2つ以上在る話の、GitHub の中身のどれか */
  const contents = new Map<string, ReadonlySet<string>>();
  /** 1つの話と分かっている組の、新しいほうの中身 */
  const stories = new Map<string, string>();
  if (key) {
    const known = await headFiles(fs, dir, head);
    for (const one of await readSameStories(fs, dir, head)) stories.set(key(one.names[0]!), one.text);
    const byKey = new Map<string, string[]>();
    for (const path of known.keys()) byKey.set(key(path), [...(byKey.get(key(path)) ?? []), path]);
    for (const path of [...candidates]) {
      const names = byKey.get(key(path));
      if (!names) continue;
      candidates.delete(path);
      // 同じ中身の2つが並んでいれば、両方とも送る。1つだけ送る絞り方（`filter`）で片方を古いまま残すと、中身の違う2つになって次から送れない
      const oids = new Set(names.map((name) => known.get(name)!));
      for (const name of names) {
        candidates.add(name);
        // 1つの話と分かっている組は、古い中身のままの名前も、端末の中身にそろえて送る
        if (names.length > 1 && !stories.has(key(name))) contents.set(name, oids);
      }
    }
  }

  // 保存は一時のファイルを名前の変更で置くので、端末では一瞬だけ話が無くなる。無いものがあれば1回だけ待ち（件数ぶん待たない）、
  // まだ無いものだけを消した話にする
  const gone = new Set<string>();
  for (const path of candidates) if (!(await exists(fs, `${dir}/${path}`))) gone.add(path);
  if (gone.size > 0) {
    await new Promise((resolve) => setTimeout(resolve, DELETED_RECHECK_MS));
    for (const path of [...gone]) if (await exists(fs, `${dir}/${path}`)) gone.delete(path);
  }

  const changes: FileChange[] = [];
  for (const path of [...candidates].sort()) {
    const before = await headBlobOid(fs, dir, head, path);
    if (gone.has(path)) {
      // 学習の写しが端末に無いのは、書き直しの途中で止まったなど。消した物として送らず、確かめの窓も出さない
      if (before && !isLearningPath(path)) changes.push({ path, deleted: true });
      continue;
    }
    const bytes = new Uint8Array((await fs.promises.readFile(`${dir}/${path}`)) as Uint8Array);
    const { oid } = await git.hashBlob({ object: bytes });
    // 中身の違う2つのどちらかと同じなら、この端末では触っていない（数えると、触っていない話のせいで、ほかの話も送れない）
    if (oid === before || contents.get(path)?.has(oid)) continue;
    changes.push({ path, bytes, oid, ...(key && stories.get(key(path)) === oid ? { waiting: true as const } : {}) });
  }
  return changes;
}

export interface WorkPushInput extends RepoRef {
  fs: GitFs;
  dir: string;
  token: string;
  message: string;
  author: CommitIdentity;
  /** アプリが書いた道 */
  touched?: readonly string[];
  /** 送る道を絞る（書庫の中の1つの作品だけ） */
  filter?: (path: string) => boolean;
  /**
   * 一緒に送る、この端末の学習の写しを用意して、その道を返す（作品ごとに1つ。`learningSync.ts` の `prepareLearning`）。送らないなら空。
   * **確かめの窓を閉じたあと、送る直前に呼ぶ**（窓を出しているあいだに、公開した・人を招いたかもしれない）。
   * ほかに送る物が無ければ呼ばない（学習だけの版を作らない。書いていた日時が、いまより細かく残るため）。投げても原稿は送る
   */
  prepareLearning?: () => Promise<readonly string[]>;
  /** 前の版に在る学習の写しを消すだけの送信（`filter` の中の全部の端末の分）。**原稿・資料は、変わっていても送らない** */
  removeLearning?: true;
  /**
   * 消える物が多すぎるとき（`massDelete.ts`）に、作者に確かめる。true なら送る。**省けば送らずに止める**
   * （作者が見ていない全体同期などで、端末の読み違いを GitHub へ広げない）
   */
  confirmMassDelete?: (found: MassDeletion) => Promise<boolean>;
  /** 消えていたら、数が少なくても確かめる道（リポジトリの中の道。保存の途中で無くなったのかもしれない物。`rescueLost.ts`） */
  askDeleted?: readonly string[];
  /** 送れた版を手元へ取り込む（省けば git の取得）。テストで替える */
  adopt?: (commit: string) => Promise<void>;
  fetcher?: ApiFetch;
  apiBase?: string;
}

export type WorkPushResult =
  | (PushResult & { kind: "nothing_to_push" | "behind" | "failed" })
  /** 消える物が多すぎるので送っていない。GitHub にも手元にも何もしていない */
  | { kind: "mass_delete"; found: MassDeletion }
  /** 競合の印が新しく入った物があるので送っていない（リポジトリの中の道） */
  | { kind: "conflict_markers"; paths: string[] }
  /** この端末では同じファイルになり、中身の違う名前が GitHub に並んでいるので送っていない（片方の中身を、もう片方へ書いてしまう） */
  | { kind: "same_names"; paths: string[] }
  /** 送れた。`adopted` が false なら、手元の枝はまだ前の版（次の同期で取り込む） */
  | { kind: "pushed"; commit: string; tree: string; adopted: boolean };

/** 既定の取り込み：GitHub から浅く取得する（端末の通信の口。取得は文字の本文だけで足りる） */
function fetchAdopt(input: WorkPushInput): (commit: string) => Promise<void> {
  // 送ったばかりの版は手元の版の子孫なので、新しい分だけを取る（丸ごと取り直さない。引継ぎ書 262章）
  return async (commit) => {
    await fetchIncrementally({
      // 送ったばかりの版を向こうの版とする（枝の版を聞き直すと、覚えた古い答えが返りうる。引継ぎ書 289章）
      knownHead: commit,
      fs: input.fs,
      dir: input.dir,
      owner: input.owner,
      repo: input.repo,
      branch: input.branch,
      token: input.token,
      ...(input.fetcher ? { fetcher: input.fetcher } : {}),
      ...(input.apiBase ? { apiBase: input.apiBase } : {}),
      gitFetch: async (depth) => {
        await git.fetch({
          fs: input.fs,
          cache: gitCache(input.fs),
          http: await gitHttp(),
          dir: input.dir,
          url: `https://github.com/${input.owner}/${input.repo}.git`,
          ref: input.branch,
          singleBranch: true,
          ...(depth !== undefined ? { depth } : {}),
          onAuth: () => ({ username: "x-access-token", password: input.token }),
        });
      },
    });
  };
}

async function hasCommit(fs: GitFs, dir: string, oid: string): Promise<boolean> {
  try {
    await git.readCommit({ fs, cache: gitCache(fs), dir, oid });
    return true;
  } catch {
    return false;
  }
}

/** 消える物が多すぎるか。同じ中身が別の名前で在るもの（名前を替えた・移した）は、消した数に入れない */
async function findMassDeletion(input: WorkPushInput, head: string, changes: readonly FileChange[]): Promise<MassDeletion | undefined> {
  const { fs, dir, filter } = input;
  const deleted = changes.flatMap((change) => ("deleted" in change ? [change.path] : []));
  if (deleted.length === 0) return undefined;
  const added = new Set(changes.flatMap((change) => ("deleted" in change ? [] : [change.oid])));
  // 索引に無い物は、この端末に一度も置いていない：「消した」のではないので、1つでも訊く（引継ぎ書 377章）
  // アプリが消した控えの在る物は、送信の途中で止まって索引からだけ外れた形なので、除く
  const unrecorded = await withoutRecord(fs, dir, head, deleted);
  const asked = new Set([...(input.askDeleted ?? []), ...(await neverPlaced(fs, dir, unrecorded))].map((path) => path.normalize("NFC")));
  // 別に残した内容をアプリで削除した物は、話に数えない（話が1つのフォルダーでは、それだけで「半分が消えた」になる）
  const unknown = new Set(unrecorded);
  const keptDeleted = new Set(deleted.filter((path) => isKeptPath(path) && !unknown.has(path)));
  const gone: string[] = [];
  for (const path of deleted) {
    if (keptDeleted.has(path)) continue;
    const oid = added.size > 0 ? await headBlobOid(fs, dir, head, path) : undefined;
    // 無くなったのかもしれない物は、同じ中身の別ファイル（［両方残す］の写しなど）が在っても、名前替えとみなさない
    if (!oid || !added.has(oid) || asked.has(path.normalize("NFC"))) gone.push(path);
  }
  const before = (await git.listFiles({ fs, cache: gitCache(fs), dir, ref: head })).filter((path) => !isRecoveryPath(path) && !isLearningPath(path) && !keptDeleted.has(path) && (!filter || filter(path)));
  // アプリが消した控えの無い物は、どうして無くなったのか分からない：1つでも訊く
  for (const path of unrecorded) if (gone.includes(path)) asked.add(path.normalize("NFC"));
  return massDeletion(before, gone, asked);
}

/** `paths` のうち、索引に無い物 */
async function neverPlaced(fs: GitFs, dir: string, paths: readonly string[]): Promise<string[]> {
  if (paths.length === 0) return [];
  const placed = new Set(await git.listFiles({ fs, cache: gitCache(fs), dir }));
  return paths.filter((path) => !placed.has(path));
}

/** 索引の中身の名前が、前の版と違う道（原稿は読まない。大きい書庫で1件ずつそろえ直すと、分の単位で止まって見える） */
async function staleIndexPaths(fs: GitFs, dir: string, ref: string): Promise<string[]> {
  const stale: string[] = [];
  await git.walk({
    fs,
    cache: gitCache(fs),
    dir,
    trees: [git.TREE({ ref }), git.STAGE()],
    map: async (path, [head, stage]) => {
      if (path === "." || (await head?.type()) === "tree" || (await stage?.type()) === "tree") return undefined;
      if ((await head?.oid()) !== (await stage?.oid())) stale.push(path);
      return undefined;
    },
  });
  return stale;
}

const TEXT_FILE = /\.(txt|md|json|jsonl)$/i;
/** 競合の印の組（始まりと終わりの両方）か、8文字以上の印（札まで git の形なので、1行で足りる）。区切りの線だけ（`=======`）は、作者が場面の切れ目に使うことがあるので数えない */
const hasMarkers = (bytes: Uint8Array): boolean => {
  const text = new TextDecoder("latin1").decode(bytes);
  return hasLongMarkerLines(text) || (/^<{7}(\s|$)/m.test(text) && /^>{7}(\s|$)/m.test(text));
};
/**
 * 競合の印が新しく入った物（送る直前の最後の見張り。2026-12-24。モバイル版の合わせは印を作らないが、統合で印入りの本文を送る形が
 * 見つかった）。**前の版にもう印がある物と、同じ中身を GitHub から受け取った物は数えない**（競合の［両方残す］であちらの文を別ファイルに
 * 置いたときなど。印のある話はモバイル版では開けないので、止めると、ほかの話も送れないまま抜け出せなくなる）
 */
async function newlyMarked(input: WorkPushInput, head: string, changes: readonly FileChange[]): Promise<string[]> {
  const { fs, dir } = input;
  const marked: string[] = [];
  for (const change of changes) {
    if ("deleted" in change || !TEXT_FILE.test(change.path) || !hasMarkers(change.bytes)) continue;
    const before = await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath: change.path }).catch(() => undefined);
    if (before && hasMarkers(before.blob)) continue;
    // 手元の git に同じ中身がもう在るなら、受け取った物（ここより前では、送る中身を git に書いていない）
    const known = await git.readBlob({ fs, cache: gitCache(fs), dir, oid: change.oid ?? "" }).then(
      () => true,
      () => false
    );
    if (!known) marked.push(change.path);
  }
  return marked;
}

/** 前に同期した版に在る、学習の写し（リポジトリの中の道） */
export async function learningFilesIn(fs: GitFs, dir: string, filter?: (path: string) => boolean): Promise<string[]> {
  const head = await git.resolveRef({ fs, dir, ref: "HEAD" }).catch(() => undefined);
  if (!head) return [];
  return (await git.listFiles({ fs, cache: gitCache(fs), dir, ref: head })).filter((path) => isLearningPath(path) && (!filter || filter(path)));
}

/** 手元の作品を送る */
export async function pushWork(input: WorkPushInput): Promise<WorkPushResult> {
  const { fs, dir } = input;
  let learningPaths: readonly string[] = [];
  const collect = async () => {
    const found = await collectChanges(fs, dir, input.touched ?? [], input.filter, learningPaths);
    return found.every((change) => isLearningPath(change.path)) ? [] : found;
  };
  let changes: FileChange[] = input.removeLearning ? (await learningFilesIn(fs, dir, input.filter)).map((path) => ({ path, deleted: true })) : await collect();
  if (changes.length === 0) return { kind: "nothing_to_push" };

  const baseCommit = await git.resolveRef({ fs, dir, ref: "HEAD" });
  const clashing = async (): Promise<string[]> => {
    if (input.removeLearning) return [];
    return clashingInHead(fs, dir, (path, key) => changes.some((change) => key(change.path) === key(path)));
  };
  const same = await clashing();
  if (same.length > 0) return { kind: "same_names", paths: same };
  // 確かめの窓を出しているあいだに話が戻る・変わることがあるので、［自分で消した］のあとは集め直し、見せた物と違えばもう一度訊く
  let agreed: string | undefined;
  let prepared = !input.prepareLearning;
  while (!input.removeLearning) {
    const found = await findMassDeletion(input, baseCommit, changes);
    const key = found && JSON.stringify(found);
    if (!found || key === agreed) {
      if (prepared) break;
      prepared = true;
      learningPaths = await input.prepareLearning!().catch((error: unknown) => {
        noteFailure("学習した文字変換の同期（送信の準備）", error);
        return [];
      });
      // 用意しているあいだに書いた話・消えた話も、いまの中身で見直す
      changes = await collect();
      if (changes.length === 0) return { kind: "nothing_to_push" };
      continue;
    }
    if (!(await input.confirmMassDelete?.(found))) return { kind: "mass_delete", found };
    agreed = key;
    // 窓を出しているあいだに置き場が変わったかもしれないので、用意からやり直す
    prepared = !input.prepareLearning;
    learningPaths = [];
    changes = await collect();
    if (changes.length === 0) return { kind: "nothing_to_push" };
  }
  // 窓を出しているあいだ・用意のあいだに書いた話も見る
  const late = await clashing();
  if (late.length > 0) return { kind: "same_names", paths: late };
  const marked = await newlyMarked(input, baseCommit, changes);
  if (marked.length > 0) return { kind: "conflict_markers", paths: marked };
  const baseTree = (await git.readCommit({ fs, cache: gitCache(fs), dir, oid: baseCommit })).commit.tree;

  /**
   * 送れなかったら索引を前の版へ戻す（途中で投げたときも）。残すと、消した話を同じ中身で戻したときに、索引にだけ「消した」が残り、
   * 以後送れなくなる。中身の名前が合わずに止まったときは、前に止まった分の古い索引が残っているかもしれないので、前の版と違う所を全部そろえ直す
   */
  // 初めから索引に無く、端末にも無い物は、そろえ直さない。足すと、次に送るとき「置いたあとで消した物」に見えて、訊かずに送ってしまう
  const unplaced = new Set(await neverPlaced(fs, dir, changes.flatMap((change) => ("deleted" in change ? [change.path] : []))));
  const restoreIndex = async (everything: boolean): Promise<void> => {
    const paths = new Set(changes.map((change) => change.path));
    if (everything) for (const path of await staleIndexPaths(fs, dir, baseCommit)) paths.add(path);
    for (const path of unplaced) paths.delete(path);
    for (const path of paths) await git.resetIndex({ fs, cache: gitCache(fs), dir, filepath: path });
  };
  let result: PushResult;
  let expectedTree: string;
  // 前の送信が途中で止まると、学習の写しだけが索引に残ることがある。今回送らない分は、先に前の版へそろえる
  const sending = new Set(changes.map((change) => change.path));
  const indexed = (await git.listFiles({ fs, cache: gitCache(fs), dir })).filter((path) => isLearningPath(path) && !sending.has(path));
  for (const path of indexed) await git.resetIndex({ fs, cache: gitCache(fs), dir, filepath: path });
  try {
    // 索引に足して、手元の git で木の名前を数える（枝は動かさない）
    for (const change of changes) {
      if ("deleted" in change) await git.remove({ fs, cache: gitCache(fs), dir, filepath: change.path });
      else await git.add({ fs, cache: gitCache(fs), dir, filepath: change.path });
    }
    const local = await git.commit({
      fs,
      dir,
      message: input.message,
      author: { name: input.author.name, email: input.author.email },
      noUpdateBranch: true,
    });
    expectedTree = (await git.readCommit({ fs, cache: gitCache(fs), dir, oid: local })).commit.tree;

    result = await pushViaGitHubApi(
      {
        owner: input.owner,
        repo: input.repo,
        branch: input.branch,
        token: input.token,
        baseCommit,
        baseTree,
        changes,
        message: input.message,
        author: input.author,
        expectedTree,
      },
      input.fetcher,
      input.apiBase
    );
  } catch (error) {
    await restoreIndex(false).catch(() => undefined);
    throw error;
  }
  if (result.kind !== "pushed") {
    await restoreIndex(result.kind === "failed" && result.error.kind === "hash_mismatch").catch((error: unknown) => noteFailure("同期（送れなかったあとの後片づけ）", error));
    return result;
  }

  // 向こうの版を取り込み、手元の枝をそれに合わせる
  try {
    await (input.adopt ?? fetchAdopt(input))(result.commit);
  } catch {
    return { ...result, adopted: false };
  }
  if (!(await hasCommit(fs, dir, result.commit))) return { ...result, adopted: false };
  const adoptedTree = (await git.readCommit({ fs, cache: gitCache(fs), dir, oid: result.commit })).commit.tree;
  if (adoptedTree !== expectedTree) return { ...result, adopted: false };
  // 今回送らなかった組（ほかの作品だけを送った回など）は、まだそろっていない。忘れると、次の受信で「もともと違う2つ」に見えて止まる
  const sent = new Set(changes.map((change) => change.path));
  const waiting = (await readSameStories(fs, dir, baseCommit)).filter((one) => !one.names.some((name) => sent.has(name)));
  await noteSameStories(fs, dir, baseCommit, result.commit, waiting);
  await git.writeRef({ fs, dir, ref: `refs/heads/${input.branch}`, value: result.commit, force: true });
  await git.writeRef({ fs, dir, ref: `refs/remotes/origin/${input.branch}`, value: result.commit, force: true });
  return { ...result, adopted: true };
}
