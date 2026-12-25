/**
 * **話が、あちらの版でどの名前になったかを、中身で追う**（引継ぎ書 380章）。差し込み・入れ替え・改名は本文を変えないので、分かれる前の版の
 * 中身が、あちらのどのファイルに在るかを見れば分かる。直しも一緒に入っていれば、行の重なりで見る（半分より多く残っている、いちばん近い1つ）
 */
export interface StoryTrees {
  /** 作品の中の道（NFC）→ 中身の名前（git の blob）。原稿に限らず、作品のフォルダーの全部 */
  base: ReadonlyMap<string, string>;
  theirs: ReadonlyMap<string, string>;
  /** 中身を読む（読めなければ undefined） */
  read: (oid: string) => Promise<string | undefined>;
}

const linesOf = (text: string): string[] => text.split(/\r\n?|\n/).map((line) => line.trim()).filter((line) => line !== "");

/** `before` の行のうち、`after` に残っている割合（字数で数える） */
function kept(before: readonly string[], after: ReadonlySet<string>): number {
  let [all, left] = [0, 0];
  for (const line of before) {
    all += line.length;
    if (after.has(line)) left += line.length;
  }
  return all === 0 ? 0 : left / all;
}

/** `paths`（こちらが印を付けた話）の行き先。undefined なら分からない。null なら、行き先は分からないが、その名前にはもう居ない（消した・大きく書き直して動かした）。
 * 1ファイルの中の1話は、ファイルが変わっていれば追えない */
export async function followStories(paths: readonly string[], { base, theirs, read }: StoryTrees): Promise<(path: string, part: boolean) => string | undefined | null> {
  const to = new Map<string, string | null>();
  const known = new Set(base.values());
  const still = new Set<string>();
  /** あちらで中身が変わった・増えたファイル */
  const changed = [...theirs].filter(([path, oid]) => base.get(path) !== oid);
  const texts = new Map<string, Promise<string | undefined>>();
  const textOf = (oid: string) => texts.get(oid) ?? texts.set(oid, read(oid).catch(() => undefined)).get(oid)!;
  for (const path of paths) {
    const oid = base.get(path);
    const now = theirs.get(path);
    // 変わっていない・この端末で書いた話で、あちらには無い
    if (now === oid) {
      still.add(path);
      to.set(path, path);
      continue;
    }
    // この端末で書いた話と同じ名前の話が、あちらにもできた
    if (oid === undefined) continue;
    const exact = changed.filter(([, other]) => other === oid).map(([name]) => name);
    if (exact.length > 0) {
      if (exact.length === 1) to.set(path, exact[0]!);
      continue;
    }
    const before = linesOf((await textOf(oid)) ?? "");
    const near: { name: string; rate: number }[] = [];
    for (const [name, other] of changed) {
      if (name.slice(name.lastIndexOf(".")) !== path.slice(path.lastIndexOf("."))) continue;
      const rate = kept(before, new Set(linesOf((await textOf(other)) ?? "")));
      if (rate > 0.5) near.push({ name, rate });
    }
    near.sort((a, b) => b.rate - a.rate);
    if (near[0] && (near[1] === undefined || near[0].rate - near[1].rate >= 0.3)) to.set(path, near[0].name);
    // 近い話が見当たらず、その名前のファイルが無い・前からの別の話が来ている
    else if (near.length === 0 && (now === undefined || known.has(now))) to.set(path, null);
  }
  return (path, part) => (part && !still.has(path) ? undefined : to.get(path));
}
