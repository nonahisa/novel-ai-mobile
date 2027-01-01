import { githubFetch } from "./githubFetch";
import "./bufferShim";
import git, { Errors } from "isomorphic-git";
import { createGitFs, type GitFsBackend } from "./gitFs";
import { gitHttp } from "./gitHttp";
import { carryLocalEdits, isHalfImported } from "./halfImport";
import { removeTree } from "./git";
import { GITHUB_API, type ApiFailureKind } from "./githubCommitApi";
import { noteFailure } from "./failureLog";
import { clashingInHead } from "./workPush";

/**
 * **作品を GitHub から取り寄せる**（設計書 4.4.3「［作品］の［＋］→ GitHub から取り寄せる。作者のリポジトリを
 * 一覧から選ぶ。取り寄せは浅い取得」・6章。引継ぎ書 65章）。
 *
 * - 一覧は `api.github.com/user/repos`（CORS を許す。WebView の fetch）。合言葉は Authorization の頭にだけ置く
 * - 取り寄せは浅い取得（`depth: 1`・既定の枝だけ）。置き場の直下に、リポジトリの名前のフォルダーで置く
 * - **合言葉は URL にも `.git/config` にも書かない**（git の取得には `onAuth` で渡す。origin は `https://github.com/<owner>/<repo>.git`）
 * - **在るフォルダーには取り寄せない**（作者の手元の作品を上書きしない）。隠しフォルダーで仕上げてから出す。前に途中で止まった物だけは取り直す
 * - `.` で始まる名前のリポジトリは、作品一覧が隠すので取り寄せない
 */

export interface GithubRepo {
  owner: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  /** 最後に送られた時刻（ms。無ければ undefined） */
  pushedAt?: number;
}

export type RepoListResult = { kind: "repos"; repos: GithubRepo[] } | { kind: "failed"; reason: ApiFailureKind };

export type Fetcher = (url: string, init: { headers: Record<string, string> }) => Promise<{ status: number; json(): Promise<unknown> }>;

const defaultFetcher: Fetcher = (url, init) => githubFetch(url, init);

/** 送る・取ってくると同じ分け方 */
export function statusFailure(status: number): ApiFailureKind {
  if (status === 401) return "sign_in_again";
  if (status === 403 || status === 404) return "no_access";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server";
  return "unknown";
}

/** 作者が書き込めるリポジトリ（自分のもの・共同のもの）を、最近送った順に。100件ずつ、3頁まで */
export async function listGithubRepos(token: string, fetcher: Fetcher = defaultFetcher, apiBase = GITHUB_API): Promise<RepoListResult> {
  const repos: GithubRepo[] = [];
  for (let page = 1; page <= 3; page += 1) {
    let response: { status: number; json(): Promise<unknown> };
    try {
      response = await fetcher(`${apiBase}/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator&page=${page}`, {
        headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
      });
    } catch {
      return { kind: "failed", reason: "offline" };
    }
    if (response.status !== 200) return { kind: "failed", reason: statusFailure(response.status) };
    const data = await response.json();
    if (!Array.isArray(data)) return { kind: "failed", reason: "unknown" };
    for (const item of data as Array<Record<string, unknown>>) {
      const owner = (item.owner as Record<string, unknown> | undefined)?.login;
      if (typeof item.name !== "string" || typeof owner !== "string") continue;
      const pushed = typeof item.pushed_at === "string" ? Date.parse(item.pushed_at) : NaN;
      repos.push({
        owner,
        name: item.name,
        private: item.private === true,
        defaultBranch: typeof item.default_branch === "string" ? item.default_branch : "main",
        ...(Number.isFinite(pushed) ? { pushedAt: pushed } : {}),
      });
    }
    if (data.length < 100) break;
  }
  return { kind: "repos", repos };
}

/** 置き場の直下に置けるリポジトリの名前か（作品一覧が隠す `.` で始まる名前は置かない） */
export function importableName(name: string): boolean {
  return name !== "" && !name.startsWith(".") && !/[\\/]/.test(name);
}

/** `kept`：途中で止まっていた作品を取り直した・前に退けた物を片づけたとき、端末にしか無かったので残した物の道（取り寄せがしくじっても付く） */
export type ImportResult = ImportOutcome & { kept?: string[] };
type ImportOutcome =
  | { kind: "imported"; root: string }
  /** 同じ名前のフォルダーがもう在る（取り寄せていない） */
  | { kind: "exists"; root: string }
  | { kind: "bad_name" }
  /** まだ何も入っていないリポジトリ（版が1つも無い）。端末には何も置かない */
  | { kind: "empty" }
  /** この端末では同じファイルになり、中身の違う名前が並んでいる（`sameFileNames.ts`）。片方しか置けないので、端末には何も置かない */
  | { kind: "same_names"; paths: string[] }
  /** `detail`：種類の分からない失敗の、元の短い訳（画面と失敗の記録に出す。2026-12-13 AQUOS。引継ぎ書 323章） */
  | { kind: "failed"; reason: ApiFailureKind; detail?: string };

