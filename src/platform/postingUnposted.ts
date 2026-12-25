import { hasBodyHashFor, normalizeEpisodePath, parsePostingLedger, POSTING_FILE, postingTextHashes, postingUnitsOf, sitesNeedingRevision, unpostedSites, type PostingSiteId } from "../shared";
import { nfcLedger } from "./postingMark";
import { readWorkMemoMarkers } from "./memoMarkers";
import { joinStorePath, type FileStore } from "./fileStore";
import { toStorePath } from "./paths";
import { readTextFile } from "./textFile";
import { readWorkLayout, type ScannedWork } from "./workScan";

/**
 * **まだ投稿していない話**（2026-11-29 作者の答え「両方に出す」：作品一覧の札に数、話の一覧の行に印）。
 *
 * 見分け方は本体の作品一覧の「未投稿」（`views/workTree.ts` の `unpostedSitesFor`）と同じ：投稿の台帳（`設定/投稿状態.json`）に
 * 登録したサイトのうち、その話をまだ出していないサイト（`unpostedSites`）。登録したサイトが無い作品では出さない（投稿キットを
 * 使わない作者の一覧に「未投稿」が全話ぶん並ばないように）。
 *
 * - 競合の印のある話は数えない（本体も印の代わりに「未解決の競合」を出す）
 * - **読むだけ**。台帳が無い・読めない・壊れているときは何も出さない（一覧は止めない。理由は［投稿しました］で出る）
 *
 * 返すのは、登録したサイトの数と、未投稿のサイトが1つ以上ある話（置き場の場所 → まだのサイト。並びは話の並び）
 */
export interface UnpostedEpisodes {
  registered: number;
  episodes: Map<string, PostingSiteId[]>;
}

export async function readUnpostedEpisodes(store: FileStore, work: ScannedWork): Promise<UnpostedEpisodes> {
  const result: UnpostedEpisodes = { registered: 0, episodes: new Map() };
  let ledger;
  try {
    const settings = (await readWorkLayout(store, work.root)).settings;
    ledger = nfcLedger(parsePostingLedger(JSON.parse((await readTextFile(store, joinStorePath(settings, POSTING_FILE))).text)));
  } catch {
    return result;
  }
  if (ledger.sites.length === 0) return result;
  result.registered = ledger.sites.length;
  for (const episode of work.episodes) {
    if (episode.hasConflictMarkers) continue;
    const storePath = toStorePath(episode.filePath);
    if (!storePath?.startsWith(`${work.root}/`)) continue;
    const sites = unpostedSites(ledger, normalizeEpisodePath(storePath.slice(work.root.length + 1)).normalize("NFC"));
    if (sites.length > 0) result.episodes.set(storePath, sites);
  }
  return result;
}


/**
 * **投稿したあとで直した話**（2026-12-06 作者の答え「出し直しの記録：大」。本体の投稿キットの「出し直しが要る話」と同じ見分け：
 * `hasBodyHashFor` → `postingUnitsOf` → `sitesNeedingRevision`）。話の一覧の行に「直した：カクヨム」を出す。
 *
 * - 本文の印のある記録がある話だけを読む（印の無い話は直したか分からない。200話の作品で全部は読まない。本体と同じ）
 * - 合本は話ごとに見て、どれかの話が直っていればそのファイルに出す
 * - 読むだけ。台帳・話が読めないときは何も出さない。競合の印のある話は出さない
 *
 * 返すのは、置き場の場所 → 直したサイト（並びは話の並び）
 */
export async function readRevisedEpisodes(store: FileStore, work: ScannedWork): Promise<Map<string, PostingSiteId[]>> {
  const result = new Map<string, PostingSiteId[]>();
  let ledger;
  let markers;
  try {
    const settings = (await readWorkLayout(store, work.root)).settings;
    ledger = nfcLedger(parsePostingLedger(JSON.parse((await readTextFile(store, joinStorePath(settings, POSTING_FILE))).text)));
    markers = await readWorkMemoMarkers(store, work.root);
  } catch {
    return result;
  }
  if (ledger.sites.length === 0) return result;
  for (const episode of work.episodes) {
    if (episode.hasConflictMarkers) continue;
    const storePath = toStorePath(episode.filePath);
    if (!storePath?.startsWith(`${work.root}/`)) continue;
    const relative = normalizeEpisodePath(storePath.slice(work.root.length + 1)).normalize("NFC");
    if (!hasBodyHashFor(ledger, relative)) continue;
    let text: string;
    try {
      text = (await readTextFile(store, storePath)).text;
    } catch {
      continue;
    }
    const sites = new Set<PostingSiteId>();
    for (const unit of postingUnitsOf(text, episode.subtitle).units) {
      const target = unit.collected ? { episodePath: relative, chapter: unit.collected.chapter, order: unit.collected.order } : { episodePath: relative };
      for (const site of sitesNeedingRevision(ledger, target, postingTextHashes(unit.subtitle, unit.body, markers))) sites.add(site);
    }
    if (sites.size > 0) result.set(storePath, ledger.sites.map((entry) => entry.site).filter((site) => sites.has(site)));
  }
  return result;
}
