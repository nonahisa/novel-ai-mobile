import {
  DEVIATION_CHECK_SCHEMA,
  DEVIATION_CHECK_SYSTEM_PROMPT,
  DEVIATION_CHECK_TEMPERATURE,
  DEVIATION_TYPES,
  LIGHT_DEVIATION_TYPES,
  PLOT_FILE,
  blankMemoLines,
  buildDeviationCheckPrompt,
  capabilityProfile,
  collectedChapterLabel,
  describePlotTrim,
  deviationBodyOf,
  deviationBudget,
  episodeBodySources,
  formatChapterLabel,
  inferTier,
  nearbyDeviationSynopses,
  parseDeviationResult,
  parsePlotMarkdown,
  sortDeviations,
  trimPlotForDeviation,
  validateDeviations,
  writtenPlotSections,
  type DeviationType,
  type EpisodeFile,
  type MemoMarkers,
} from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { loadSynopses } from "./synopsisStore";
import { readTextFile } from "./textFile";
import type { ModelCall, TypoCheckFailure, TypoFinding } from "./typoCheck";

/**
 * **プロット逸脱**（本体の `features/checkDeviations.ts`。設計書6.10.2・P-11。2026-12-11 作者の答え「全部作ってから」の1つめ。
 * 引継ぎ書 304章）。書いたプロットと1話の本文を照らし、プロットで説明できない展開と、話が進んでいない所を挙げる。
 *
 * 頼みの文・スキーマ・プロットの切り方・前後のあらすじ・検算は本体の部品のまま。流れは vscode に頼るので、同じ順に並べ直す：
 * 1話まるごと（12,000字まで。合本は中の話ごと）を、プロットと前後2話のあらすじと一緒に1回で見せる → 読む → 検算 → 元の行へ戻す。
 *
 * - **プロットが無ければ走らせない**（照らす相手が無いと、AI は本文だけを見て逸脱を作り出す。本体と同じ）
 * - **直す字は返らない**。逸脱は「プロットと違う」であって間違いではなく、プロットのほうが古いこともある。［採る］は出ない
 * - 本体と違うところ：答えの控え（ChunkCache）を持たない（ほかの検知と同じ。走らせるたびに訊く）・`findings.jsonl` に書かない
 *   （端末の提案に置く）・モデルの大きさは名前から読む（`gemma4:26b` の 26b。読めなければ小さい側に倒し、「間延び」を見ない）
 * - **失敗は「0件」にしない**
 */

/** 指摘の2つを並べる行（「プロットでは」「この話では」）。直す字の無い指摘で使う */
export interface ComparedLine {
  label: string;
  text: string;
}
export type ComparedFinding = TypoFinding & { explanation?: string; compare: ComparedLine[] };

/** 作品の中で1度だけ読むもの */
export interface DeviationGround {
  /** 送るプロット（長ければ頭から 30,000字まで） */
  plot: string;
  /** 切ったときの一言（黙って切らない） */
  trimmedNote?: string;
  synopses: readonly { chapter: number | null; synopsis: string }[];
}

/** プロットとあらすじを読む。**中身のあるプロットが無ければ undefined**（見出しだけ・ジャンルだけも「無い」。本体と同じ） */
export async function readDeviationGround(store: FileStore, settingsDir: string): Promise<DeviationGround | undefined> {
  let text: string;
  try {
    text = (await readTextFile(store, joinStorePath(settingsDir, PLOT_FILE))).text.replace(/\r\n?/g, "\n");
  } catch (error) {
    if (error instanceof FileNotFoundError) return undefined;
    throw error;
  }
  if (writtenPlotSections(parsePlotMarkdown(text).sections).length === 0) return undefined;
  const trimmed = trimPlotForDeviation(text);
  // あらすじが無くても・壊れていても逸脱は見られる。前後のつながりが弱くなるだけ（本体と同じ）
  const synopses = await loadSynopses(store, settingsDir).then(({ set }) => set.episodes.map(({ chapter, synopsis }) => ({ chapter, synopsis })), () => []);
  return { plot: trimmed.text, ...(trimmed.trimmed ? { trimmedNote: describePlotTrim(trimmed.usedChars, text.length) } : {}), synopses };
}

