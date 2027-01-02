import type { createGitFs } from "./gitFs";
import { episodeNameOf } from "./paths";

/**
 * **GitHub では別の2つの名前が、端末では同じ1つのファイルになる**（受付 T0113。記録 432章）。
 *
 * - iPhone・iPad は、濁点の書き方（「が」1字と、「か」＋濁点の2字）を区別しない。パソコンによっては2字の形で送るので、GitHub に両方が並びうる
 * - Mac の上で動くシミュレーターは、そのうえ大文字と小文字も区別しない
 * - Android の作品の置き場は、どちらも区別する（ここでは何も変えない）
 *
 * 知らずに受信すると、片方が GitHub で消された回に、端末の1つだけのファイルを消した。送信では、片方の中身をもう片方にも送った。
 */
type GitFs = ReturnType<typeof createGitFs>;

/** 同じファイルになる名前が、同じ字になる形へ直す */
export type NameKey = (path: string) => string;

/** 名前を区別しない置き場なら、その比べ方。全部を区別する置き場なら undefined。調べられなければ投げる（区別すると決めて進めると、話を消しうる） */
export async function nameKeyOf(fs: GitFs, dir: string): Promise<NameKey | undefined> {
  // `.git` の中の `HEAD` は必ず在り、`head` は誰も作らない。`head` で見つかるなら、大文字と小文字を区別していない
  const ignoresCase = await fs.promises.stat(`${dir}/.git/head`).then(
    () => true,
    (error: unknown) => {
      if (["ENOENT", "ENOTDIR"].includes((error as { code?: string } | undefined)?.code ?? "")) return false;
      throw error;
    }
  );
  if (ignoresCase) return (path) => path.normalize("NFC").toLowerCase();
  return fs.decomposesNames ? (path) => path.normalize("NFC") : undefined;
}

/** 同じファイルになる名前どうしの組（1つだけの物は入れない） */
export function sameFileGroups(paths: Iterable<string>, key: NameKey): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const at = key(path);
    const group = groups.get(at);
    if (group) group.push(path);
    else groups.set(at, [path]);
  }
  for (const [at, group] of groups) if (group.length < 2) groups.delete(at);
  return groups;
}

/** 同じファイルになるのに、中身が違う組の名前。端末には片方しか置けない。`touches` を渡せば、その名前を含む組だけ */
export function clashingNames(files: ReadonlyMap<string, string>, key: NameKey, touches: (path: string) => boolean = () => true): string[] {
  return [...sameFileGroups(files.keys(), key).values()]
    .filter((group) => group.some(touches) && new Set(group.map((path) => files.get(path))).size > 1)
    .flat();
}

/** 知らせに出す組（はじめの1つ）に、名前がいくつ並んでいるか */
export function sameNamesCount(paths: readonly string[]): number {
  const key = (path: string) => path.normalize("NFC").toLowerCase();
  return paths.filter((path) => key(path) === key(paths[0]!)).length;
}

/**
 * 同じファイルになる名前の知らせの頭（追加の画面と共通）。濁点の書き方の違いは見た目では分からないので、名前は1つだけ出す。
 * 深い所のファイルはフォルダーも出す（書庫では、開いている作品とは別の作品の話のことがある）
 */
export function sameNamesText(paths: readonly string[]): string {
  const folders = paths[0]!.split("/").slice(0, -1);
  const where = folders.length > 1 ? `${folders.join("/")} の ` : "";
  return `GitHub に、この端末では区別できない名前のファイルが${sameNamesCount(paths)}つあり（${where}${episodeNameOf(paths[0]!)}）、内容が違うため`;
}
/** 直し方。このあとに、直したら押す所を続ける（直しても受信するまでは、送信が同じ所で止まる） */
export const RENAME_ONE = "パソコンか GitHub で、どちらか片方を別の名前に変更してから（どちらでもかまいません）、";
