import type { createGitFs } from "./gitFs";

/**
 * **受信の途中で、もう受け取り終えた設定資料の控え**（端末の中だけ。送らない。引継ぎ書 361章で残した穴）。
 *
 * 受信は、全部を書き終えるまで HEAD を進めない。途中で止まると、もう書いた資料も次の受信では「分かれる前は古い中身」と比べられるので、
 * 作者がそのあいだに前と同じ値へ戻した欄が「こちらは触っていない」に見え、あちらの直しがまた入った。書き終えた資料ごとに受け取った中身の名前を
 * 控え、次の受信ではそれを「分かれる前」とみる（`syncConflict.ts` の `planIncoming`）。
 *
 * - **控えるのは書けたあと**。先に控えると、書く前に止まった資料が「受け取ったのに戻した」に見え、あちらの直しを黙って捨てる。
 *   書いてから控えるまでに止まった分は、控えの無い前の形になる（次の受信でもう同じ中身なら、そこで控える）
 * - **控えが手元の中身より古くならないようにする**。控えの在る道へ書く前には、必ず控えを外す（`forgetReceived`・`forget`）。古いまま残ると、
 *   あちらが取り下げた直しが「こちらの直し」に見えて送り返され、作者が戻した欄が訊かれずに上書きされる
 * - 効くのは、始めたときの HEAD が同じあいだだけ。受信が済んだら、HEAD を進める前に消す
 * - 投稿の記録は別の控え（`syncConflict.ts` の `TAKING_NOTE`）。話は控えない（守りは前と同じ）
 */
type GitFs = ReturnType<typeof createGitFs>;

/** 作品フォルダーからの道 → 受け取った中身の名前（あちらが消していたら null） */
export type ReceivedFiles = Map<string, string | null>;

const RECEIVED_NOTE = ".git/novelai-received.json";
/** 控えを書く間隔。端末では `.git` へ1つ書くたびにアプリの中の口を往復するので、続けて書いた分はまとめる */
const EVERY_MS = 300;

/** 控えを読む。無い・読めない・別の版から始めた回の物なら空（前の形で比べる） */
export async function readReceived(fs: GitFs, dir: string, head: string): Promise<ReceivedFiles> {
  try {
    const note = JSON.parse((await fs.promises.readFile(`${dir}/${RECEIVED_NOTE}`, "utf8")) as string) as { base?: unknown; files?: unknown };
    if (note.base !== head || typeof note.files !== "object" || note.files === null) return new Map();
    return new Map(Object.entries(note.files).filter((one): one is [string, string | null] => one[1] === null || typeof one[1] === "string"));
  } catch {
    return new Map();
  }
}

async function write(fs: GitFs, dir: string, head: string, files: ReceivedFiles): Promise<void> {
  // 控えられなくても受信は止めない（前の形に戻るだけ）
  await fs.promises.writeFile(`${dir}/${RECEIVED_NOTE}`, JSON.stringify({ base: head, files: Object.fromEntries(files) })).catch(() => undefined);
}

export async function clearReceived(fs: GitFs, dir: string): Promise<void> {
  await fs.promises.unlink(`${dir}/${RECEIVED_NOTE}`).catch(() => undefined);
}

/** この道の控えを外す（前に同期した中身で戻す前に。残すと、戻した古い中身が「作者が戻した直し」に見える） */
export async function forgetReceived(fs: GitFs, dir: string, head: string, path: string): Promise<void> {
  const files = await readReceived(fs, dir, head);
  if (files.delete(path)) await fs.promises.writeFile(`${dir}/${RECEIVED_NOTE}`, JSON.stringify({ base: head, files: Object.fromEntries(files) }));
}

/** 受け取り終えた物を足していく。`flush` は、受信が止まるときに必ず呼ぶ */
export function receivedRecorder(fs: GitFs, dir: string, head: string, files: ReceivedFiles, now: () => number = Date.now) {
  let pending = false;
  let last = -Infinity;
  const flush = async (): Promise<void> => {
    if (!pending) return;
    pending = false;
    await write(fs, dir, head, files);
    last = now();
  };
  return {
    add: async (path: string, oid: string | null): Promise<void> => {
      files.set(path, oid);
      pending = true;
      if (now() - last >= EVERY_MS) await flush();
    },
    /** これから書く道の控えを外す。外せなければ投げる（古い控えを残したまま書かない） */
    forget: async (path: string): Promise<void> => {
      files.delete(path);
      await forgetReceived(fs, dir, head, path);
    },
    flush,
  };
}
