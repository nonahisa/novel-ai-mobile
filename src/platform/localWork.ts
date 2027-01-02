import git from "isomorphic-git";
import { EDITING_HOME_FOLDER, sanitizeFileName } from "../shared";
import { noteFailure } from "./failureLog";
import { joinStorePath, type FileStore } from "./fileStore";
import { removeTree } from "./git";
import { createGitFs, type GitFsBackend } from "./gitFs";
import type { ApiFailureKind } from "./githubCommitApi";
import { createPrivateRepo, newWorkGitignore, repoNameProblem, scaffoldNewWork } from "./newWork";
import { findWorkRoots } from "./workScan";
import { importWork, type CloneFn } from "./workImport";

/**
 * **この端末だけの作品**（引継ぎ書 374章。2026-12-24 作者の答え「作る時に選びます」）。git を持たない、置き場の直下の1フォルダー。
 *
 * あとから GitHub に置くときも、つなぐのはその作品だけ（1作品＝1リポジトリ。Windows版と決めた）。隣の作品には触れない。
 */

/** アプリが置き場の直下で別の用に使う名前（編集部の置き場・動作確認ページの取得〈丸ごと消す〉・縦書きの試し） */
const RESERVED = new Set([EDITING_HOME_FOLDER, "確認_git", "試し"]);

/**
 * 題から作るフォルダーの名前。`.` で始まると作品一覧が隠す。端末の1つの名前は 255 バイトまで（iOS は濁点を分けて数えるので、その形で測る）。
 * 「%」は道の符号に読めてしまうので替える
 */
export function localFolderName(title: string): string {
  const cleaned = sanitizeFileName(title.replace(/[\u0000-\u001f\u007f]/g, " "))
    .replace(/%/g, "％")
    .trim()
    .replace(/^\.+/, "")
    .normalize("NFC");
  let name = "";
  for (const char of [...cleaned].slice(0, 60)) {
    if (new TextEncoder().encode((name + char).normalize("NFD")).length > 200) break;
    name += char;
  }
  name = name.replace(/[.\s]+$/, "") || "作品";
  return RESERVED.has(name) ? `${name}（作品）` : name;
}

export type LocalWorkResult = { kind: "created"; root: string } | { kind: "local_exists" };

/** 端末の中だけに、「新規作成」と同じ形で作る */
export async function createLocalWork(input: { backend: GitFsBackend; store: FileStore; title: string; base?: string; now?: Date }): Promise<LocalWorkResult> {
  const title = input.title.trim();
  const root = localFolderName(title);
  const { backend, store } = input;
  const base = input.base ?? "";
  if (await backend.stat(`${base}/${root}`)) return { kind: "local_exists" };
  await makeWork({ backend, base, root }, (making) => scaffoldNewWork(store, making, title, input.now));
  return { kind: "created", root };
}

/**
 * 隠しフォルダーで形を作り終えてから、名前を替えて出す（途中で止まって、欠けた作品が残らないように）。`root` が無いことは、呼ぶ側が見ておく。
 * `fill` には、隠しフォルダーの名前（置き場の根から）を渡す
 */
export async function makeWork(place: { backend: GitFsBackend; base?: string; root: string }, fill: (making: string) => Promise<void>): Promise<void> {
  const { backend, root } = place;
  const base = place.base ?? "";
  if (!backend.renameDirectory) throw new Error("名前を変えられない保存先です");
  const making = `${MAKING_PREFIX}${crypto.randomUUID()}`;
  makingNow.add(making);
  try {
    // 前に止まった作りかけは、空の形か、バックアップから写した途中の物だけなので片づける（いま作っている物には触らない）
    for (const left of await backend.readdir(base || "/").catch(() => [] as string[])) {
      if (left.startsWith(MAKING_PREFIX) && !makingNow.has(left)) await removeTree(backend, `${base}/${left}`).catch(() => undefined);
    }
    await fill(making);
    if (await backend.stat(`${base}/${root}`)) throw new Error("同じ名前のフォルダーが、途中でできました");
    await backend.renameDirectory(`${base}/${making}`, `${base}/${root}`);
  } finally {
    await removeTree(backend, `${base}/${making}`).catch(() => undefined);
    makingNow.delete(making);
  }
}

/** 作りかけの作品の名前の頭（`.` で始まるので、作品の一覧にも同期にも出ない） */
const MAKING_PREFIX = ".novelai-making-";
const makingNow = new Set<string>();

/** つなぐ途中の `.git` を組み立てる場所の名前の頭（`.` で始まるので、作品の一覧にも同期にも出ない） */
export const LINKING_PREFIX = ".novelai-linking-";

export type LinkResult =
  | { kind: "linked"; repo: string }
  | { kind: "bad_name"; problem: string }
  /** もうつないである */
  | { kind: "already" }
  /** ほかの作品をつないでいる最中（何も作っていない） */
  | { kind: "busy" }
  /** 作品1つのフォルダーではない（書庫・書庫の中の作品）。何も作っていない */
  | { kind: "not_single" }
  | { kind: "repo_exists" }
  /** GitHub には作れたが、端末でつなげなかった（作品はそのまま。空のリポジトリが GitHub に残る） */
  | { kind: "half"; repo: string }
  | { kind: "failed"; reason: ApiFailureKind };

let linking = false;

/**
 * この端末だけの作品を、GitHub の新しい非公開のリポジトリにつなぐ。**作品の中の在るファイルには触れない**（送るのは、作者が［送信］を押したとき）。
 *
 * `.git` は別の隠しフォルダーに取り寄せて仕上げ、名前を替えて作品の中へ置く。途中で止まっても、作品は「この端末だけ」のまま残る。
 * つなぐのは一度に1つだけ（2本走ると、組み立て途中の物を互いに片づける）
 */
