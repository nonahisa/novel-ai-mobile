import { githubFetch } from "./githubFetch";
import { hashBytes } from "novel-ai-assistant/src/core/hash";
import "./bufferShim";
import git from "isomorphic-git";
import {
  EDITOR_SHARE_MANIFEST_FILE,
  LEDGER_DIRECTORY,
  SHARED_FILES,
  editingSiteFileText,
  parseEditingSite,
  editorLockedFiles,
  hasLockedUnder,
  isInsideRecoveryDirectory,
  isLockedFile,
  mergeProposalJsonl,
  nextShareManifest,
  parseEditingSiteRecord,
  parseShareManifest,
  replacedDirectories,
  shareManifestText,
  splitPreviousManifest,
  withEditingSite,
  type GithubRepoRef,
} from "../shared";
import { bytesToBase64 } from "./capacitorFileStore";
import { EDITING_SITE_PATH, copyRepoOf } from "./editorCopy";
import { LOCKS_PATH } from "./editorLedger";
import { EDITOR_PROPOSALS_PATH } from "./editorProposals";
import { decodeBytes } from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { isLearningPath } from "./learningShare";
import { GITHUB_API, pushViaGitHubApi, type ApiFetch, type CommitIdentity, type FileChange } from "./githubCommitApi";
import { readWorkLayout, scanWorkFolder, type ScanOptions } from "./workScan";
import { toStorePath } from "./paths";

/**
 * **作者の側：編集部へ渡す・採否を返す**（設計書 13.5.1。段 4-6。本体の `features/shareWithEditor.ts` と同じ写しを作る）。
 *
 * モバイル版は手元に写しのフォルダーを持たない。写しのリポジトリの今の木を API で読み、変わったファイルだけを1つの版にして
 * 送る（`pushViaGitHubApi`）。中身は本体と同じ：
 * - 本文と設定資料のフォルダーをまるごと置き換える（`replacedDirectories`）。ただし**校閲中の話（編集部の鍵のある話）は置き換えない**
 *   （`editorLockedFiles`・`isLockedFile`・`hasLockedUnder`）。回復先のフォルダーは入れない（`isInsideRecoveryDirectory`）
 * - 本文が作品の直下にある作品では、話の一覧に並ぶ原稿だけを1件ずつ写し、写しの印（目録）に載せる。前回の目録にあって今回写さない
 *   ものは消す（校閲中のものは残す。`splitPreviousManifest`・`nextShareManifest`）
 * - `.aiwriter/config.json`・`.gitignore`（`SHARED_FILES`）は上書き
 * - 写しの台帳は、作者の提案・鍵の行を足すだけで混ぜる（`mergeProposalJsonl`）。編集履歴には触れない
 * - 送り先は作品の `.aiwriter/editing.json` の `remoteUrl`（どちらの端末から渡しても同じ写し）。無いときだけ写しを作る（非公開）
 * - 編集部の GitHub の名前を覚えていなければ招く（`PUT /collaborators`、push の権限）。招けなくても渡したことは残す
 */

export type ShareFailure =
  | { kind: "offline" }
  | { kind: "sign_in_again" }
  | { kind: "no_access"; detail?: string }
  | { kind: "not_private" }
  | { kind: "too_large"; path: string }
  | { kind: "site_unreadable" }
  | { kind: "no_copy" }
  /** 作品のファイルを全部は並べられなかった（読めなかった話を写しから消さないように止めた） */
  | { kind: "unlisted" }
  | { kind: "unknown"; detail?: string };

export type ShareResult =
  | { ok: true; sent: boolean; created: boolean; invite?: "invited" | "already" | { failed: string }; ref: GithubRepoRef; skipped: number }
  | { ok: false; failure: ShareFailure };

/** GitHub が受け取る1ファイルの上限（本体の `GITHUB_FILE_LIMIT_BYTES`） */
const FILE_LIMIT = 100 * 1024 * 1024;
const BRANCH = "main";
const MANIFEST_PATH = `${LEDGER_DIRECTORY}/${EDITOR_SHARE_MANIFEST_FILE}`;

