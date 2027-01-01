import { hashBytes, sha256Text } from "novel-ai-assistant/src/core/hash";
import { randomUuid } from "novel-ai-assistant/src/core/runtime";
import { notifyWorkRecordWritten } from "novel-ai-assistant/src/core/workRecordSignal";
import { hasConflictMarkers as containsConflictMarkers } from "novel-ai-assistant/src/core/conflictMarkers";
import { decodeBytes, type TextFileContent } from "novel-ai-assistant/src/core/textDecode";
import {
  encodePreservingFormat,
  encodeTextFragment,
} from "novel-ai-assistant/src/core/textEncodePreserving";
import {
  describeSubstitutions,
  describeUnencodable,
  findUnencodableShiftJis,
  substituteForShiftJis,
} from "novel-ai-assistant/src/core/sjisFallback";
import { FileChangedError, FileNotFoundError, dirname, joinStorePath, normalizeStorePath, type FileStore } from "./fileStore";

/**
 * 本文の読み書き（設計書 2.3。本体の `core/textFile.ts` の差し替え）。
 *
 * **決まりは本体と同じ**（共通設計書 2.1・本体の CLAUDE.md の実装ルール1「作者の原稿を壊さない」）：
 *
 * - 読んだときのハッシュと今の中身が違えば書かない（外で変わった。`modified_externally`）
 * - 競合の印のある本文は書かない（`conflict_markers`）
 * - 文字コード・改行・変わらなかった所の元のバイトを保つ（本体の `encodePreservingFormat` をそのまま使う）
 * - 書く前の本文を `.novelai-recovery` へ退避し、1ファイル5世代まで残す
 *   （モバイル版の自動保存は、話を開いて最初の保存のときだけ退避する。`skipRecovery`。設計書 5.4）
 *
 * 本体から借りるのは `vscode` に頼らない部品だけ（`hash`・`runtime`・`textDecode`・
 * `textEncodePreserving`）。**手順は本体の `writeTextFilePreservingFormat` を写して並べ直した**
 * ——本体の関数は `vscode.workspace.fs` を直に呼ぶので借りられない。本体の手順が変わったら、
 * ここも同じに直す（`docs/引継ぎ書.md` 2章の7）。
 *
 * 本体と違うところ：
 * - 「VS Code で開いていて保存していない」（`unsaved_changes`）の確かめは無い。モバイル版の
 *   原稿エディターは自分で書きかけを持つので、書く前に自分で保存を済ませる
 * - 校閲中の話の関所（`setBodyWriteGuard`）は本体と同じ名前・同じ置き所（書き込みの頭）。中身はモバイル版の
 *   `reviewLockGate.ts`（本体は `features/editorLockGuard.ts`）。関所が投げたら書かせる側へ倒す
 */

export type { TextFileContent };

/**
 * Shift_JIS の原稿へ書くため字を置き換えたときの記録の書き手（本体 1.0.0 から。本体は `logLine` に残し、
 * 作者には知らせない〈本体の作者の決定 2026-11-08「黙って」〉）。本体の `logger.ts` は vscode に頼るので
 * 借りられず、書き手は差し替えられる形にする。何もしなければ残さない
 */
let substitutionLog: (line: string) => void = () => undefined;
export function setTextFileLog(write: (line: string) => void): void {
  substitutionLog = write;
}

export const RECOVERY_DIRECTORY_NAME = ".novelai-recovery";
export const RECOVERY_GENERATIONS_PER_FILE = 5;

export type WriteTextFailureReason =
  | "modified_externally"
  | "path_conflict"
  | "conflict_markers"
  | "encoding_error"
  /** 編集者が校閲中の話（`setBodyWriteGuard` が断った。`detail` に作者へ出す断りの文） */
  | "review_locked";

/**
 * 書けたときは、書いたバイト列のハッシュ（`hash`）を返す。次の保存の `expectedHash` に使う
 * （書いたあとに読み直して取ると、その間に外で変わったものを自分の保存と取り違える）。
 * 退避を作らなかったとき（`skipRecovery`）は `recoveryPath` が無い。
 */
export type WriteTextFileResult =
  /** `bytes` は、書いたファイルの中身（文字コード・改行・末尾の改行をそろえたあと） */
  | { ok: true; hash: string; bytes: Uint8Array; recoveryPath?: string }
  | { ok: false; reason: WriteTextFailureReason; detail?: string; recoveryPaths?: string[] };

