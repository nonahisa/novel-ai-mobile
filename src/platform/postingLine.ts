import type { PostingEpisodeTarget, PostingLedger, PostingRecord, PostingSiteId, ReaderStatsRecord } from "novel-ai-assistant/src/models/posting";
import { isPosted } from "../shared";

/**
 * **公開済みの話を、新しい話として案内しない：記録を疑う所**（統合 1.37.3 の `core/postingDoubt.ts` の写し。設計書 6.68.3 の7。引継ぎ書 402章）。
 *
 * 統合 1.34.0〜1.37.2 は、「どの話まで投稿済みか」で直しに来た話を選ぶと、公開済みの次の話まで「まだ出していない」と読む線を残した。
 * スマホではその線を作れないが、同期で届く。**統合の部品を 1.37.3 以上へ上げたら、このファイルの2つの関数は消して部品を使う**
 * （端末の覚え〔`isLineChecked`〕は残す）
 */
export interface PostingPlace {
  path: string;
  chapter: number | null;
  collected: boolean;
}

const LINE_CHECKED_KEY = "novelai.postingLineChecked";
type Store = Pick<Storage, "getItem" | "setItem"> | undefined;
const keyOf = (workRoot: string, site: PostingSiteId): string => JSON.stringify([workRoot, site]);

function checkedLines(storage: Store): string[] {
  try {
    const raw = JSON.parse(storage?.getItem(LINE_CHECKED_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((one): one is string => typeof one === "string") : [];
  } catch {
    return [];
  }
}

/** まとめて付けた線を、この端末で確かめたか（「まだ出していない」と答えた。端末ごと。無くしても、もう1回訊くだけ） */
export function isLineChecked(storage: Store, workRoot: string, site: PostingSiteId): boolean {
  return checkedLines(storage).includes(keyOf(workRoot, site));
}

export function rememberLineChecked(storage: Store, workRoot: string, site: PostingSiteId): void {
  try {
    storage?.setItem(LINE_CHECKED_KEY, JSON.stringify([...new Set([...checkedLines(storage), keyOf(workRoot, site)])]));
  } catch {
    /* 覚えられなければ、次にもう1回訊く */
  }
}

/** 作品を端末から外したら忘れる（同じ名前で取り寄せ直した作品で、訊かずに進まない） */
export function forgetLineChecked(storage: Store, workRoot: string): void {
  try {
    const left = checkedLines(storage).filter((key) => (JSON.parse(key) as unknown[])[0] !== workRoot);
    storage?.setItem(LINE_CHECKED_KEY, JSON.stringify(left));
  } catch {
    /* 消せなくても外す作業は止めない */
  }
}

/**
 * 「まだ出していない」と言える根拠が、まとめて付けた線に近いか。1.37.2 までは、公開済みの最後の話でなく直しに来た話を
 * 選んでも同じ形の線になったので、呼ぶ側が1回だけ確かめる。
 *
 * 線のあとに［投稿しました］が1〜2話あるだけでは信じない（間違った線の次の話を、訊かれずに二重に出した人がこの形になる）
 */
export function restsOnLine(
  ledger: PostingLedger,
  target: PostingEpisodeTarget,
  site: PostingSiteId,
  places: readonly PostingPlace[]
): boolean {
  if (isPosted(ledger, target, site)) return false;
  const posts = ledger.posts.filter((post) => post.site === site);
  const lines = posts.filter((post) => post.importedBaseline === true);
  if (lines.length === posts.length) return posts.length > 0;
  const at = places.findIndex((place) => place.path === target.episodePath);
  if (at < 0) return false;
  const numbered = places[at].chapter !== null;
  const recent = places.slice(0, at).filter((place) => (place.chapter !== null) === numbered).slice(-3);
  return lines.some((post) => recent.some((place) => place.path === post.episodePath));
}

/**
 * 読者の反応の話数からみて、この話はもう公開されていそうか。反応は公開した話にしか付かないので、記録の抜けに気づける。
 *
 * **サイトの話数は、手元の話数と同じとは限らない**（題に話数が無い作品では、プロローグも1話と数える）。
 * そこで、題の話数どうしでなく、手元の並びで何番目かと、サイトに何話あるかを比べる。
 *
 * 取った日が古い反応は少なく出るだけなので、訊かない側（今までどおり）になる。
 */
export function publishedByReaderStats(
  ledger: PostingLedger,
  target: PostingEpisodeTarget,
  site: PostingSiteId,
  places: readonly PostingPlace[]
): boolean {
  const at = places.findIndex((place) => place.path === target.episodePath);
  // 1ファイルに何話も入っていると、何番目かを数えられない
  if (at < 0 || places.some((place) => place.collected)) return false;
  const numbered = places[at].chapter !== null;
  const same = places.filter((place) => (place.chapter !== null) === numbered);
  const index = same.indexOf(places[at]);
  const stats = ledger.readerStats.filter((entry) => entry.site === site && showsPublished(entry));

  const extra = extraOnSite(same, index, stats);
  if (extra <= 0) return false;
  // 前の話も同じずれで訊かれ、作者が「まだ」と答えて出していれば、そのずれは話数の数え方の違い。毎話訊かない
  const recent = same.slice(0, index).slice(extra > MAX_USUAL_EXTRA ? -3 : -1);
  const posted = recent.map((place) =>
    ledger.posts.find((post) => post.site === site && post.episodePath === place.path && !hasPart(post) && !post.importedBaseline)
  );
  const real = posted.at(-1);
  if (!real || posted.includes(undefined)) return true;
  const postedAt = Date.parse(real.postedAt);
  return extra > extraOnSite(same, index - 1, stats.filter((entry) => Date.parse(entry.readAt) <= postedAt));
}

/**
 * 1回の答えで数え方の違いとみなす上限（プロローグ・登場人物紹介・お知らせ）。これより多いずれは記録の抜けかもしれない
 * ので、続けて3話を［投稿しました］で記録するまで訊く
 */
const MAX_USUAL_EXTRA = 3;

/** 公開した話だと言える反応か。バックアップには下書きの話も入るので、0の数は証拠にしない */
function showsPublished(entry: ReaderStatsRecord): boolean {
  if (entry.scope !== "episode" || entry.episode === undefined) return false;
  return entry.source !== "backup" || Object.values(entry.metrics).some((value) => (value ?? 0) > 0);
}

/** この話を次に出すとして、サイトにもう何話多くあるか（0以下なら食い違わない） */
function extraOnSite(places: readonly PostingPlace[], index: number, stats: readonly ReaderStatsRecord[]): number {
  const numbers = new Set(stats.flatMap((entry) => entry.episode ?? []));
  const last = numbers.size === 0 ? 0 : Math.max(...numbers);
  // アクセス数の途中のページだけを取った回は、件数が少なく出る。この話の話数まで届いていれば、最後の話数で数える
  const chapter = places[index].chapter;
  const count = chapter !== null && chapter <= last ? last : numbers.size;
  return count - index;
}

/** 1つのファイルの中の1話を指す記録か */
function hasPart(post: PostingRecord): boolean {
  return typeof post.chapter === "number" || typeof post.order === "number";
}
