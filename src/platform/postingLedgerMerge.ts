import { detectJsonFileFormat, decideSettingsConflict, foldAddedSites, formatJsonForFile, parsePostingLedger, postingEpisodeKey, POSTING_SCHEMA_VERSION, unfoldAddedSites } from "../shared";

/**
 * **投稿の記録がぶつかったとき、両方の印を残して合わせる**（2026-11-28 作者の答え「ぶつかったら両方の印を残す」。引継ぎ書 380章）。
 *
 * 部品（`core/ledgerListMerge.ts`）は、話数で呼ぶ話の印が両側で変わっていると、合わせずに作者へ回す。片方で話を差し込んでいると番号がずれ、
 * 印が別の話に付くため。ところが、選ばなかった側の印は落ち、公開済みの話が「まだ」に見えて、訊かずに新しい話の投稿ページが出る。
 *
 * そこで、**あちらの記録を土台にし**（取り込んだあとの話の並びは、あちらの物。あちらの印と話は合っている）、こちらだけが足した印を、
 * **話の中身が動いた先へ移して**（`follow`。`postingStoryFollow.ts`）足す。動いた先が分からない印だけは元の名前のまま残し、
 * そのサイトの印の全部に `answeredAlone`（「出したことは言えるが、次の話が未公開だという根拠にはしない」）を付ける：次の話では必ず訊く。
 * 払うのは、次に書き出すとき1度訊かれることだけ。
 *
 * 台帳がぶつからない回（こちらだけが印を足し、あちらは話だけを差し込んだ）も、あちらを「分かれる前の台帳」として同じ所を通す
 */
type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** 並びを問わず、同じ値か */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((one, at) => same(one, b[at]));
  if (!isJson(a) || !isJson(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key], b[key]));
}

/** あとから足した投稿先（ネオページ。`addedSites`）の分は、ほかの投稿先と同じ一覧へ畳んで返す（書くときに分ける。引継ぎ書 406章） */
function read(text: string): Json | undefined {
  try {
    const raw: unknown = JSON.parse(text.replace(/^\ufeff/, ""));
    if (!isJson(raw)) return undefined;
    const value = foldAddedSites(raw);
    if (value.schemaVersion !== POSTING_SCHEMA_VERSION) return undefined;
    parsePostingLedger(value);
    return value;
  } catch {
    return undefined;
  }
}

const EMPTY: Json = { schemaVersion: POSTING_SCHEMA_VERSION, sites: [], posts: [] };
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : []);
const has = (list: readonly Json[], one: Json): boolean => list.some((entry) => same(entry, one));
const keyOf = (post: Json): string => `${String(post.site)}\u0000${postingEpisodeKey(post as never).normalize("NFC")}`;
const pathOf = (post: Json): string => String(post.episodePath).normalize("NFC");
/** 1ファイルに何話も入っているうちの1話か（中身で追えない） */
const isPart = (post: Json): boolean => typeof post.chapter === "number" || typeof post.order === "number";
const alone = (post: Json): Json => ({ ...post, answeredAlone: true });
/**
 * 話の行き先が分からない、こちらの印。サイトの話の番号（と、それを確かめた印）・貼り込みの札・本文と題の印は外す：別の話に付いたまま残ると、［出し直し］で別の話の
 * 編集画面が開き、公開済みの話に別の文を貼らせる（統合の指摘）
 */
const unplaced = ({ siteEpisodeId: _id, siteEpisodeIdChecked: _checked, postRef: _ref, bodyHash: _body, titleHash: _title, ...post }: Json): Json => alone(post);

/** 話（作品の中の道）の、あちらでの道。`part` は1ファイルの中の1話か。分からなければ undefined、
 * その名前にはもう別の話が居ると分かるなら null（印をその名前に置かない） */
export type FollowStory = (episodePath: string, part: boolean) => string | undefined | null;

