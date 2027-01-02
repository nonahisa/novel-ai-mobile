import "./bufferShim";
import { conflictAmount, episodeNameOf, materialKindOf, recordName } from "./paths";
import { decodeBytes } from "../shared";
import { gitCache } from "./gitCache";
import { findChangeSender, type ChangeSender } from "./changeSender";
import { RENAME_ONE, sameNamesCount, sameNamesText } from "./sameFileNames";
import git, { Errors } from "isomorphic-git";
import type { createGitFs } from "./gitFs";
import type { FileStore } from "./fileStore";
import { nextAction, type ApiFailureKind, type ApiFetch, type CommitIdentity } from "./githubCommitApi";
import { forgetDeleted } from "./deletedPaths";
import { isHalfImported } from "./halfImport";
import type { RemoteRelation } from "./fetchIncremental";
import { acceptRemote, isAcceptedRemote, isRewound, type RewoundKind } from "./rewoundRemote";
import { massDeletionCount, type MassDeletion } from "./massDelete";
import { collectChanges, pushWork } from "./workPush";
import { changesOutsideLedger, LEDGER_DIRECTORY } from "../shared";
import {
  applyConflictChoice,
  applyConflictText,
  fetchRemoteHead,
  integrateIncoming,
  planIncoming,
  readConflict,
  type ApplyChoiceResult,
  type ConflictChoice,
  type ConflictMaterial,
  type IncomingPlan,
  type IntegrateResult,
} from "./syncConflict";
import { isBaselineOnlyChange, workRepo } from "./workSync";
import { forgetTouched, readTouched } from "./touchedPaths";
import { isStatsFilePath } from "./writingStatsRecord";
import { isLearningPath } from "./learningShare";

/**
 * **同期の画面（G）の［取ってくる］［送る］**（設計書 6章。引継ぎ書 59章）。
 * 前に作った部品をつなぐだけ：送るのは `pushWork`（GitHub の API で版を作る）、取ってくるのは
 * `fetchRemoteHead`（浅い git の取得）→ `integrateIncoming`（競合が無ければ取り込む）。
 *
 * - 合言葉（トークン）は呼ぶ側が鍵の置き場から読んで渡す。ここでは記録に出さない
 * - GitHub のどこへ送るかは、作品のリポジトリの `remote.origin.url` と今の枝で決める
 * - 書庫の中の作品は、その作品のフォルダーの中だけを送る（取ってくるのは書庫ごと）
 * - 向こうが先へ進んでいたら送らない（`behind`）。先に［取ってくる］
 * - 競合があれば何も動かさない（選ぶ画面は次の段）
 */

type GitFs = ReturnType<typeof createGitFs>;

export interface RepoTarget {
  owner: string;
  repo: string;
  branch: string;
}

/** `https://github.com/<owner>/<repo>(.git)` か `git@github.com:<owner>/<repo>(.git)` だけを読む */
export function parseGitHubUrl(url: string): { owner: string; repo: string } | undefined {
  const match = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!match || match[2] === "." || match[2] === "..") return undefined;
  return { owner: match[1]!, repo: match[2]! };
}

/** 作品のリポジトリの送り先。GitHub でなければ undefined */
export async function readRepoTarget(fs: GitFs, dir: string): Promise<RepoTarget | undefined> {
  try {
    const url = (await git.getConfig({ fs, dir, path: "remote.origin.url" })) as unknown;
    const parsed = typeof url === "string" ? parseGitHubUrl(url) : undefined;
    if (!parsed) return undefined;
    const branch = (await git.currentBranch({ fs, dir })) ?? "main";
    return { ...parsed, branch };
  } catch {
    return undefined;
  }
}

/** いま受信・送信しているリポジトリ（どの画面から始めた物も。離れたあとも済むまで数える） */
const syncing = new Map<string, number>();
export const isSyncing = (root: string): boolean => syncing.has(root.split("/")[0]!);
async function counted<T>(root: string, work: () => Promise<T>): Promise<T> {
  const repo = root.split("/")[0]!;
  syncing.set(repo, (syncing.get(repo) ?? 0) + 1);
  try {
    return await work();
  } finally {
    const left = syncing.get(repo)! - 1;
    if (left > 0) syncing.set(repo, left);
    else syncing.delete(repo);
  }
}
export const fetchWork: typeof fetchWorkNow = (deps) => counted(deps.root, () => fetchWorkNow(deps));
export const sendWork: typeof sendWorkNow = (deps) => counted(deps.root, () => sendWorkNow(deps));

