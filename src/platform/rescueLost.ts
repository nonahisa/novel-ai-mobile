import "./bufferShim";
import git from "isomorphic-git";
import { sha256Text } from "novel-ai-assistant/src/core/hash";
import { decodeJournal, journalPathsFor } from "../app/draftJournal";
import { decodeBytes } from "../shared";
import { FileNotFoundError, dirname, joinStorePath, normalizeStorePath, type FileStore } from "./fileStore";
import { gitCache } from "./gitCache";
import type { createGitFs } from "./gitFs";
import { RECOVERY_DIRECTORY_NAME } from "./textFile";
import { readTouched } from "./touchedPaths";

/**
 * **保存の途中で止まって無くなったファイルを、残った一時ファイルから戻す**（引継ぎ書 365章）。
 *
 * 0.1.52〜0.9.62 の保存は、元のファイルを消してから名前を変えていたので、間にアプリが止められると、原稿のファイルが無くなり、新しい中身が
 * `<同じフォルダー>/.novelai-recovery/.tmp-<番号>` にだけ残った（360章）。一時ファイルには、どのファイルの物かの印が無い。
 *
 * - **探す物**：前の版（HEAD）か、アプリが書いたファイルの控え（`touchedPaths.ts`。書く前に控えるので、送っていない新しい話も分かる）に
 *   在るのに、いま無いファイル。同じフォルダーに一時ファイルが残っているときだけ
 * - **どのファイルの物か**：書きかけの控え（道のハッシュが名前）の字か、そのもとの本文と同じ。または、前の版か退避（`.bak`。名前の頭が道の
 *   ハッシュ）と中身がよく似ている。合うファイルが1つに決まるときだけ戻す。同じファイルに合う物がいくつも在れば、新しいほう
 *   （時刻で決められなければ戻さない）
 * - **戻し方**：無いときだけ置く（在る物には触れない）。置けたのを確かめてから、使った一時ファイルを消す
 * - 決められない物は `unsure` で返す。戻さず、一時ファイルも消さない。送るときは、消した話に数えて黙って送らずに訊く（`workPush.ts`）
 * - 無くなったあとで、短い新しい物が作り直された台帳や記録は、いま在るので見つけられない
 */
export interface RescueResult {
  /** 戻したファイル（置き場の根から） */
  restored: string[];
  /** 無くなっていて、同じフォルダーに一時ファイルが在るのに、戻せなかったファイル（置き場の根から） */
  unsure: string[];
}

type GitFs = ReturnType<typeof createGitFs>;
const TEMP = /^\.tmp-/;

/** 空でない行の並びが、どれだけ同じか（0〜1。長いほうの行の数で割る） */
export function likeness(a: string, b: string): number {
  const lines = (text: string) => text.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean);
  const [left, right] = [lines(a), lines(b)];
  if (left.length === 0 || right.length === 0) return 0;
  const count = new Map<string, number>();
  for (const line of left) count.set(line, (count.get(line) ?? 0) + 1);
  let common = 0;
  for (const line of right) {
    const rest = count.get(line) ?? 0;
    if (rest > 0) common++;
    if (rest > 0) count.set(line, rest - 1);
  }
  return common / Math.max(left.length, right.length);
}

