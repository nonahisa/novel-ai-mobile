import { decodeLedger } from "./ledgerText";
import { normalizeFile, parseLockEvents, resolveLocks, reviewLockBannerText, reviewLockDetail, type FileLock } from "../shared";
import { readEditingSite } from "./editorCopy";
import { LOCKS_PATH } from "./editorLedger";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import type { BodyWriteGuard } from "./textFile";

/**
 * **作者の側の、校閲中の話の関所**（本体の設計書 6.25.12・`features/editorLockGuard.ts`・`features/manuscriptReviewLock.ts`。
 * 作者の裁定 2026-10-28「基本は書けなくする」・2026-11-07 帯の文。モバイル版は 0.9.4。引継ぎ書 286章）。
 *
 * 編集者が校閲中にした話は、作者は書かない。本体と同じく3つで守る：
 * - 原稿を開いたら、帯に誰がいつから校閲中かを出し、欄を読むだけにする（`reviewLockBannerFor`。文は本体の `reviewLockBannerText`）
 * - 板の［採る］・道具帯など、欄へ入れる前に断る（画面の側）
 * - 本文を書く口（`writeTextFilePreservingFormat`）の頭で断る（`reviewLockGuard`。最後の守り。開いたあとに受信で鍵が届いた・
 *   下のタブから採った、などの道）
 *
 * 決まり（本体と同じ）：
 * - **見るのは編集者の鍵だけ**（`holderKind` が editor）。作者が外したあとは書ける。編集者モードでは何もしない
 * - **鍵が読めない・作品が分からない・関所が投げたときは書かせる**（作者の原稿を触れなくする側へ倒さない）
 * - 出す名前は `.aiwriter/editing.json` の GitHub の名前（`editorLogin`、無ければ `formerEditorLogin`）。鍵の holder（git の名前）は出さない
 *
 * 本体と違うところ：
 * - 断りの2文目の解き方は、モバイル版の場所（話の一覧で長押し →［校閲の鍵を外す］）。本体は「編集者連携を解除」
 * - 鍵の道は NFC にそろえて引く。本体の `normalizeFile` は字の形をそろえず、iOS の置き場の名前は NFD のことがある
 *   （台帳はパソコンの編集部が NFC で書く）。そろえないと iPad でだけ黙って効かない（引継ぎ書 263章・285章）
 */

/** 鍵の道を比べる形（本体の `normalizeFile` に、字の形のそろえを足す） */
const lockKey = (file: string): string => normalizeFile(file).normalize("NFC");

/** 鍵の一覧から、その話の鍵（字の形が違っても引く）。作者の鍵も含む */
export function lockOfFile(locks: ReadonlyMap<string, FileLock>, file: string): FileLock | undefined {
  const key = lockKey(file);
  for (const lock of locks.values()) if (lockKey(lock.file) === key) return lock;
  return undefined;
}

/**
 * 作品の中の話に、編集者の鍵があればその鍵。台帳が無ければ undefined。**読めなければ投げる**（呼ぶ側が書かせる側へ倒す）
 *
 * @param file 作品フォルダーからの道
 */
export async function editorLockOf(store: FileStore, workRoot: string, file: string): Promise<FileLock | undefined> {
  let bytes: Uint8Array;
  try {
    bytes = await store.readFile(joinStorePath(workRoot, LOCKS_PATH));
  } catch (error) {
    if (error instanceof FileNotFoundError) return undefined;
    throw error;
  }
  const lock = lockOfFile(resolveLocks(parseLockEvents(decodeLedger(bytes))), file);
  return lock?.holderKind === "editor" ? lock : undefined;
}

/** 校閲中の知らせに出す編集者の名前（無ければ「編集者」とだけ出る） */
async function editorLoginOf(store: FileStore, workRoot: string): Promise<string | undefined> {
  const site = await readEditingSite(store, workRoot);
  return site.editorLogin ?? site.formerEditorLogin;
}

/**
 * 原稿の帯の文。校閲中でなければ・読めなければ undefined（書ける）。
 * 「この話は校閲中です（編集者 kmizu・11月7日 18:30 から）。編集者が返すと書けます。」（本体の文のまま）
 */
export async function reviewLockBannerFor(store: FileStore, workRoot: string, file: string, now: Date = new Date()): Promise<string | undefined> {
  return (await reviewLockNoticeFor(store, workRoot, file, now))?.banner;
}

/** 帯の文と、欄へ入れる前に断るときの文（原稿の画面が開いたときに1回読む）。校閲中でなければ・読めなければ undefined */
export async function reviewLockNoticeFor(store: FileStore, workRoot: string, file: string, now: Date = new Date()): Promise<{ banner: string; refusal: string } | undefined> {
  try {
    const lock = await editorLockOf(store, workRoot, file);
    if (!lock) return undefined;
    const input = { ...optionalLogin(await editorLoginOf(store, workRoot).catch(() => undefined)), since: lock.since };
    return { banner: reviewLockBannerText(input, now), refusal: reviewLockRefusal(baseName(file), reviewLockDetail(input, now)) };
  } catch {
    return undefined;
  }
}

const optionalLogin = (login: string | undefined): { editorLogin?: string } => (login ? { editorLogin: login } : {});

/** 断りの文。括弧の中は本体の `reviewLockDetail`、2文目はモバイル版の解き方 */
export function reviewLockRefusal(fileName: string, detail: string): string {
  return `「${fileName}」は編集者が校閲中のため、書き込めません（${detail}）。編集者と連絡がつかないときは、話の一覧でこの話を長押しし、［校閲中の解除］で解除できます。`;
}

/** 道の最後の名前（拡張子つき） */
const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * 書き込み口の関所（`setBodyWriteGuard` へ差し込む）。
 *
 * 作品の根は、道の頭の2つ（書庫の中の作品 `書庫/作品`）と1つ（`作品`）だけを、深いほうから見る（作品の根はこの2つの深さにしか
 * 無い。`workScan.ts` の `findWorkRoots`）。鍵の台帳が在るほうをその話の作品とする。読むのは台帳1つ（無ければ2つ）だけで、
 * 置き場を見て回らない——自動保存は打っているあいだ2秒ごとにここを通る。鍵の中身は覚えない（受信で鍵が届いても、次の保存で効く）
 *
 * @param editorMode 編集者モードか（編集者モードでは断らない。編集者の欄はもとから書かない）
 */
export function reviewLockGuard(store: FileStore, editorMode: () => boolean, now: () => Date = () => new Date()): BodyWriteGuard {
  return async (filePath) => {
    if (editorMode()) return undefined;
    const parts = filePath.split("/");
    const roots = [parts.slice(0, 2).join("/"), parts[0]!].filter((root, index, all) => root !== "" && all.indexOf(root) === index && filePath.startsWith(`${root}/`));
    for (const root of roots) {
      let lock: FileLock | undefined;
      try {
        if (!(await hasLockLedger(store, root))) continue;
        lock = await editorLockOf(store, root, filePath.slice(root.length + 1));
      } catch {
        return undefined;
      }
      if (!lock) return undefined;
      const login = await editorLoginOf(store, root).catch(() => undefined);
      return reviewLockRefusal(baseName(filePath), reviewLockDetail({ ...optionalLogin(login), since: lock.since }, now()));
    }
    return undefined;
  };
}

/** 作品の根に鍵の台帳が在るか（無ければ、その道は作品の根ではない） */
async function hasLockLedger(store: FileStore, root: string): Promise<boolean> {
  try {
    await store.readFile(joinStorePath(root, LOCKS_PATH));
    return true;
  } catch (error) {
    if (error instanceof FileNotFoundError) return false;
    throw error;
  }
}
