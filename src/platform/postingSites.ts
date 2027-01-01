import {
  POSTING_FILE,
  isPosted,
  parsePostingLedger,
  publishedByReaderStats,
  restsOnLine,
  postingDoubt,
  postingPageUrl,
  revisionPageUrl,
  checkedSiteEpisodeIdFor,
  siteProfile,
  siteWorkNumberFor,
  type PostingLedger,
  type PostingSiteId,
} from "../shared";
import { joinStorePath, type FileStore } from "./fileStore";
import { readTextFile } from "./textFile";
import { toStorePath } from "./paths";
import { nfcLedger, nfcTarget, pickCollected, relativeOf, targetOf } from "./postingMark";
import { isLineChecked } from "./postingLine";
import { readWorkLayout, scanWorkFolder } from "./workScan";

/**
 * **投稿の台帳（`設定/投稿状態.json`）から、書き出しに要る2つだけを読む**（本体の設計書 6.68.2・6.68.6）。
 *
 * - 登録した投稿先：［…］→ 書き出しの貼り付け先の並びで先に出す（本体の `registeredPostingSites` と同じ）
 * - そのサイトの投稿ページ：写したあとに［◯◯の投稿ページを開く］を出す（本体の `postingPageUrlFor` と同じ。
 *   決め方は本体の `postingPageUrl`。台帳の URL を開く直前にそのサイトのドメインか確かめ、無ければ形の確かな
 *   サイト〔カクヨム・アルファポリス〕だけ作品ID から組み立てる。推測の URL は開かない）
 *
 * **読むだけで、台帳には書かない。** 「投稿しました」の記録は、同期で両側が書いたときの扱いなどを決めてから。
 * 台帳が無い・読めない・壊れているときも止めない（本体と同じ。無いのは並びの手がかりと釦1つで、写しはできる）
 */
export interface PostingSitesRead {
  registered: PostingSiteId[];
  /** 開ける投稿ページ。サイトの無い書き出し先（別記法・HTML）や、開ける URL が無ければ undefined */
  pageUrl: (site: PostingSiteId | undefined) => string | undefined;
}

const NONE: PostingSitesRead = { registered: [], pageUrl: () => undefined };

export async function readPostingSites(store: FileStore, workRoot: string): Promise<PostingSitesRead> {
  let ledger: PostingLedger;
  try {
    const settings = (await readWorkLayout(store, workRoot)).settings;
    const content = await readTextFile(store, joinStorePath(settings, POSTING_FILE));
    ledger = parsePostingLedger(JSON.parse(content.text));
  } catch {
    return NONE;
  }
  return {
    registered: ledger.sites.map((entry) => entry.site),
    pageUrl: (site) =>
      site ? postingPageUrl(site, ledger.sites.find((entry) => entry.site === site)?.newEpisodeUrl, siteProfile(ledger, site)) : undefined,
  };
}

/** もう出した話の画面（話の編集画面 → 作品の管理画面 → 作品の一覧） */
export type RevisionPage = NonNullable<ReturnType<typeof revisionPageUrl>>;

/** 写したあとに開く画面 */
export type PostingPageRead =
  /** まだ出していないと言える話：新しい話の投稿ページ */
  | { kind: "new"; url: string }
  /**
   * 記録からは言えない：開く前に訊く。`revision` は「もう出している」と答えたときの画面。`why` は疑う訳：`oldLine` はまとめて付けた印を
   * まだ確かめていない（「まだ」と答えたら `rememberLineChecked`）、`readerStats` は読者の反応がこの話まで届いている（`postingLine.ts`）
   */
  | { kind: "ask"; url: string; revision?: RevisionPage; why?: "oldLine" | "readerStats" }
  /** もう出した話（画面を組み立てられないサイトでは `page` が無い） */
  | { kind: "posted"; page?: RevisionPage };

