import { nameKeyOf } from "./sameFileNames";
import "./bufferShim";
import { gitCache } from "./gitCache";
import git from "isomorphic-git";
import type { createGitFs } from "./gitFs";
import { isKeptPath } from "./keptFiles";
import { collectChanges } from "./workPush";
import { readTouched } from "./touchedPaths";
import { isBaselineOnlyStatsChange, isStatsFilePath } from "./writingStatsRecord";
import {
  AIWRITER_DIR,
  CONFIG_FILE,
  DEFAULT_MANUSCRIPT_DIR,
  DEFAULT_SETTINGS_DIR,
  MANUSCRIPT_TREE_DEPTH,
  acceptManuscriptEntry,
  decodeBytes,
  isKnownNonManuscript,
  isPreviousVersionsPath,
  isWorkInfoFile,
  resolveManuscriptDirAsync,
  type EntryKind,
  type Listing,
} from "../shared";
import { normalizeStorePath } from "./fileStore";
import { fromStorePath, isEpisodeFileName, toStorePath } from "./paths";

/**
 * **作品の同期の状態**（設計書 6章「作品一覧と話の一覧に『送っていない話』の数を出す」。画面 A・B）。
 * 通信しない。手元の git の HEAD（最後に向こうとそろえた版）と作業の木を比べるだけ。
 *
 * - git のリポジトリは置き場の直下のフォルダー。書庫の中の作品（`書庫/作品`）は書庫が1つのリポジトリなので、
 *   その作品のフォルダーの中の変更だけを数える（ほかの作品の変更を混ぜない）
 * - 比べ方は送るとき（`collectChanges`）と同じ。大きさと時刻で拾い、中身の名前で確かめる
 * - git で持っていない作品（`.git` が無い）は `undefined`（同期の状態を出さない）
 * - 「送っていない話」は原稿だけを数える。設定などの変更は `otherCount`。何を原稿とするかは話の一覧（`workScan.ts`）と
 *   同じ決まり（本文フォルダーの中の `.txt`・`.md`。作品の直下の README と作品情報〈about.txt〉は外す。`episodeMatcher`）。
 *   2026-12-04：前は `.txt` ならどこでも話に数え、`.md` の話は数えていなかった（作者の答え B で .md の話を開けるようにした残り。
 *   引継ぎ書 255章）
 * - 中身の競合の印（`hasConflictMarkers`）とは別のもの。こちらは送っていない変更
 * - 字数の記録（`.aiwriter/stats/*.json`）の、基準を置き直しただけの変更は数えない（2026-11-20 夜 作者の答え
 *   「基準も記録のファイルに」。取り込むたびに基準が変わるので、数えると取り込みのたびに「送っていない変更」が出る）。
 *   日ごとの字数が変わった記録は数える（書いた話と一緒に送る）。書いてすぐ消しただけの保存（増減も打った字も0で、保存の回数
 *   だけ増えた）は数えない（2026-12-05 作者の答え B「PC も揃えてください」。引継ぎ書 260章）
 * - 書き戻しの退避（`.novelai-recovery/`）は数えない。端末の中だけの写しで、作者が書き換えたものではない
 *   （ふつうは作品の `.gitignore` で外れるが、外していない作品でも。`collectChanges` が外す）
 */

type GitFs = ReturnType<typeof createGitFs>;

export interface UnsentFile {
  /** 置き場の根からの道（`作品/本文/第1話.txt`） */
  path: string;
  deleted: boolean;
  /** 書いた時刻（消した話は無し） */
  mtimeMs?: number;
}

export interface WorkSyncState {
  /** 送っていない話（原稿） */
  unsent: UnsentFile[];
  /** 原稿のほかの、送っていない変更の数（設定・章立てなど） */
  otherCount: number;
  /** そのうち、別に残した内容（`keptFiles.ts`）を残した数・消した数。無ければ省く（2027-01-02 D0389） */
  kept?: { added: number; removed: number };
  /**
   * 端末では何も書いていないが、GitHub の同じ話の古い名前に前の内容が残っていて、送信するとそろう話の数（`sameStory.ts`）。無ければ省く。
   * 未送信には数えない（受信しただけで、登録の解除と編集部の送信が止まるため）
   */
  toAlign?: number;
}

/** 作品のリポジトリと、その中の作品のフォルダー（`base` は git の置き場の根。端末では空） */
export function workRepo(root: string, base = ""): { dir: string; prefix: string } {
  const [repo, ...rest] = root.split("/");
  return { dir: `${base}/${repo}`, prefix: rest.length > 0 ? `${rest.join("/")}/` : "" };
}

/** 作品の設定を読めないとき（壊れている など）の決まり。前の決まりのまま、`.txt` を話に数える（変換前の写しは外す。道は作品のフォルダーから） */
const looksLikeStory = (path: string) => /\.txt$/i.test(path) && !isPreviousVersionsPath(path);