/**
 * **本文を書く前の関所**（本体の `core/textFile.ts` の `setBodyWriteGuard` と同じ形）。断るなら作者へ出す文を返す。
 * アプリを起こしたときに1回差し込む（`reviewLockGate.ts` の `reviewLockGuard`）。差し込まなければ何もしない
 */
export type BodyWriteGuard = (filePath: string) => Promise<string | undefined>;
let bodyWriteGuard: BodyWriteGuard | undefined;
export function setBodyWriteGuard(guard: BodyWriteGuard | undefined): void {
  bodyWriteGuard = guard;
}

/**
 * UTF-8 の本文が、字の途中で切れた物か（書いている途中）。1字でも UTF-8 として読めないと、部品は全文を Shift_JIS とみなすので、
 * 文字コードが Shift_JIS と出たのに、UTF-8 で読むと終わりのほかは全部読める、で見分ける（切れた字の「�」は、何バイトの字でも1つ。
 * 2つ以上なら、英数字で始まる短い Shift_JIS の話）
 */
export function isCutUtf8(bytes: Uint8Array, encoding: TextFileContent["encoding"]): boolean {
  return encoding === "shift_jis" && /^[^\ufffd]+\ufffd$/.test(new TextDecoder().decode(bytes));
}

export async function readTextFile(store: FileStore, filePath: string): Promise<TextFileContent> {
  return decodeBytes(await store.readFile(filePath));
}

/**
 * 読み込み時と同じ形式で書き戻す。
 *
 * @param expectedHash 読み込み時のハッシュ（`readTextFile` の `hash`。2回目からは前の保存が返した `hash`）
 * @param options.skipRecovery 退避を作らない（自動保存の2回目から。設計書 5.4「退避は話を開いて最初の
 *   保存のときだけ」）。ハッシュの確かめ・競合の印・文字コードと改行を保つ守りは同じに通し、
 *   「消してから作る」の代わりに置き場の `overwrite` で1手で書き換える（退避が無いので、元を消すと
 *   失敗したときに原稿が残らない）
 */
export async function writeTextFilePreservingFormat(
  store: FileStore,
  filePath: string,
  newText: string,
  original: Pick<TextFileContent, "encoding" | "eol" | "hasTrailingNewline">,
  expectedHash: string,
  options: { rewriteEol?: boolean; skipRecovery?: boolean; /** いまのファイルに競合の印が在っても書く（印を外した台帳を書くときだけ） */ replaceMarked?: boolean; /** いまのファイルのバイトを使い回さず、`original` の形で全体を作り直す（文字コードがいまのファイルと違うとき） */ whole?: boolean } = {}
): Promise<WriteTextFileResult> {
  if (containsConflictMarkers(newText)) return { ok: false, reason: "conflict_markers" };
  // 編集者が校閲中の話は書かない（本体と同じ）。関所が投げたら書かせる側へ倒す（作者の原稿を触れなくしない）
  const refusal = await bodyWriteGuard?.(filePath).catch(() => undefined);
  if (refusal !== undefined) return { ok: false, reason: "review_locked", detail: refusal };

  let current: Uint8Array;
  try {
    current = await store.readFile(filePath);
  } catch {
    // 消えているのも外で変わったとみなす（本体と同じ）
    return { ok: false, reason: "modified_externally" };
  }
  if (options.replaceMarked !== true && decodeBytes(current).hasConflictMarkers) return { ok: false, reason: "conflict_markers" };
  if (hashBytes(current) !== expectedHash) return { ok: false, reason: "modified_externally" };

  // 本体 1.0.0 から：Shift_JIS に符号の無い字は表（`sjisFallback.ts`）の字へ置き換えてから書く。
  // 置き換えても書けない字（♡・絵文字など）が残れば書かず、どの字がどこにあるかを detail に添える
  const fresh = options.whole === true ? encodeForNewFile(newText, original) : undefined;
  const encoded: ReturnType<typeof encodePreservingFormat> = fresh
    ? { ok: true, bytes: fresh, substitutions: [] }
    : options.whole === true
      ? { ok: false, unencodable: findUnencodableShiftJis(newText) }
      : encodePreservingFormat(current, newText, original, { rewriteEol: options.rewriteEol === true });
  if (!encoded.ok) {
    return {
      ok: false,
      reason: "encoding_error",
      ...(encoded.unencodable.length > 0 ? { detail: `Shift_JIS で保存できない文字：${describeUnencodable(encoded.unencodable)}` } : {}),
    };
  }
  if (encoded.substitutions.length > 0) {
    substitutionLog(`Shift_JIS の原稿へ書くため、字を置き換えました（${filePath.split("/").pop()}）：${describeSubstitutions(encoded.substitutions)}`);
  }
  const bytes = encoded.bytes;

  if (options.skipRecovery === true) return overwriteWithoutRecovery(store, filePath, bytes, expectedHash);

  let recoveryPath: string;
  try {
    recoveryPath = await createRecoveryPath(store, filePath);
  } catch (error) {
    return { ok: false, reason: "path_conflict", detail: `回復先を準備できませんでした: ${describe(error)}` };
  }

  // 退避の直前にもう一度確かめる（ここまでの間に外で書き換えられた隙を狭める。本体と同じ）
  let recheck: Uint8Array;
  try {
    recheck = await store.readFile(filePath);
  } catch {
    return { ok: false, reason: "modified_externally" };
  }
  if (hashBytes(recheck) !== expectedHash) return { ok: false, reason: "modified_externally" };

  try {
    await store.writeFile(recoveryPath, recheck, { mode: "create" });
  } catch (error) {
    return { ok: false, reason: "path_conflict", detail: `回復先へコピーできませんでした: ${describe(error)}` };
  }

  // 置き換える直前に、置き場がもう一度中身を照らす（`expectedHash`。退避と一時ファイルを書くあいだに外で書かれていたら、その字を潰さない）。
  // 元を消してから作るのでなく、置き換える（置き場の `overwrite` は一時ファイルに書いてから名前の変更で置く。
  // 消してから作るまでの間に止められると、原稿が無くなり退避だけが残っていた。引継ぎ書 63章）
  try {
    await store.writeFile(filePath, bytes, { mode: "overwrite", expectedHash });
  } catch (error) {
    // 退避のあとで、外で消された・書き換えられた
    if (error instanceof FileNotFoundError || error instanceof FileChangedError) return { ok: false, reason: "modified_externally", recoveryPaths: [recoveryPath] };
    const detail = describe(error);
    return {
      ok: false,
      reason: "path_conflict",
      detail: `元の原稿は「${recoveryPath}」に退避されています。${detail}`,
      recoveryPaths: [recoveryPath],
    };
  }

  await pruneRecoveries(store, filePath);
  // 本体 0.130 から：退避の写しが1つ増えたことを知らせる（本体ではタイムラインの欄が聞く。
  // モバイル版にはまだ聞き手がいないが、手順は本体とそろえる。引継ぎ書 2章の7）
  notifyWorkRecordWritten(filePath);
  return { ok: true, hash: hashBytes(bytes), bytes, recoveryPath };
}

