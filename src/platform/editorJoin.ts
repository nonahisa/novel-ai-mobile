import { githubFetch } from "./githubFetch";
import { parseGithubRepoRef } from "novel-ai-assistant/src/core/githubRepoRef";
import { rememberEditorWork } from "./editorWorkspace";
import type { GitFsBackend } from "./gitFs";
import { importWork, type CloneFn, type GithubRepo, type ImportProgress, type ImportResult } from "./workImport";

/**
 * **招待から作品を追加**（設計書 13.4。本体の `features/joinAsEditor.ts` と同じ順：受諾 → 取り寄せ → 覚える。2026-12-06 作者の答え
 * 「パソコンの『招待から作品を追加』と同じ口を作る」）。
 *
 * - 招待の一覧と受諾は GitHub の API を2つ呼ぶだけ（`GET /user/repository_invitations`・`PATCH /user/repository_invitations/{id}`）。
 *   本体の `core/githubCollaboration.ts` は vscode に頼る `gitSetup.ts` を取り込むので、端末では使えない（2026-12-06 統合へ知らせた）。
 *   決まり（受諾 → 取り寄せ、招待が無ければ止める、もう参加していれば受け直さない）は本体と同じ。通信は WebView の fetch
 * - 取り寄せはふつうの取り寄せ（`importWork`。置き場の根。在るフォルダーには取り寄せない）
 * - 受け取った作品はこの端末で覚え、編集部の作品として見分ける（`editorWorkspace.ts`）
 * - 受諾の前に取り寄せない（招待を受けないと取れない）。取り寄せに失敗したら覚えない（作品の無い覚えを残さない）
 */
export type Fetcher = typeof fetch;

export interface RepositoryInvitation {
  id: number;
  /** `owner/repo` */
  fullName: string;
}

const API = "https://api.github.com";
const headers = (token: string) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" });

/** 届いている招待の一覧 */
export async function readInvitations(token: string, fetcher: Fetcher = (url, init) => githubFetch(url, init)): Promise<{ ok: true; invitations: RepositoryInvitation[] } | { ok: false; offline: boolean }> {
  try {
    const response = await fetcher(`${API}/user/repository_invitations?per_page=100`, { headers: headers(token) });
    if (!response.ok) return { ok: false, offline: false };
    const rows = (await response.json()) as unknown;
    const invitations: RepositoryInvitation[] = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const record = row as { id?: unknown; repository?: { full_name?: unknown } };
      if (typeof record.id === "number" && typeof record.repository?.full_name === "string") invitations.push({ id: record.id, fullName: record.repository.full_name });
    }
    return { ok: true, invitations };
  } catch {
    return { ok: false, offline: true };
  }
}

/** 招待を受ける。招待が無くても、もう読めるリポジトリなら受けたことにする（本体の `acceptEditorInvitation` と同じ） */
async function acceptInvitation(token: string, owner: string, repo: string, fetcher: Fetcher): Promise<{ ok: true } | { ok: false; reason: "notInvited" | "network" | "other"; detail: string }> {
  const listed = await readInvitations(token, fetcher);
  if (!listed.ok) return { ok: false, reason: listed.offline ? "network" : "other", detail: "招待の一覧を読み込めません" };
  const found = listed.invitations.find((invitation) => invitation.fullName.toLowerCase() === `${owner}/${repo}`.toLowerCase());
  try {
    if (found) {
      const response = await fetcher(`${API}/user/repository_invitations/${found.id}`, { method: "PATCH", headers: headers(token) });
      return response.ok ? { ok: true } : { ok: false, reason: "other", detail: `招待を受けられません（${response.status}）` };
    }
    // 招待が無い：もう受けていて読めるなら、そのまま進む
    const probe = await fetcher(`${API}/repos/${owner}/${repo}`, { headers: headers(token) });
    return probe.ok ? { ok: true } : { ok: false, reason: "notInvited", detail: "招待がありません" };
  } catch {
    return { ok: false, reason: "network", detail: "通信できません" };
  }
}

