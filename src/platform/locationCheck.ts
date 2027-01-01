import {
  buildLocationResolver,
  containsConflictMarkers,
  findLocationInconsistencies,
  parseLocation,
  placeLocationInconsistencies,
  recordIssueOf,
  regionStatement,
  type LocationRecordIssue,
} from "../shared";
import type { FileStore } from "./fileStore";
import { toStorePath } from "./paths";
import { readTextFile } from "./textFile";
import type { ContradictionResult } from "./contradictionCheck";
import { readWorkLayout, scanWorkFolder } from "./workScan";
import { readKind, type WorkTerms } from "./workTerms";

/**
 * **位置関係の照合**（本体の `features/checkLocationConsistency.ts` と同じ流れ。設計書 6.93.4）：場所の資料に書いた位置関係どうしの
 * 食い違い（含む関係の輪・方角・距離）を照らす。判定と、本文のどの行に置くかは本体の部品（`core/locationConsistency.ts`）が決める。
 * AI を使わず、台帳も本文も書き換えない（読むだけ）
 */
export interface LocationCheck {
  /** 本文の行に置けた食い違い（AI の矛盾検知と同じ形で並べる） */
  findings: ContradictionResult["findings"];
  /** 本文に根拠の無い食い違い（作者が書いた関係どうし）。その場所の資料を開く */
  records: LocationRecordIssue[];
  /** 位置関係を持つ場所の数。0 なら照らす材料が無い（「食い違いは無い」と言わない） */
  withRelations: number;
  /** 読めなくて照らせなかった場所のファイル */
  unreadable: number;
  /** 読めない・競合が残っているので、根拠を探さなかった話 */
  skippedEpisodes: number;
}

export async function checkLocations(store: FileStore, root: string, undecidedConflicts: readonly string[] = []): Promise<LocationCheck> {
  const { settings } = await readWorkLayout(store, root);
  const errors: WorkTerms["errors"] = [];
  const locations = await readKind(store, settings, "locations", parseLocation, errors);
  const resolver = buildLocationResolver(locations);
  const withRelations = locations.filter((location) => (location.relations?.length ?? 0) > 0 || regionStatement(location, resolver) !== null).length;
  const found = findLocationInconsistencies(locations);
  const result: LocationCheck = { findings: [], records: [], withRelations, unreadable: errors.length, skippedEpisodes: 0 };
  // 本文を読むのは、食い違いが見つかったときだけ（全話を読むので）
  if (found.length === 0) return result;
  const episodes: { filePath: string; text: string; chapterStart: number | null; chapterEnd: number | null }[] = [];
  for (const episode of (await scanWorkFolder(store, root)).episodes) {
    const filePath = toStorePath(episode.filePath);
    if (!filePath) continue;
    try {
      const text = (await readTextFile(store, filePath)).text.replace(/\r\n?/g, "\n");
      if (containsConflictMarkers(text) || undecidedConflicts.includes(filePath)) result.skippedEpisodes++;
      else episodes.push({ filePath, text, chapterStart: episode.chapterStart, chapterEnd: episode.chapterEnd });
    } catch {
      result.skippedEpisodes++;
    }
  }
  const placed = placeLocationInconsistencies(found, episodes);
  result.findings = placed.issues.map((issue) => ({
    path: issue.filePath,
    line: issue.line,
    original: issue.excerpt,
    target: issue.excerpt,
    suggestion: "",
    reason: issue.category,
    explanation: issue.note,
    confidence: issue.confidence,
    compare: [
      { label: "ほかの記述", text: issue.settingSays },
      { label: "この話では", text: issue.textSays },
    ],
  }));
  result.records = placed.unplaced.map((inconsistency) => recordIssueOf(inconsistency, () => ""));
  return result;
}

/** 照らした結果の1行 */
export function locationCheckText(check: LocationCheck): string {
  const notes = [
    ...(check.unreadable > 0 ? [`読み込めない場所の資料 ${check.unreadable}件は照合していません`] : []),
    ...(check.skippedEpisodes > 0 ? [`読み込めない・競合の残る話 ${check.skippedEpisodes}話は、根拠を確認していません`] : []),
  ];
  const count = check.findings.length + check.records.length;
  const head = count > 0 ? `位置関係の食い違い ${count}件` : check.withRelations === 0 ? "位置関係を書いた場所の資料がありません" : "位置関係の食い違いはありませんでした";
  return [head, ...notes].join("。");
}
