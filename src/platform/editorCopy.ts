import { githubFetch } from "./githubFetch";
import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { decodeLedger } from "./ledgerText";
import {
  EDITING_SITE_FILE,
  LEDGER_DIRECTORY,
  decodeBytes,
  githubComRepoRef,
  mergeProposalJsonl,
  parseEditingSite,
  parseProposalLines,
  pickIncomingEditorLines,
  type EditingSite,
  type GithubRepoRef,
} from "../shared";
import { EDIT_HISTORY_PATH, EDITOR_PROPOSALS_PATH } from "./editorProposals";
import { LOCKS_PATH } from "./editorLedger";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { GITHUB_API } from "./githubCommitApi";

/**
 * **作者の側：編集用の写し（別のリポジトリ）との行き来**（設計書 13.5.1。段 4-6）。
 *
 * パソコンの「編集部へ渡す」と同じ写しを使う。どちらの端末から渡しても同じ写しへ送れるよう、送り先は作品の
 * `.aiwriter/editing.json`（同期される）の `remoteUrl`。読み方・混ぜ方は本体の部品（`parseEditingSite`・`githubComRepoRef`・
 * `mergeProposalJsonl`・`pickIncomingEditorLines`）。モバイル版は手元に写しのフォルダーを持たず、GitHub の API で写しを読む
 *
 * - **提案の取り込み**：写しの提案・鍵の台帳を、作者の作品の同じ台帳へ混ぜる（相手にしか無い行を足すだけ。行は消さない）。
 *   編集履歴は編集者の行だけを1回ずつ（本体の `importEditorProposalsQuietly` と同じ3つ）
 * - 鍵は github.com のリポジトリにだけ渡す（`githubComRepoRef`。同期される記録が書き換えられていても、鍵を別の所へ送らない）
 */

export const EDITING_SITE_PATH = `${LEDGER_DIRECTORY}/${EDITING_SITE_FILE}`;

/** 作品の `.aiwriter/editing.json`。無ければ・読めなければ空 */
export async function readEditingSite(store: FileStore, workRoot: string): Promise<EditingSite> {
  try {
    return parseEditingSite(decodeBytes(await store.readFile(joinStorePath(workRoot, EDITING_SITE_PATH))).text);
  } catch {
    return {};
  }
}

/** 写しのリポジトリ（github.com のものだけ） */
export function copyRepoOf(site: EditingSite): GithubRepoRef | undefined {
  return site.remoteUrl ? githubComRepoRef(site.remoteUrl) : undefined;
}

/** 生の中身を読む送受信（本物の `fetch` をそのまま渡せる） */
export type RawFetch = (url: string, init: { method: string; headers: Record<string, string>; cache?: "no-store" }) => Promise<{ status: number; text(): Promise<string> }>;

export type CopyReadResult = { ok: true; text: string } | { ok: false; kind: "offline" | "no_access" | "sign_in_again" | "unknown" };

