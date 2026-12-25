import { isPreviousVersionsPath } from "../shared";

/**
 * **話が、あちらの版でどの名前になったかを、中身で追う**（引継ぎ書 380章）。差し込み・入れ替え・改名は本文を変えないので、分かれる前の版と
 * **1字も違わない中身が、同じフォルダーの話のファイルに1つだけ**在れば、そこへ動いたと言える。
 *
 * **それ以外は全部「分からない」**（次に書き出すとき1度訊くだけで済む。取り違えると、公開済みの話が2本出る・別の話の編集画面が開く）。
 * 似ている度合いで行き先を探す形は、同じ前書きの話・直す前の写しへ移ったのでやめた。似ている度合いは「その場で直しただけか」にだけ使う。追わないのは：
 * - 同じ中身の話が2つ以上ある（空の下書き・ひな形だけの話）・その話だけの行がほとんど無い
 * - 分かれたあとにこの端末で書いた・名前を替えた・大きく書き上げた話で、あちらの話の並びも動いている
 * - 動いたうえに、直しも入った
 */
export interface StoryTrees {
  /** 作品の中の道（NFC）→ 中身の名前（git の blob）。原稿に限らず、作品のフォルダーの全部 */
  base: ReadonlyMap<string, string>;
  theirs: ReadonlyMap<string, string>;
  /** 中身を読む（読めなければ undefined） */
  read: (oid: string) => Promise<string | undefined>;
  /** この端末の、いまの中身 */
  ours?: (path: string) => Promise<string | undefined>;
}

/** その話だけの行が、これより短ければ追わない（字数） */
const ENOUGH = 40;
/** 話の並びが動いていないとき、その話だけの行がこれだけ残っていれば、その場で直しただけとみる（同じ前書きの別の話と取り違えない高さ） */
const CLOSE = 0.8;
/** 分かれたあとに手元で書き上げた話か：分かれる前の行が、これより残っていなければ書き上げたとみる */
const SAME = 0.5;
/** ひな形の行かを見るために読む、ほかの話の数 */
const NEIGHBORS = 12;

const linesOf = (text: string): string[] => text.split(/\r\n?|\n/).map((line) => line.trim()).filter((line) => line !== "");
const sizeOf = (lines: readonly string[]): number => lines.reduce((total, line) => total + line.length, 0);
/** `before` の行のうち、`after` に残っている割合（字数で数える） */
const kept = (before: readonly string[], after: readonly string[]): number => {
  const still = new Set(after);
  return before.length === 0 ? 0 : sizeOf(before.filter((line) => still.has(line))) / sizeOf(before);
};
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);
/** 話のファイルか（同期の写し・変換前の写しは、同じ中身でも話ではない） */
const isStory = (path: string): boolean => /\.(txt|md)$/i.test(path) && !path.includes(".conflict-") && !isPreviousVersionsPath(path);

/**
 * `paths`（こちらが印を付けた話）の行き先。undefined なら分からない。null なら、行き先は分からないが、その名前には前からの別の話が居る。
 * 1ファイルの中の1話は、ファイルが変わっていれば追えない
 */
export async function followStories(paths: readonly string[], { base, theirs, read, ours }: StoryTrees): Promise<(path: string, part: boolean) => string | undefined | null> {
  const to = new Map<string, string | null>();
  const still = new Set<string>();
  const texts = new Map<string, Promise<string[]>>();
  const linesIn = (oid: string): Promise<string[]> => texts.get(oid) ?? texts.set(oid, read(oid).then((text) => linesOf(text ?? ""), () => [])).get(oid)!;

  /** フォルダーごとの、話の並び */
  const folders = new Map<string, { before: [string, string][]; after: [string, string][]; same: boolean; settled: boolean; steady: boolean }>();
  const folderAt = (folder: string) => {
    const known = folders.get(folder);
    if (known) return known;
    const inFolder = (tree: ReadonlyMap<string, string>) => [...tree].filter(([path]) => folderOf(path) === folder && isStory(path));
    const [before, after] = [inFolder(base), inFolder(theirs)];
    const now = new Map(after);
    const places = new Map(after.map(([path, oid]) => [oid, path]));
    // 前からの名前が全部残り、前からの中身が別の名前へ動いていない（足されただけ・直されただけ）
    const steady = before.every(([path, oid]) => now.has(path) && (now.get(path) === oid || !places.has(oid)));
    const settled = steady && before.length === after.length;
    const made = { before, after, settled, steady, same: settled && before.every(([path, oid]) => now.get(path) === oid) };
    folders.set(folder, made);
    return made;
  };
  /** 並びの近い話にも在る行を除いた、その話だけの行 */
  const ownLines = async (path: string, oid: string, before: readonly [string, string][]): Promise<string[]> => {
    const order = [...before].sort(([a], [b]) => (a < b ? -1 : 1));
    const at = order.findIndex(([name]) => name === path);
    const near = order.map(([, other], index) => ({ other, far: Math.abs(index - at) })).filter(({ far }) => far > 0).sort((a, b) => a.far - b.far).slice(0, NEIGHBORS);
    const shared = new Set((await Promise.all(near.map(({ other }) => linesIn(other)))).flat());
    return (await linesIn(oid)).filter((line) => !shared.has(line));
  };

  for (const path of paths) {
    const { before, after, same, settled, steady } = folderAt(folderOf(path));
    if (same) {
      still.add(path);
      to.set(path, path);
      continue;
    }
    const oid = base.get(path);
    const now = theirs.get(path);
    if (oid === undefined) {
      // この端末で書いた・名前を替えた話。あちらの並びも動いていれば、元の話がどこへ行ったか分からない
      if (now === undefined && settled) to.set(path, path);
      continue;
    }
    const count = (list: readonly [string, string][]) => list.filter(([, one]) => one === oid).length;
    if (count(before) !== 1 || count(after) > 1) continue;
    if (now === oid) {
      still.add(path);
      to.set(path, path);
      continue;
    }
    const own = await ownLines(path, oid, before);
    if (sizeOf(own) < ENOUGH) continue;
    if (steady) {
      // その場で直しただけか（足された話にも似た物があれば、どちらが元の話か決めない）
      if (now === undefined || kept(own, await linesIn(now)) < CLOSE) continue;
      const added = await Promise.all(after.filter(([name]) => !base.has(name)).map(([, one]) => linesIn(one)));
      if (added.every((lines) => kept(own, lines) < SAME)) to.set(path, path);
      continue;
    }
    // 分かれたあとに書き上げた話：分かれる前の中身は、もうこの話の手がかりにならない（あちらの中身に置き換わっていれば、手元では直していなかった話）
    const written = await ours?.(path).catch(() => undefined);
    const replaced = now !== undefined && written !== undefined && linesOf(written).join("\n") === (await linesIn(now)).join("\n");
    if (written !== undefined && !replaced && kept(own, linesOf(written)) <= SAME) continue;
    const place = after.find(([, one]) => one === oid);
    if (place) to.set(path, place[0]);
    else if (now !== undefined && before.some(([, one]) => one === now)) to.set(path, null);
  }
  return (path, part) => (part && !still.has(path) ? undefined : to.get(path));
}