export type SyncOutcome =
  | { kind: "pushed"; adopted: boolean }
  | { kind: "nothing_to_push" }
  /** 向こうが先。先に［取ってくる］ */
  | { kind: "behind" }
  | { kind: "fetched"; taken: number; kept: number }
  | { kind: "up_to_date" }
  /** 自動の取得で、こちらに送っていない変更があったので取り込まなかった（取ってきただけ。原稿に触れていない） */
  | { kind: "held" }
  /** 選んでいない競合がある。何も動かしていない */
  | { kind: "conflicts"; paths: string[] }
  /** 取り込む途中で、こちらで書き換わった。何も進めていない */
  | { kind: "changed_meanwhile" }
  | { kind: "no_remote" }
  /** 編集部の作品はふつうの送信では送らない（設計書 13.1。台帳だけを「6. 校閲終了・作者へ返却」で送る） */
  | { kind: "editor_work" }
  /** 消える物が多すぎるので送っていない（`massDelete.ts`） */
  | { kind: "mass_delete"; found: MassDeletion }
  /** 競合の印が新しく入った物があるので送っていない */
  | { kind: "conflict_markers"; paths: string[] }
  /** この端末では同じファイルになり、中身の違う名前が GitHub に並んでいる。何も送っていない・取り込んでいない（`sameFileNames.ts`） */
  | { kind: "same_names"; paths: string[] }
  /** 前の保存の途中で無くなったファイルが無いかを調べられなかった（`rescueLost.ts`）。何も動かしていない */
  | { kind: "unchecked_loss" }
  /** GitHub から追加している途中で止まった作品（`halfImport.ts`）。何もしていない */
  | { kind: "half_import" }
  /** GitHub の版が、この端末で前に同期した版より古くなっている（`rewoundRemote.ts`）。取り込んでいない・送っていない */
  | { kind: "rewound" }
  /** GitHub の版が、前に同期した版の続きでない版に作り直されている（強制の送信）。取り込んでいない */
  | { kind: "rewritten" }
  /** 続きの版かどうかを確かめられなかった（通信の一時の失敗など）。取り込んでいない */
  | { kind: "unchecked" }
  /** `receiving`：受け取るときの失敗（文が「送れませんでした」にならないように） */
  | { kind: "failed"; reason: ApiFailureKind; receiving?: true };

/** 作者に出す1行（説明の文を並べない。次の操作が分かる短さ）。`onSyncScreen`：同期の画面の中に出すとき（いまいる画面の名前を言わない） */
export function outcomeText(outcome: SyncOutcome, onSyncScreen = false): string {
  switch (outcome.kind) {
    case "pushed":
      return outcome.adopted ? "送信しました" : "送信しました（この端末の表示は、次の［GitHub から受信］で更新されます）";
    case "nothing_to_push":
      return "送る変更はありません";
    case "behind":
      return "GitHub の内容が変わっているため、送信していません。先に［GitHub から受信］を押してください";
    case "fetched":
      return outcome.taken > 0 ? `${outcome.taken}件を受信しました` : "受信しました";
    case "up_to_date":
      return "新しい変更はありません";
    case "held":
      return "GitHub に新しい変更があります。［GitHub から受信］で取り込みます";
    case "conflicts":
      return `この端末と GitHub の両方で変更された内容があります（${conflictAmount(outcome.paths)}）。選ぶと受信します`;
    case "changed_meanwhile":
      return "受信中にファイルが変更されたため、中止しました。もう一度お試しください";
    case "no_remote":
      return "この作品の GitHub のリポジトリが見つかりません";
    case "editor_work":
      return "編集部として受信した作品は、ここからは送信しません（編集者メニューの「6. 校閲終了・作者へ返却」で送信します）";
    case "mass_delete":
      return `${massDeletionCount(outcome.found)}、この端末で見つからないため、送信を中止しました。GitHub からは削除していません。自分で削除した場合は、${onSyncScreen ? "もう一度［GitHub へ送信］を押すと送信できます" : "同期の画面の［GitHub へ送信］から同期できます"}`;
    case "conflict_markers":
      return `競合の印（<<<<<<<）が残っているため送信していません（${episodeNameOf(outcome.paths[0]!)}${outcome.paths.length > 1 ? ` ほか${outcome.paths.length - 1}件` : ""}）。パソコンで開いて直してから、もう一度同期してください`;
    case "same_names":
      return `${sameNamesText(outcome.paths)}、同期していません。GitHub の${sameNamesCount(outcome.paths)}つも、この端末の内容も、変えていません。${RENAME_ONE}${onSyncScreen ? "" : "同期の画面で"}［GitHub から受信］を押してください`;
    case "rewound":
      return "GitHub の内容が、この端末で前回同期した内容より古くなっているため、同期していません。端末の話はそのままです。パソコンなどで GitHub の内容を元に戻してから、もう一度同期してください";
    case "rewritten":
      return `GitHub の内容が、この端末で前回同期した内容の続きになっていないため、同期していません。端末の話はそのままです。GitHub の内容に合わせてよいなら、${onSyncScreen ? "もう一度" : "同期の画面で"}［GitHub から受信］を押してください`;
    case "unchecked":
      return "GitHub の内容が前回の続きかどうかを確認できなかったため、受信していません。端末の話はそのままです。少し待ってから、もう一度お試しください";
    case "half_import":
      return "GitHub から追加している途中で止まった作品のため、同期していません。［作品］の［＋］→［GitHub から追加］で、もう一度追加してください";
    case "unchecked_loss":
      return "この端末で見つからないファイルがないかを確認できなかったため、同期していません。もう一度お試しください";
    case "failed":
      return outcome.receiving ? receiveNextAction(outcome.reason) : nextAction(outcome.reason);
  }
}

