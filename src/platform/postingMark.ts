import {
  collectedChapterLabel,
  collectedEpisodeIndexAt,
  isCollectedFile,
  parseCollectedFile,
  POSTING_FILE,
  POSTING_ADDED_SITES_VERSION,
  collectedEpisodeStarts,
  containsConflictMarkers,
  detectJsonFileFormat,
  extractEpisodeParts,
  formatJsonForFile,
  isPosted,
  normalizeEpisodePath,
  nothingPostedToSave,
  foldAddedSites,
  parsePostingLedger,
  unfoldAddedSites,
  postingEpisodeKey,
  postingNotationTextHash,
  postingTextHashes,
  postingTitleHash,
  postedSites,
  revisionPageUrl,
  checkedSiteEpisodeIdFor,
  siteProfile,
  siteWorkNumberFor,
  sitesNeedingRevision,
  withPost,
  withRevision,
  type PostingEpisodeTarget,
  type PostingLedger,
  type PostingSiteId,
  type WorkFormatKey,
  withBaselinePosts,
} from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { ledgerShapeProblem } from "./ledgerShapeGate";
import { readWorkMemoMarkers } from "./memoMarkers";
import { readTextFile, writeTextFilePreservingFormat, type TextFileContent } from "./textFile";
import { readFormat, readWorkLayout, scanWorkFolder } from "./workScan";
import { toStorePath } from "./paths";

/**
 * **「投稿しました」の印**（2026-11-28 作者の答え「付ける（ぶつかったら両方の印を残す）」。本体の設計書 6.68.2・
 * `features/postingKit.ts` の `withPost` と同じ記録）。［…］→［投稿しました］で、投稿の台帳（`設定/投稿状態.json`）の
 * `posts` に1件足す。
 *
 * **守り**（台帳はパソコンと同期するので、本体の `postingStore.ts` と同じ約束）：
 * - 台帳の JSON をそのまま読み、**`posts` だけ**を差し替えて書く。ほかの欄・この版が知らない欄・読み飛ばす行は1字も変えない
 *   （本体の型を通して書き直すと、新しい版の機械が書いた欄が消える）
 * - 壊れた台帳・この版の知らない新しい形の台帳は、直さずに止める
 * - 書く直前に読み直し、読んだときと違えば書かない（`writeTextFilePreservingFormat` のハッシュの照らし合わせ）
 * - 台帳が無い・投稿先が登録されていない作品では印を出さない（台帳は作らない。投稿先の登録はパソコンの投稿キットで）
 * - もうそのサイトへ出した話には付けない（同じ話を2本出す道を作らない。出し直しの記録はパソコンで）
 * - 合本（1ファイルに何話も）は、原稿のカーソルがある話にだけ付ける（2026-12-06）。本体の投稿キットと同じく台帳は話単位で
 *   引く（`{ episodePath, chapter, order }`。本体の設計書 6.68.2）。ファイルまるごとの印は全話を投稿済みにするので付けない。
 *   カーソルの行が分からない入口（画面の外）では付けない
 *
 * 本文の印（`bodyHash`）と題の印（`titleHash`）は本体と同じ部品で同じ材料から取る：題は走査の題（`workScan.ts` の
 * `subtitle`。本体の走査と同じ式）を `extractEpisodeParts` に渡したもの、本文は頭書きを外したもの、メモの印は作品の設定のもの。
 * 違う印を書くと、本体が直していない話に出し直しを促すので、材料がそろわないときは印を付けずに止める。
 */

export type PostingMarkRead =
  /** 台帳が無い・投稿先が無い。［投稿の印］を出さない（いまの一覧はいつも出す。作者に訊いている） */
  | { kind: "none" }
  /** 台帳か話の側の理由で付けられない（作者に見せる1行） */
  | { kind: "blocked"; message: string }
  | {
      kind: "ready";
      sites: Array<{ site: PostingSiteId; posted: boolean }>;
      /** 合本のとき、カーソルのある話の見出し（「第2話　霧笛」。話数が読めなければ「3番目　幕間」） */
      episodeLabel?: string;
    };

