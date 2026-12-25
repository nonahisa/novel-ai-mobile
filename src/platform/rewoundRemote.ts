import "./bufferShim";
import git from "isomorphic-git";
import { gitCache } from "./gitCache";
import type { createGitFs } from "./gitFs";

/*
  同期の画面の［GitHub から受信］で出る窓の文。作り直されたとき・確認できなかったときは作者の「この文でよい」（2026-12-26。はじめの文は
  「版や道具など、Claude独特の言い回しが含まれています」で直した）。古い状態へ戻されたときも、同じ言い方にそろえる
*/
/** GitHub の内容が古くなっていたとき */
const REWOUND_QUESTION =
  "GitHub の内容が、この端末で前回同期した内容より古くなっています。ほかのアプリで、以前の状態に戻された可能性があります。\n\n" +
  "GitHub の内容に合わせると、前回までに同期した文章のうち、GitHub に残っていないものは、この端末からも消えます。";

/** GitHub の内容が、前回の続きでない物に作り直されていたとき */
const REWRITTEN_QUESTION =
  "GitHub の内容が、この端末で前回同期した内容の続きになっていません。ほかのアプリで、GitHub の変更履歴が作り直された可能性があります。\n\n" +
  "GitHub の内容に合わせると、前回までに同期した文章のうち、GitHub に残っていないものは、この端末からも消えます。";

/** 続きかどうかを確認できなかったとき（通信の一時の失敗など） */
const UNCHECKED_QUESTION =
  "GitHub の内容が、前回同期した内容の続きかどうかを確認できませんでした。少し待ってから、もう一度受信してください。\n\n" +
  "このまま GitHub の内容に合わせると、GitHub に残っていない文章が、この端末からも消えることがあります。";

/** 窓のボタン（［受信しない］がはじめから選ばれている） */
export const REMOTE_QUESTION_BUTTONS = { take: "GitHub の内容に合わせる", keep: "受信しない" } as const;

/** 前に同期した版から見た、GitHub の版：古い版へ戻された・続きでない版に作り直された・どちらか確かめられない */
export type RewoundKind = "rewound" | "rewritten" | "unchecked";
export const REMOTE_QUESTIONS: Readonly<Record<RewoundKind, string>> = { rewound: REWOUND_QUESTION, rewritten: REWRITTEN_QUESTION, unchecked: UNCHECKED_QUESTION };

/**
 * 作者が「それでも合わせる」と答えた版（端末の中だけ。送らない）。競合を選び終えるまで、もう一度訊かない・取ってきた版の印を戻さない。
 * **効くのはその1回だけ**：手元の版か GitHub の版が替わっていたら、見たときに消す（残すと、あとでまた同じ古い版に見えたとき、訊かずに取り込む）
 */
const ACCEPTED_FILE = ".git/novelai-accepted-remote.json";
type GitFs = ReturnType<typeof createGitFs>;
export async function acceptRemote(fs: GitFs, dir: string, synced: string, theirs: string): Promise<void> {
  await fs.promises.writeFile(`${dir}/${ACCEPTED_FILE}`, new TextEncoder().encode(JSON.stringify({ synced, theirs })));
}
export async function isAcceptedRemote(fs: GitFs, dir: string, synced: string, theirs: string): Promise<boolean> {
  try {
    const value = JSON.parse(new TextDecoder().decode(new Uint8Array((await fs.promises.readFile(`${dir}/${ACCEPTED_FILE}`)) as Uint8Array))) as { synced?: unknown; theirs?: unknown };
    if (value.synced === synced && value.theirs === theirs) return true;
    await fs.promises.unlink(`${dir}/${ACCEPTED_FILE}`);
    return false;
  } catch {
    return false;
  }
}

/**
 * **GitHub の枝が、この端末が前に同期した版より古い版へ戻されていないか**（引継ぎ書 371章。Windows版の一覧の形12）。
 *
 * 受信は「前に同期した版（手元の枝）」と「あちらの版」の差を、あちらの変更として取り込む。あちらが古い版なら、あとから書いた分が
 * 「あちらが消した・直した」に見え、訊かずに本文を古い中身へ戻していた。アプリは強制の送信をしないが、ほかの道具や、GitHub の古い答え
 * （289章）で起きうる。
 *
 * 手元に在る歴史だけで見る（浅く取った歴史の外は分からない）。分からなければ false。引数を入れ替えれば「続きの版か」も見られる
 */
export async function isRewound(fs: ReturnType<typeof createGitFs>, dir: string, head: string, theirs: string, limit = 2000): Promise<boolean> {
  if (head === theirs) return false;
  const seen = new Set<string>();
  let next = [head];
  while (next.length > 0 && seen.size < limit) {
    const following: string[] = [];
    for (const oid of next) {
      if (seen.has(oid)) continue;
      seen.add(oid);
      let parents: string[];
      try {
        parents = (await git.readCommit({ fs, cache: gitCache(fs), dir, oid })).commit.parent;
      } catch {
        continue; // 浅い歴史の端
      }
      if (parents.includes(theirs)) return true;
      following.push(...parents);
    }
    next = following;
  }
  return false;
}