/** 受け取るときの失敗の、次の操作。送るときと違う文だけを替える */
export function receiveNextAction(reason: ApiFailureKind): string {
  if (reason === "no_access") return "この作品のリポジトリを開けません。リポジトリの名前と、サインインした GitHub のアカウントを確認してください。";
  if (reason === "unknown") return "受信できませんでした。端末の話はそのままです。もう一度試しても同じなら、作者のパソコンで確認してください。";
  return nextAction(reason);
}

/** git の取得の失敗を、送るときと同じ種類に分ける */
export function fetchFailure(error: unknown): ApiFailureKind {
  if (error instanceof Errors.HttpError) {
    const status = error.data.statusCode;
    if (status === 401) return "sign_in_again";
    if (status === 403 || status === 404) return "no_access";
    if (status === 429) return "rate_limited";
    if (status >= 500) return "server";
    return "unknown";
  }
  if (error instanceof TypeError) return "offline";
  return "unknown";
}

export interface SyncDeps {
  fs: GitFs;
  /** 置き場の根からの作品（`作品` か `書庫/作品`） */
  root: string;
  /** git の置き場の根（端末では空。テストは `/works` など） */
  base?: string;
  token: string;
}

/** 取ってくる。競合が無ければ取り込む */
async function fetchWorkNow(
  deps: SyncDeps & {
    store: FileStore;
    /** 置き場（`FileStore`）の側のリポジトリの道。省けばリポジトリの名前 */
    storeDir?: string;
    /** 向こうの版を取ってくる（省けば git の浅い取得）。テストで替える */
    fetchHead?: (target: RepoTarget, onRelation: (relation: RemoteRelation) => void) => Promise<string>;
    /**
     * 自動の取得（設計書 6章「早送りできるときだけ取り込む」）。こちらに送っていない変更（原稿でも設定でも）が
     * ある作品には触れない。触れずに取り込めなければ `held`（取ってきた版は refs/remotes に入るので、
     * ［取ってくる］・競合の画面で使える）。決め方は `autoFetchAllows`
     */
    fastForwardOnly?: boolean;
    /** GitHub の版が、前に同期した版より古い・続きでないとき、それでも取り込むか。省けば取り込まない（自動の受信・全体同期・引き下げ） */
    confirmRewound?: (kind: RewoundKind) => Promise<boolean>;
    /** 訊く前に、枝の版をもう一度聞くまでの待ち（送った直後の、GitHub の古い答えと取り違えない） */
    rewoundRecheckMs?: number;
    /** 段ごとにかかった時間（取得・下調べ・書き込み・索引のそろえ。作品一覧の時間の記録 works-log へ。引継ぎ書 264章） */
    timing?: (stage: string, ms: number) => void;
  }
): Promise<SyncOutcome> {
  const { dir } = workRepo(deps.root, deps.base);
  const target = await readRepoTarget(deps.fs, dir);
  if (!target) return { kind: "no_remote" };
  if (await isHalfImported(deps.fs, dir)) return { kind: "half_import" };
  let theirs: string;
  let started = Date.now();
  const lap = (stage: string) => {
    const now = Date.now();
    deps.timing?.(stage, now - started);
    started = now;
  };
  const synced = await git.resolveRef({ fs: deps.fs, dir, ref: "HEAD" }).catch(() => undefined);
  const remoteRef = `refs/remotes/origin/${target.branch}`;
  const known = await git.resolveRef({ fs: deps.fs, dir, ref: remoteRef }).catch(() => undefined);
  /** 向こうの版を取り、前に同期した版の続きかも見る。GitHub の答えを先に信じ、聞けなければ手元の歴史で見る */
  const look = async (): Promise<{ theirs: string; rewound?: RewoundKind }> => {
    let relation: RemoteRelation | undefined;
    const onRelation = (answer: RemoteRelation) => void (relation = answer);
    const head = deps.fetchHead
      ? await deps.fetchHead(target, onRelation)
      : await fetchRemoteHead({ fs: deps.fs, dir, ...target, token: deps.token, onRelation });
    // 早く返る道より前に見る（合わない控えは、ここで消える）
    const accepted = synced !== undefined && (await isAcceptedRemote(deps.fs, dir, synced, head));
    if (!synced || head === synced || accepted || relation === "ahead" || relation === "identical") return { theirs: head };
    let rewound: RewoundKind;
    if (relation === "behind") rewound = "rewound";
    else if (relation === "diverged") rewound = "rewritten";
    else if (await isRewound(deps.fs, dir, synced, head)) rewound = "rewound";
    else if (await isRewound(deps.fs, dir, head, synced)) return { theirs: head };
    else rewound = "unchecked";
    // 続きでなければ、取ってきた版の印をすぐ戻す（待つ・訊くあいだに落ちても残さない）。残すと、競合の札と競合を選ぶ画面が古い版と
    // 比べ、選び終えたときに古い版が丸ごと入る
    await mark(known && known !== head ? known : synced);
    return { theirs: head, rewound };
  };
  const mark = (value: string) => git.writeRef({ fs: deps.fs, dir, ref: remoteRef, value, force: true });
  try {
    let seen = await look();
    lap("取得");
    if (seen.rewound && deps.confirmRewound) {
      // 送った直後は、GitHub が少しのあいだ前の版を答えることがある（289章）。訊く前に、もう一度だけ聞く
      await new Promise((resolve) => setTimeout(resolve, deps.rewoundRecheckMs ?? 3000));
      const first = seen;
      seen = await look();
      // 聞き直しだけが失敗したら、1回目の答えを使う
      if (seen.rewound === "unchecked" && first.theirs === seen.theirs) seen = first;
    }
    if (seen.rewound) {
      // 人に訊けない受信では、続きの版と確かめられない限り取り込まない
      if (!(await deps.confirmRewound?.(seen.rewound))) return { kind: seen.rewound };
      // 控えを先に（書けなければ印も進めない）
      await acceptRemote(deps.fs, dir, synced!, seen.theirs);
      await mark(seen.theirs);
    }
    theirs = seen.theirs;
  } catch (error) {
    return { kind: "failed", reason: fetchFailure(error), receiving: true };
  }
  const storeDir = deps.storeDir ?? deps.root.split("/")[0]!;
  const touched = await readTouched(deps.fs, dir);
  if (deps.fastForwardOnly) {
    // 決めた下調べをそのまま取り込みに使う（作業の木を全部たどるのは1回。引継ぎ書 264章）
    const plan = await planIncoming({ fs: deps.fs, dir, theirs, touched });
    lap("下調べ");
    if (plan.theirs === plan.base) return { kind: "up_to_date" };
    // 区別できない名前が並んだ回は、競合にも数えられる。「競合」と出しても選べないので、先に訳を返す
    if (plan.sameNames) return { kind: "same_names", paths: plan.sameNames };
    if (!(await autoFetchAllows(deps.fs, dir, plan))) return { kind: "held" };
    return integrateOutcome(await integrateIncoming({ fs: deps.fs, dir, theirs, store: deps.store, storeDir, touched, plan, timing: deps.timing }));
  }
  return integrateOutcome(await integrateIncoming({ fs: deps.fs, dir, theirs, store: deps.store, storeDir, touched, timing: deps.timing }));
}