export type ImportProgress = (phase: string, loaded: number, total?: number) => void;

export type CloneFn = (input: {
  fs: ReturnType<typeof createGitFs>;
  dir: string;
  url: string;
  ref: string;
  token: string;
  onProgress?: ImportProgress;
}) => Promise<void>;

/**
 * 取り寄せの進み具合の短い字（git の段の名前を作者の言葉に。分かれば割合、分からなければ数）。
 * 段の名前は isomorphic-git と GitHub が送るもの（Counting・Compressing は GitHub の側）
 */
export function progressLabel(phase: string, loaded: number, total?: number): string {
  const name = /receiving/i.test(phase)
    ? "受信"
    : /resolving/i.test(phase)
      ? "組み立て"
      : /workdir/i.test(phase)
        ? "ファイルを保存"
        : "準備";
  if (total && total > 0) return `${name} ${Math.min(100, Math.floor((loaded / total) * 100))}%`;
  return loaded > 0 ? `${name} ${loaded}` : name;
}

const defaultClone: CloneFn = async ({ fs, dir, url, ref, token, onProgress }) => {
  await git.clone({
    fs,
    http: await gitHttp(),
    dir,
    url,
    ref,
    depth: 1,
    singleBranch: true,
    onAuth: () => ({ username: "x-access-token", password: token }),
    ...(onProgress ? { onProgress: (event: { phase: string; loaded: number; total?: number }) => onProgress(event.phase, event.loaded, event.total) } : {}),
  });
};

/** git の取得の失敗の分け方（`workSyncRun.fetchFailure` と同じ） */
function cloneFailure(error: unknown): ApiFailureKind {
  if (error instanceof Errors.HttpError) return statusFailure(error.data.statusCode);
  if (error instanceof TypeError) return "offline";
  return "unknown";
}

/** 版が1つも無いか（`.git` は在るのに、枝がどこにも無い） */
async function hasNoVersion(fs: ReturnType<typeof createGitFs>, dir: string): Promise<boolean> {
  try {
    await fs.promises.stat(`${dir}/.git/HEAD`);
    if (await git.resolveRef({ fs, dir, ref: "HEAD" }).then(() => true, () => false)) return false;
    return (await git.listBranches({ fs, dir })).length === 0 && (await git.listBranches({ fs, dir, remote: "origin" })).length === 0;
  } catch {
    return false;
  }
}

/** つないである GitHub のリポジトリ（`owner/name`）。つないでいない・読めなければ undefined */
async function originOf(backend: GitFsBackend, dir: string): Promise<string | undefined> {
  try {
    const url: unknown = await git.getConfig({ fs: createGitFs(backend), dir, path: "remote.origin.url" });
    return typeof url === "string" ? /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url)?.[1] : undefined;
  } catch {
    return undefined;
  }
}

/** 置き場の直下で「取り寄せ済み」に数える名前（作りかけは数えない。取り寄せの一覧の印）。つないであるリポジトリの `owner/name` も入れる */
export async function importedRoots(backend: GitFsBackend, base = ""): Promise<Set<string>> {
  const names = await backend.readdir(base || "/").catch(() => [] as string[]);
  const done = new Set<string>();
  for (const name of names) {
    if (await isHalfImported(createGitFs(backend), `${base}/${name}`)) continue;
    done.add(name);
    // あとからつないだ作品は、フォルダーの名前とリポジトリの名前が違う（引継ぎ書 374章）。もう1つ取り寄せて二重にしない
    const origin = name.startsWith(".") ? undefined : await originOf(backend, `${base}/${name}`);
    if (origin) done.add(origin);
  }
  return done;
}

/** 取り寄せる。`base` は git の置き場の根（端末では空） */
export async function importWork(input: ImportInput): Promise<ImportResult> {
  // 前に退けたままの物を先に片づける（この作品の物なら、元の名前へ戻してから見る）
  const kept = (await settleAsides(input.backend, input.base)).map(({ path }) => path);
  const outcome = await takeWork(input, kept);
  return { ...outcome, ...(kept.length > 0 ? { kept } : {}) };
}

interface ImportInput {
  backend: GitFsBackend;
  repo: GithubRepo;
  token: string;
  base?: string;
  clone?: CloneFn;
  onProgress?: ImportProgress;
}

