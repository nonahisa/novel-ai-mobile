/**
 * **在るファイルを、途中で止められても半分にならない形で書き換える**（本体 `atomicWrite.ts` の
 * 「一時ファイルに書く → 名前の変更で置く → 置いたあとに確かめる」にそろえる。引継ぎ書 62章）。
 *
 * Capacitor の `writeFile` は元のファイルを空にしてから書く（Android の部品 `saveFile` は
 * `FileOutputStream` で書くだけ）。書いている途中でアプリが止められると、原稿が途中で切れたまま残る。
 *
 * 1. 同じフォルダーの退避のフォルダー（`.novelai-recovery`。送らない・数えない）に一時ファイルを書く
 * 2. 一時ファイルを読み直して、書いたバイトと同じかを確かめる（違えば、元のファイルに触れずにやめる）
 * 3. 一時ファイルで、元のファイルを**1手で**置き換える
 *
 * **3 には Filesystem の部品の `rename` を使わない**：Android（ionfilesystem-android 1.1.1）も iOS（ion-ios-filesystem 2.0.1）も、
 * 置き先を消してから名前を変える2手で、間にアプリが止められると原稿のファイルが無くなり、一覧から消え、次の同期で「消した話」として
 * 送られうる。「在るファイルを置き換える」と 2026-11-16 に見たのは、終わりの形だけだった（2026-12-24 Mac のレビュー。引継ぎ書 360章）。
 * 端末では自前の口（`AtomicFilePlugin`。`rename(2)`）を呼ぶ。同じ訳で、「断られたら元を消してから置く」備えも持たない。
 *
 * どこで失敗しても、元のファイルには触れていない（一時ファイルは消す）。
 *
 * **新しく作るファイルも同じ手順**（`createViaTemp`。引継ぎ書 362章）：直に書くと、途中で止められたときに半分の話が残り、次の受信で
 * 「両方で書き換えた」になって、選び方しだいで GitHub の全部を半分で上書きする。
 */

export interface ReplaceOps {
  write(path: string, bytes: Uint8Array): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  /**
   * `from` を `to` へ1手で置く（`exists` は在る物の置き換え、`missing` は無いときだけ）。できなければ投げ、`to` には触れない。
   * `expectedHash` は読んだときの中身。端末の口は、動く直前にもう一度照らす（ここまでの照らしのあとで長く止まっても、新しい字を潰さない）
   */
  place(from: string, to: string, target: "exists" | "missing", expectedHash?: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
}

export class ReplaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplaceError";
  }
}

const TEMP_DIRECTORY = ".novelai-recovery";

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
  return true;
}

function randomName(): string {
  const uuid = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `.tmp-${uuid}`;
}

/** 一時ファイルの置き場（元と同じフォルダーの退避のフォルダー） */
export function tempPathFor(path: string, name = randomName()): string {
  const slash = path.lastIndexOf("/");
  const folder = slash >= 0 ? path.slice(0, slash) : "";
  // 退避そのものを作るときは、その中に置く（退避の中に退避のフォルダーを作らない）
  if (folder.split("/").pop() === TEMP_DIRECTORY) return `${folder}/${name}`;
  return `${folder ? `${folder}/` : ""}${TEMP_DIRECTORY}/${name}`;
}

/** 在るファイルを書き換える。`check` は、一時ファイルを書き終えて置く直前に呼ぶ（中身が変わっていたら投げて、元に触れずにやめる）。`expectedHash` は端末の口へ渡す */
export const replaceViaTemp = (ops: ReplaceOps, path: string, bytes: Uint8Array, check?: () => Promise<void>, expectedHash?: string): Promise<void> =>
  placeViaTemp(ops, path, bytes, "exists", check, expectedHash);
/** 新しいファイルを作る（在れば投げる） */
export const createViaTemp = (ops: ReplaceOps, path: string, bytes: Uint8Array): Promise<void> => placeViaTemp(ops, path, bytes, "missing");

async function placeViaTemp(ops: ReplaceOps, path: string, bytes: Uint8Array, target: "exists" | "missing", check?: () => Promise<void>, expectedHash?: string): Promise<void> {
  const temp = tempPathFor(path);
  await ops.mkdir(temp.slice(0, temp.lastIndexOf("/")));
  try {
    await ops.write(temp, bytes);
    if (!sameBytes(await ops.read(temp), bytes)) throw new ReplaceError("書いた中身が、書こうとしたものと違います");
    await check?.();
    await ops.place(temp, path, target, expectedHash);
  } catch (error) {
    await ops.remove(temp).catch(() => undefined);
    throw error;
  }
}