/**
 * 自動の取得で取り込んでよいか（設計書 6章。2026-12-04 作者の答え A「送っていない分がある作品だけ止め、ほかの作品は取り込む」。
 * 引継ぎ書 251章）。
 *
 * - 競合が1つでもあれば取り込まない（選ぶのは同期の画面）
 * - こちらに送っていない変更（原稿でも設定でも）がある作品は、その作品の中にあちらの変更が無ければ、そのまま残して取り込む
 *   （こちらの文は「送っていない話」のまま残る。数え方は HEAD と作業の木の差なので、取り込んだあとも同じに数える）。
 *   字数の記録の基準を置き直しただけの変更は、送っていない変更に数えない（`workSync.ts`）
 * - **送っていない変更がある作品に、あちらの変更も来ていたら、リポジトリごと取り込まない。** HEAD はリポジトリに1つなので、
 *   その作品だけを古いまま残して進めると、送るときにあちらの変更を消してしまう
 * - 作品のリポジトリ（書庫でない）は、まるごと1つの作品。書庫は `findWorkRoots`（`workScan.ts`）と同じ決まりで、
 *   直下の `.aiwriter` を持つフォルダーを作品にする。書庫の直下のファイルや作品でないフォルダーは、まとめて1つの組
 */
async function autoFetchAllows(fs: GitFs, dir: string, plan: IncomingPlan): Promise<boolean> {
  if (plan.entries.some((entry) => entry.kind === "conflict")) return false;
  const unsent: string[] = [];
  for (const entry of plan.entries) {
    if (entry.kind === "ours_only" && !(await isBaselineOnlyChange(fs, dir, entry.path))) unsent.push(entry.path);
  }
  if (unsent.length === 0) return true;
  const works = await libraryWorks(fs, dir);
  if (works.size === 0) return false;
  const groupOf = (path: string) => {
    const slash = path.indexOf("/");
    const head = slash < 0 ? "" : path.slice(0, slash);
    return works.has(head) ? head : "";
  };
  const held = new Set(unsent.map(groupOf));
  // あちらだけが変えた字数の記録（`.aiwriter/stats/<機械>.json`）は止める理由に数えない（2026-12-04 作者の答え A'。引継ぎ書 252章）。
  // 記録はその機械しか書かないファイルで、あちらだけが変えた＝こちらは書き換えていないので、取り込んでも原稿にもこちらの記録にも触れない。
  // 学習した文字変換の写し（`learningShare.ts`）も同じ
  return !plan.entries.some((entry) => entry.kind === "theirs_only" && !isStatsFilePath(entry.path) && !isLearningPath(entry.path) && held.has(groupOf(entry.path)));
}