export interface ShareDeps {
  store: FileStore;
  workRoot: string;
  token: string;
  author: CommitIdentity;
  /**
   * 渡す相手（GitHub の名前）。前に招いていれば editing.json の名前。
   * 採否を返すとき（`allowCreate: false`）は無くてよい：送り先は写しの場所で決まり、招かない
   * （持ち主自身は GitHub が招待を断るので名前を覚えず、返せなくなっていた。2026-12-19 本物の試し。引継ぎ書 335章）
   */
  editorLogin?: string | undefined;
  /** 写しが無ければ作るか（採否を返すときは作らない） */
  allowCreate: boolean;
  scanOptions?: ScanOptions;
  fetcher?: ApiFetch;
  apiBase?: string;
  now?: Date;
}

type Answer = { ok: true; status: number; data: unknown } | { ok: false; failure: ShareFailure; status?: number };

function call(deps: Pick<ShareDeps, "token" | "fetcher" | "apiBase">) {
  const fetcher: ApiFetch = deps.fetcher ?? ((url, init) => githubFetch(url, init));
  const base = deps.apiBase ?? GITHUB_API;
  return async (method: string, path: string, body?: unknown): Promise<Answer> => {
    let response;
    try {
      response = await fetcher(`${base}${path}`, {
        method,
        headers: { accept: "application/vnd.github+json", authorization: `Bearer ${deps.token}`, "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return { ok: false, failure: { kind: "offline" } };
    }
    const data = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (response.status >= 200 && response.status < 300) return { ok: true, status: response.status, data };
    if (response.status === 401) return { ok: false, failure: { kind: "sign_in_again" }, status: 401 };
    if (response.status === 403 || response.status === 404) return { ok: false, failure: { kind: "no_access" }, status: response.status };
    return { ok: false, failure: { kind: "unknown", detail: String(response.status) }, status: response.status };
  };
}

const repoPath = (ref: GithubRepoRef) => `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;

/** 写しのリポジトリの名前（本体の `editingRepositoryBaseName` と同じ形：英数字の題はその名前、ほかは novel-年月日。末尾 -editing） */
export function copyRepositoryName(title: string, now: Date): string {
  const ascii = title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const pad = (value: number) => String(value).padStart(2, "0");
  const base = /^[\x20-\x7e]+$/.test(title.trim()) && ascii ? ascii : `novel-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  return `${base}-editing`;
}

/** 写しを作る（非公開。同じ名前があれば -2〜-9）。作ったら非公開かを確かめる */
export async function createCopyRepository(deps: Pick<ShareDeps, "token" | "fetcher" | "apiBase">, title: string, now: Date): Promise<{ ok: true; ref: GithubRepoRef } | { ok: false; failure: ShareFailure }> {
  const gh = call(deps);
  const base = copyRepositoryName(title, now);
  for (const name of [base, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base}-${n}`)]) {
    const made = await gh("POST", "/user/repos", { name, private: true, description: `${title.replace(/\s+/g, " ").slice(0, 280)}（編集者へ渡す用）` });
    if (!made.ok) {
      if (made.status === 422) continue;
      return { ok: false, failure: made.failure };
    }
    const record = made.data as { private?: unknown; name?: unknown; owner?: { login?: unknown } } | undefined;
    if (record?.private !== true) return { ok: false, failure: { kind: "not_private" } };
    if (typeof record.name !== "string" || typeof record.owner?.login !== "string") return { ok: false, failure: { kind: "unknown", detail: "作ったリポジトリの名前を読み込めません" } };
    return { ok: true, ref: { owner: record.owner.login, repo: record.name } };
  }
  return { ok: false, failure: { kind: "unknown", detail: "同じ名前のリポジトリが続いて、作れませんでした" } };
}

/** 編集部を招く（push の権限）。201 は招いた、204 はもう共同編集者 */
export async function inviteEditor(deps: Pick<ShareDeps, "token" | "fetcher" | "apiBase">, ref: GithubRepoRef, login: string): Promise<"invited" | "already" | { failed: string }> {
  const answer = await call(deps)("PUT", `${repoPath(ref)}/collaborators/${encodeURIComponent(login)}`, { permission: "push" });
  if (answer.ok) return answer.status === 204 ? "already" : "invited";
  if (answer.status === 404) return { failed: `GitHub に「${login}」という名前の人が見つかりませんでした。つづりを確認してください` };
  if (answer.status === 422) return { failed: `「${login}」さんは招待できませんでした（リポジトリの所有者自身は招待できません）` };
  if (answer.failure.kind === "offline") return { failed: "通信できないため、招待を送れませんでした" };
  return { failed: "招待を送れませんでした" };
}

/** 写しの今の版と木（ファイルの道と中身の名前）。まだ版が無い（作ったばかり）なら head なし */
async function readCopyTree(deps: ShareDeps, ref: GithubRepoRef): Promise<{ ok: true; head?: string; blobs: Map<string, string> } | { ok: false; failure: ShareFailure }> {
  const gh = call(deps);
  const head = await gh("GET", `${repoPath(ref)}/git/ref/heads/${BRANCH}`);
  // 空のリポジトリは 409（Git Repository is empty）か 404
  if (!head.ok) return head.status === 409 || head.status === 404 ? { ok: true, blobs: new Map() } : { ok: false, failure: head.failure };
  const sha = (head.data as { object?: { sha?: unknown } } | undefined)?.object?.sha;
  if (typeof sha !== "string") return { ok: false, failure: { kind: "unknown", detail: "編集部用のコピーの内容を読み込めません" } };
  const commit = await gh("GET", `${repoPath(ref)}/git/commits/${sha}`);
  if (!commit.ok) return { ok: false, failure: commit.failure };
  const treeSha = (commit.data as { tree?: { sha?: unknown } } | undefined)?.tree?.sha;
  if (typeof treeSha !== "string") return { ok: false, failure: { kind: "unknown", detail: "コピーのファイルの一覧を読み込めません" } };
  const tree = await gh("GET", `${repoPath(ref)}/git/trees/${treeSha}?recursive=1`);
  if (!tree.ok) return { ok: false, failure: tree.failure };
  const blobs = new Map<string, string>();
  for (const entry of ((tree.data as { tree?: unknown[] } | undefined)?.tree ?? []) as { path?: unknown; type?: unknown; sha?: unknown }[]) {
    if (entry.type === "blob" && typeof entry.path === "string" && typeof entry.sha === "string") blobs.set(entry.path, entry.sha);
  }
  return { ok: true, head: sha, blobs };
}

/** 写しの1ファイルの中身（字）。無ければ空 */
async function readCopyText(deps: ShareDeps, ref: GithubRepoRef, sha: string | undefined): Promise<string> {
  if (!sha) return "";
  const blob = await call(deps)("GET", `${repoPath(ref)}/git/blobs/${sha}`);
  const content = blob.ok ? (blob.data as { content?: unknown } | undefined)?.content : undefined;
  if (typeof content !== "string") throw new Error("コピーの記録を読み込めませんでした");
  return new TextDecoder().decode(Uint8Array.from(atob(content.replace(/\s+/g, "")), (char) => char.charCodeAt(0)));
}

/** 空のリポジトリに最初の版を作る（Git Data API は空のリポジトリでは使えない。目録を Contents API で置く） */
async function firstCommit(deps: ShareDeps, ref: GithubRepoRef): Promise<{ ok: true } | { ok: false; failure: ShareFailure }> {
  const made = await call(deps)("PUT", `${repoPath(ref)}/contents/${MANIFEST_PATH.split("/").map(encodeURIComponent).join("/")}`, {
    message: "編集部へ渡す用のコピーの作成",
    content: bytesToBase64(new TextEncoder().encode(shareManifestText([]))),
    branch: BRANCH,
    committer: { name: deps.author.name, email: deps.author.email },
    author: { name: deps.author.name, email: deps.author.email },
  });
  return made.ok ? { ok: true } : { ok: false, failure: made.failure };
}

/** 作品のフォルダーの下のファイルを全部（置き場の根からの道）。無ければ空 */
async function listDeep(store: FileStore, dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await store.listEntries(dir);
  } catch (error) {
    if (error instanceof FileNotFoundError) return [];
    throw error;
  }
  const files: string[] = [];
  for (const [name, kind] of entries) {
    const path = joinStorePath(dir, name);
    if (kind === "directory") files.push(...(await listDeep(store, path)));
    else files.push(path);
  }
  return files;
}

async function readIfAny(store: FileStore, path: string): Promise<Uint8Array | undefined> {
  try {
    return await store.readFile(path);
  } catch (error) {
    if (error instanceof FileNotFoundError) return undefined;
    throw error;
  }
}

/** 渡す・採否を返す。本体の `sendToEditor` と同じ写しを1つの版にして送る（断られたら読み直して1回だけやり直す） */
export async function shareWithEditor(deps: ShareDeps): Promise<ShareResult> {
  const { store, workRoot } = deps;
  const now = deps.now ?? new Date();
  const siteBytes = await readIfAny(store, joinStorePath(workRoot, EDITING_SITE_PATH));
  const siteText = siteBytes ? decodeBytes(siteBytes).text : "";
  const siteRecord = parseEditingSiteRecord(siteText);
  // 壊れた記録は書き換えずに止める（本体と同じ。直すのは作者）
  if (!siteRecord) return { ok: false, failure: { kind: "site_unreadable" } };
  // 上で読めた中身から（もう一度読んで失敗すると、覚えた写しが無いとみなして2つ目を作る）
  const site = parseEditingSite(siteText);
  const layout = await readWorkLayout(store, workRoot);
  let ref = copyRepoOf(site);
  let created = false;
  if (!ref) {
    if (!deps.allowCreate) return { ok: false, failure: { kind: "no_copy" } };
    const made = await createCopyRepository(deps, layout.title, now);
    if (!made.ok) return made;
    ref = made.ref;
    created = true;
    // 作ったらすぐ覚える（このあと失敗しても、次はこの写しへ送る。2つ目を作らない）
    await writeSite(store, workRoot, siteRecord, { remoteUrl: cloneUrl(ref), ...(site.editorLogin ? { editorLogin: site.editorLogin } : {}), ...(site.formerEditorLogin ? { formerEditorLogin: site.formerEditorLogin } : {}) });
  }

  // 覚えていた写しへ送る前に、非公開かを確かめる（本体の `verifyKnownDestination`。editing.json は同期されるので、
  // 書き換えられていても公開のリポジトリへ本文を送らない）
  if (!created) {
    const seen = await call(deps)("GET", repoPath(ref));
    if (!seen.ok) return { ok: false, failure: seen.failure };
    if ((seen.data as { private?: unknown } | undefined)?.private !== true) return { ok: false, failure: { kind: "not_private" } };
  }
  let sent = false;
  let settled = false;
  let skipped = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    let state = await readCopyTree(deps, ref);
    if (!state.ok) return state;
    if (!state.head) {
      const first = await firstCommit(deps, ref);
      if (!first.ok) return first;
      state = await readCopyTree(deps, ref);
      if (!state.ok) return state;
      if (!state.head) return { ok: false, failure: { kind: "unknown", detail: "編集部用のコピーを作成できませんでした" } };
    }
    const plan = await planShare(deps, layout, state.blobs, (sha) => readCopyText(deps, ref!, sha));
    if ("failure" in plan) return { ok: false, failure: plan.failure };
    skipped = plan.skipped;
    const pushed = await pushViaGitHubApi(
      { owner: ref.owner, repo: ref.repo, branch: BRANCH, token: deps.token, baseCommit: state.head, changes: plan.changes, message: `${layout.title} を編集部へ渡す`, author: deps.author },
      deps.fetcher,
      deps.apiBase
    );
    if (pushed.kind === "behind") continue;
    if (pushed.kind === "failed") return { ok: false, failure: pushed.error.kind === "offline" || pushed.error.kind === "sign_in_again" ? { kind: pushed.error.kind } : { kind: "unknown", detail: pushed.error.kind } };
    sent = pushed.kind === "pushed";
    settled = true;
    break;
  }
  // 2回とも向こうが先だった：渡せていないので、できたと言わない
  if (!settled) return { ok: false, failure: { kind: "unknown", detail: "コピーが続けて変更されました" } };

  // 招くのは渡すときだけ・名前を覚えていないときだけ（本体と同じ。2台目でも editing.json の名前を見る）
  let invite: "invited" | "already" | { failed: string } | undefined;
  let editorLogin = site.editorLogin;
  if (deps.allowCreate && deps.editorLogin && editorLogin?.toLowerCase() !== deps.editorLogin.toLowerCase()) {
    invite = await inviteEditor(deps, ref, deps.editorLogin);
    if (invite === "invited" || invite === "already") editorLogin = deps.editorLogin;
  }
  const latest = parseEditingSiteRecord(new TextDecoder().decode((await readIfAny(store, joinStorePath(workRoot, EDITING_SITE_PATH))) ?? new Uint8Array())) ?? siteRecord;
  await writeSite(store, workRoot, latest, {
    remoteUrl: cloneUrl(ref),
    ...(editorLogin ? { editorLogin } : {}),
    ...(site.formerEditorLogin ? { formerEditorLogin: site.formerEditorLogin } : {}),
  });
  return { ok: true, sent, created, ...(invite ? { invite } : {}), ref, skipped };
}

const cloneUrl = (ref: GithubRepoRef) => `https://github.com/${ref.owner}/${ref.repo}.git`;

async function writeSite(store: FileStore, workRoot: string, record: Record<string, unknown>, site: { remoteUrl: string; editorLogin?: string; formerEditorLogin?: string }): Promise<void> {
  const path = joinStorePath(workRoot, EDITING_SITE_PATH);
  const bytes = new TextEncoder().encode(editingSiteFileText(withEditingSite(record, site)));
  const before = await readIfAny(store, path);
  if (before) return store.writeFile(path, bytes, { mode: "overwrite", expectedHash: hashBytes(before) });
  await store.createDirectory(path.slice(0, path.lastIndexOf("/"))).catch(() => undefined);
  await store.writeFile(path, bytes, { mode: "create" });
}

const UNLISTED = "unlisted";

/** 写しへ送る変更を組む（読むだけ。送らない） */
export async function planShare(
  deps: Pick<ShareDeps, "store" | "workRoot" | "scanOptions">,
  layout: { manuscript: string; settings: string },
  remote: ReadonlyMap<string, string>,
  readRemote: (sha: string | undefined) => Promise<string>
): Promise<{ changes: FileChange[]; skipped: number } | { failure: ShareFailure }> {
  const { store, workRoot } = deps;
  // 写しの道は NFC にそろえる（iOS の置き場の名前は NFD のことがある。版の木は NFC。引継ぎ書 263章）。読むときは置き場の名前のまま
  const rel = (path: string) => path.slice(workRoot.length + 1);
  const key = (relative: string) => relative.normalize("NFC");
  const changes = new Map<string, FileChange>();
  const put = async (relative: string, bytes: Uint8Array) => {
    if (bytes.byteLength > FILE_LIMIT) throw Object.assign(new Error("too_large"), { path: relative });
    const { oid } = await git.hashBlob({ object: bytes });
    const path = key(relative);
    if (remote.get(path) === oid) return;
    changes.set(path, { path, bytes, oid });
  };
  const remove = (relative: string) => {
    if (remote.has(relative)) changes.set(relative, { path: relative, deleted: true });
  };

  // 写しの台帳に作者の行を足し、写しの鍵から校閲中の話を出す（本体と同じ順）
  const ledgerTexts = new Map<string, string>();
  for (const relative of [EDITOR_PROPOSALS_PATH, LOCKS_PATH]) {
    const copyText = await readRemote(remote.get(relative));
    const mine = await readIfAny(store, joinStorePath(workRoot, relative));
    const merged = mergeProposalJsonl(copyText, mine ? new TextDecoder().decode(mine) : "");
    ledgerTexts.set(relative, merged.text);
    if (merged.added > 0) changes.set(relative, { path: relative, bytes: new TextEncoder().encode(merged.text) });
  }
  const locked = editorLockedFiles(ledgerTexts.get(LOCKS_PATH) ?? "");
  let skipped = 0;

  try {
    // 原稿の置き場は、話の一覧と同じ決め方で（設定が `本文` でも原稿が直下にある作品がある。本体の `resolveManuscriptDir`）
    const work = await scanWorkFolder(store, workRoot, deps.scanOptions);
    // 読めないフォルダーのある一覧で比べると、読めなかった話を写しから消す
    if (work.unreadable) return { failure: { kind: "unlisted" } };
    /** 一覧に出なかった物を写しから消す前に、端末に本当に無いかを1つずつ確かめる（端末は、開けなかったフォルダーも空の一覧で返す） */
    const removeMissing = async (relative: string): Promise<void> => {
      if (remote.has(relative) && !isInsideRecoveryDirectory(relative) && !isLearningPath(relative) && (await readIfAny(store, joinStorePath(workRoot, relative)))) throw new Error(UNLISTED);
      remove(relative);
    };
    const manuscriptAtRoot = work.manuscriptAtRoot === true || layout.manuscript === workRoot;
    const directories = replacedDirectories(rel(layout.manuscript) || ".", rel(layout.settings) || ".").filter((dir) => dir !== "." && !(manuscriptAtRoot && dir === "."));
    for (const directory of directories) {
      const local = (await listDeep(store, joinStorePath(workRoot, directory))).map(rel).filter((path) => !isInsideRecoveryDirectory(path) && !isLearningPath(path));
      const localSet = new Set(local.map(key));
      const lockedHere = hasLockedUnder(locked, directory);
      // まるごと置き換え：写しにあって手元に無いものは消す（校閲中の話は残す）
      for (const path of remote.keys()) {
        if (!path.startsWith(`${directory}/`) || localSet.has(path)) continue;
        if (lockedHere && isLockedFile(locked, path)) continue;
        await removeMissing(path);
      }
      for (const path of local) {
        if (isLockedFile(locked, key(path))) {
          skipped++;
          continue;
        }
        await put(path, (await store.readFile(joinStorePath(workRoot, path)))!);
      }
    }
    // 本文が作品の直下にある作品：話の一覧に並ぶ原稿だけを1件ずつ。前回の目録との差で消す
    const previous = parseShareManifest(await readRemote(remote.get(MANIFEST_PATH)));
    let rootCopies: string[] = [];
    if (manuscriptAtRoot) {
      rootCopies = work.episodes.flatMap((episode) => {
        const path = toStorePath(episode.filePath);
        return path?.startsWith(`${workRoot}/`) ? [rel(path)] : [];
      });
      for (const path of rootCopies) {
        if (isLockedFile(locked, key(path))) {
          skipped++;
          continue;
        }
        await put(path, (await store.readFile(joinStorePath(workRoot, path)))!);
      }
    }
    const rootKeys = rootCopies.map(key);
    for (const path of splitPreviousManifest(previous, rootKeys, locked).remove) remove(path);
    for (const shared of SHARED_FILES) {
      const bytes = await readIfAny(store, joinStorePath(workRoot, shared));
      if (bytes) await put(shared, bytes);
    }
    await put(MANIFEST_PATH, new TextEncoder().encode(shareManifestText(nextShareManifest(rootKeys, previous, locked))));
  } catch (error) {
    if (error instanceof Error && error.message === UNLISTED) return { failure: { kind: "unlisted" } };
    const path = (error as { path?: unknown }).path;
    if (error instanceof Error && error.message === "too_large" && typeof path === "string") return { failure: { kind: "too_large", path } };
    throw error;
  }
  return { changes: [...changes.values()], skipped };
}

/** 作者に出す1行 */
export function shareFailureText(failure: ShareFailure): string {
  switch (failure.kind) {
    case "offline":
      return "通信できないため、渡せませんでした";
    case "sign_in_again":
      return "GitHub にサインインし直してください";
    case "no_access":
      return "コピーのリポジトリへ送信する権限がありません（GitHub のアカウントを確認してください）";
    case "not_private":
      return "作ったリポジトリが非公開になっていないため、送信しませんでした。GitHub で非公開にしてから、もう一度お試しください";
    case "too_large":
      return `${failure.path} が 100MB を超えているため、GitHub へ送信できません`;
    case "site_unreadable":
      return ".aiwriter/editing.json を読み込めないため、変更せずに中止しました。パソコンで開いて直してください";
    case "unlisted":
      return "作品のファイルをすべては読み込めなかったため、渡していません。もう一度お試しください";
    case "no_copy":
      return "編集部へ渡していない作品です";
    case "unknown":
      return `渡せませんでした${failure.detail ? `（${failure.detail}）` : ""}`;
  }
}
