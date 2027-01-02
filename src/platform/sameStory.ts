import type { createGitFs } from "./gitFs";

/**
 * **同じファイルになる2つの名前（`sameFileNames.ts`）が、1つの話かどうか**（受付 T0113・T0119。統合 1.39.2 の `caseTwins.ts` と同じ決まり）。
 *
 * 同じ中身で2つ並んだ話の片方だけを、2つの名前を区別する所（Windows・Android・GitHub の画面）で直すと、中身の違う2つになる。前に同期した版で
 * 同じ中身だったのなら、話1つの直しが届いただけなので、止めずに直したほうを取り込み、古いほうも同じ中身にそろえて送る。
 *
 * 取り込んだあと、そろえて送るまでは、前に同期した版そのものに違う中身が並ぶ。版だけを見ると「もともと違う2つ」と見分けられないので、
 * 1つの話と分かっていることを控える（端末の中だけ。送らない）。控えが無い・読めなければ、今までどおり止める
 */
type GitFs = ReturnType<typeof createGitFs>;

const FILE = "novelai-same-stories.json";

export interface SameStory {
  /** 前に同期した版に在る名前（リポジトリの中の道） */
  names: string[];
  /** 新しいほうの中身の名前 */
  text: string;
}

/**
 * 並んだ名前を1つの話とみてよければ、前の中身（`was`）と、あちらの版での新しい中身（`now`）。違えば undefined（止める・名前ごとに見比べる）。
 * `noted` は、前の回に1つの話と控えた組の中身
 */
export function storyText(
  names: readonly string[],
  head: ReadonlyMap<string, string>,
  theirs: ReadonlyMap<string, string>,
  noted?: string
): { was: string; now: string } | undefined {
  const left = names.filter((name) => theirs.has(name));
  const known = names.filter((name) => head.has(name));
  if (left.length === 0 || known.length === 0) return undefined;
  const old = new Set(known.map((name) => head.get(name)!));
  if (noted === undefined && old.size > 1) return undefined;
  // 片方が消された組は、今までの見比べ方（`planIncoming`）のほうが細かい。控えた組だけは、古い中身へ戻さないようにここで決める
  if (noted === undefined && known.some((name) => !theirs.has(name))) return undefined;
  const was = noted ?? [...old][0]!;
  const texts = new Set(left.map((name) => theirs.get(name)!));
  const fresh = new Set(left.filter((name) => head.has(name) && theirs.get(name) !== head.get(name)).map((name) => theirs.get(name)!));
  fresh.delete(was);
  if (texts.size === 1 && (left.length > 1 || fresh.size === 1)) return { was, now: [...texts][0]! };
  // 控えた組の、まだそろえていない古いほうが別に直った：新しいほうの続きではないので、どちらかの直しが訊かずに消える
  if (left.some((name) => head.has(name) && head.get(name) !== was && theirs.get(name) !== head.get(name) && theirs.get(name) !== was)) return undefined;
  // 新しく増えた名前だけが違う中身なら、よく似た名前の別の話かもしれない
  if (left.some((name) => !head.has(name) && theirs.get(name) !== was && !old.has(theirs.get(name)!))) return undefined;
  return fresh.size > 1 ? undefined : { was, now: [...fresh][0] ?? was };
}

async function readAll(fs: GitFs, dir: string): Promise<Record<string, SameStory[]>> {
  try {
    const value = JSON.parse((await fs.promises.readFile(`${dir}/.git/${FILE}`, "utf8")) as string) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, SameStory[]>) : {};
  } catch {
    return {};
  }
}

/** この版で、1つの話と分かっている組 */
export async function readSameStories(fs: GitFs, dir: string, head: string): Promise<SameStory[]> {
  const found = (await readAll(fs, dir))[head];
  return Array.isArray(found) ? found.filter((one) => Array.isArray(one?.names) && one.names.every((name) => typeof name === "string") && typeof one.text === "string") : [];
}

/** 次の版の分を控える。**版を進める前に呼ぶ**（進める前に止まっても困らないよう、いまの版の分も残す） */
export async function noteSameStories(fs: GitFs, dir: string, head: string, next: string, stories: readonly SameStory[]): Promise<void> {
  const known = await readSameStories(fs, dir, head);
  if (known.length === 0 && stories.length === 0) return;
  await fs.promises.writeFile(`${dir}/.git/${FILE}`, JSON.stringify({ [head]: known, [next]: stories }));
}