/**
 * **公開済みの話に、新しい話の投稿ページを出さない**（統合 1.34.1 の `postingCopyRegistered.ts` と同じ決まり。引継ぎ書 379章）。直した文を
 * そこへ貼ると、同じ話が2本公開される。記録が無いことは「出していない」の証拠にならないので、言えるとき（`postingDoubt` が "none"）だけ
 * 訊かずに新しい話のページを出す。話が読めない・並びが読めない・合本のどの話か分からないときは、訊く側へ倒す
 */
export async function readPostingPage(
  store: FileStore,
  workRoot: string,
  episodePath: string,
  site: PostingSiteId,
  /** 画面の本文と、カーソルの行（1始まり） */
  text: string,
  caretLine?: number,
  /** 取ってきたのに、まだ取り込んでいない版が在るか（競合を選ぶ前など。引継ぎ書 380章） */
  incoming?: () => Promise<boolean>,
  /** まとめて付けた印を確かめた覚え（端末ごと） */
  storage: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.localStorage
): Promise<PostingPageRead | undefined> {
  let ledger: PostingLedger;
  try {
    const ledgerPath = joinStorePath((await readWorkLayout(store, workRoot)).settings, POSTING_FILE);
    ledger = nfcLedger(parsePostingLedger(JSON.parse((await readTextFile(store, ledgerPath)).text)));
  } catch {
    return undefined;
  }
  const relative = relativeOf(workRoot, episodePath);
  const picked = await pickCollected(text, caretLine, async () => undefined).catch(() => "読み込めない");
  const target = relative === undefined || typeof picked === "string" ? undefined : nfcTarget(targetOf(relative, picked));
  const entry = ledger.sites.find((one) => one.site === site);
  const revision =
    revisionPageUrl({
      site,
      profile: siteProfile(ledger, site),
      postUrl: entry?.newEpisodeUrl ?? null,
      // 題と照らして確かめた番号だけ（別の話の編集画面を開くと、公開中のその話を書き換える。統合 1.36.0。引継ぎ書 406章）
      siteEpisodeId: (target && checkedSiteEpisodeIdFor(ledger, target, site)) ?? null,
      siteWorkNumber: siteWorkNumberFor(ledger, site) ?? null,
    }) ?? undefined;
  if (target && isPosted(ledger, target, site)) return { kind: "posted", ...(revision ? { page: revision } : {}) };
  const url = postingPageUrl(site, entry?.newEpisodeUrl, siteProfile(ledger, site));
  if (!url) return undefined;
  const ask: PostingPageRead = { kind: "ask", url, ...(revision ? { revision } : {}) };
  if (!target) return ask;
  // あちらに、まだ見ていない印や話の動きがあるかもしれない
  if (incoming && (await incoming().catch(() => true))) return ask;
  // 記録が1件も無いサイトは、話の並びを読まなくても決まる
  const quick = postingDoubt(ledger, target, site, []);
  if (quick !== "unsure") return quick === "none" ? { kind: "new", url } : ask;
  try {
    const work = await scanWorkFolder(store, workRoot);
    if (work.unreadable) return ask;
    const places = work.episodes.map((episode) => ({
      path: (relativeOf(workRoot, toStorePath(episode.filePath) ?? "") ?? "").normalize("NFC"),
      chapter: episode.chapterEnd ?? episode.chapterStart ?? null,
      collected: typeof episode.collectedCount === "number",
    }));
    if (publishedByReaderStats(ledger, target, site, places)) return { ...ask, why: "readerStats" };
    if (postingDoubt(ledger, target, site, places) !== "none") return ask;
    if (restsOnLine(ledger, target, site, places) && !isLineChecked(storage, workRoot, site)) return { ...ask, why: "oldLine" };
    return { kind: "new", url };
  } catch {
    return ask;
  }
}

/** もう出した話の画面を開くボタンの名前（統合の知らせのボタンと同じ） */
export function revisionPageLabel(siteLabel: string, page: RevisionPage): string {
  if (page.kind === "episode") return `${siteLabel}の編集画面を開く`;
  return page.kind === "work" ? `${siteLabel}の管理画面を開く` : `${siteLabel}の作品一覧を開く`;
}
