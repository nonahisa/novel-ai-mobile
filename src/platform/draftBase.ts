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
  /** git をいつまで待つか（時刻。大きい書庫では、まとまりの読み直しに時間がかかる）。もと探しと見分けの全体で1つの持ち時間にする */
  until?: number;
}

type Place = Pick<DraftBaseQuery, "store" | "fs" | "base" | "path" | "until">;
export const GIT_WAIT_MS = 5000;

/** 中身の名前で git から引く。無ければ undefined。待ちきれない・読めないなら "unsure" */
async function fromGit({ fs, base = "", path, until = Date.now() + GIT_WAIT_MS }: Place, oid: string): Promise<Uint8Array | "unsure" | undefined> {
  if (!fs) return undefined;
  const dir = `${base}/${normalizeStorePath(path).split("/")[0]!}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"unsure">((resolve) => (timer = setTimeout(() => resolve("unsure"), Math.max(0, until - Date.now()))));
  const read = git.readBlob({ fs, cache: gitCache(fs), dir, oid }).then(
    ({ blob }) => blob,
    (error: { code?: string }) => (error.code === "NotFoundError" ? undefined : ("unsure" as const))
  );
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** 退避の字（新しい順。読めない物は undefined） */
async function* recoveries({ store, path }: Place): AsyncGenerator<string | undefined> {
  const folder = joinStorePath(dirname(path), RECOVERY_DIRECTORY_NAME);
  const key = sha256Text(normalizeStorePath(path));
  const names = await store.listFiles(folder).catch(() => [] as string[]);
  for (const name of names.filter((one) => one.startsWith(`${key}-`) && one.endsWith(".bak")).sort().reverse()) {
    const bytes = await store.readFile(joinStorePath(folder, name)).catch(() => undefined);
    yield bytes && decodeBytes(bytes).text;
  }
}

export async function findDraftBase({ hash, blob, ...place }: DraftBaseQuery): Promise<string | undefined> {
  for await (const text of recoveries(place)) if (text !== undefined && sha256Text(text) === hash) return text;
  const bytes = blob ? await fromGit(place, blob) : undefined;
  if (!bytes || bytes === "unsure") return undefined;
  const { text } = decodeBytes(bytes);
  return sha256Text(text) === hash ? text : undefined;
}

/**
 * 控えの字が、前に同期した版か退避に、そのまま在るか。在れば、保存は済んでいた（控えの消し忘れ）。それを「書きかけ」として合わせると、
 * あとでほかの端末で消した文が、訊かずに戻る。git を待ちきれない・読めないときも true（訊く側）。Shift_JIS の話は git の側では見分けられない（退避だけで見る）
 */
export async function wasSavedBefore(place: Place, draft: string): Promise<boolean> {
  // 保存は末尾の改行をそろえるので、改行1つまでの違いは同じとみなす
  const lf = draft.replace(/\r\n?/g, "\n");
  // 末尾に改行の無い話は、改行を全部外して書く
  const forms = [...new Set([lf, `${lf}\n`, lf.replace(/\n$/, ""), lf.replace(/\n+$/, "")])];
  for await (const text of recoveries(place)) if (text === undefined || forms.includes(text.replace(/\r\n?/g, "\n"))) return true;
  const limited = { ...place, until: place.until ?? Date.now() + GIT_WAIT_MS };
  for (const text of forms) {
    const crlf = text.replace(/\n/g, "\r\n");
    for (const form of new Set([text, crlf, `\uFEFF${text}`, `\uFEFF${crlf}`])) {
      const { oid } = await git.hashBlob({ object: new TextEncoder().encode(form) });
      // 待ちきれない・読めないなら、保存していないとは言えない（合わせずに訊く側へ）
      if ((await fromGit(limited, oid)) !== undefined) return true;
    }
  }
  return false;
}