/** 残した物の道は `kept` へ足す */
async function takeWork(input: ImportInput, kept: string[]): Promise<ImportOutcome> {
  const { backend, repo } = input;
  if (!importableName(repo.name)) return { kind: "bad_name" };
  const root = repo.name;
  const base = input.base ?? "";
  const dir = `${base}/${root}`;
  const fs = createGitFs(backend);
  let half = false;
  try {
    if (await backend.stat(dir)) {
      // 途中で止まった物（前のバージョンの取り寄せ）なら、取り寄せ直す。そうでなければ触らない
      half = await isHalfImported(fs, dir);
      if (!half) return { kind: "exists", root };
      // 持ち主の違う同じ名前のリポジトリで取り直すと、前の作品の字が別の作品に混ざる。送り先を書く前に止まった空の物だけは、名前を見ずに取り直す
      const origin = await originOf(backend, dir);
      const empty = (await backend.readdir(dir)).every((name) => name === ".git");
      if (origin === undefined ? !empty : origin.toLowerCase() !== `${repo.owner}/${repo.name}`.toLowerCase()) return { kind: "exists", root };
    }
  } catch (error) {
    // 在るかどうか・途中かどうかを調べられなければ、何も書かずに止める
    noteFailure("GitHub から追加（置き場の調べ）", error, { リポジトリ: `${repo.owner}/${repo.name}` });
    return { kind: "failed", reason: "unknown" };
  }
  /*
    隠しフォルダーで仕上げてから、名前を替えて出す。前は作品の場所へ直に置いていて、途中でアプリが止まると、半端な作品が一覧に出たまま
    取り直せなかった（引継ぎ書 377章）
  */
  const making = `${IMPORTING_PREFIX}${crypto.randomUUID()}`;
  const asideName = `${ASIDE_PREFIX}${crypto.randomUUID()}-${root}`;
  active.add(making);
  active.add(asideName);
  try {
    for (const left of await backend.readdir(base || "/").catch(() => [] as string[])) {
      if (left.startsWith(IMPORTING_PREFIX) && !active.has(left)) await removeTree(backend, `${base}/${left}`).catch(() => undefined);
    }
    await (input.clone ?? defaultClone)({
      fs,
      dir: `${base}/${making}`,
      url: `https://github.com/${repo.owner}/${repo.name}.git`,
      ref: repo.defaultBranch,
      token: input.token,
      ...(input.onProgress ? { onProgress: input.onProgress } : {}),
    });
    // 空のリポジトリは、部品がしくじらずに返る。そのまま出すと、ずっと「追加の途中で停止」に見える
    if (await hasNoVersion(fs, `${base}/${making}`)) return { kind: "empty" };
    const same = await clashingInHead(fs, `${base}/${making}`);
    if (same.length > 0) return { kind: "same_names", paths: same };
    if (!half) {
      if (!(await moveInTurn(backend, `${base}/${making}`, dir))) return { kind: "exists", root };
      return { kind: "imported", root };
    }
    const seen = new Map<string, string>();
    // 入れ替えが済むまで「残した」に数えない（しくじれば、写した先ごと片づける）
    const carried = await carryLocalEdits(backend, dir, `${base}/${making}`, seen);
    // 半端な物を隠し名へ退けてから出す。出せなければ元へ戻す（戻せなければ、次に起こしたとき・取り寄せるときに戻す）
    const aside = `${base}/${asideName}`;
    if (!(await moveInTurn(backend, dir, aside))) throw new Error("前のフォルダーを移動できませんでした");
    try {
      if (!(await moveInTurn(backend, `${base}/${making}`, dir))) throw new Error("同じ名前のフォルダーが作られたため、入れ替えていません");
    } catch (error) {
      await moveInTurn(backend, aside, dir).catch(() => undefined);
      throw error;
    }
    kept.push(...carried);
    // 写しているあいだに保存された字も移してから消す。移せなければ残す（次の取り寄せで、もう一度照らす）
    try {
      kept.push(...(await carryLocalEdits(backend, aside, dir, seen)));
      await discard(backend, base, aside);
    } catch (error) {
      noteFailure("GitHub から追加（前の物の片づけ）", error, { 作品: root });
    }
    return { kind: "imported", root };
  } catch (error) {
    const reason = cloneFailure(error);
    // 元の中身を残す（今までは種類だけを返し、何で止まったかがどこにも残らなかった）
    noteFailure("GitHub から追加（取り寄せ）", error, { リポジトリ: `${repo.owner}/${repo.name}`, 種類: reason });
    const detail = error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160);
    return { kind: "failed", reason, ...(reason === "unknown" && detail ? { detail } : {}) };
  } finally {
    // 作りかけを残さない（出し終えていれば、もう無い）
    await removeTree(backend, `${base}/${making}`).catch(() => undefined);
    active.delete(making);
    active.delete(asideName);
  }
}

