import { journalPathsFor } from "../app/draftJournal";
import { toStorePath } from "./paths";
import { FileNotFoundError, type FileStore } from "./fileStore";
import { removeTree } from "./git";
import { createGitFs, type GitFsBackend } from "./gitFs";
import git from "isomorphic-git";
import { IGNORED_PATHS } from "./newWork";
import { isRecoveryPath } from "./workPush";
import { isLearningPath } from "./learningShare";
import { readWorkSync, workRepo } from "./workSync";
import { scanWorkFolder } from "./workScan";

/**
 * **作品をこの端末から外す**（作品の長押し → 登録から外す。設計書 4.4.1「外しても、GitHub の置き場は消さない」）。
 *
 * モバイル版には登録の帳面が無いので、外すと**端末の中の作品のフォルダーを消す**ことになる。作者のデータを消すので、
 * 【決定】2026-11-18 作者の答え「GitHub へ送っていないものがあれば外さない」に沿って、次のどれかなら外さない：
 * - GitHub と結んでいない作品（git の置き場が無い）。外すと、どこにも残らない
 * - 送っていない話・送っていない変更がある
 * - 保存していない書きかけ（話の控え。`.novelai-drafts/`）がある
 *   （**編集部として受け取った作品だけ**は、送っていない提案を書き出せたら外せる。2026-12-10 作者の答え。`editorWorkExport.ts`）
 * - 書庫の中の作品（1つのリポジトリに何作品か）。フォルダーを消すと、それ自体が送っていない変更になる
 * 外せるときは、確かめの窓（呼ぶ側）のあとでリポジトリのフォルダーごと消す。GitHub の置き場は触らない（取り寄せ直せる）
 */

type GitFs = ReturnType<typeof createGitFs>;

/** `unsentOnly`：送っていない変更（話のほか）だけが理由。編集部の作品なら、書き出してから外せる（`editorWorkExport.ts`） */
export type RemoveCheck = { ok: true } | { ok: false; reason: string; unsentOnly?: boolean };

export async function checkRemovable(store: FileStore, fs: GitFs, root: string, base = ""): Promise<RemoveCheck> {
  if (root.includes("/")) return { ok: false, reason: "書庫の中の作品は外せません（外すと、それが未送信の変更になります）" };
  const state = await readWorkSync(fs, root, base).catch(() => undefined);
  const hasGit = state !== undefined || (await fs.promises.stat(`${workRepo(root, base).dir}/.git`).then(() => true, (error: { code?: string }) => error.code !== "ENOENT"));
  if (!state && hasGit) return { ok: false, reason: "同期の状態を読み込めないため外せません。もう一度お試しください" };
  if (!state) return { ok: false, reason: "この端末だけの作品のため外せません（外すと、どこにも残りません）" };
  if (state.unsent.length > 0) return { ok: false, reason: `未送信の話が ${state.unsent.length} 話あるため外せません。先に送信してください` };
  try {
    for (const episode of (await scanWorkFolder(store, root)).episodes) {
      const path = toStorePath(episode.filePath);
      if (!path) continue;
      for (const file of journalPathsFor(path)) {
        try {
          await store.readFile(file);
          return { ok: false, reason: "保存していない書きかけがある話があるため外せません。その話を開いて保存してください" };
        } catch (error) {
          // 無いのがふつう。在るのに読めないなら、書きかけが無いとは言えない
          if (!(error instanceof FileNotFoundError)) return { ok: false, reason: "保存していない書きかけを読み込めない話があるため外せません。もう一度お試しください" };
        }
      }
    }
  } catch {
    return { ok: false, reason: "作品を読み込めないため外せません" };
  }
  try {
    const kept = await neverSent(fs, workRepo(root, base).dir);
    if (kept.length > 0) {
      const names = `${kept.slice(0, 3).join("、")}${kept.length > 3 ? ` ほか${kept.length - 3}件` : ""}`;
      return { ok: false, reason: `GitHub へ送信しない設定（.gitignore）のファイルがあるため外せません。外すと戻せません（${names}）` };
    }
  } catch {
    return { ok: false, reason: "未送信のファイルがないかを確認できないため外せません。もう一度お試しください" };
  }
  // 書きかけなど、ほかの理由を先に見る（これだけが理由のときだけ、書き出しの道がある）
  if (state.otherCount > 0) return { ok: false, unsentOnly: true, reason: `未送信の変更が ${state.otherCount} つあるため外せません。先に送信してください` };
  return { ok: true };
}

/** `.gitignore` で外してあり、GitHub に無いファイル。作り直せる作業用の物（`IGNORED_PATHS`）と退避は数えない */
async function neverSent(fs: GitFs, dir: string): Promise<string[]> {
  // `ignored` を付けると、`.git` の中まで並ぶ
  const remade = (path: string) => path === ".git" || path.startsWith(".git/") || isRecoveryPath(path) || isLearningPath(path) || IGNORED_PATHS.some((known) => (known.endsWith("/") ? path.startsWith(known) : path === known));
  const filter = (path: string) => !remade(path);
  const isNew = ([, head, workdir]: readonly [string, number, number, number]) => head === 0 && workdir !== 0;
  // まだ送っていないだけの新しいファイルは、送れば残るので数えない（`readWorkSync` の数えに入っている）
  const sendable = new Set((await git.statusMatrix({ fs, dir, filter })).filter(isNew).map(([path]) => path));
  return (await git.statusMatrix({ fs, dir, ignored: true, filter })).filter(isNew).map(([path]) => path).filter((path) => !sendable.has(path));
}

/** 外している途中の作品の名前の頭（`.` で始まるので、作品の一覧にも同期にも出ない） */
export const REMOVED_PREFIX = ".novelai-removed-";

/**
 * 外す（確かめてから呼ぶ）。リポジトリのフォルダーごと消す。
 *
 * **先に、作品でない名前へ1手で替えてから消す**：1つずつ消している途中で止まると、消えた話が「自分で消した話」に見え、次の同期で
 * GitHub からも消えうる（引継ぎ書 363章）。名前を替えられなければ、何も消さずに投げる。替えたあとは外し終えたのと同じなので、
 * 消し残しがあっても投げない（次に外すときに片づける）。名前を替える口が無い置き場では、`.git` を先に消す（同期の相手でなくする）
 */
export async function removeWorkFolder(backend: GitFsBackend, root: string, base = ""): Promise<void> {
  const dir = `${base}/${root}`;
  if (!backend.renameDirectory) {
    await removeTree(backend, `${dir}/.git`);
    return removeTree(backend, dir);
  }
  await backend.renameDirectory(dir, `${base}/${REMOVED_PREFIX}${crypto.randomUUID()}`);
  for (const name of await backend.readdir(base || "/").catch(() => [] as string[])) {
    if (name.startsWith(REMOVED_PREFIX)) await removeTree(backend, `${base}/${name}`).catch(() => undefined);
  }
}