/** 書庫の作品（直下の、`.aiwriter` を持つフォルダーの名前）。書庫でなければ空 */
async function libraryWorks(fs: GitFs, dir: string): Promise<Set<string>> {
  const works = new Set<string>();
  let names: string[];
  try {
    names = (await fs.promises.readdir(dir)) as string[];
  } catch {
    return works;
  }
  for (const name of names) {
    if (name.startsWith(".")) continue;
    try {
      if ((await fs.promises.stat(`${dir}/${name}/.aiwriter`)).isDirectory()) works.add(name);
    } catch {
      // 作品でないフォルダー・ファイル
    }
  }
  return works;
}

function integrateOutcome(result: IntegrateResult): SyncOutcome {
  switch (result.kind) {
    case "up_to_date":
      return { kind: "up_to_date" };
    case "held":
      return { kind: "held" };
    case "conflicts":
      return { kind: "conflicts", paths: result.plan.undecided.map((entry) => entry.path) };
    case "same_names":
      return result;
    case "changed_meanwhile":
      return { kind: "changed_meanwhile" };
    case "open_unsaved":
      // G の画面では原稿エディターは閉じている。来たら書き換わったのと同じに扱う
      return { kind: "changed_meanwhile" };
    case "integrated":
      return { kind: "fetched", taken: result.taken.filter((path) => !isLearningPath(path)).length, kept: result.kept.length };
  }
}

/** 版の書き手。GitHub の名前と番号から、GitHub の返信しないアドレスを作る */
export function githubIdentity(login: string, id?: number): CommitIdentity {
  return { name: login, email: id ? `${id}+${login}@users.noreply.github.com` : `${login}@users.noreply.github.com` };
}

