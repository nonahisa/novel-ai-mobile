import "./bufferShim";
import git from "isomorphic-git";
import { sha256Text } from "novel-ai-assistant/src/core/hash";
import { decodeJournal, journalPathsFor } from "../app/draftJournal";
import { decodeBytes } from "../shared";
import { FileNotFoundError, dirname, joinStorePath, normalizeStorePath, type FileStore } from "./fileStore";
import { gitCache } from "./gitCache";
import type { createGitFs } from "./gitFs";
import { isLearningPath } from "./learningShare";
import { forgetReceived } from "./receivedNote";
import { RECOVERY_DIRECTORY_NAME } from "./textFile";
import { readTouched } from "./touchedPaths";

/**
 * **保存の途中で止まって無くなったファイルを、残った一時ファイルから戻す**（引継ぎ書 365章）。
 *
 * 0.1.52〜0.9.62 の保存は、元のファイルを消してから名前を変えていたので、間にアプリが止められると、原稿のファイルが無くなり、新しい中身が
 * `<同じフォルダー>/.novelai-recovery/.tmp-<番号>` にだけ残った（360章）。**一時ファイルが残っていることは、無くなった印ではない**：書いている
 * 途中で止まれば、元は無事のまま残る（新しいバージョンでも）。そのあとで作者が消した・名前を変えた話を戻さないように、次の形にする。
 *
 * - **調べるのは、リポジトリごとに、済むまで1度だけ**（済んだ印は `.git` の中。読めない物があった・［あとで］なら、済んだことにしない）。新しいバージョンではこの形が出来ないので、あとから残った
 *   一時ファイルを、無くなった話と取り違えない
 * - **探す物**：前の版（HEAD）か、アプリが書いたファイルの控えに在るのに、いま無いファイル（送っていない新しい話も分かる）。同じフォルダーに
 *   同じ中身の新しい名前が在れば、名前を替えただけなので数えない
 * - **黙って戻すのは、書きかけの控え（道のハッシュが名前）の字か、そのもとの本文と同じときだけ**。前の版か退避（`.bak`）と似ているだけの物は、
 *   中身の頭を見せて作者に訊く（`ask`）。無くなった話も、持ち主の分からない一時ファイルも1つずつなら、似ていなくても訊く
 * - いま在る別のファイルのほうによく似ている一時ファイルは、そのファイルの物とみなして使わない
 * - 読めない一時ファイル・もっと新しくて持ち主の分からない一時ファイルが在るフォルダーでは戻さない（古いほうで戻さない）
 * - **戻し方**：無いときだけ置く（在る物には触れない）。置けたのを確かめてから、使った一時ファイルを消す
 * - 戻さなかった物は `unsure` で返す（一時ファイルは消さない）。印の中に残し、送るときは、消した話に数えて黙って送らずに訊く（`workPush.ts`）
 * - 調べに失敗したら投げる。呼ぶ側は受信も送信も止める（先に進むと「こちらが消した」に見える）
 * - 無くなったあとで、短い新しい物が作り直された台帳や記録は、いま在るので見つけられない
 */
export interface RescueResult {
  /** 戻したファイル（置き場の根から） */
  restored: string[];
  /** 無くなっていて、同じフォルダーに一時ファイルが在るのに、戻さなかったファイル（置き場の根から） */
  unsure: string[];
  /** そのうち、作者にまだ見せていない物（訊けなかった。1度は知らせる） */
  untold?: string[];
  /** 戻そうとして書けなかった物。中身は一時ファイルに残っている（次の機会にもう一度） */
  failed?: string[];
  /** 調べが済まなかった（読めない物があった・［あとで］など）。次の機会にもう一度 */
  again?: boolean;
}

export interface RescueOptions {
  base?: string;
  /** 似ているだけの中身で戻してよいか。undefined は「あとで」（次に調べたとき、また訊く）。省けば戻さない */
  ask?: (path: string, text: string) => Promise<boolean | undefined>;
  now?: () => number;
}

