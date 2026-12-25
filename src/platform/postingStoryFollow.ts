/**
 * **話が、あちらの版でどの名前になったかを、中身で追う**（引継ぎ書 380章）。差し込み・入れ替え・改名は本文を変えないので、分かれる前の版の
 * 中身が、あちらのどのファイルに在るかを見れば分かる。直しも一緒に入っていれば、行の重なりで見る。
 *
 * **取り違えるより、分からないと答える**（分からなければ、次に書き出すとき1度訊くだけで済む）。次の話は追わない：
 * - 同じ中身の話が2つ以上ある（空の下書き・ひな形だけの話）。1つ足した・消しただけで、隣の話を自分だと取り違える
 * - その話だけの行がほとんど無い。ほかの話にも在る行（ひな形・決まり文句）は、手がかりに数えない
 */
export interface StoryTrees {
  /** 作品の中の道（NFC）→ 中身の名前（git の blob）。原稿に限らず、作品のフォルダーの全部 */
  base: ReadonlyMap<string, string>;
  theirs: ReadonlyMap<string, string>;
  /** 中身を読む（読めなければ undefined） */
  read: (oid: string) => Promise<string | undefined>;
  /** この端末の、いまの中身。分かれたあとに書いた話（下書きから書き上げた）は、分かれる前の中身では追えない */
  ours?: (path: string) => Promise<string | undefined>;
}

/** その話だけの行が、これより短ければ追わない（字数） */
const ENOUGH = 40;
/** 行の重なりが、これより多く残っていれば同じ話とみる。次に近い物とは、これだけ離れていること */
const CLOSE = 0.5;
const APART = 0.3;
/** ひな形の行かを見るために読む、ほかの話の数 */
const NEIGHBORS = 12;

const linesOf = (text: string): string[] => text.split(/\r\n?|\n/).map((line) => line.trim()).filter((line) => line !== "");
const sizeOf = (lines: readonly string[]): number => lines.reduce((total, line) => total + line.length, 0);
/** `before` の行のうち、`after` に残っている割合（字数で数える） */
const kept = (before: readonly string[], after: ReadonlySet<string>): number => (before.length === 0 ? 0 : sizeOf(before.filter((line) => after.has(line))) / sizeOf(before));
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);
const extensionOf = (path: string): string => path.slice(path.lastIndexOf("."));

/**
 * `paths`（こちらが印を付けた話）の行き先。undefined なら分からない。null なら、行き先は分からないが、その名前にはもう居ない（消した・大きく書き直して動かした）。
 * 1ファイルの中の1話は、ファイルが変わっていれば追えない
 */
export async function followStories(paths: readonly string[], { base, theirs, read, ours }: StoryTrees): Promise<(path: string, part: boolean) => string | undefined | null> {
  const to = new Map<string, string | null>();
  const still = new Set<string>();
  const [inBase, inTheirs] = [base, theirs].map((tree) => {
    const places = new Map<string, string[]>();
    for (const [path, oid] of tree) places.set(oid, [...(places.get(oid) ?? []), path]);
    return places;
  }) as [Map<string, string[]>, Map<string, string[]>];
  const texts = new Map<string, Promise<string[]>>();
  const linesIn = (oid: string): Promise<string[]> => texts.get(oid) ?? texts.set(oid, read(oid).then((text) => linesOf(text ?? ""), () => [])).get(oid)!;
  const stories = (path: string) => (other: string) => folderOf(other) === folderOf(path) && extensionOf(other) === extensionOf(path);
  /** 並びの近い話にも在る行を除いた、その話だけの行 */
  const ownLines = async (path: string, oid: string): Promise<string[]> => {
    const order = [...base.keys()].filter(stories(path)).sort();
    const at = order.indexOf(path);
    const near = order.filter((other) => other !== path).sort((a, b) => Math.abs(order.indexOf(a) - at) - Math.abs(order.indexOf(b) - at)).slice(0, NEIGHBORS);
    const shared = new Set((await Promise.all(near.map((other) => linesIn(base.get(other)!)))).flat());
    return (await linesIn(oid)).filter((line) => !shared.has(line));
  };

  for (const path of paths) {
    const oid = base.get(path);
    const now = theirs.get(path);
    // この端末で書いた話で、あちらには無い
    if (oid === undefined) {
      if (now === undefined) {
        still.add(path);
        to.set(path, path);
      }
      continue;
    }
    const moved = [...theirs].some(([other, one]) => stories(path)(other) && base.get(other) !== one) || [...base.keys()].some((other) => stories(path)(other) && !theirs.has(other));
    if (!moved) {
      still.add(path);
      to.set(path, path);
      continue;
    }
    const twins = Math.max(inBase.get(oid)!.length, inTheirs.get(oid)?.length ?? 0) > 1;
    if (now === oid && !twins) {
      still.add(path);
      to.set(path, path);
      continue;
    }
    if (twins) continue;
    const own = await ownLines(path, oid);
    if (sizeOf(own) < ENOUGH) continue;
    // 分かれたあとに書き上げた話：分かれる前の中身は、もうこの話の手がかりにならない
    // （もうあちらの中身に置き換わっていれば、手元では直していなかった話）
    const written = await ours?.(path).catch(() => undefined);
    const replaced = now !== undefined && written !== undefined && linesOf(written).join("\n") === (await linesIn(now)).join("\n");
    if (written !== undefined && !replaced && kept(own, new Set(linesOf(written))) <= CLOSE) continue;
    const exact = inTheirs.get(oid);
    if (exact) {
      to.set(path, exact[0]!);
      continue;
    }
    // 中身も直っている：あちらで新しくできた中身のうち、いちばん近い物。ほかの話のほうが近いなら、その話の物
    const fresh = [...theirs].filter(([other, one]) => stories(path)(other) && !inBase.has(one));
    const rates = await Promise.all(fresh.map(async ([name, one]) => ({ name, rate: kept(own, new Set(await linesIn(one))) })));
    rates.sort((a, b) => b.rate - a.rate);
    const [best, next] = rates;
    if (best && best.rate > CLOSE) {
      if (!next || best.rate - next.rate >= APART) to.set(path, best.name);
      continue;
    }
    // 近い話が見当たらず、その名前のファイルが無い・前からの別の話が来ている
    if (now === undefined || inBase.has(now)) to.set(path, null);
  }
  return (path, part) => (part && !still.has(path) ? undefined : to.get(path));
}