/** 取り寄せの途中の物の名前の頭（`.` で始まるので、作品の一覧にも同期にも出ない）。止まって残った物は、次に取り寄せるときに片づける */
export const IMPORTING_PREFIX = ".novelai-importing-";
/**
 * 取り直すために退けた、元の作品の名前の頭（うしろは番号と作品の名前）。**端末にしか無い字が入っているかもしれないので、照らさずに消さない**
 */
export const ASIDE_PREFIX = ".novelai-aside-";
const asideRoot = (name: string): string => name.slice(ASIDE_PREFIX.length + 37);
/** いま使っている物（触らない） */
const active = new Set<string>();

let moves: Promise<unknown> = Promise.resolve();
/**
 * フォルダーの名前を替える。置き先が在れば替えずに false。端末の部品は、置き先を消してから替えることがあるので（`atomicReplace.ts`）、
 * 必ず先に見る。見てから替えるまでに、ほかの入れ替えが割り込まないよう、1つずつ並べる。前の入れ替えが10秒たっても終わらなければ、
 * **進まずに投げる**（遅れて動き出した1つ目が、あとから置いた作品を消しうる。起こし直すまで取り寄せられないが、字は失わない）
 */
function moveInTurn(backend: GitFsBackend, from: string, to: string): Promise<boolean> {
  const step = async () => {
    if (!backend.renameDirectory) throw new Error("名前を変えられない保存先です");
    if (await backend.stat(to)) return false;
    await backend.renameDirectory(from, to);
    return true;
  };
  const before = moves;
  const run = Promise.race([before.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000))]).then((free) => {
    if (!free) throw new Error("前回の入れ替えが終わりません。アプリを再起動してから、もう一度お試しください");
    return step();
  });
  // 並ぶのは、前の物が本当に終わったあと（上限で投げても、列は空けない）
  moves = Promise.all([before, run.catch(() => undefined)]);
  return run;
}

/** 照らし終えた物を捨てる。先に作りかけの名前へ替える（消している途中で止まっても、欠けた作品として戻さない） */
async function discard(backend: GitFsBackend, base: string, path: string): Promise<void> {
  const trash = `${base}/${IMPORTING_PREFIX}${crypto.randomUUID()}`;
  if (await moveInTurn(backend, path, trash)) await removeTree(backend, trash).catch(() => undefined);
}

/** 退けたまま止まった作品を、元の名前へ戻す（アプリを起こしたとき・取り寄せの前）。戻した作品の名前を返す */
export async function restoreAsides(backend: GitFsBackend, base = ""): Promise<string[]> {
  const restored: string[] = [];
  for (const name of await backend.readdir(base || "/").catch(() => [] as string[])) {
    const root = name.startsWith(ASIDE_PREFIX) && !active.has(name) ? asideRoot(name) : "";
    if (!root) continue;
    try {
      if (await moveInTurn(backend, `${base}/${name}`, `${base}/${root}`)) restored.push(root);
    } catch (error) {
      noteFailure("退けた作品を戻す", error, { 作品: root });
    }
  }
  return restored;
}

/**
 * 退けたまま残っている物を片づける：作品が無ければ戻し、在れば、端末にしか無い字を移してから消す。残した物を返す。
 * アプリを起こしたときと、取り寄せの前に呼ぶ（残したままだと、あとで作品を端末から外したときに、古い半端な物が元の名前で戻る）
 */
export async function settleAsides(backend: GitFsBackend, base = ""): Promise<{ root: string; path: string }[]> {
  await restoreAsides(backend, base);
  const kept: { root: string; path: string }[] = [];
  for (const name of await backend.readdir(base || "/").catch(() => [] as string[])) {
    if (!name.startsWith(ASIDE_PREFIX) || active.has(name)) continue;
    const root = asideRoot(name);
    active.add(name);
    try {
      // 別のリポジトリの作品には混ぜない
      const origin = await originOf(backend, `${base}/${name}`);
      if (!root || !origin || origin !== (await originOf(backend, `${base}/${root}`))) continue;
      kept.push(...(await carryLocalEdits(backend, `${base}/${name}`, `${base}/${root}`)).map((path) => ({ root, path })));
      await discard(backend, base, `${base}/${name}`);
    } catch (error) {
      noteFailure("退けた作品の片づけ", error, { 作品: root });
    } finally {
      active.delete(name);
    }
  }
  return kept;
}