/** 送る。書庫の中の作品は、その作品のフォルダーの中だけ */
async function sendWorkNow(
  deps: SyncDeps & {
    author: CommitIdentity;
    message: string;
    /** 消える物が多すぎるときの確かめ（省けば送らない） */
    confirmMassDelete?: (found: MassDeletion) => Promise<boolean>;
    /** 消えていたら必ず確かめる道（`workPush.ts`） */
    askDeleted?: readonly string[];
    touched?: readonly string[];
    fetcher?: ApiFetch;
    apiBase?: string;
    adopt?: (commit: string) => Promise<void>;
    /** 学習した文字変換の同期が入のときだけ渡す（`workPush.ts` の `prepareLearning`） */
    prepareLearning?: (place: { dir: string; prefixes: readonly string[]; owner: string; repo: string }) => Promise<readonly string[]>;
    /** 学習した文字変換の記録を消すだけ（`workPush.ts` の `removeLearning`） */
    removeLearning?: true;
  }
): Promise<SyncOutcome> {
  const { dir, prefix } = workRepo(deps.root, deps.base);
  const target = await readRepoTarget(deps.fs, dir);
  if (!target) return { kind: "no_remote" };
  if (await isHalfImported(deps.fs, dir)) return { kind: "half_import" };
  const { prepareLearning } = deps;
  const result = await pushWork({
    fs: deps.fs,
    dir,
    ...target,
    token: deps.token,
    message: deps.message,
    author: deps.author,
    // アプリが書いた話（控え）も名指しする。同じ秒・同じ大きさの書き換えを送り漏らさない
    touched: [...new Set([...(deps.touched ?? []), ...(await readTouched(deps.fs, dir))])],
    filter: prefix ? (path) => path.startsWith(prefix) : undefined,
    ...(deps.confirmMassDelete ? { confirmMassDelete: deps.confirmMassDelete } : {}),
    ...(deps.askDeleted ? { askDeleted: deps.askDeleted } : {}),
    ...(prepareLearning ? { prepareLearning: async () => prepareLearning({ dir, prefixes: prefix ? [prefix] : ["", ...[...(await libraryWorks(deps.fs, dir))].map((work) => `${work}/`)], owner: target.owner, repo: target.repo }) } : {}),
    ...(deps.removeLearning ? { removeLearning: true } : {}),
    fetcher: deps.fetcher,
    apiBase: deps.apiBase,
    adopt: deps.adopt,
  });
  switch (result.kind) {
    case "pushed":
      // 学習の記録を消しただけなら、原稿は送っていない。書いた控えを残す
      if (deps.removeLearning) return { kind: "pushed", adopted: result.adopted };
      // 手元の枝が送った版になったら、送った作品の控えは要らない（書庫のほかの作品の控えは残す）
      if (result.adopted) await forgetTouched(deps.fs, dir, prefix ? (path) => !path.startsWith(prefix) : undefined).catch(() => undefined);
      if (result.adopted) await forgetDeleted(deps.fs, dir, prefix ? (path) => !path.startsWith(prefix) : undefined).catch(() => undefined);
      return { kind: "pushed", adopted: result.adopted };
    case "nothing_to_push":
      return { kind: "nothing_to_push" };
    case "behind": {
      // GitHub のほうが新しいのか、古い版へ戻されているのか
      const synced = result.remoteHead ? await git.resolveRef({ fs: deps.fs, dir, ref: "HEAD" }).catch(() => undefined) : undefined;
      return { kind: synced && (await isRewound(deps.fs, dir, synced, result.remoteHead!)) ? "rewound" : "behind" };
    }
    case "mass_delete":
    case "conflict_markers":
    case "same_names":
      return result;
    case "failed":
      return { kind: "failed", reason: result.error.kind };
  }
}

/**
 * **台帳だけを送る**（編集者メニューの「6. 校閲終了・作者へ返却」。設計書 13.4。本体の `features/finishReview.ts` と同じ決まり）。
 *
 * - 送る前に、作品の変わった道を全部見る。台帳（`.aiwriter/` の下と `.gitignore`）の外に変わった道があれば、**何も送らずに止める**
 *   （見分けは本体の `changesOutsideLedger`。編集部は本文を書き換えない）
 * - 送るのは台帳だけ（書庫の中の作品なら、その作品の台帳だけ）
 * - **2. と 6. のあいだに受信が無くても続けて送れるように**（引継ぎ書 287章の不具合1）：送れたのに手元へ取り込めなかったら、
 *   その場で `receive`（ふつうの受信）を1回する。向こうが先（`behind`）なら、受信してから1回だけ送り直す。
 *   編集部の作品は送っていない台帳があるので自動の受信（早送りだけ）では取り込まれず、手元が遅れたままになっていた
 */
export async function sendLedger(
  deps: SyncDeps & {
    author: CommitIdentity;
    message: string;
    fetcher?: ApiFetch;
    apiBase?: string;
    adopt?: (commit: string) => Promise<void>;
    /** 受信（`fetchWork`。早送りに限らない。台帳の .jsonl は両側の行を残す）。省けば受信しない */
    receive?: () => Promise<SyncOutcome>;
  }
): Promise<SyncOutcome | { kind: "outside_ledger"; files: string[] }> {
  const { receive } = deps;
  if (!receive) return sendLedgerOnce(deps);
  const caughtUp = (outcome: SyncOutcome | undefined) => outcome?.kind === "fetched" || outcome?.kind === "up_to_date";
  /** 送れたのに取り込めなかったら、受信して手元をそろえる */
  const settle = async (outcome: Awaited<ReturnType<typeof sendLedgerOnce>>) => {
    if (outcome.kind !== "pushed" || outcome.adopted) return outcome;
    return { kind: "pushed" as const, adopted: caughtUp(await receive().catch(() => undefined)) };
  };
  const first = await sendLedgerOnce(deps);
  if (first.kind !== "behind") return settle(first);
  const received = await receive().catch(() => ({ kind: "failed", reason: "unknown" }) as SyncOutcome);
  if (!caughtUp(received)) return received;
  return settle(await sendLedgerOnce(deps));
}