export type PostingMarkResult = { ok: true; message: string } | { ok: false; message: string };

interface LoadedLedger {
  path: string;
  raw: Record<string, unknown>;
  ledger: PostingLedger;
  content: TextFileContent;
  bytes: Uint8Array;
}

type LedgerRead = { kind: "none" } | { kind: "blocked"; message: string } | { kind: "loaded"; loaded: LoadedLedger };

async function loadLedger(store: FileStore, workRoot: string): Promise<LedgerRead> {
  let path: string;
  try {
    path = joinStorePath((await readWorkLayout(store, workRoot)).settings, POSTING_FILE);
  } catch {
    return { kind: "blocked", message: "作品の設定を読み込めないため、投稿の印は付けられません" };
  }
  let bytes: Uint8Array;
  let content: TextFileContent;
  try {
    bytes = await store.readFile(path);
    content = await readTextFile(store, path);
  } catch (error) {
    if (error instanceof FileNotFoundError) return { kind: "none" };
    return { kind: "blocked", message: "投稿の記録を読み込めないため、印は付けられません" };
  }
  const newer = ledgerShapeProblem("投稿状態", content.text, POSTING_ADDED_SITES_VERSION);
  if (newer) return { kind: "blocked", message: newer };
  let raw: unknown;
  let ledger: PostingLedger;
  try {
    raw = JSON.parse(content.text);
    ledger = nfcLedger(parsePostingLedger(raw));
  } catch {
    return { kind: "blocked", message: "投稿の記録が破損しているため、印は付けられません（パソコンで直してください）" };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { kind: "blocked", message: "投稿の記録の形式が違うため、印は付けられません" };
  if (ledger.sites.length === 0) return { kind: "none" };
  // 生の記録も、あとから足した投稿先の分を元の一覧へ畳んで渡す（書くときに `ledgerFileText` が分ける。引継ぎ書 406章）
  return { kind: "loaded", loaded: { path, raw: foldAddedSites(raw as Record<string, unknown>), ledger, content, bytes } };
}

/** ファイルへ書く形（あとから足した投稿先の分を分ける。書き方は元のファイルに合わせる） */
function ledgerFileText(next: Record<string, unknown>, before: Uint8Array): string {
  return formatJsonForFile(unfoldAddedSites(next), detectJsonFileFormat(before));
}

/** 作品フォルダーからの話の道（台帳の鍵。区切りは `/`） */
export function relativeOf(workRoot: string, episodePath: string): string | undefined {
  if (!episodePath.startsWith(`${workRoot}/`)) return undefined;
  return normalizeEpisodePath(episodePath.slice(workRoot.length + 1));
}

/**
 * 濁点の付いた名前の書き方（NFC・NFD）を、比べるときだけそろえる。Mac で書いた台帳と、iOS の置き場が返す名前とで違うと、記録のある話が
 * 「まだ」に見えた（引継ぎ書 380章）。台帳へ書く道は、ファイルの名前のまま
 */
export function nfcLedger(ledger: PostingLedger): PostingLedger {
  const named = <T extends { episodePath: string }>(list: readonly T[]): T[] => list.map((one) => ({ ...one, episodePath: one.episodePath.normalize("NFC") }));
  return { ...ledger, posts: named(ledger.posts), ...(ledger.revisions ? { revisions: named(ledger.revisions) } : {}) };
}
export const nfcTarget = (target: PostingEpisodeTarget): PostingEpisodeTarget => ({ ...target, episodePath: target.episodePath.normalize("NFC") });

/** 話の本文から、印を付けられるかを見る（付けられなければ理由） */
function episodeProblem(text: string): string | undefined {
  if (containsConflictMarkers(text)) return "競合の印が残っている話には、投稿の印を付けません";
  return undefined;
}

/** 合本の中の、印を付ける1話（台帳の鍵と、印の材料の題・本文） */
interface CollectedPick {
  chapter: number | null;
  order: number;
  title: string | null;
  body: string;
  label: string;
}

/**
 * 合本なら、カーソルの行（1始まり）のある話を選ぶ（本体の `collectedEpisodeIndexAt`。書き出しの「合本ならカーソルの話」と同じ見方）。
 * 合本でなければ null。合本なのに選べない（カーソルの行が分からない・話が読めない）なら理由の文
 */
export async function pickCollected(
  text: string,
  caretLine: number | undefined,
  /** 作品の数え方。合本と分かったときだけ読む（［…］を開くたびに作品を読まない） */
  format: () => Promise<WorkFormatKey | undefined>
): Promise<CollectedPick | null | string> {
  const starts = collectedEpisodeStarts(text);
  if (starts.length === 0) return null;
  const episodes = parseCollectedFile(text);
  // 1話ぶんに区切り行が付いているだけのファイルは合本ではない（本体の `pickCollectedEpisode` と同じ）
  if (!episodes || !isCollectedFile(episodes.length)) return null;
  if (caretLine === undefined) return "何話かをまとめたファイルは、原稿でその話にカーソルを置いてから印を付けます";
  const order = starts[collectedEpisodeIndexAt(starts, caretLine)]?.order;
  const episode = episodes.find((candidate) => candidate.order === order);
  if (!episode) return "まとめたファイルのどの話かを読み取れないため、投稿の印は付けられません";
  const head = collectedChapterLabel({ insideCollected: true, chapterStart: episode.chapter }, `${episode.order}番目`, await format());
  return { chapter: episode.chapter, order: episode.order, title: episode.title, body: episode.body, label: episode.title ? `${head}　${episode.title}` : head };
}

/** 台帳を引く鍵（合本なら話単位。本体の投稿キットと同じ形） */
export function targetOf(relative: string, picked: CollectedPick | null): PostingEpisodeTarget {
  return picked ? { episodePath: relative, chapter: picked.chapter, order: picked.order } : { episodePath: relative };
}

export async function readPostingMark(
  store: FileStore,
  workRoot: string,
  episodePath: string,
  /** 原稿のカーソルの行（1始まり）。合本のとき、どの話かを決める */
  caretLine?: number
): Promise<PostingMarkRead> {
  const relative = relativeOf(workRoot, episodePath);
  if (!relative) return { kind: "none" };
  const read = await loadLedger(store, workRoot);
  if (read.kind !== "loaded") return read;
  let text: string;
  try {
    text = (await readTextFile(store, episodePath)).text;
  } catch {
    return { kind: "blocked", message: "話を読み込めないため、投稿の印は付けられません" };
  }
  const problem = episodeProblem(text);
  if (problem) return { kind: "blocked", message: problem };
  const picked = await pickCollected(text, caretLine, () => formatOf(store, workRoot));
  if (typeof picked === "string") return { kind: "blocked", message: picked };
  const { ledger } = read.loaded;
  const target = nfcTarget(targetOf(relative, picked));
  return {
    kind: "ready",
    sites: ledger.sites.map((entry) => ({ site: entry.site, posted: isPosted(ledger, target, entry.site) })),
    ...(picked ? { episodeLabel: picked.label } : {}),
  };
}

/** 作品の数え方（話・本目など。合本の見出しに使う）。作品の設定だけを読む。読めなければ既定 */
export async function formatOf(store: FileStore, workRoot: string): Promise<WorkFormatKey | undefined> {
  try {
    return await readFormat(store, (await readWorkLayout(store, workRoot)).settings);
  } catch {
    return undefined;
  }
}

export async function markPosted(input: {
  store: FileStore;
  workRoot: string;
  /** 話（置き場の中の場所）。保存を済ませてから呼ぶ（印は置き場の本文から取る） */
  episodePath: string;
  site: PostingSiteId;
  now?: Date;
  /** 書く直前に、その道をアプリが書いた控えへ（`touchedPaths.ts`。送り漏らさないように） */
  beforeWrite?: (path: string) => Promise<void>;
  /** 原稿のカーソルの行（1始まり）。合本のとき、どの話に付けるかを決める */
  caretLine?: number;
  /** 「もう出している」という答えで付ける（いつ・どの本文で出したかは分からない。次の話が未公開だという根拠にしない） */
  already?: boolean;
}): Promise<PostingMarkResult> {
  const { store, workRoot, episodePath, site } = input;
  const relative = relativeOf(workRoot, episodePath);
  if (!relative) return { ok: false, message: "この話は作品の中にありません" };
  const read = await loadLedger(store, workRoot);
  if (read.kind === "none") return { ok: false, message: "この作品には投稿先が登録されていません（パソコンの投稿キットで登録します）" };
  if (read.kind === "blocked") return { ok: false, message: read.message };
  const loaded = read.loaded;
  if (!loaded.ledger.sites.some((entry) => entry.site === site)) return { ok: false, message: "登録していないサイトには、印を付けません" };

  // 印の材料（本体の postingKit と同じ：走査の題・頭書きを外した本文・作品のメモの印。合本はその話の題と本文）
  let text: string;
  let subtitle: string | null;
  let format: WorkFormatKey | undefined;
  let markers;
  try {
    text = (await readTextFile(store, episodePath)).text;
    const scanned = await scanWorkFolder(store, workRoot);
    const episode = scanned.episodes.find((candidate) => toStorePath(candidate.filePath) === episodePath);
    if (!episode) return { ok: false, message: "話が作品の一覧に見つからないため、印を付けませんでした" };
    subtitle = episode.subtitle;
    format = scanned.format;
    markers = await readWorkMemoMarkers(store, workRoot);
  } catch {
    return { ok: false, message: "話か作品の設定を読み込めないため、印を付けませんでした" };
  }
  const problem = episodeProblem(text);
  if (problem) return { ok: false, message: problem };
  const picked = await pickCollected(text, input.caretLine, async () => format);
  if (typeof picked === "string") return { ok: false, message: picked };
  const target = targetOf(relative, picked);
  if (isPosted(loaded.ledger, nfcTarget(target), site)) return { ok: false, message: "この話には、すでにこのサイトへの投稿の印があります" };
  const extracted = extractEpisodeParts(text, subtitle);
  const parts = picked ? { subtitle: picked.title ?? extracted.subtitle, body: picked.body } : extracted;
  if (!parts.body.trim()) return { ok: false, message: "本文が無い話には、印を付けません" };

  const at = (input.now ?? new Date()).toISOString();
  const recorded = input.already
    ? withBaselinePosts(loaded.ledger, [target], [site], at, true)
    : withPost(loaded.ledger, target, site, at, postingNotationTextHash(parts.subtitle, parts.body, markers), undefined, postingTitleHash(parts.subtitle));
  const record = recorded.posts[recorded.posts.length - 1]!;
  const key = postingEpisodeKey(record).normalize("NFC");
  // 生の posts から、同じ話・同じサイトの記録だけを除いて足す（withPost と同じ決まり。ほかの記録は生のまま）
  const rawPosts = Array.isArray(loaded.raw.posts) ? (loaded.raw.posts as unknown[]) : [];
  const kept = rawPosts.filter((entry) => !(isRecord(entry) && entry.site === site && postingEpisodeKey(entry as never).normalize("NFC") === key));
  const next: Record<string, unknown> = { ...loaded.raw, posts: [...kept, record] };
  // 「まだ1話も出していない」の答えは、記録が入ったサイトの分を落とす（本体の保存と同じ）
  const nothing = nothingPostedToSave(recorded);
  if (nothing) next.nothingPostedYet = { ...(loaded.raw.nothingPostedYet as object), sites: nothing.sites };
  else delete next.nothingPostedYet;
  const textOut = ledgerFileText(next, loaded.bytes);
  await input.beforeWrite?.(loaded.path).catch(() => undefined);
  const written = await writeTextFilePreservingFormat(store, loaded.path, textOut, loaded.content, loaded.content.hash);
  if (!written.ok) {
    return {
      ok: false,
      message:
        written.reason === "modified_externally"
          ? "投稿の記録が読み込んだあとで変わったため、印を付けませんでした。もう一度お試しください"
          : "投稿の記録を保存できませんでした",
    };
  }
  return { ok: true, message: picked ? `${picked.label}に投稿の印を付けました` : "投稿の印を付けました" };
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** 話の印の材料（本体の postingKit と同じ：走査の題・頭書きを外した本文・作品のメモの印。合本はその話の題と本文） */
type EpisodeMaterial =
  | { ok: true; relative: string; target: PostingEpisodeTarget; picked: CollectedPick | null; parts: { subtitle: string | null; body: string }; markers: Awaited<ReturnType<typeof readWorkMemoMarkers>> }
  | { ok: false; message: string };

async function episodeMaterial(store: FileStore, workRoot: string, episodePath: string, caretLine: number | undefined): Promise<EpisodeMaterial> {
  const relative = relativeOf(workRoot, episodePath);
  if (!relative) return { ok: false, message: "この話は作品の中にありません" };
  let text: string;
  let subtitle: string | null;
  let format: WorkFormatKey | undefined;
  let markers;
  try {
    text = (await readTextFile(store, episodePath)).text;
    const scanned = await scanWorkFolder(store, workRoot);
    const episode = scanned.episodes.find((candidate) => toStorePath(candidate.filePath) === episodePath);
    if (!episode) return { ok: false, message: "話が作品の一覧に見つからないため、印を付けませんでした" };
    subtitle = episode.subtitle;
    format = scanned.format;
    markers = await readWorkMemoMarkers(store, workRoot);
  } catch {
    return { ok: false, message: "話か作品の設定を読み込めないため、印を付けませんでした" };
  }
  const problem = episodeProblem(text);
  if (problem) return { ok: false, message: problem };
  const picked = await pickCollected(text, caretLine, async () => format);
  if (typeof picked === "string") return { ok: false, message: picked };
  const extracted = extractEpisodeParts(text, subtitle);
  const parts = picked ? { subtitle: picked.title ?? extracted.subtitle, body: picked.body } : extracted;
  return { ok: true, relative, target: targetOf(relative, picked), picked, parts, markers };
}

export type RevisionNeedsRead =
  | { kind: "none" }
  | { kind: "blocked"; message: string }
  /** `changed`：出したあとで本文か題を直したサイト（本体の `sitesNeedingRevision`）。合本はその話の見出しも */
  | {
      kind: "ready";
      changed: PostingSiteId[];
      episodeLabel?: string;
      /** 出し直しで開くページ（話の編集画面 → 作品の管理画面 → なろうの作品の一覧。本体の `revisionPageUrl`）。組めなければ無い */
      pages?: Partial<Record<PostingSiteId, string>>;
    };

/**
 * **投稿のあとに直したサイト**（2026-12-06 作者の答え「出し直しの記録：大」。本体の設計書 6.68.7）。出したときの本文の印と、
 * 今の本文の印を比べる。印の無い記録（古い版で出した話）は「分からない」として入れない（本体と同じ）。
 * 走査するので、［…］を開くたびには呼ばない（押してから）
 */
export async function readRevisionNeeds(store: FileStore, workRoot: string, episodePath: string, caretLine?: number): Promise<RevisionNeedsRead> {
  const read = await loadLedger(store, workRoot);
  if (read.kind !== "loaded") return read;
  const material = await episodeMaterial(store, workRoot, episodePath, caretLine);
  if (!material.ok) return { kind: "blocked", message: material.message };
  const ledger = read.loaded.ledger;
  const changed = sitesNeedingRevision(ledger, nfcTarget(material.target), postingTextHashes(material.parts.subtitle, material.parts.body, material.markers));
  const pages: Partial<Record<PostingSiteId, string>> = {};
  for (const site of changed) {
    const page = revisionPageUrl({
      site,
      profile: siteProfile(ledger, site),
      postUrl: ledger.sites.find((entry) => entry.site === site)?.newEpisodeUrl ?? null,
      siteEpisodeId: checkedSiteEpisodeIdFor(ledger, nfcTarget(material.target), site) ?? null,
      siteWorkNumber: siteWorkNumberFor(ledger, site) ?? null,
    });
    if (page) pages[site] = page.url;
  }
  return { kind: "ready", changed, ...(material.picked ? { episodeLabel: material.picked.label } : {}), ...(Object.keys(pages).length > 0 ? { pages } : {}) };
}

/**
 * **出し直しの印**（本体の `withRevision`）。`revisions` の末尾に1件足す（同じ話・同じサイトでも消さない。履歴。本体の作者の裁定
 * 2026-11-03）。`posts` には触らない（未投稿の数も投稿した日時も変わらない）。出していないサイトには付けない。
 * 台帳の守りは［投稿の印］と同じ（`revisions` だけを差し替え、ほかの欄は1字も変えない・書く直前に読み直す）
 */
export async function markRevised(input: {
  store: FileStore;
  workRoot: string;
  episodePath: string;
  site: PostingSiteId;
  now?: Date;
  beforeWrite?: (path: string) => Promise<void>;
  caretLine?: number;
}): Promise<PostingMarkResult> {
  const { store, workRoot, episodePath, site } = input;
  const read = await loadLedger(store, workRoot);
  if (read.kind === "none") return { ok: false, message: "この作品には投稿先が登録されていません（パソコンの投稿キットで登録します）" };
  if (read.kind === "blocked") return { ok: false, message: read.message };
  const loaded = read.loaded;
  const material = await episodeMaterial(store, workRoot, episodePath, input.caretLine);
  if (!material.ok) return { ok: false, message: material.message };
  if (!postedSites(loaded.ledger, nfcTarget(material.target)).includes(site)) return { ok: false, message: "このサイトへの投稿の印がないため、出し直しの印は付けません（先に［投稿の印］）" };
  if (!material.parts.body.trim()) return { ok: false, message: "本文が無い話には、印を付けません" };
  const recorded = withRevision(
    loaded.ledger,
    material.target,
    site,
    (input.now ?? new Date()).toISOString(),
    postingNotationTextHash(material.parts.subtitle, material.parts.body, material.markers),
    postingTitleHash(material.parts.subtitle)
  );
  const record = (recorded.revisions ?? [])[(recorded.revisions ?? []).length - 1]!;
  const rawRevisions = Array.isArray(loaded.raw.revisions) ? (loaded.raw.revisions as unknown[]) : [];
  const next = { ...loaded.raw, revisions: [...rawRevisions, record] };
  const textOut = ledgerFileText(next, loaded.bytes);
  await input.beforeWrite?.(loaded.path).catch(() => undefined);
  const written = await writeTextFilePreservingFormat(store, loaded.path, textOut, loaded.content, loaded.content.hash);
  if (!written.ok) {
    return {
      ok: false,
      message:
        written.reason === "modified_externally"
          ? "投稿の記録が読み込んだあとで変わったため、印を付けませんでした。もう一度お試しください"
          : "投稿の記録を保存できませんでした",
    };
  }
  return { ok: true, message: material.picked ? `${material.picked.label}に出し直しの印を付けました` : "出し直しの印を付けました" };
}