const jsonId = (text: string): string | undefined => {
  try {
    const id = (JSON.parse(text) as { id?: unknown } | null)?.id;
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
};

/** 似ているだけで決めてよい線。1行を直しただけの短い話は、控えか退避の側で決まる */
const ALIKE = 0.5;
/** 設定資料は、どれも同じ欄の名前が並ぶので、番号（`id`）で決める。番号の無い台帳は、ほとんど同じときだけ */
const ALIKE_JSON = 0.8;

/** その中身が、このファイルの物である確かさ（0 は違う。2 は控えと一致） */
function certainty(path: string, text: string, known: { drafts: { text: string; base?: string }[]; before: string[] }): number {
  if (known.drafts.some((draft) => draft.text === text || (draft.base !== undefined && draft.base === sha256Text(text)))) return 2;
  const json = path.toLowerCase().endsWith(".json");
  const scores = known.before.map((old) => {
    if (!json) return likeness(old, text);
    const [was, now] = [jsonId(old), jsonId(text)];
    if (was !== undefined || now !== undefined) return was === now ? 1 : 0;
    return likeness(old, text) >= ALIKE_JSON ? 1 : 0;
  });
  const best = Math.max(0, ...scores);
  return best >= ALIKE ? best : 0;
}

/** 在るか。調べられなければ投げる（在る話を「無い」とみなして作り直さない） */
async function gone(store: FileStore, path: string): Promise<boolean> {
  try {
    await store.readFile(path);
    return false;
  } catch (error) {
    if (error instanceof FileNotFoundError) return true;
    throw error;
  }
}

async function namesIn(store: FileStore, folder: string): Promise<readonly (readonly [string, string, number?])[]> {
  try {
    return await store.listEntries(folder);
  } catch (error) {
    if (error instanceof FileNotFoundError) return [];
    throw error;
  }
}

const readText = async (store: FileStore, path: string): Promise<string | undefined> => store.readFile(path).then((bytes) => decodeBytes(bytes).text, () => undefined);

/** `repo` は置き場の直下のフォルダー（書庫なら書庫ごと）。git で持っていなければ何もしない */
export async function rescueLostFiles(store: FileStore, fs: GitFs, repo: string, base = ""): Promise<RescueResult> {
  const result: RescueResult = { restored: [], unsure: [] };
  const dir = `${base}/${repo}`;
  let head: string;
  try {
    head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  } catch {
    return result;
  }
  const inHead = new Set(await git.listFiles({ fs, cache: gitCache(fs), dir, ref: head }));
  const byFolder = new Map<string, Set<string>>();
  for (const path of [...inHead, ...(await readTouched(fs, dir))]) {
    if (path.split("/").some((part) => part === RECOVERY_DIRECTORY_NAME || part === ".git")) continue;
    const full = normalizeStorePath(`${repo}/${path}`.normalize("NFC"));
    byFolder.set(dirname(full), (byFolder.get(dirname(full)) ?? new Set()).add(full));
  }

  for (const [folder, known] of byFolder) {
    const recovery = joinStorePath(folder, RECOVERY_DIRECTORY_NAME);
    const kept = await namesIn(store, recovery);
    const temps = kept.filter(([name, kind]) => kind === "file" && TEMP.test(name));
    if (temps.length === 0) continue;
    const present = new Set((await namesIn(store, folder)).map(([name]) => name.normalize("NFC")));
    const lost: string[] = [];
    for (const path of known) if (!present.has(path.slice(folder.length + 1)) && (await gone(store, path))) lost.push(path);
    if (lost.length === 0) continue;

    const evidence = new Map<string, { drafts: { text: string; base?: string }[]; before: string[] }>();
    for (const path of lost) {
      const drafts = (await Promise.all(journalPathsFor(path).map((file) => readText(store, file)))).filter((raw): raw is string => raw !== undefined).map(decodeJournal);
      const key = sha256Text(path);
      const baks = kept.filter(([name]) => name.startsWith(`${key}-`) && name.endsWith(".bak")).map(([name]) => joinStorePath(recovery, name));
      const before = (await Promise.all(baks.map((file) => readText(store, file)))).filter((text): text is string => text !== undefined);
      const inRepo = path.slice(repo.length + 1);
      if (inHead.has(inRepo)) {
        const blob = await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath: inRepo }).catch(() => undefined);
        if (blob) before.push(decodeBytes(blob.blob).text);
      }
      evidence.set(path, { drafts, before });
    }

    /** ファイル → 合う一時ファイル（新しい順） */
    const matched = new Map<string, { file: string; at: number }[]>();
    for (const [name, , at] of temps) {
      const file = joinStorePath(recovery, name);
      const text = await readText(store, file);
      if (text === undefined) continue;
      const ranked = lost.map((path) => ({ path, score: certainty(path, text, evidence.get(path)!) })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
      // どのファイルの物かが1つに決まらなければ戻さない
      if (!ranked[0] || ranked[0].score === ranked[1]?.score) continue;
      matched.set(ranked[0].path, [...(matched.get(ranked[0].path) ?? []), { file, at: at ?? 0 }]);
    }
    for (const path of lost) {
      const [best, next] = matched.get(path)?.sort((a, b) => b.at - a.at) ?? [];
      try {
        // 時刻が無い・同じで、どちらが新しいか決められなければ戻さない
        if (best && next && best.at === next.at) throw new Error("新しいほうが決まらない");
        if (!best) throw new Error("合う一時ファイルが無い");
        await store.writeFile(path, await store.readFile(best.file), { mode: "create" });
        result.restored.push(path);
      } catch {
        result.unsure.push(path);
        continue;
      }
      await store.deleteFile(best.file).catch(() => undefined);
    }
  }
  return result;
}