export async function linkWorkToGithub(input: LinkInput): Promise<LinkResult> {
  if (linking) return { kind: "busy" };
  linking = true;
  try {
    return await link(input);
  } finally {
    linking = false;
  }
}

interface LinkInput {
  backend: GitFsBackend;
  store: FileStore;
  root: string;
  title: string;
  token: string;
  repoName: string;
  base?: string;
  createRepo?: typeof createPrivateRepo;
  clone?: CloneFn;
}

async function link(input: LinkInput): Promise<LinkResult> {
  const { backend, store, root } = input;
  const base = input.base ?? "";
  const dir = `${base}/${root}`;
  const name = input.repoName.trim();
  const problem = repoNameProblem(name);
  if (problem) return { kind: "bad_name", problem };
  // 一緒に送られる作品が、この1つだけのときに限る
  const inside = root.includes("/") ? [] : (await findWorkRoots(store)).filter((work) => work === root || work.startsWith(`${root}/`));
  if (inside.length !== 1 || inside[0] !== root) return { kind: "not_single" };
  if (await backend.stat(`${dir}/.git`)) return { kind: "already" };
  if (!backend.renameDirectory) return { kind: "failed", reason: "unknown" };

  const created = await (input.createRepo ?? createPrivateRepo)(input.token, name, input.title.trim());
  if (created.kind === "exists") return { kind: "repo_exists" };
  if (created.kind === "failed") return created;
  const repo = `${created.repo.owner}/${created.repo.name}`;

  // 前に止まった組み立て途中の物は、取り寄せた物だけなので片づける
  for (const left of await backend.readdir(base || "/").catch(() => [] as string[])) {
    if (left.startsWith(LINKING_PREFIX)) await removeTree(backend, `${base}/${left}`).catch(() => undefined);
  }
  const workshop = `${base}/${LINKING_PREFIX}${crypto.randomUUID()}`;
  try {
    await backend.mkdir(workshop);
    const imported = await importWork({ backend, repo: created.repo, token: input.token, base: workshop, ...(input.clone ? { clone: input.clone } : {}) });
    if (imported.kind !== "imported") return { kind: "half", repo };
    const taken = `${workshop}/${imported.root}`;
    // 欠けた物を置かない（置くと「状態を読めません」になり、画面からつなぎ直せない）
    const fs = createGitFs(backend);
    const head = await git.resolveRef({ fs, dir: taken, ref: "HEAD" });
    const { commit } = await git.readCommit({ fs, dir: taken, oid: head });
    await git.readTree({ fs, dir: taken, oid: commit.tree });
    if (!(await git.getConfig({ fs, dir: taken, path: "remote.origin.url" }))) throw new Error("送り先が書かれていません");
    // 作品に前からある .gitignore には触れずに、作業用の物を送らない決まりを効かせる
    await backend.mkdir(`${taken}/.git/info`).catch(() => undefined);
    await backend.writeFile(`${taken}/.git/info/exclude`, new TextEncoder().encode(newWorkGitignore()));
    // リポジトリの初めの版の物（README）が作品に無いと「消した」に見えるので、無い物だけを足す
    for (const file of await backend.readdir(taken)) {
      if (file === ".git" || (await backend.stat(`${taken}/${file}`))?.type !== "file") continue;
      await putIfMissing(backend, store, `${dir}/${file}`, joinStorePath(root, file), await backend.readFile(`${taken}/${file}`));
    }
    // 作り直せる作業用の物を送らない決まり
    await putIfMissing(backend, store, `${dir}/.gitignore`, joinStorePath(root, ".gitignore"), new TextEncoder().encode(newWorkGitignore()));
    if (await backend.stat(`${dir}/.git`)) return { kind: "already" };
    try {
      await backend.renameDirectory(`${taken}/.git`, `${dir}/.git`);
    } catch (error) {
      // 写してから消す端末で写しかけたら、いま置きかけた物だけを片づける（直前に、無いのを見ている）
      await removeTree(backend, `${dir}/.git`).catch(() => undefined);
      throw error;
    }
    return { kind: "linked", repo };
  } catch (error) {
    noteFailure("クラウドに保存（連携）", error, { 作品: root });
    return { kind: "half", repo };
  } finally {
    await removeTree(backend, workshop).catch(() => undefined);
  }
}

async function putIfMissing(backend: GitFsBackend, store: FileStore, path: string, storePath: string, bytes: Uint8Array): Promise<void> {
  if (!(await backend.stat(path))) await store.writeFile(storePath, bytes, { mode: "create" });
}

export function linkResultText(result: LinkResult): string {
  switch (result.kind) {
    case "linked":
      return "GitHub と連携しました。まだ送信していません。［GitHub へ送信］か［全体同期］を押すと、本文が GitHub に保存されます";
    case "bad_name":
      return result.problem;
    case "already":
      return "この作品は、すでに GitHub と連携しています。";
    case "busy":
      return "ほかの作品を連携しています。完了後に、もう一度お試しください。";
    case "not_single":
      return "作品1つのフォルダーではないため、連携できません。";
    case "repo_exists":
      return "同じ名前のリポジトリが、すでに GitHub にあります。別の名前にしてください。";
    case "half":
      return `GitHub に非公開のリポジトリ「${result.repo}」はできましたが、端末の作品と連携できませんでした。作品はこの端末にそのままあります。もう一度連携するときは、別の名前にしてください。`;
    case "failed":
      return result.reason === "sign_in_again"
        ? "GitHub にサインインし直してください。"
        : result.reason === "offline"
          ? "インターネットに接続してから、もう一度お試しください。"
          : result.reason === "no_access"
            ? "リポジトリを作る権限がありません。サインインした GitHub のアカウントを確認してください。"
            : "GitHub にリポジトリを作れませんでした。";
  }
}