/**
 * このファイル（置き場の根からの道）が話の一覧に並ぶ原稿か。決め方は `workScan.ts` の `scanWorkFolder` と同じ
 * （本文フォルダーの決め方・拾う名前・深さ・作品の直下の README・作品情報）。作品の設定を読めなければ投げる
 */
export async function episodeMatcher(fs: GitFs, root: string, base = ""): Promise<(storePath: string, deleted: boolean) => Promise<boolean>> {
  const gitPath = (storePath: string) => `${base}/${storePath}`;
  const layout = await readLayout(fs, gitPath(normalizeStorePath(`${root}/${AIWRITER_DIR}/${CONFIG_FILE}`)), root);
  const rootLoc = fromStorePath(root);
  const settingsLoc = fromStorePath(layout.settings);
  const accept = acceptManuscriptEntry(settingsLoc, rootLoc);
  const kind = async (location: string): Promise<EntryKind | "missing"> => {
    const path = toStorePath(location);
    if (path === undefined) return "missing";
    try {
      return (await fs.promises.stat(gitPath(path))).isDirectory() ? "directory" : "file";
    } catch {
      return "missing";
    }
  };
  const list = async (location: string): Promise<Listing | undefined> => {
    const path = toStorePath(location);
    if (path === undefined) return undefined;
    try {
      const names = (await fs.promises.readdir(gitPath(path))) as string[];
      // 中の種類は道から直に見る（場所の文字列を戻さない。名前に `%` がある原稿を取り違えないため。workScan.ts と同じ）
      const kindAt = async (name: string) => {
        try {
          return (await fs.promises.stat(gitPath(`${path}/${name}`))).isDirectory() ? ("directory" as const) : ("file" as const);
        } catch {
          return "file" as const;
        }
      };
      return await Promise.all(names.map(async (name) => [name, await kindAt(name)] as const));
    } catch {
      return undefined;
    }
  };
  const targetLoc = await resolveManuscriptDirAsync({ root: rootLoc, manuscript: fromStorePath(layout.manuscript), settings: settingsLoc }, { kind, list });
  const targetPath = targetLoc === rootLoc ? root : layout.manuscript;
  const rootDir = targetLoc === rootLoc ? targetLoc : undefined;
  return async (storePath, deleted) => {
    const path = normalizeStorePath(storePath);
    if (!path.startsWith(`${targetPath}/`)) return false;
    const parts = path.slice(targetPath.length + 1).split("/");
    // 本文の置き場から歩く深さ（`readTree` と同じ）
    if (parts.length - 1 > MANUSCRIPT_TREE_DEPTH) return false;
    if (parts.some((part) => part === "" || part.startsWith("."))) return false;
    let location = fromStorePath(targetPath);
    for (const [index, name] of parts.entries()) {
      location = `${location}/${name}`;
      if (!accept(name, index === parts.length - 1 ? "file" : "directory", location)) return false;
    }
    if (!isEpisodeFileName(path)) return false;
    if (isKnownNonManuscript(location, rootDir, settingsLoc)) return false;
    if (deleted) return true;
    try {
      const text = decodeBytes((await fs.promises.readFile(gitPath(path))) as Uint8Array).text;
      return !isWorkInfoFile(parts[parts.length - 1]!, text);
    } catch {
      // 読めない原稿も話の一覧には0字で並ぶ
      return true;
    }
  };
}

/** 作品の設定の本文・設定の置き場（`workScan.ts` の `readWorkLayout` と同じ既定と確かめ）。読めなければ投げる */
async function readLayout(fs: GitFs, configPath: string, root: string): Promise<{ manuscript: string; settings: string }> {
  let value: Record<string, unknown> = {};
  let text: string | undefined;
  try {
    text = decodeBytes((await fs.promises.readFile(configPath)) as Uint8Array).text;
  } catch {
    text = undefined;
  }
  if (text !== undefined) {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("作品設定はJSONオブジェクトである必要があります。");
    value = raw as Record<string, unknown>;
  }
  const inside = (raw: unknown, fallback: string) => {
    const sub = typeof raw === "string" && raw.trim() ? raw.trim() : fallback;
    const normalized = normalizeStorePath(sub);
    if (/^([\\/]|[A-Za-z]:)/.test(sub) || normalized.split("/").includes("..")) throw new Error("作品フォルダの外を指しています");
    return normalizeStorePath(`${root}/${normalized}`);
  };
  return { manuscript: inside(value.manuscriptDir, DEFAULT_MANUSCRIPT_DIR), settings: inside(value.settingsDir, DEFAULT_SETTINGS_DIR) };
}

/**
 * 画面に出す同期の状態。undefined は git で持っていない（札を出さない）。"unreadable" は git で持っているのに
 * 数えられなかった（札を「状態を読めません」で出し、同期の画面へ入れる。2026-12-04 作者の iPad。引継ぎ書 250章）
 */
