import {
  FORESHADOW_DETECT_SCHEMA,
  FORESHADOW_DETECT_SYSTEM_PROMPT,
  FORESHADOW_DETECT_TEMPERATURE,
  buildForeshadowDetectPrompt,
  lineHoldingQuote,
  locateChunkLine,
  parseForeshadowDetectResult,
  validateForeshadowCandidates,
  type KnownForeshadow,
} from "../shared";
import type { TypoCheckFailure, TypoFinding, ModelCall } from "./typoCheck";
import { typoCheckChunks, type TypoCheckInput } from "./typoCheck";

/**
 * **伏線の検知**（本体の `features/checkForeshadows.ts` の前半。設計書6.35.2・P-25。「校正の残り」の4つめ。引継ぎ書 310章）。
 * 1話の本文から、後の展開を予告・示唆している記述を挙げる。
 *
 * 頼みの文・検算は本体の部品のまま。流れは vscode に頼るので、同じ順に並べ直す：
 * 区切る → 台帳の伏線の名前（近いもの 60件まで）を添えて頼む → 読む → 検算（本文に在る引用か・台帳と重ならないか）→ 元の行へ戻す。
 *
 * - **台帳へは何も自動で入らない**。作者が［登録］を押した1件だけを書く（`foreshadowStore.ts`）
 * - 本体と違うところ：答えの控え（ChunkCache）を持たない・入りきらない区切りを割り直さない（ほかの検知と同じ）
 * - **失敗は「0件」にしない**
 */

/** 登録するときに台帳へ書く中身 */
export interface ForeshadowDraft {
  label: string;
  note: string;
  quote: string;
  /** 張った話数。読み取れなければ null（推測で埋めない） */
  chapter: number | null;
}
export type ForeshadowFinding = TypoFinding & { explanation?: string; foreshadow: ForeshadowDraft };

export interface ForeshadowResult {
  findings: ForeshadowFinding[];
  failures: TypoCheckFailure[];
  calls: number;
  /** 本文に無い引用などで捨てた数 */
  rejected: number;
  /** もう台帳に在る（または同じ回で二度出た）ので出さなかった数 */
  duplicates: number;
}

/** 頼みに添える、登録済みの名前の数（多すぎると本文が押し出される。本体と同じ） */
const KNOWN_LABELS = 60;

export async function checkEpisodeForeshadows(input: TypoCheckInput, label: string, ledger: readonly KnownForeshadow[], call: ModelCall, signal?: AbortSignal): Promise<ForeshadowResult> {
  const result: ForeshadowResult = { findings: [], failures: [], calls: 0, rejected: 0, duplicates: 0 };
  // 見つけたものも覚え、次の区切りで同じものを出さない（頼みにも検算にも使う。本体と同じ）
  const known: KnownForeshadow[] = [...ledger];
  for (const [index, chunk] of typoCheckChunks(input).entries()) {
    if (signal?.aborted) break;
    const user = buildForeshadowDetectPrompt({
      chapterLabel: label,
      chunkText: chunk.text,
      knownLabels: known
        .map((item) => item.label.trim())
        .filter(Boolean)
        .slice(-KNOWN_LABELS),
    });
    let text: string;
    try {
      result.calls++;
      text = await call({ system: FORESHADOW_DETECT_SYSTEM_PROMPT, user, schema: FORESHADOW_DETECT_SCHEMA, temperature: FORESHADOW_DETECT_TEMPERATURE, signal });
    } catch (error) {
      if (signal?.aborted) break;
      result.failures.push({ chunk: index + 1, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const parsed = parseForeshadowDetectResult(text);
    if (!parsed) {
      result.failures.push({ chunk: index + 1, reason: "AI の回答を読み込めませんでした" });
      continue;
    }
    const checked = validateForeshadowCandidates(parsed, chunk, known);
    for (const item of checked.rejected) {
      if (item.reason === "duplicate") result.duplicates++;
      else result.rejected++;
    }
    for (const item of checked.accepted) {
      known.push({ label: item.label, plantedQuote: item.quote });
      // 行をまたぐ引用は1行に決められない。引用の頭の行で探し、それも無ければ区切りの頭を指す
      const first = chunk.startLine + 1;
      const head = item.quote.split("\n").find((line) => line.trim()) ?? item.quote;
      const at = locateChunkLine(chunk, lineHoldingQuote(chunk.text, head, first, first));
      if (!at) {
        result.rejected++;
        continue;
      }
      result.findings.push({
        path: input.path,
        line: at.line,
        original: item.quote,
        target: item.quote,
        suggestion: "",
        reason: item.label,
        ...(item.note ? { explanation: item.note } : {}),
        // 本体の候補に確信の度合いは無い
        confidence: "medium",
        foreshadow: { label: item.label, note: item.note, quote: item.quote, chapter: item.chapter },
      });
    }
  }
  return result;
}