/** 見る観点。小さいモデルには「間延び」を見せない（本体と同じ。判定が難しく、的外れが増える）。画面では何も言わない */
export function deviationTypesFor(providerId: string, model: string): readonly DeviationType[] {
  const provider = providerId as Parameters<typeof inferTier>[1];
  return capabilityProfile({ providerId: provider, tier: inferTier(model, provider) }).narrowDeviationTypes ? LIGHT_DEVIATION_TYPES : DEVIATION_TYPES;
}

export interface DeviationInput {
  path: string;
  /** 話の本文（改行は LF） */
  text: string;
  memoMarkers: MemoMarkers;
  /** 話の一覧の1件（見出しと話数） */
  episode: EpisodeFile;
  format?: Parameters<typeof formatChapterLabel>[1];
}

interface DeviationSource {
  label: string;
  chapter: number | null;
  text: string;
  lineOffset: number;
}

/** 送る単位（ばらの話なら1つ、合本なら中の話の数）。見積もりの回数にも使う */
export function deviationSourcesOf(input: DeviationInput): DeviationSource[] {
  const fileLabel = formatChapterLabel(input.episode, input.format) || input.episode.fileName;
  // 付箋は先に伏せる（空行にするので、行番号はずれない）
  return episodeBodySources(input.path, blankMemoLines(input.text, input.memoMarkers), input.episode).flatMap((source) => {
    const text = deviationBodyOf(source.body, input.memoMarkers);
    return text.trim() ? [{ label: collectedChapterLabel(source, fileLabel, input.format), chapter: source.chapterStart, text, lineOffset: source.lineOffset }] : [];
  });
}

export interface DeviationResult {
  findings: ComparedFinding[];
  failures: TypoCheckFailure[];
  calls: number;
  rejected: number;
}

const withLineNumbers = (text: string): string =>
  text
    .split("\n")
    .map((line, index) => `${index + 1}: ${line}`)
    .join("\n");

export async function checkEpisodeDeviation(input: DeviationInput, ground: DeviationGround, types: readonly DeviationType[], call: ModelCall, signal?: AbortSignal): Promise<DeviationResult> {
  const result: DeviationResult = { findings: [], failures: [], calls: 0, rejected: 0 };
  for (const [index, source] of deviationSourcesOf(input).entries()) {
    if (signal?.aborted) break;
    const user = buildDeviationCheckPrompt({
      chapterLabel: source.label,
      plot: ground.plot,
      chapterTextWithLineNumbers: withLineNumbers(source.text),
      surroundingSynopses: nearbyDeviationSynopses(ground.synopses, source.chapter),
      types,
      maxIssues: deviationBudget(source.text.length),
    });
    let text: string;
    try {
      result.calls++;
      text = await call({ system: DEVIATION_CHECK_SYSTEM_PROMPT, user, schema: DEVIATION_CHECK_SCHEMA, temperature: DEVIATION_CHECK_TEMPERATURE, signal });
    } catch (error) {
      if (signal?.aborted) break;
      result.failures.push({ chunk: index + 1, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const parsed = parseDeviationResult(text);
    if (!parsed) {
      result.failures.push({ chunk: index + 1, reason: "AI の回答を読み込めませんでした" });
      continue;
    }
    // 照らすのは「送ったプロット」。切り落とした先の語句を引いた指摘は、根拠が無い（本体と同じ）
    const checked = validateDeviations(parsed, { text: source.text, plot: ground.plot });
    result.rejected += checked.rejected.length;
    for (const item of sortDeviations(checked.accepted)) {
      result.findings.push({
        path: input.path,
        line: item.lineStart + source.lineOffset,
        original: item.excerpt,
        target: item.excerpt,
        suggestion: "",
        reason: item.type,
        explanation: item.reason,
        confidence: item.confidence,
        compare: [
          { label: "プロットでは", text: item.plotReference },
          { label: "この話では", text: item.excerpt },
        ],
      });
    }
  }
  return result;
}
