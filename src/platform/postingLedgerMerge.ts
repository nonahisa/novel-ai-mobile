import { detectJsonFileFormat, decideSettingsConflict, formatJsonForFile, parsePostingLedger, postingEpisodeKey, POSTING_SCHEMA_VERSION } from "../shared";

/**
 * **投稿の記録がぶつかったとき、両方の印を残して合わせる**（2026-11-28 作者の答え「ぶつかったら両方の印を残す」。引継ぎ書 380章）。
 *
 * 部品（`core/ledgerListMerge.ts`）は、話数で呼ぶ話の印が両側で変わっていると、合わせずに作者へ回す。片方で話を差し込んでいると番号がずれ、
 * 印が別の話に付くため。ところが、選ばなかった側の印は落ち、その話が「まだ出していない」に見えて、訊かずに新しい話の投稿ページが出る。
 *
 * そこで、両方の印を残し、**どちらかの側で足した・変わった印には `answeredAlone` を付ける**：「その話を出したことは言えるが、次の話が未公開だという
 * 根拠にはしない」。番号がずれていても、次の話では「もう出していますか」と訊くので、公開済みの話を訊かずに新しい話として出さない。払うのは、
 * 次に書き出すとき1度訊かれることだけ。片方で消し、もう片方で変えた印は決められないので、いつもどおり訊く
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

function read(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text.replace(/^\ufeff/, ""));
    if (!isJson(value) || value.schemaVersion !== POSTING_SCHEMA_VERSION) return undefined;
    parsePostingLedger(value);
    return value;
  } catch {
    return undefined;
  }
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const write = (value: Json, like: string): string => formatJsonForFile(value, detectJsonFileFormat(new TextEncoder().encode(like)));
/**
 * 次の話の根拠にしない印にする。サイトの話の番号・貼り込みの札・本文と題の印は外す：番号がずれて別の話に付いたまま残ると、［出し直し］で
 * 別の話の編集画面が開き、公開済みの話に別の文を貼らせる（統合の指摘）。番号が無ければ作品の管理画面を開く。番号はヘルパーが次に送り返したときに入り直す
 */
const weak = ({ siteEpisodeId: _id, postRef: _ref, bodyHash: _body, titleHash: _title, ...post }: Json): Json => ({ ...post, answeredAlone: true });
const isWeak = (post: Json): boolean => same(weak(post), post);
const keyOf = (post: Json): string => `${String(post.site)}\u0000${postingEpisodeKey(post as never).normalize("NFC")}`;

/** 印を、話とサイトで引けるようにする。形の違う件・同じ話の件が2つ在れば undefined */
function postsOf(ledger: Json): Map<string, Json> | undefined {
  const posts = new Map<string, Json>();
  for (const post of listOf(ledger.posts)) {
    if (!isJson(post) || typeof post.site !== "string" || typeof post.episodePath !== "string") return undefined;
    const key = keyOf(post);
    if (posts.has(key)) return undefined;
    posts.set(key, post);
  }
  return posts;
}

export function mergePostingLedgers(input: { path: string; base?: string; ours: string; theirs: string }): string | undefined {
  const base = input.base === undefined ? { schemaVersion: POSTING_SCHEMA_VERSION, sites: [], posts: [] } : read(input.base);
  const ours = read(input.ours);
  const theirs = read(input.theirs);
  if (!base || !ours || !theirs) return undefined;
  const [b, o, t] = [postsOf(base), postsOf(ours), postsOf(theirs)];
  if (!b || !o || !t) return undefined;

  // 印のほかの欄（投稿先・作品情報・順位など）は、部品の決まりのまま
  const bare = ({ nothingPostedYet: _answer, revisions: _revisions, ...rest }: Json) => JSON.stringify({ ...rest, posts: [] });
  const decision = decideSettingsConflict({ path: input.path, ...(input.base === undefined ? {} : { base: bare(base) }), ours: bare(ours), theirs: bare(theirs) });
  if (decision.side === "conflict") return undefined;
  const rest = JSON.parse(decision.side === "merged" ? decision.text : bare(decision.side === "ours" ? ours : theirs)) as Json;

  const posts: Json[] = [];
  for (const key of new Set([...t.keys(), ...o.keys()])) {
    const [was, mine, other] = [b.get(key), o.get(key), t.get(key)];
    if (same(mine, other)) posts.push(mine!);
    else if (same(mine, was)) {
      if (other) posts.push(weak(other));
    } else if (same(other, was)) {
      if (mine) posts.push(weak(mine));
    } else {
      if (!mine || !other) return undefined;
      // 同じ話の印が両側に在る：実際に投稿した印を、「もう出している」の答えより優先する。どちらも同じ種類なら、あちら
      posts.push(weak(other.importedBaseline === true && mine.importedBaseline !== true ? mine : other));
    }
  }

  // 出し直しの印は足すだけの履歴。片方で消えた・付け替わった物は戻さない
  const [wasRevised, mineRevised, otherRevised] = [base, ours, theirs].map((side) => listOf(side.revisions)) as [unknown[], unknown[], unknown[]];
  const has = (list: readonly unknown[], one: unknown) => list.some((entry) => same(entry, one));
  const revisions = [
    ...otherRevised.filter((one) => has(mineRevised, one) || !has(wasRevised, one)),
    ...mineRevised.filter((one) => !has(otherRevised, one) && !has(wasRevised, one)),
  ];

  // 「まだ1話も出していない」の答えは、印の在るサイトの分を落とす。残すのは、両側が今もそう言うサイトだけ
  const [mineNothing, otherNothing] = [ours, theirs].map((side) => (isJson(side.nothingPostedYet) ? side.nothingPostedYet : undefined));
  const sites = listOf(mineNothing?.sites).filter((site) => listOf(otherNothing?.sites).includes(site) && !posts.some((post) => post.site === site));

  const merged: Json = {
    ...rest,
    posts,
    ...(revisions.length > 0 || Array.isArray(ours.revisions) || Array.isArray(theirs.revisions) ? { revisions } : {}),
    ...(sites.length > 0 ? { nothingPostedYet: { ...otherNothing, sites } } : {}),
  };
  const text = write(merged, input.ours);
  return read(text) ? text : undefined;
}

/**
 * **こちらだけが印を足し、あちらがその話のファイルを変えていたとき**：台帳はぶつからないが、あちらで前に話を差し込んでいれば、その印は別の話を指す。
 * 印を弱めた台帳を返す（弱める印が無ければ undefined）。`changed` は、あちらが変えた・消した話の道（作品の中）
 */
export function weakenShiftedPosts(baseText: string | undefined, oursText: string, changed: ReadonlySet<string>): string | undefined {
  const base = baseText === undefined ? { schemaVersion: POSTING_SCHEMA_VERSION, posts: [] } : read(baseText);
  const ours = read(oursText);
  if (!base || !ours) return undefined;
  const before = listOf(base.posts);
  let touched = false;
  const posts = listOf(ours.posts).map((post) => {
    if (!isJson(post) || isWeak(post) || typeof post.episodePath !== "string") return post;
    if (before.some((one) => same(one, post)) || !changed.has(post.episodePath.normalize("NFC"))) return post;
    touched = true;
    return weak(post);
  });
  return touched ? write({ ...ours, posts }, oursText) : undefined;
}