type GitFs = ReturnType<typeof createGitFs>;

/** 似ているだけの中身で戻してよいかを訊く文。作者が消した・名前を変えた物かもしれないので、中身の頭を見せる */
export function rescueQuestion(title: string, text: string): string {
  const lines = text.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean);
  const clip = (line: string) => (line.length > 40 ? `${line.slice(0, 40)}…` : line);
  const body = lines.length > 3 ? [...lines.slice(0, 2), "…", lines[lines.length - 1]!] : lines;
  return [
    `「${title}」が、この端末で見つかりません。前回の保存が途中で止まった可能性があります。`,
    `残っていた内容（この話のものとは限りません。${text.length.toLocaleString("ja-JP")}字）で復元しますか？ 自分で削除した場合や、名前を変えた場合は、［戻さない］を押してください。`,
    "",
    ...body.map(clip),
  ].join("\n");
}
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

/** 作者に見せてよい線（黙って戻す線ではない） */
const ALIKE = 0.5;
/** できたばかりの一時ファイルは、いま保存している最中の物かもしれないので触らない */
const FRESH_MS = 120_000;
const DONE_FILE = "novelai-rescued.json";

/** 比べる相手にするファイル（画像などの大きい物は読まない） */
const TEXT = /\.(txt|md|json|jsonl)$/i;
const READ_PARALLEL = 8;

/** 似ている度合い。設定資料は、どれも同じ欄の名前が並ぶので番号（`id`）で決める。番号の無い台帳は、同じ中身のときだけ */
function resemblance(path: string, old: string, text: string): number {
  if (old === text) return 1;
  if (!path.toLowerCase().endsWith(".json")) return likeness(old, text);
  const id = jsonId(text);
  return id !== undefined && id === jsonId(old) ? 1 : 0;
}