/**
 * 原稿を消す。**消す前に、いまの中身を `.novelai-recovery` へ写す**（書き戻しと同じ名前・同じ世代の数）。
 * 写せなければ消さずに止める。読んだときから中身が変わっていれば消さない（`expectedHash`）。
 *
 * 競合で［あちら］（あちらが消した話）を選んだときに使う。こちらの送っていない直しは git に記録して
 * いないので、退避が無いと二度と戻らない（本体は取り込む前に記録するか stash に残す。引継ぎ書 62章）
 */
export async function deleteTextFileWithRecovery(
  store: FileStore,
  filePath: string,
  expectedHash: string
): Promise<{ ok: true; recoveryPath: string } | { ok: false; reason: "modified_externally" | "path_conflict"; detail?: string }> {
  let recoveryPath: string;
  try {
    recoveryPath = await createRecoveryPath(store, filePath);
  } catch (error) {
    return { ok: false, reason: "path_conflict", detail: `回復先を準備できませんでした: ${describe(error)}` };
  }
  let current: Uint8Array;
  try {
    current = await store.readFile(filePath);
  } catch {
    return { ok: false, reason: "modified_externally" };
  }
  if (hashBytes(current) !== expectedHash) return { ok: false, reason: "modified_externally" };
  try {
    await store.writeFile(recoveryPath, current, { mode: "create" });
  } catch (error) {
    return { ok: false, reason: "path_conflict", detail: `回復先へコピーできませんでした: ${describe(error)}` };
  }
  try {
    await store.deleteFile(filePath, { expectedHash });
  } catch {
    // 元の原稿にはまだ触れていない
    return { ok: false, reason: "modified_externally" };
  }
  await pruneRecoveries(store, filePath);
  notifyWorkRecordWritten(filePath);
  return { ok: true, recoveryPath };
}

/**
 * 退避を作らずに書く（`skipRecovery`）。置く直前に置き場がもう一度ハッシュを照らし（`expectedHash`）、1手で書き換える。
 * 退避の写しは増えないので、片付け（`pruneRecoveries`）も知らせ（`notifyWorkRecordWritten`）もしない
 */
