import {
  buildIjiDokunJudgePrompt,
  buildIjiDokunJudgeSchema,
  findIjiDokunCandidatesInFile,
  ijiDokunFindingOf,
  ijiDokunGroupById,
  isKeptWord,
  parseIjiDokunAnswers,
  validateIjiDokunAnswers,
  IJI_DOKUN_BATCH_SIZE,
  IJI_DOKUN_JUDGE_SYSTEM_PROMPT,
  IJI_DOKUN_JUDGE_TEMPERATURE,
  type IjiDokunCandidate,
  type IjiDokunQuestion,
  type KeepWord,
  type MemoMarkers,
} from "../shared";
import type { ModelCall, TypoCheckFailure } from "./typoCheck";
import type { ProofreadFinding } from "./proofreadCheck";

/**
 * **異字同訓**（本体 v1.10.0 の `features/checkIjiDokun.ts`。設計書6.9.4・P-55。2026-12-06 作者の答え「両方とも作る」）。
 *
 * 1段目（機械。本体の `findIjiDokunCandidatesInFile`）が本文から組の字を送り仮名つきで拾い、2段目（AI）がその文と組の要点だけを
 * 読んで「使い分け例が示す字」を答え、検算（本体の `validateIjiDokunAnswers`）を通ったものだけを指摘にする。
 * 頼みの文・スキーマ・検算・指摘の形（出典つき）は本体の部品のまま。本体の流れは vscode に頼るので、推敲（`proofreadCheck.ts`）と同じ形に並べ直す。
 *
 * 本体と違うところ：答えの控え（ChunkCache）を持たない（推敲・誤字脱字と同じ。走らせるたびに訊く）。
 * **本文は書き換えない**。［提案］で［採る］を押したときだけ字を替える。**失敗は「0件」にしない**
 */

export interface IjiDokunInput {
  path: string;
  /** 話の本文（改行は LF） */
  text: string;
  memoMarkers: MemoMarkers;
  /** 作者が「直さない」と決めた語。含む文は訊かない（本体と同じ） */
  keepWords: readonly KeepWord[];
}

export interface IjiDokunResult {
  findings: ProofreadFinding[];
  failures: TypoCheckFailure[];
  calls: number;
  rejected: number;
}

/** 訊く語（1段目）。AI は呼ばない */
type ScanInput = Pick<IjiDokunInput, "text" | "memoMarkers"> & { keepWords?: readonly KeepWord[] };

export function ijiDokunCandidatesOf(input: ScanInput): IjiDokunCandidate[] {
  const keep = [...(input.keepWords ?? [])];
  return findIjiDokunCandidatesInFile(input.text, input.memoMarkers).filter((candidate) => !isKeptWord(candidate.original, keep));
}

/** AI へ頼む回数（20文ずつ。訊く語が無ければ0回で、AI を呼ばない） */
export function ijiDokunCallsOf(input: ScanInput): number {
  return Math.ceil(ijiDokunCandidatesOf(input).length / IJI_DOKUN_BATCH_SIZE);
}

function questionsOf(batch: readonly IjiDokunCandidate[]): IjiDokunQuestion[] {
  return batch.flatMap((candidate, index) => {
    const group = ijiDokunGroupById(candidate.groupId);
    return group
      ? [{ id: index + 1, sentence: candidate.sentence, sentenceOffset: candidate.sentenceOffset, target: candidate.target, kanji: candidate.kanji, group }]
      : [];
  });
}

export async function checkEpisodeIjiDokun(input: IjiDokunInput, call: ModelCall, signal?: AbortSignal): Promise<IjiDokunResult> {
  const candidates = ijiDokunCandidatesOf(input);
  const result: IjiDokunResult = { findings: [], failures: [], calls: 0, rejected: 0 };
  for (let at = 0, index = 0; at < candidates.length; at += IJI_DOKUN_BATCH_SIZE, index++) {
    if (signal?.aborted) break;
    const batch = candidates.slice(at, at + IJI_DOKUN_BATCH_SIZE);
    const questions = questionsOf(batch);
    let text: string;
    try {
      result.calls++;
      text = await call({
        system: IJI_DOKUN_JUDGE_SYSTEM_PROMPT,
        user: buildIjiDokunJudgePrompt({ questions }),
        schema: buildIjiDokunJudgeSchema(questions),
        temperature: IJI_DOKUN_JUDGE_TEMPERATURE,
        signal,
      });
    } catch (error) {
      if (signal?.aborted) break;
      result.failures.push({ chunk: index + 1, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const answers = parseIjiDokunAnswers(text);
    if (!answers) {
      result.failures.push({ chunk: index + 1, reason: "AI の答えが読めませんでした" });
      continue;
    }
    const check = validateIjiDokunAnswers(answers, batch);
    result.rejected += check.rejected.length;
    for (const accepted of check.accepted) result.findings.push({ ...ijiDokunFindingOf(accepted), path: input.path });
  }
  result.findings.sort((a, b) => a.line - b.line);
  return result;
}