/** 端末で新しく作った資料（前の版が無い）は、ファイルの名前の頭の番号で決める */
function ownsById(path: string, text: string): number {
  const id = path.toLowerCase().endsWith(".json") ? jsonId(text) : undefined;
  const name = path.slice(path.lastIndexOf("/") + 1);
  return id && (name === `${id}.json` || name.startsWith(`${id}_`)) ? 1 : 0;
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

/** 無ければ undefined。読めなければ投げる */
async function textIfAny(store: FileStore, path: string): Promise<string | undefined> {
  try {
    return decodeBytes(await store.readFile(path)).text;
  } catch (error) {
    if (error instanceof FileNotFoundError) return undefined;
    throw error;
  }
}

interface Progress {
  /** 調べ終えた。もう調べない */
  done: boolean;
  unsure: string[];
  /** ［戻さない］と答えた物。調べ直す回でも、もう訊かない */
  declined: string[];
}

/** 済んだ印と答え。無ければ undefined。在るのに読めなければ投げる */
async function readProgress(fs: GitFs, dir: string): Promise<Progress | undefined> {
  let text: string;
  try {
    text = (await fs.promises.readFile(`${dir}/.git/${DONE_FILE}`, "utf8")) as string;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const { done, unsure, declined } = JSON.parse(text) as Partial<Record<keyof Progress, unknown>>;
    const paths = (value: unknown): value is string[] => Array.isArray(value) && value.every((path) => typeof path === "string");
    if (typeof done === "boolean" && paths(unsure) && paths(declined)) return { done, unsure, declined };
  } catch {
    // 途中で切れた印。同期を止め続けないよう、無いとみなして調べ直す
  }
  return undefined;
}

interface Candidate {
  path: string;
  file: string;
  text: string;
  /** 書きかけの控えと一致した */
  certain: boolean;
}

/** `repo` は置き場の直下のフォルダー（書庫なら書庫ごと）。git で持っていなければ何もしない */
export async function rescueLostFiles(store: FileStore, fs: GitFs, repo: string, options: RescueOptions = {}): Promise<RescueResult> {
  const dir = `${options.base ?? ""}/${repo}`;
  const now = (options.now ?? Date.now)();
  let head: string;
  try {
    head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  } catch {
    return { restored: [], unsure: [] };
  }
  const progress = await readProgress(fs, dir);
  if (progress?.done) {
    const unsure: string[] = [];
    for (const path of progress.unsure) if (await gone(store, path)) unsure.push(path);
    return { restored: [], unsure };
  }

  // まず全部を調べ、何も書かない（途中で失敗したら、何も動かさずに投げる）
  const full = (path: string) => normalizeStorePath(`${repo}/${path}`.normalize("NFC"));
  const inHead = new Map((await git.listFiles({ fs, cache: gitCache(fs), dir, ref: head })).map((path) => [full(path), path]));
  const byFolder = new Map<string, Set<string>>();
  for (const path of [...inHead.keys(), ...(await readTouched(fs, dir)).map(full)]) {
    if (isLearningPath(path) || path.split("/").some((part) => part === RECOVERY_DIRECTORY_NAME || part === ".git")) continue;
    byFolder.set(dirname(path), (byFolder.get(dirname(path)) ?? new Set()).add(path));
  }
  const candidates: Candidate[] = [];
  const unsure: string[] = [];
  const untold: string[] = [];
  const failed: string[] = [];
  const declined = new Set(progress?.declined ?? []);
  let finished = true;
  for (const [folder, known] of byFolder) {
    const recovery = joinStorePath(folder, RECOVERY_DIRECTORY_NAME);
    const kept = await namesIn(store, recovery);
    const temps = kept.filter(([name, kind]) => kind === "file" && TEMP.test(name));
    if (temps.length === 0) continue;
    const present = (await namesIn(store, folder)).filter(([, kind]) => kind === "file").map(([name]) => name);
    const here = new Set(present.map((name) => name.normalize("NFC")));
    let lost: string[] = [];
    for (const path of known) if (!here.has(path.slice(folder.length + 1)) && (await gone(store, path))) lost.push(path);
    if (lost.length === 0) continue;
    // 保存の最中の物があるかもしれない回は、触らずに次の機会へ
    if (temps.some(([, , at]) => at !== undefined && Math.abs(now - at) < FRESH_MS)) {
      finished = false;
      unsure.push(...lost.filter((path) => inHead.has(path)));
      continue;
    }

    const contents: { file: string; at: number; text: string; owner?: string; certain: boolean }[] = [];
    let unreadable = false;
    for (const [name, , at] of temps) {
      const file = joinStorePath(recovery, name);
      try {
        contents.push({ file, at: at ?? 0, text: decodeBytes(await store.readFile(file)).text, certain: false });
      } catch {
        unreadable = true;
        finished = false;
      }
    }
    const others: { name: string; text: string }[] = [];
    const wanted = present.filter((name) => TEXT.test(name));
    for (let at = 0; at < wanted.length; at += READ_PARALLEL) {
      others.push(...(await Promise.all(wanted.slice(at, at + READ_PARALLEL).map(async (name) => ({ name, text: (await textIfAny(store, joinStorePath(folder, name))) ?? "" })))));
    }
    // 名前を替えた先：前の版に無く、アプリが書いた控えに在る名前（［両方残す］の別ファイルは、控えに無いので当たらない）
    const fresh = new Set(others.filter(({ name }) => !inHead.has(`${folder}/${name}`.normalize("NFC")) && known.has(`${folder}/${name}`.normalize("NFC"))).map(({ text }) => text));
    const evidence: { path: string; drafts: { text: string; base?: string }[]; before: string[] }[] = [];
    for (const path of lost) {
      const drafts = (await Promise.all(journalPathsFor(path).map((file) => textIfAny(store, file)))).filter((text): text is string => text !== undefined).map(decodeJournal);
      const before: string[] = [];
      const key = sha256Text(path);
      for (const [name] of kept) if (name.startsWith(`${key}-`) && name.endsWith(".bak")) before.push((await textIfAny(store, joinStorePath(recovery, name))) ?? "");
      const original = inHead.get(path);
      if (original !== undefined) {
        const text = decodeBytes((await git.readBlob({ fs, cache: gitCache(fs), dir, oid: head, filepath: original })).blob).text;
        const drafted = contents.some((temp) => drafts.some((draft) => draft.text === temp.text || draft.base === sha256Text(temp.text)));
        if (!drafted && text.trim() !== "" && fresh.has(text)) continue; // 名前を替えただけ
        before.push(text);
      }
      evidence.push({ path, drafts, before });
    }
    lost = evidence.map(({ path }) => path);
    for (const temp of contents) {
      const hash = sha256Text(temp.text);
      const exact = evidence.filter(({ drafts }) => drafts.some((draft) => draft.text === temp.text || draft.base === hash));
      if (exact.length === 1) {
        temp.owner = exact[0]!.path;
        temp.certain = true;
        continue;
      }
      const ranked = evidence
        .map(({ path, before }) => ({ path, score: Math.max(ownsById(path, temp.text), ...before.map((old) => resemblance(path, old, temp.text))) }))
        .filter(({ score }) => score >= ALIKE)
        .sort((a, b) => b.score - a.score);
      const rival = Math.max(0, ...others.map(({ name, text }) => resemblance(name, text, temp.text)));
      if (rival >= ALIKE && rival > (ranked[0]?.score ?? 0)) temp.owner = ""; // いま在るファイルの物
      else if (ranked[0] && ranked[0].score !== ranked[1]?.score) temp.owner = ranked[0].path;
    }
    // 1対1なら、全部書き直した話・書き始めたばかりの話かもしれない（中身を見せて訊く）
    const orphans = contents.filter((temp) => temp.owner === undefined);
    const waiting = lost.filter((path) => !contents.some((temp) => temp.owner === path));
    if (orphans.length === 1 && waiting.length === 1 && /\.(txt|md)$/i.test(waiting[0]!) && !/^\s*[{[]/.test(orphans[0]!.text)) orphans[0]!.owner = waiting[0]!;
    for (const path of lost) {
      const mine = contents.filter((temp) => temp.owner === path).sort((a, b) => b.at - a.at);
      const best = mine[0];
      if (declined.has(path)) {
        if (inHead.has(path)) unsure.push(path);
        continue;
      }
      const doubtful = !best || unreadable || mine[1]?.at === best.at || contents.some((temp) => temp.owner === undefined && temp.at >= best.at);
      if (best && !doubtful) candidates.push({ path, file: best.file, text: best.text, certain: best.certain });
      else {
        untold.push(path);
        if (inHead.has(path)) unsure.push(path);
      }
    }
  }

  const restored: string[] = [];
  for (const { path, file, text, certain } of candidates) {
    const answer = certain || (await options.ask?.(path, text));
    if (answer === undefined) finished = false;
    if (answer === false) declined.add(path);
    if (!answer) {
      if (inHead.has(path) && (await gone(store, path))) unsure.push(path);
      continue;
    }
    try {
      const bytes = await store.readFile(file);
      await forgetReceived(fs, dir, head, inHead.get(path) ?? path.slice(repo.length + 1));
      await store.writeFile(path, bytes, { mode: "create" });
      restored.push(path);
    } catch {
      // 訊いているあいだに同じ所へ書かれたのなら、そちらを残す。書けなかったのなら、次の機会にもう一度
      if (await gone(store, path)) {
        failed.push(path);
        finished = false;
        if (inHead.has(path)) unsure.push(path);
      }
      continue;
    }
    await store.deleteFile(file).catch(() => undefined);
  }
  try {
    await fs.promises.writeFile(`${dir}/.git/${DONE_FILE}`, JSON.stringify({ done: finished, unsure, declined: [...declined] } satisfies Progress));
  } catch (error) {
    // 空きが無くて戻せなかった回は、そのことを知らせるのが先（印は次の機会に書く）
    if (failed.length === 0) throw error;
  }
  return { restored, unsure, ...(failed.length > 0 ? { failed } : {}), ...(finished ? { untold } : { again: true }) };
}