/** こちらだけが足した・変えた印と出し直しの印の話と、こちらで名前が無くなった印の話（作品の中の道） */
export function changedPostPaths(baseText: string | undefined, oursText: string): string[] {
  const base = baseText === undefined ? EMPTY : read(baseText);
  const ours = read(oursText);
  if (!base || !ours) return [];
  const now = new Set(listOf(ours.posts).map(keyOf));
  return [
    ...new Set([
      ...(["posts", "revisions"] as const).flatMap((field) => listOf(ours[field]).filter((one) => !has(listOf(base[field]), one)).map(pathOf)),
      ...listOf(base.posts).filter((one) => !now.has(keyOf(one))).map(pathOf),
    ]),
  ];
}

export function mergePostingLedgers(input: { path: string; base?: string; ours: string; theirs: string; follow: FollowStory }): string | undefined {
  const base = input.base === undefined ? EMPTY : read(input.base);
  const ours = read(input.ours);
  const theirs = read(input.theirs);
  if (!base || !ours || !theirs) return undefined;

  // 印のほかの欄（投稿先・作品情報・順位など）は、部品の決まりのまま
  const bare = ({ nothingPostedYet: _answer, revisions: _revisions, ...rest }: Json) => JSON.stringify({ ...rest, posts: [] });
  const decision = decideSettingsConflict({ path: input.path, ...(input.base === undefined ? {} : { base: bare(base) }), ours: bare(ours), theirs: bare(theirs) });
  if (decision.side === "conflict") return undefined;
  const rest = JSON.parse(decision.side === "merged" ? decision.text : bare(decision.side === "ours" ? ours : theirs)) as Json;

  const [was, mine] = [listOf(base.posts), listOf(ours.posts)];
  const posts = [...listOf(theirs.posts)];
  const at = (key: string) => posts.findIndex((post) => keyOf(post) === key);
  /** 行き先の分からない印が付いたサイト */
  const doubtful = new Set<unknown>();
  const sameEvent = (a: Json, b: Json) => a.site === b.site && a.postedAt === b.postedAt && a.importedBaseline === b.importedBaseline;

  const renamed = new Set<Json>();
  /** 行き先の分からない印（分かる印を全部置いてから、空いた名前にだけ置く） */
  const left: Json[] = [];
  for (const post of mine) {
    if (has(was, post)) continue;
    // 前の受信で行き先が分からず弱めた印（まだ送っていない）。あちらの強い印に勝たせない：もう1度受信しただけで、訊く守りが外れた
    const own = was.find((one) => keyOf(one) === keyOf(post) && sameEvent(one, post));
    if (post.answeredAlone === true && (own ? own.answeredAlone !== true : post.importedBaseline !== true)) {
      doubtful.add(post.site);
      if (own && same(alone(own), post)) continue;
    }
    // こちらで話の名前を替えた：前からの印が、新しい名前に付け替わっている
    // （まとめて付けた印は日時が同じなので、こちらから消えた名前が1つだけのときに限る）
    const gone = was.filter((one) => sameEvent(one, post) && !mine.some((other) => keyOf(other) === keyOf(one)));
    const came = mine.filter((one) => sameEvent(one, post) && !was.some((other) => keyOf(other) === keyOf(one)));
    const before = gone.length === 1 && came.length === 1 && came[0] === post ? gone[0] : undefined;
    if (before) {
      renamed.add(before);
      const index = posts.findIndex((one) => keyOf(one) === keyOf(before) && sameEvent(one, before));
      const other = posts[index];
      // あちらで、その話が動いていないと分かるときだけ（同じ日時の印は、差し込みで隣の話の物が同じ名前に来る）
      if (other && input.follow(pathOf(before), isPart(before)) === pathOf(before)) {
        const { episodePath: _path, chapter: _chapter, order: _order, ...kept } = other;
        const { episodePath, chapter, order } = post;
        posts[index] = { episodePath, ...kept, ...(chapter === undefined ? {} : { chapter }), ...(order === undefined ? {} : { order }) };
      } else {
        // あちらでも動いていた・消えていた：どちらの名前が残るか決められない
        doubtful.add(post.site);
        left.push(unplaced(post));
      }
      continue;
    }
    const to = input.follow(pathOf(post), isPart(post));
    // 動いていなければ、名前の書き方（NFC・NFD）もそのまま
    if (to === null) {
      doubtful.add(post.site);
      continue;
    }
    const placed = to === undefined || to === pathOf(post) ? post : { ...post, episodePath: to };
    const index = at(keyOf(placed));
    if (to === undefined) {
      doubtful.add(post.site);
      left.push(unplaced(post));
    } else if (index < 0) posts.push(placed);
    // 同じ話の印が両側に在る：実際に投稿した印を、「もう出している」の答えより優先する。同じ種類なら、あちら（番号が付いていることがある）
    else if (posts[index]!.importedBaseline === true && placed.importedBaseline !== true) {
      // 番号と、その番号を確かめた印（統合 1.36.0 の `siteEpisodeIdChecked`。番号と同じ値のときだけ効く）を引き継ぐ
      const { siteEpisodeId, siteEpisodeIdChecked } = posts[index]!;
      posts[index] = { ...(siteEpisodeId === undefined ? {} : { siteEpisodeId }), ...(siteEpisodeIdChecked === undefined ? {} : { siteEpisodeIdChecked }), ...placed };
    }
  }
  for (const post of left) if (at(keyOf(post)) < 0) posts.push(post);
  // こちらで消した印：あちらが触っていず、その話が動いていないと分かるときだけ消す（途中で止まった受信のあとは、名前が無いだけで消したと
  // は言えない。あちらの正しい印と番号が消えた）
  for (const before of was) {
    if (renamed.has(before) || mine.some((one) => keyOf(one) === keyOf(before))) continue;
    if (input.follow(pathOf(before), isPart(before)) !== pathOf(before)) continue;
    const index = posts.findIndex((one) => same(one, before));
    if (index >= 0) posts.splice(index, 1);
  }
  const settled = posts.map((post) => (doubtful.has(post.site) ? alone(post) : post));

  // 出し直しの印は足すだけの履歴。あちらを土台に、こちらが足した分を、話の行き先へ移して足す
  const [wasRevised, otherRevised] = [listOf(base.revisions), listOf(theirs.revisions)];
  const revisions = [
    ...otherRevised,
    ...listOf(ours.revisions)
      .filter((one) => !has(wasRevised, one))
      .flatMap((one) => {
        const to = input.follow(pathOf(one), isPart(one));
        return to === null ? [] : [to === undefined || to === pathOf(one) ? one : { ...one, episodePath: to }];
      })
      .filter((one) => !has(otherRevised, one)),
  ];

  // 「まだ1話も出していない」の答えは、印の在るサイトの分を落とす。残すのは、両側が今もそう言うサイトだけ
  const nothingOf = (side: Json) => (isJson(side.nothingPostedYet) && Array.isArray(side.nothingPostedYet.sites) ? side.nothingPostedYet : undefined);
  const [mineNothing, otherNothing] = [nothingOf(ours), nothingOf(theirs)];
  const sites = ((mineNothing?.sites ?? []) as unknown[]).filter((site) => ((otherNothing?.sites ?? []) as unknown[]).includes(site) && !settled.some((post) => post.site === site));

  const merged: Json = {
    ...rest,
    posts: settled,
    ...(revisions.length > 0 || Array.isArray(ours.revisions) || Array.isArray(theirs.revisions) ? { revisions } : {}),
    ...(sites.length > 0 ? { nothingPostedYet: { ...otherNothing, sites } } : {}),
  };
  const text = formatJsonForFile(unfoldAddedSites(merged), detectJsonFileFormat(new TextEncoder().encode(input.ours)));
  return read(text) ? text : undefined;
}

/** 2つの台帳が、並びのほかは同じ中身か（書き直さなくてよいか） */
export function sameLedger(a: string, b: string): boolean {
  const [one, other] = [read(a), read(b)];
  if (!one || !other) return false;
  const loose = (value: Json) => ({ ...value, posts: undefined, revisions: undefined });
  const lists = (["posts", "revisions"] as const).every((field) => {
    const [x, y] = [listOf(one[field]), listOf(other[field])];
    return x.length === y.length && x.every((entry) => has(y, entry));
  });
  return lists && same(loose(one), loose(other));
}
