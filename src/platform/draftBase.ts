import "./bufferShim";
import git from "isomorphic-git";
import { sha256Text } from "novel-ai-assistant/src/core/hash";
import { decodeBytes } from "../shared";
import { dirname, joinStorePath, normalizeStorePath, type FileStore } from "./fileStore";
import { gitCache } from "./gitCache";
import type { createGitFs } from "./gitFs";
import { RECOVERY_DIRECTORY_NAME } from "./textFile";

/**
 * **書きかけの控えの「もとの本文」を探す**（引継ぎ書 370章）。控えには、もとの本文のハッシュだけが在る（本文を2つ書くと、打つたびの
 * 書き込みが倍になる）。控えたあとで話がほかで変わっていたとき、もと・書きかけ・いまの本文の3つで合わせるのに使う。
 *
 * - 受信で替わった話：もとの本文は、前の版として端末の git に在る（控えに添えた中身の名前 `blob` で引く）
 * - アプリの中で書き換えた話（［採る］・競合の［あちら］など）：書く前の本文が退避（`.bak`）に在る
 * - どちらも、ハッシュが合う物だけを返す。見つからない・読めないなら undefined（呼ぶ側は、今までどおり訊く）
 */
export interface DraftBaseQuery {
  store: FileStore;
  /** 無ければ（git で持っていない・試しの画面）、退避だけを見る */
  fs?: ReturnType<typeof createGitFs>;
  base?: string;
  /** 話（置き場の根から） */
  path: string;
  /** もとの本文の SHA-256 */
  hash: string;
  /** もとのファイルの、git での中身の名前 */
  blob?: string;
}

export async function findDraftBase({ store, fs, base = "", path, hash, blob }: DraftBaseQuery): Promise<string | undefined> {
  const matching = async (read: () => Promise<Uint8Array>): Promise<string | undefined> => {
    try {
      const { text } = decodeBytes(await read());
      return sha256Text(text) === hash ? text : undefined;
    } catch {
      return undefined;
    }
  };
  if (fs && blob) {
    const dir = `${base}/${normalizeStorePath(path).split("/")[0]!}`;
    const found = await matching(async () => (await git.readBlob({ fs, cache: gitCache(fs), dir, oid: blob })).blob);
    if (found !== undefined) return found;
  }
  const folder = joinStorePath(dirname(path), RECOVERY_DIRECTORY_NAME);
  const key = sha256Text(normalizeStorePath(path));
  const names = await store.listFiles(folder).catch(() => [] as string[]);
  // 新しい退避から
  for (const name of names.filter((one) => one.startsWith(`${key}-`) && one.endsWith(".bak")).sort().reverse()) {
    const found = await matching(() => store.readFile(joinStorePath(folder, name)));
    if (found !== undefined) return found;
  }
  return undefined;
}
