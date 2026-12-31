import { githubFetch } from "./githubFetch";
import "./bufferShim";
import git from "isomorphic-git";
import { gitCache } from "./gitCache";
import { GITHUB_API, type ApiFetch } from "./githubCommitApi";
import type { createGitFs } from "./gitFs";

/**
 * **2回目からの受信は、手元の版より新しい分だけを取る**（2026-12-05 母艦の決め A。引継ぎ書 262章）。
 *
 * 前は受信のたびに深さ1で取得していた。GitHub は浅い取得では手元の版を見ずに木を丸ごと送るので、新しい版が無くても書庫ほぼ丸ごと
 * （iPad の novels で約 4.4MB）を取り直し、新しい版のたびに丸ごとの pack が1つずつ増えていた。
 *
 * 1. GitHub の枝の版を API で聞く（小さい）。手元にもうその版があれば、取りに行かずに `refs/remotes/origin/<枝>` だけそろえる
 * 2. 手元の枝の版（`refs/heads/<枝>`。isomorphic-git が取得のときに「持っている」と伝える版）の子孫かを、GitHub の compare で聞く。
 *    子孫（ahead）なら深さを付けずに取る。新しい版の分だけが届く
 * 3. 歴史を書き換えて送られた（diverged・behind）・関係が分からない・聞けない・手元に枝が無いときは、前と同じく深さ1で取る
 *    （深さなしで取ると、つながらない歴史を全部取りに行って大きくなるため）
 *
 * すでに溜まった古い pack は片づけない（2026-12-05 母艦：やらない）
 */

type GitFs = ReturnType<typeof createGitFs>;

export interface IncrementalFetchInput {
  fs: GitFs;
  dir: string;
  owner: string;
  repo: string;
  branch: string;
  token?: string;
  fetcher?: ApiFetch;
  apiBase?: string;
  /** 取得そのもの（`depth` が undefined なら深さなし）。端末では isomorphic-git の fetch、試験では偽の GitHub */
  gitFetch: (depth: number | undefined) => Promise<void>;
  /**
   * 向こうの枝の版がもう分かっているとき（送ったばかりの版）。枝の版を API で聞き直さない。
   * 聞き直すと、送る前に聞いた同じ URL の答えを端末が覚えていて（GitHub の答えは `max-age=60`）古い版が返り、
   * 「もう持っている」と取得を飛ばしていた（2026-12-09 夜 Mac の写しで、送った版が3分後の自動の受信まで手元に無かった。引継ぎ書 289章）
   */
  knownHead?: string;
  /** 手元の枝の版から見た、あちらの版（GitHub の compare の答え）。聞けなければ呼ばない。`behind` は、前に同期した版より古い */
  onRelation?: (relation: RemoteRelation) => void;
}

export type RemoteRelation = "ahead" | "behind" | "diverged" | "identical";

const enc = encodeURIComponent;

/** 答えの中身。無い（404）なら null、聞けなければ undefined */
async function apiGet(input: IncrementalFetchInput, path: string): Promise<unknown | null | undefined> {
  if (!input.token) return undefined;
  const fetcher = input.fetcher ?? ((url, init) => githubFetch(url, init));
  try {
    const response = await fetcher(`${input.apiBase ?? GITHUB_API}${path}`, {
      method: "GET",
      // 端末に覚えさせない（枝の版は送るたびに変わる）
      cache: "no-store",
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${input.token}`, "x-github-api-version": "2022-11-28" },
    });
    if (response.status === 404) return null;
    if (response.status !== 200) return undefined;
    return await response.json();
  } catch {
    return undefined;
  }
}

async function hasCommit(fs: GitFs, dir: string, oid: string): Promise<boolean> {
  try {
    await git.readCommit({ fs, cache: gitCache(fs), dir, oid });
    return true;
  } catch {
    return false;
  }
}

/** 深さを決めて取得し、取ってきた枝の版を返す */
export async function fetchIncrementally(input: IncrementalFetchInput): Promise<string> {
  const { fs, dir, branch } = input;
  const remoteRef = `refs/remotes/origin/${branch}`;
  const repoPath = `/repos/${enc(input.owner)}/${enc(input.repo)}`;
  let remoteHead = input.knownHead;
  if (!remoteHead) {
    const refData = (await apiGet(input, `${repoPath}/git/ref/heads/${branch.split("/").map(enc).join("/")}`)) as
      | { object?: { sha?: unknown } }
      | null
      | undefined;
    remoteHead = typeof refData?.object?.sha === "string" ? refData.object.sha : undefined;
  }

  let local: string | undefined;
  try {
    local = await git.resolveRef({ fs, dir, ref: `refs/heads/${branch}` });
  } catch {
    local = undefined;
  }
  const relate = async (): Promise<RemoteRelation | undefined> => {
    const compare = (await apiGet(input, `${repoPath}/compare/${local}...${remoteHead}`)) as { status?: unknown } | null | undefined;
    // 404：前に同期した版が GitHub にもう無い・2つの版に共通の元が無い（枝の版は聞けているので、開けないリポジトリではない。
    // 2026-12-25 に公開のリポジトリで確かめた）。続きではない
    const known = compare === null ? "diverged" : (["ahead", "behind", "diverged", "identical"] as const).find((one) => one === compare?.status);
    if (known) input.onRelation?.(known);
    return known;
  };

  let depth: number | undefined = 1;
  if (remoteHead) {
    // 1. もう持っている版なら取りに行かない
    if (await hasCommit(fs, dir, remoteHead)) {
      await git.writeRef({ fs, dir, ref: remoteRef, value: remoteHead, force: true });
      // 手元に在るのに、いまの枝の版ではない：古い版へ戻されたのかもしれない（浅い歴史では、手元だけでは分からない）
      if (local && local !== remoteHead && input.onRelation) await relate();
      return remoteHead;
    }
    // 2. 手元の枝の版の子孫なら、新しい分だけ
    if (local && (await relate()) === "ahead") depth = undefined;
  }
  await input.gitFetch(depth);
  return git.resolveRef({ fs, dir, ref: remoteRef });
}