async function sendLedgerOnce(
  deps: SyncDeps & { author: CommitIdentity; message: string; fetcher?: ApiFetch; apiBase?: string; adopt?: (commit: string) => Promise<void> }
): Promise<SyncOutcome | { kind: "outside_ledger"; files: string[] }> {
  const { dir, prefix } = workRepo(deps.root, deps.base);
  const inWork = (path: string) => !prefix || path.startsWith(prefix);
  const relative = (path: string) => (prefix ? path.slice(prefix.length) : path);
  const outside = await ledgerOutsideChanges(deps.fs, deps.root, deps.base);
  if (outside.length > 0) return { kind: "outside_ledger", files: outside };
  const target = await readRepoTarget(deps.fs, dir);
  if (!target) return { kind: "no_remote" };
  if (await isHalfImported(deps.fs, dir)) return { kind: "half_import" };
  const inLedger = (path: string) => inWork(path) && changesOutsideLedger([relative(path)]).length === 0;
  const result = await pushWork({
    fs: deps.fs,
    dir,
    ...target,
    token: deps.token,
    message: deps.message,
    author: deps.author,
    touched: (await readTouched(deps.fs, dir)).filter(inLedger),
    filter: inLedger,
    fetcher: deps.fetcher,
    apiBase: deps.apiBase,
    adopt: deps.adopt,
  });
  switch (result.kind) {
    case "pushed":
      // 手元の枝が送った版になったら、送った台帳の控えは要らない（sendWork と同じ）
      if (result.adopted) await forgetTouched(deps.fs, dir, prefix ? (path) => !path.startsWith(prefix) : undefined).catch(() => undefined);
      if (result.adopted) await forgetDeleted(deps.fs, dir, prefix ? (path) => !path.startsWith(prefix) : undefined).catch(() => undefined);
      return { kind: "pushed", adopted: result.adopted };
    case "nothing_to_push":
      return { kind: "nothing_to_push" };
    case "behind":
      return { kind: "behind" };
    case "mass_delete":
    case "conflict_markers":
    case "same_names":
      return result;
    case "failed":
      return { kind: "failed", reason: result.error.kind };
  }
}

/** 作品の中で、台帳（`.aiwriter/` と `.gitignore`）の外の変わった道（作品フォルダーからの道）。校閲終了の前に見る */
export async function ledgerOutsideChanges(fs: GitFs, root: string, base = ""): Promise<string[]> {
  const { dir, prefix } = workRepo(root, base);
  const inWork = (path: string) => !prefix || path.startsWith(prefix);
  const changed = (await collectChanges(fs, dir, await readTouched(fs, dir), inWork)).filter((change) => !("waiting" in change)).map((change) => (prefix ? change.path.slice(prefix.length) : change.path));
  return changesOutsideLedger(changed);
}

/** 台帳の外が変わっていて送らなかったときの1行 */
export function outsideLedgerText(files: readonly string[]): string {
  const shown = files.slice(0, 3).join("、") + (files.length > 3 ? ` ほか${files.length - 3}件` : "");
  return `本文など、記録（${LEDGER_DIRECTORY}）以外のファイルが変わっているため、何も送信しませんでした（${shown}）。編集部は本文を書き換えません`;
}

/** 版の見出し（送る話の名前。3話より多ければ「ほかN話」） */
export function pushMessage(paths: readonly string[]): string {
  const names = paths.map(episodeNameOf);
  if (names.length === 0) return "モバイル版で書いた";
  const shown = names.slice(0, 3).join("・");
  return names.length > 3 ? `モバイル版で書いた：${shown} ほか${names.length - 3}話` : `モバイル版で書いた：${shown}`;
}

export interface IncomingView {
  /** 取ってきた版と競合している話（リポジトリの中の道と、選んだもの）。取ってきていなければ空 */
  conflicts: Array<{ path: string; decision?: "ours" | "both" | "theirs" | "merge"; /** 設定資料の中に書いてある名前 */ name?: string }>;
  /** 区別できない名前が並んでいて、受信が止まっている（`sameFileNames.ts`）。あるあいだは、どの競合も選べない */
  sameNames?: string[];
}

/** 取ってきた版と競合している話。書く前の守りは、名前で止まっている組もここで数える（画面に出すのは `readIncomingView`） */
export const listConflicts = async (...args: Parameters<typeof readIncomingView>): Promise<IncomingView["conflicts"]> => (await readIncomingView(...args)).conflicts;

