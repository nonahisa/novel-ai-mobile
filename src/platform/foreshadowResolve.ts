import {
  FORESHADOW_RESOLVE_SCHEMA,
  FORESHADOW_RESOLVE_SYSTEM_PROMPT,
  FORESHADOW_RESOLVE_TEMPERATURE,
  buildForeshadowResolvePrompt,
  foreshadowBrief,
  foreshadowTargetsFor,
  lineHoldingQuote,
  locateChunkLine,
  parseForeshadowResolveResult,
  validateForeshadowResolutions,
  type Chunk,
  type Foreshadow,
} from "../shared";
import type { ComparedLine } from "./deviationCheck";
import { typoCheckChunks, type ModelCall, type TypoCheckFailure, type TypoCheckInput, type TypoFinding } from "./typoCheck";

/**
 * **伏線の回収確認**（本体の `features/checkForeshadows.ts` の後半。設計書6.35.3・P-26。「校正の残り」の5つめ。引継ぎ書 311章）。
 * 1話の本文を、まだ回収していない伏線と照らし、回収されたと読める所を挙げる。
 *
 * 頼みの文・掛ける伏線の絞り方・検算は本体の部品のまま。流れは vscode に頼るので、同じ順に並べ直す。
 *
 * - **台帳は何も自動で替わらない**。誤って「回収済み」にすると、作者は安心して回収を忘れる（本体の 6.35.3）
 * - 掛けるのは、その話より前（と同じ話）で張った「未回収」だけ。「意図して開けたまま」は外す。**掛ける伏線が無い区切りは送らない**
 * - 1つの伏線に回収は1つ。話の早いほうから見て、先に見つかったものを採る（`found` に入れて次の話へ渡す）
 * - 本体と違うところ：答えの控えを持たない・意味の近さで絞らない（端末に索引が無い）・入りきらない区切りを割り直さない
 */

/** 台帳へ書く中身 */
export interface ResolutionDraft {
  /** 伏線の番号（`foreshadow_005`） */
  id: string;
  label: string;
  /** 回収した話数。読み取れなければ null */
  chapter: number | null;
  quote: string;
}
export type ResolutionFinding = TypoFinding & { explanation?: string; compare: ComparedLine[]; resolution: ResolutionDraft };

export interface ResolutionResult {
  findings: ResolutionFinding[];
  failures: TypoCheckFailure[];
  calls: number;
  rejected: number;
}

/** まだ回収していない伏線（「意図して開けたまま」は作者が回収しないと決めたもの） */
export const openForeshadows = (records: readonly Foreshadow[]): Foreshadow[] => records.filter((record) => record.status === "open");

/** 送る区切りと、掛ける伏線。見積もり（回数）にも使う */
export function resolutionSendsOf(input: TypoCheckInput, open: readonly Foreshadow[]): { chunk: Chunk; targets: Foreshadow[] }[] {
  return typoCheckChunks(input)
    .map((chunk) => ({ chunk, targets: foreshadowTargetsFor(open, chunk) }))
    .filter((send) => send.targets.length > 0);
}

const chapterText = (chapter: number | null): string => (chapter === null ? "話数不明" : `第${chapter}話`);

/** @param found もう回収の候補が見つかった伏線の番号（前の話で見つかったもの。見つけた分を足していく） */
export async function checkEpisodeResolutions(input: TypoCheckInput, label: string, open: readonly Foreshadow[], found: Set<string>, call: ModelCall, signal?: AbortSignal): Promise<ResolutionResult> {
  const result: ResolutionResult = { findings: [], failures: [], calls: 0, rejected: 0 };
  const byId = new Map(open.map((record) => [record.id, record]));
  for (const [index, { chunk, targets }] of resolutionSendsOf(input, open).entries()) {
    if (signal?.aborted) break;
    const user = buildForeshadowResolvePrompt({ chapterLabel: label, chunkText: chunk.text, foreshadows: targets.map(foreshadowBrief) });
    let text: string;
    try {
      result.calls++;
      text = await call({ system: FORESHADOW_RESOLVE_SYSTEM_PROMPT, user, schema: FORESHADOW_RESOLVE_SCHEMA, temperature: FORESHADOW_RESOLVE_TEMPERATURE, signal });
    } catch (error) {
      if (signal?.aborted) break;
      result.failures.push({ chunk: index + 1, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const parsed = parseForeshadowResolveResult(text);
    if (!parsed) {
      result.failures.push({ chunk: index + 1, reason: "AI の回答を読み込めませんでした" });
      continue;
    }
    const checked = validateForeshadowResolutions(parsed, chunk, targets);
    result.rejected += checked.rejected.length;
    for (const item of checked.accepted) {
      const record = byId.get(item.id);
      if (!record || found.has(item.id)) continue;
      const first = chunk.startLine + 1;
      const head = item.quote.split("\n").find((line) => line.trim()) ?? item.quote;
      const at = locateChunkLine(chunk, lineHoldingQuote(chunk.text, head, first, first));
      if (!at) {
        result.rejected++;
        continue;
      }
      found.add(item.id);
      result.findings.push({
        path: input.path,
        line: at.line,
        original: item.quote,
        target: item.quote,
        suggestion: "",
        reason: record.label,
        ...(item.note ? { explanation: item.note } : {}),
        confidence: "medium",
        compare: [
          { label: `伏線の箇所（${chapterText(record.plantedChapter)}）`, text: record.plantedQuote || record.note || record.label },
          { label: `回収の箇所（${chapterText(item.chapter)}）`, text: item.quote },
        ],
        resolution: { id: record.id, label: record.label, chapter: item.chapter, quote: item.quote },
      });
    }
  }
  return result;
}