export type JoinResult =
  | { kind: "joined"; root: string }
  /** もう受け取っている（同じ名前の作品が在る）。受け取り直さず「1. 最新原稿の受け取り」へ */
  | { kind: "already"; root: string }
  | { kind: "bad_link" }
  | { kind: "not_invited" }
  | { kind: "failed"; detail: string; offline?: boolean }
  | { kind: "import_failed"; result: Exclude<ImportResult, { kind: "imported" } | { kind: "exists" }> };

export async function joinAsEditor(input: {
  /** 招待の一覧から選んだリポジトリの名前（`owner/repo`）か、作者から届いたリンク */
  link: string;
  token: string;
  backend: GitFsBackend;
  storage?: Pick<Storage, "getItem" | "setItem">;
  fetcher?: Fetcher;
  clone?: CloneFn;
  onProgress?: ImportProgress;
  /** 取り寄せの前の片づけで残した物の道（前に途中で止まった取り直し） */
  onKept?: (paths: string[]) => void;
}): Promise<JoinResult> {
  const fetcher: Fetcher = input.fetcher ?? ((url, init) => githubFetch(url, init));
  const ref = parseGithubRepoRef(input.link);
  if (!ref) return { kind: "bad_link" };
  const accepted = await acceptInvitation(input.token, ref.owner, ref.repo, fetcher);
  if (!accepted.ok) {
    if (accepted.reason === "notInvited") return { kind: "not_invited" };
    return { kind: "failed", detail: accepted.detail, offline: accepted.reason === "network" };
  }
  // 既定の枝を読む（取り寄せに要る）
  let defaultBranch = "main";
  let isPrivate = true;
  try {
    const response = await fetcher(`https://api.github.com/repos/${ref.owner}/${ref.repo}`, {
      headers: { Authorization: `Bearer ${input.token}`, Accept: "application/vnd.github+json" },
    });
    if (response.ok) {
      const body = (await response.json()) as { default_branch?: unknown; private?: unknown };
      if (typeof body.default_branch === "string") defaultBranch = body.default_branch;
      if (typeof body.private === "boolean") isPrivate = body.private;
    }
  } catch {
    // 読めなければ main で取り寄せてみる（失敗すれば取り寄せの失敗として出る）
  }
  const repo: GithubRepo = { owner: ref.owner, name: ref.repo, private: isPrivate, defaultBranch };
  const result = await importWork({
    backend: input.backend,
    repo,
    token: input.token,
    ...(input.clone ? { clone: input.clone } : {}),
    ...(input.onProgress ? { onProgress: input.onProgress } : {}),
  });
  if (result.kept) input.onKept?.(result.kept);
  if (result.kind === "exists") return { kind: "already", root: result.root };
  if (result.kind !== "imported") return { kind: "import_failed", result };
  rememberEditorWork(input.storage ?? globalThis.localStorage, result.root);
  return { kind: "joined", root: result.root };
}

/** 結果の1行 */
export function joinResultText(result: JoinResult): string {
  switch (result.kind) {
    case "joined":
      return "編集部として作品を受信しました";
    case "already":
      return "この作品は受信済みです。作者の最新の原稿は「1. 最新原稿の受け取り」で受信します";
    case "bad_link":
      return "GitHub のリポジトリのリンクとして認識できませんでした";
    case "not_invited":
      return "このリポジトリへの招待が見つかりません。作者に招待を送ってもらってから、もう一度お試しください";
    case "failed":
      return result.offline ? "通信できないため、招待を承認できませんでした" : "招待を承認できませんでした";
    case "import_failed":
      if (result.result.kind === "empty") return "招待は承認しましたが、作者が作品を送信していません。作者が送信したあとで、もう一度お試しください";
      return result.result.kind === "bad_name" ? "このリポジトリの名前では追加できません" : "招待は承認しましたが、作品を追加できませんでした。もう一度お試しください";
  }
}