/** 取ってきた版を、画面に出すために見る */
export async function readIncomingView(
  fs: GitFs,
  root: string,
  base = "",
  /** 調べに失敗したら投げる（本文や資料に書く前の守り。「競合なし」とみなして書かない）。省けば空（画面に出すだけの所） */
  strict = false
): Promise<IncomingView> {
  const dir = workRepo(root, base).dir;
  try {
    // git で持っていない・まだ取ってきていない作品には、競合が無い
    const branch = (await git.currentBranch({ fs, dir })) ?? "main";
    await git.resolveRef({ fs, dir, ref: "HEAD" });
    await git.resolveRef({ fs, dir, ref: `refs/remotes/origin/${branch}` });
  } catch (error) {
    // 「無い」と分かったときだけ「競合なし」。読めなかっただけなら、書く前の守りでは投げる
    if (strict && (error as { code?: string }).code !== "NotFoundError") throw error;
    return { conflicts: [] };
  }
  try {
    const plan = await planIncoming({ fs, dir, touched: await readTouched(fs, dir) });
    const conflicts: IncomingView["conflicts"] = [];
    for (const { path, decision, ours, theirs } of plan.conflicts) {
      const name = await recordNameOf(fs, dir, path, ours, theirs);
      conflicts.push({ path, ...(decision ? { decision } : {}), ...(name ? { name } : {}) });
    }
    return {
      conflicts,
      ...(plan.sameNames ? { sameNames: plan.sameNames } : {}),
    };
  } catch (error) {
    if (strict) throw error;
    return { conflicts: [] };
  }
}

/** 1件1ファイルの設定資料の、中に書いてある名前（ファイルの名前は、改名しても古いまま・番号だけのことがある）。読めなければ undefined */
async function recordNameOf(fs: GitFs, dir: string, path: string, ours: string | null, theirs: string | null): Promise<string | undefined> {
  if (!materialKindOf(path)) return undefined;
  try {
    const bytes = ours !== null ? ((await fs.promises.readFile(`${dir}/${path}`)) as Uint8Array) : theirs !== null ? (await git.readBlob({ fs, cache: gitCache(fs), dir, oid: theirs })).blob : undefined;
    return bytes && recordName(decodeBytes(new Uint8Array(bytes)).text);
  } catch {
    return undefined;
  }
}

interface ConflictDeps {
  fs: GitFs;
  root: string;
  base?: string;
  store: FileStore;
  /** 置き場（`FileStore`）の側のリポジトリの道。省けばリポジトリの名前 */
  storeDir?: string;
}

/** 競合した話の両方の中身（選ぶ画面の材料）。もう競合でなければ undefined */
export async function readConflictMaterial(deps: ConflictDeps & { path: string }): Promise<ConflictMaterial | undefined> {
  const dir = workRepo(deps.root, deps.base).dir;
  const touched = await readTouched(deps.fs, dir);
  return readConflict({ fs: deps.fs, dir, touched, store: deps.store, storeDir: deps.storeDir ?? deps.root.split("/")[0]!, path: deps.path });
}

/** 競合した物を GitHub の側で変えたのが、パソコンかモバイル版か（`changeSender.ts`）。通信が遅いときは待たない（あとから画面の字を替えない） */
export async function readChangeSender(fs: GitFs, root: string, material: ConflictMaterial, token: () => Promise<string | undefined>, wait = 2500): Promise<ChangeSender | undefined> {
  const find = async () => {
    const { dir } = workRepo(root);
    const [key, target, base] = await Promise.all([token(), readRepoTarget(fs, dir), git.resolveRef({ fs, dir, ref: "HEAD" })]);
    return key && target ? findChangeSender({ owner: target.owner, repo: target.repo, token: key, base, theirs: material.theirsCommit, path: material.path }) : undefined;
  };
  return Promise.race([find().catch(() => undefined), new Promise<undefined>((done) => setTimeout(() => done(undefined), wait))]);
}

/**
 * 選んだものを当て、選んでいない競合が残っていなければ取り込む（全部選び終えたら取り込む。設計書 6章）。
 * `outcome` は取り込んだときだけ。`unfinished` は、選んだことは記録したのに、取り込みの途中で失敗した訳
 * （「保存できませんでした」と言うと、選び直しになる）
 */
export async function chooseConflict(
  /** `choice` が `{ text }` なら、項目ごとに選んで合わせた中身を書く */
  deps: ConflictDeps & { material: ConflictMaterial; choice: ConflictChoice | { text: string }; now?: Date }
): Promise<{ applied: ApplyChoiceResult; outcome?: SyncOutcome; unfinished?: unknown }> {
  const dir = workRepo(deps.root, deps.base).dir;
  if (await isHalfImported(deps.fs, dir)) return { applied: { ok: false, reason: "not_offered" } };
  const io = { fs: deps.fs, dir, touched: await readTouched(deps.fs, dir), store: deps.store, storeDir: deps.storeDir ?? deps.root.split("/")[0]! };
  const { material, choice, now } = deps;
  const applied = typeof choice === "string" ? await applyConflictChoice({ ...io, material, choice, now }) : await applyConflictText({ ...io, material, text: choice.text });
  if (!applied.ok) return { applied };
  try {
    const plan = await planIncoming(io);
    if (plan.undecided.length > 0) return { applied };
    return { applied, outcome: integrateOutcome(await integrateIncoming(io)) };
  } catch (error) {
    return { applied, unfinished: error };
  }
}