/** `half`：GitHub から追加している途中で止まった（`halfImport.ts`） */
export type WorkSyncView = WorkSyncState | "unreadable" | "half" | undefined;

/** 数えられた状態だけ（数えられない・途中で止まった は undefined） */
export const countedState = (state: WorkSyncView): WorkSyncState | undefined => (typeof state === "string" ? undefined : state);

export async function readWorkSync(fs: GitFs, root: string, base = ""): Promise<WorkSyncState | undefined> {
  const { dir, prefix } = workRepo(root, base);
  try {
    await git.resolveRef({ fs, dir, ref: "HEAD" });
  } catch {
    return undefined;
  }
  // アプリが書いた話は名指しする（同じ秒・同じ大きさの書き換えを見落とさない。touchedPaths.ts）
  const changes = await collectChanges(fs, dir, await readTouched(fs, dir), prefix ? (path) => path.startsWith(prefix) : undefined);
  const repoName = dir.slice(base.length + 1);
  const unsent: UnsentFile[] = [];
  let otherCount = 0;
  const kept = { added: 0, removed: 0 };
  // 同じファイルになる2つの名前（`sameFileNames.ts`）は、端末では1つの話なので、1回だけ数える
  const key = changes.length > 0 ? await nameKeyOf(fs, dir) : undefined;
  const counted = new Set<string>();
  const toAlign = new Set<string>();
  // 話かを決める決まりは、原稿らしい名前の変更があるときだけ作る（本文フォルダーの下見に置き場を読むので）
  let matcher: Promise<((storePath: string, deleted: boolean) => Promise<boolean>) | undefined> | undefined;
  const isStory = async (path: string, deleted: boolean) => {
    if (!isEpisodeFileName(path)) return false;
    matcher ??= episodeMatcher(fs, root, base).catch(() => undefined);
    const match = await matcher;
    return match ? match(`${repoName}/${path}`, deleted) : looksLikeStory(path.slice(prefix.length));
  };
  for (const change of changes) {
    if ("waiting" in change) {
      toAlign.add(key ? key(change.path) : change.path);
      continue;
    }
    if (key) {
      if (counted.has(key(change.path))) continue;
      counted.add(key(change.path));
    }
    if (!(await isStory(change.path, "deleted" in change && change.deleted))) {
      if (!("deleted" in change && change.deleted) && (await isBaselineOnlyChange(fs, dir, change.path))) continue;
      otherCount += 1;
      if (isKeptPath(change.path)) kept["deleted" in change && change.deleted ? "removed" : "added"] += 1;
      continue;
    }
    // 話の一覧の名前（1字の形）と合わせる
    const path = `${repoName}/${fs.decomposesNames ? change.path.normalize("NFC") : change.path}`;
    if ("deleted" in change && change.deleted) {
      unsent.push({ path, deleted: true });
      continue;
    }
    let mtimeMs: number | undefined;
    try {
      mtimeMs = (await fs.promises.stat(`${dir}/${change.path}`)).mtimeMs;
    } catch {
      mtimeMs = undefined;
    }
    unsent.push({ path, deleted: false, ...(mtimeMs !== undefined ? { mtimeMs } : {}) });
  }
  // 同じ話の別の名前を自分でも書き直していれば、未送信のほうで数えている
  const aligning = [...toAlign].filter((name) => !counted.has(name)).length;
  return { unsent, otherCount, ...(kept.added + kept.removed > 0 ? { kept } : {}), ...(aligning > 0 ? { toAlign: aligning } : {}) };
}

/**
 * 作業の木のこのファイルの変更が、字数の記録の基準を置き直しただけか（最後にそろえた版〈HEAD〉の中身と比べる）。
 * 記録のファイルでなければ false
 */
export async function isBaselineOnlyChange(fs: GitFs, dir: string, path: string): Promise<boolean> {
  if (!isStatsFilePath(path)) return false;
  let after: string;
  try {
    after = (await fs.promises.readFile(`${dir}/${path}`, "utf8")) as string;
  } catch {
    return false;
  }
  let before: string | undefined;
  try {
    const head = await git.resolveRef({ fs, dir, ref: "HEAD" });
    const { blob } = await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath: path });
    before = new TextDecoder().decode(blob);
  } catch {
    before = undefined;
  }
  return isBaselineOnlyStatsChange(before, after);
}

/** 送っていない話のうち、いちばん新しく書いた時刻（作者の答え 2026-11-16：「最後に書いた日」はこれにする） */
export function latestUnsentTime(state: WorkSyncState | undefined): number | undefined {
  const times = (state?.unsent ?? []).map((file) => file.mtimeMs).filter((t): t is number => t !== undefined);
  return times.length > 0 ? Math.max(...times) : undefined;
}