async function overwriteWithoutRecovery(
  store: FileStore,
  filePath: string,
  bytes: Uint8Array,
  expectedHash: string
): Promise<WriteTextFileResult> {
  try {
    await store.writeFile(filePath, bytes, { mode: "overwrite", expectedHash });
  } catch (error) {
    // 読んでから置くまでの間に、外で消された・書き換えられた
    if (error instanceof FileNotFoundError || error instanceof FileChangedError) return { ok: false, reason: "modified_externally" };
    return { ok: false, reason: "path_conflict", detail: describe(error) };
  }
  return { ok: true, hash: hashBytes(bytes), bytes };
}

/**
 * 新しいファイルとして書き出すためのバイト列（本体の `encodeForNewFile` と同じ。競合で「両方残す」に使う）。
 *
 * 本体の関数は `vscode` に頼る `textFile.ts` の中にあるので借りられず、ここに同じものを置く。
 * **元のファイルと同じ文字コード・改行で書く**（片方だけ UTF-8・LF になると、見比べたとき全行が違って見える）。
 * Shift_JIS に符号の無い字は表の字へ置き換え（本体 1.0.0 と同じ）、それでも表せない字があれば `undefined`。
 */
export function encodeForNewFile(
  text: string,
  original: Pick<TextFileContent, "encoding" | "eol" | "hasTrailingNewline">
): Uint8Array | undefined {
  let normalized = text.replace(/\r\n?/g, "\n");
  if (original.hasTrailingNewline && !normalized.endsWith("\n")) {
    normalized += "\n";
  } else if (!original.hasTrailingNewline) {
    normalized = normalized.replace(/\n+$/, "");
  }
  // 新しく作る話も、書き戻しと同じ表で置き換える（本体 1.0.0 と同じ）
  if (original.encoding === "shift_jis") {
    const substituted = substituteForShiftJis(normalized);
    normalized = substituted.text;
    if (substituted.substitutions.length > 0) {
      substitutionLog(`Shift_JIS の新しいファイルへ書くため、字を置き換えました：${describeSubstitutions(substituted.substitutions)}`);
    }
  }
  const body = encodeTextFragment(normalized.replace(/\n/g, original.eol), original.encoding);
  if (!body) return undefined;
  if (original.encoding !== "utf8-bom") return body;
  const withBom = new Uint8Array(body.length + 3);
  withBom.set([0xef, 0xbb, 0xbf]);
  withBom.set(body, 3);
  return withBom;
}

let recoverySequence = 0;

/**
 * 退避先の名前。形は本体の `atomicWrite.ts` と同じ（`<鍵>-<13桁の時刻>-<8桁の連番>-<UUID>.bak`）。
 * 鍵は本体ではパスを比べやすく整えてから取る（`normalizeForComparison`。Windows の大文字小文字を
 * 寄せる）。モバイル版の置き場は大文字小文字を区別するので、`/` にそろえたパスから取る。
 * 退避のフォルダーは端末の中だけのもので、パソコンの退避と混ざらない。
 */
export async function createRecoveryPath(store: FileStore, filePath: string): Promise<string> {
  const directory = recoveryDirectoryFor(filePath);
  await store.createDirectory(directory);
  recoverySequence += 1;
  const timestamp = String(Date.now()).padStart(13, "0");
  const sequence = String(recoverySequence).padStart(8, "0");
  return joinStorePath(directory, `${recoveryKey(filePath)}-${timestamp}-${sequence}-${randomUuid()}.bak`);
}

async function pruneRecoveries(store: FileStore, filePath: string): Promise<void> {
  const directory = recoveryDirectoryFor(filePath);
  const pattern = new RegExp(
    `^${recoveryKey(filePath)}-\\d{13}-\\d{8}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.bak$`,
    "i"
  );
  let names: string[];
  try {
    names = await store.listFiles(directory);
  } catch {
    return;
  }
  const obsolete = names
    .filter((name) => pattern.test(name))
    .sort((left, right) => right.localeCompare(left))
    .slice(RECOVERY_GENERATIONS_PER_FILE);
  for (const name of obsolete) {
    try {
      await store.deleteFile(joinStorePath(directory, name));
    } catch {
      // 退避の片付けに失敗しても、済んだ保存を失敗にしない（本体と同じ）
    }
  }
}

function recoveryDirectoryFor(filePath: string): string {
  return joinStorePath(dirname(filePath), RECOVERY_DIRECTORY_NAME);
}

function recoveryKey(filePath: string): string {
  return sha256Text(normalizeStorePath(filePath));
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
