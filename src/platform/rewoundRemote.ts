import "./bufferShim";
import git from "isomorphic-git";
import { gitCache } from "./gitCache";
import type { createGitFs } from "./gitFs";

/** 同期の画面の［GitHub から受信］で、GitHub の版が古くなっていたとき */
export const REWOUND_QUESTION =
  "GitHub の版が、この端末で前に同期した版より古くなっています。ほかの道具で、前の版に戻されたのかもしれません。\n\n" +
  "古い版に合わせると、そのあとに書いた分が、この端末の本文からも消えます。";

/**
 * **GitHub の枝が、この端末が前に同期した版より古い版へ戻されていないか**（引継ぎ書 371章。Windows版の一覧の形12）。
 *
 * 受信は「前に同期した版（手元の枝）」と「あちらの版」の差を、あちらの変更として取り込む。あちらが古い版なら、あとから書いた分が
 * 「あちらが消した・直した」に見え、訊かずに本文を古い中身へ戻していた。アプリは強制の送信をしないが、ほかの道具や、GitHub の古い答え
 * （289章）で起きうる。
 *
 * 手元に在る歴史だけで見る（浅く取った歴史の外は分からない）。分からなければ false（今までどおり取り込む）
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