/** 写しの1ファイルを読む（無ければ空）。`GET /repos/{owner}/{repo}/contents/{path}` を生の中身で */
export async function readCopyFile(
  ref: GithubRepoRef,
  path: string,
  token: string,
  fetcher: RawFetch = (url, init) => githubFetch(url, init),
  base = GITHUB_API
): Promise<CopyReadResult> {
  const url = `${base}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
  let response: { status: number; text(): Promise<string> };
  try {
    response = await fetcher(url, {
      method: "GET",
      // 端末に覚えさせない（GitHub の答えは `max-age=60`。届いたばかりの鍵・提案を読み落とす。引継ぎ書 289章）
      cache: "no-store",
      headers: { Accept: "application/vnd.github.raw+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
    });
  } catch {
    return { ok: false, kind: "offline" };
  }
  if (response.status === 200) return { ok: true, text: await response.text() };
  // 台帳がまだ無い（編集部が何も置いていない）。リポジトリそのものが見えないときも 404 なので、呼ぶ側は「無い」と読む
  if (response.status === 404) return { ok: true, text: "" };
  if (response.status === 401) return { ok: false, kind: "sign_in_again" };
  if (response.status === 403) return { ok: false, kind: "no_access" };
  return { ok: false, kind: "unknown" };
}

/** 写しの台帳3つ（提案・鍵・編集履歴） */
export interface CopyLedgers {
  proposals: string;
  locks: string;
  history: string;
}

export async function readCopyLedgers(ref: GithubRepoRef, token: string, fetcher?: RawFetch, base?: string): Promise<{ ok: true; ledgers: CopyLedgers } | Extract<CopyReadResult, { ok: false }>> {
  const proposals = await readCopyFile(ref, EDITOR_PROPOSALS_PATH, token, fetcher, base);
  if (!proposals.ok) return proposals;
  const locks = await readCopyFile(ref, LOCKS_PATH, token, fetcher, base);
  if (!locks.ok) return locks;
  const history = await readCopyFile(ref, EDIT_HISTORY_PATH, token, fetcher, base);
  if (!history.ok) return history;
  return { ok: true, ledgers: { proposals: proposals.text, locks: locks.text, history: history.text } };
}

/** `hash` は、在ったときの中身のハッシュ（無ければ undefined） */
async function readText(store: FileStore, path: string): Promise<{ text: string; hash?: string }> {
  try {
    const bytes = await store.readFile(path);
    return { text: decodeLedger(bytes), hash: hashBytes(bytes) };
  } catch (error) {
    if (error instanceof FileNotFoundError) return { text: "" };
    throw error;
  }
}

async function writeText(store: FileStore, path: string, text: string, expectedHash: string | undefined): Promise<void> {
  const bytes = new TextEncoder().encode(text);
  // 読んだあとに足された行（作者の採否など）を潰さない
  if (expectedHash !== undefined) return store.writeFile(path, bytes, { mode: "overwrite", expectedHash });
  await store.createDirectory(path.slice(0, path.lastIndexOf("/"))).catch(() => undefined);
  await store.writeFile(path, bytes, { mode: "create" });
}

/** 写しにあって、作者の台帳にまだ無い提案の数（話の一覧の「編集部の提案：N件」） */
export function newProposalCount(authorProposals: string, copyProposals: string): number {
  const known = new Set(parseProposalLines(authorProposals).flatMap((line) => (line.kind === "proposal" ? [line.id] : [])));
  return new Set(parseProposalLines(copyProposals).flatMap((line) => (line.kind === "proposal" && !known.has(line.id) ? [line.id] : []))).size;
}

/** 作者の台帳の提案（話の一覧の件数を出すとき、写しと見比べる） */
export async function readAuthorProposals(store: FileStore, workRoot: string): Promise<string> {
  return (await readText(store, joinStorePath(workRoot, EDITOR_PROPOSALS_PATH))).text;
}

/**
 * 写しの台帳を、作者の作品の台帳へ混ぜる。足した数を返す（0 なら書かない）。
 * 書いた台帳は、今の同期（送信）で作者の GitHub へ送られる
 */
export async function mergeCopyLedgers(
  store: FileStore,
  workRoot: string,
  ledgers: CopyLedgers,
  editorLogin: string | undefined
): Promise<{ proposals: number; locks: number; history: number }> {
  const added = { proposals: 0, locks: 0, history: 0 };
  for (const [key, relative, incoming] of [
    ["proposals", EDITOR_PROPOSALS_PATH, ledgers.proposals],
    ["locks", LOCKS_PATH, ledgers.locks],
  ] as const) {
    const path = joinStorePath(workRoot, relative);
    const current = await readText(store, path);
    const merged = mergeProposalJsonl(current.text, incoming);
    if (merged.added === 0) continue;
    await writeText(store, path, merged.text, current.hash);
    added[key] = merged.added;
  }
  const historyPath = joinStorePath(workRoot, EDIT_HISTORY_PATH);
  const { text: history, hash: historyHash } = await readText(store, historyPath);
  const lines = pickIncomingEditorLines(history, ledgers.history, editorLogin);
  if (lines.length > 0) {
    const lead = history.length > 0 && !history.endsWith("\n") ? "\n" : "";
    await writeText(store, historyPath, `${history}${lead}${lines.join("\n")}\n`, historyHash);
    added.history = lines.length;
  }
  return added;
}

/** 作者の台帳の決定のうち、写しにまだ無いもの（採否を返す件数）。同じ行かは提案の番号・状態・時刻で見る */
export function unreturnedDecisionCount(authorProposals: string, copyProposals: string): number {
  const keyOf = (line: { proposalId: string; status: string; time: string }) => `${line.proposalId}|${line.status}|${line.time}`;
  const inCopy = new Set(parseProposalLines(copyProposals).flatMap((line) => (line.kind === "decision" ? [keyOf(line)] : [])));
  return parseProposalLines(authorProposals).filter((line) => line.kind === "decision" && !inCopy.has(keyOf(line))).length;
}
