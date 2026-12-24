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
 * - 先に退避を見る（速い）。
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
  /** git を待つ長さの上限（大きい書庫では、まとまりの読み直しに時間がかかる。過ぎたら見つからないとみなす） */
  waitMs?: number;
}

type Place = Pick<DraftBaseQuery, "store" | "fs" | "base" | "path" | "waitMs">;
const WAIT_MS = 5000;

/** 中身の名前で git から引く。無い・読めない・遅すぎるなら undefined */
async function fromGit({ fs, base = "", path, waitMs = WAIT_MS }: Place, oid: string): Promise<Uint8Array | undefined> {
  if (!fs) return undefined;
  const dir = `${base}/${normalizeStorePath(path).split("/")[0]!}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), waitMs)));
  const read = git.readBlob({ fs, cache: gitCache(fs), dir, oid }).then(({ blob }) => blob, () => undefined);
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** 退避の字（新しい順。読めない物は飛ばす） */
async function* recoveries({ store, path }: Place): AsyncGenerator<string> {
  const folder = joinStorePath(dirname(path), RECOVERY_DIRECTORY_NAME);
  const key = sha256Text(normalizeStorePath(path));
  const names = await store.listFiles(folder).catch(() => [] as string[]);
  for (const name of names.filter((one) => one.startsWith(`${key}-`) && one.endsWith(".bak")).sort().reverse()) {
    const bytes = await store.readFile(joinStorePath(folder, name)).catch(() => undefined);
    if (bytes) yield decodeBytes(bytes).text;
  }
}

export async function findDraftBase({ hash, blob, ...place }: DraftBaseQuery): Promise<string | undefined> {
  for await (const text of recoveries(place)) if (sha256Text(text) === hash) return text;
  const bytes = blob ? await fromGit(place, blob) : undefined;
  if (!bytes) return undefined;
  const { text } = decodeBytes(bytes);
  return sha256Text(text) === hash ? text : undefined;
}

/**
 * 控えの字が、前に同期した版か退避に、そのまま在るか。在れば、保存は済んでいた（控えの消し忘れ）。それを「書きかけ」として合わせると、
 * あとでほかの端末で消した文が、訊かずに戻る。Shift_JIS の話は git の側では見分けられない（退避だけで見る）
 */
export async function wasSavedBefore(place: Place, draft: string): Promise<boolean> {
  const body = draft.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  for await (const text of recoveries(place)) if (text.replace(/\r\n?/g, "\n").replace(/\n+$/, "") === body) return true;
  for (const text of [`${body}\n`, body]) {
    for (const form of [text, text.replace(/\n/g, "\r\n")]) {
      const { oid } = await git.hashBlob({ object: new TextEncoder().encode(form) });
      if (await fromGit(place, oid)) return true;
    }
  }
  return false;
}
