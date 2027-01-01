import {
  buildIjiDokunJudgePrompt,
  buildIjiDokunJudgeSchema,
  findIjiDokunCandidatesInFile,
  ijiDokunFindingOf,
  ijiDokunGroupById,
  isKeptWord,
  mixedIjiDokunGroups,
  narrowIjiDokunCandidates,
  parseIjiDokunAnswers,
  parseIjiDokunChoiceSet,
  validateIjiDokunAnswers,
  IJI_DOKUN_BATCH_SIZE,
  IJI_DOKUN_JUDGE_SYSTEM_PROMPT,
  IJI_DOKUN_JUDGE_TEMPERATURE,
  type IjiDokunCandidate,
  type IjiDokunChoice,
  type IjiDokunQuestion,
  type KeepWord,
  type MemoMarkers,
} from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import type { ModelCall, TypoCheckFailure } from "./typoCheck";
import type { ProofreadFinding } from "./proofreadCheck";

/**
 * **異字同訓**（本体 v1.10.0 の `features/checkIjiDokun.ts`。設計書6.9.4・P-55。2026-12-06 作者の答え「両方とも作る」）。
 *
 * 1段目（機械。本体の `findIjiDokunCandidatesInFile`）が本文から組の字を送り仮名つきで拾い、2段目（AI）がその文と組の要点だけを
 * 読んで「使い分け例が示す字」を答え、検算（本体の `validateIjiDokunAnswers`）を通ったものだけを指摘にする。
 * 頼みの文・スキーマ・検算・指摘の形（出典つき）は本体の部品のまま。本体の流れは vscode に頼るので、推敲（`proofreadCheck.ts`）と同じ形に並べ直す。
 *
 * 本体と違うところ：答えの控え（ChunkCache）を持たない（推敲・誤字脱字と同じ。走らせるたびに訊く）。［この字で通す］を置く口は無い
 * （パソコンで決めた控え `設定/iji_dokun_choices.json` は読んで守る）。
 *
 * 訊く語の絞り（本体 v1.13.0。設計書6.9.4）：作品の中で字が混ざっている組だけを訊き（A。本体の既定「入」のまま。
 * 切り替えの設定はモバイル版には置かない）、パソコンで［この字で通す］と決めた組と字は訊かない（B）。
 * 混ざっているかは作品全体で数える（1話だけ走らせても同じ答えにする。本体と同じ）。
 * **本文は書き換えない**。［提案］で［採る］を押したときだけ字を替える。**失敗は「0件」にしない**
 */

export interface IjiDokunInput {
  path: string;
  /** 話の本文（改行は LF） */
  text: string;
  memoMarkers: MemoMarkers;
  /** 作者が「直さない」と決めた語。含む文は訊かない（本体と同じ） */
  keepWords: readonly KeepWord[];
  /** 訊く語の絞り（`ijiDokunNarrowOf`）。無ければ絞らない */
  narrow?: IjiDokunNarrow;
}

/** 訊く語の絞り：作品の中で字が混ざっている組（A）と、パソコンで決めた「この字で通す」（B） */
export interface IjiDokunNarrow {
  mixed: ReadonlySet<string>;
  fixedChoices: readonly IjiDokunChoice[];
}

/** パソコンの［この字で通す］の控え（本体の `core/ijiDokunChoiceStore.ts` の置き場。vscode に頼るので名前だけ同じにする） */
export const IJI_DOKUN_CHOICES_FILE = "iji_dokun_choices.json";

/**
 * 控えを読む。無ければ「決めごとなし」。**壊れていれば例外**（本体と同じく、直さず止める。読めないまま訊くと、
 * 作者が通すと決めた字を勧めてしまう）
 */
export async function readIjiDokunChoices(store: FileStore, settingsDir: string): Promise<IjiDokunChoice[]> {
  let raw: string;
  try {
    raw = new TextDecoder().decode(await store.readFile(joinStorePath(settingsDir, IJI_DOKUN_CHOICES_FILE)));
  } catch (error) {
    if (error instanceof FileNotFoundError) return [];
    throw error;
  }
  try {
    return parseIjiDokunChoiceSet(JSON.parse(raw)).choices;
  } catch {
    throw new Error(`設定/${IJI_DOKUN_CHOICES_FILE} を読み込めません。パソコンで開いて直してください（モバイル版は書き換えません）`);
  }
}

/** 作品の全話の本文から、絞りを作る（競合の話も数えない。本体と同じ） */
export function ijiDokunNarrowOf(
  texts: Iterable<string>,
  memoMarkers: MemoMarkers,
  fixedChoices: readonly IjiDokunChoice[]
): IjiDokunNarrow {
  const usages: IjiDokunCandidate[] = [];
  for (const text of texts) usages.push(...findIjiDokunCandidatesInFile(text, memoMarkers, { ignoreQuiet: true }));
  return { mixed: mixedIjiDokunGroups(usages), fixedChoices };
}

export interface IjiDokunResult {
  findings: ProofreadFinding[];
  failures: TypoCheckFailure[];
  calls: number;
  rejected: number;
}

/** 訊く語（1段目）。AI は呼ばない */
type ScanInput = Pick<IjiDokunInput, "text" | "memoMarkers"> & { keepWords?: readonly KeepWord[]; narrow?: IjiDokunNarrow };

export function ijiDokunCandidatesOf(input: ScanInput): IjiDokunCandidate[] {
  const keep = [...(input.keepWords ?? [])];
  const found = findIjiDokunCandidatesInFile(input.text, input.memoMarkers).filter((candidate) => !isKeptWord(candidate.original, keep));
  if (!input.narrow) return found;
  return narrowIjiDokunCandidates(found, (candidate) => candidate, input.narrow.mixed, input.narrow.fixedChoices).kept;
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
      result.failures.push({ chunk: index + 1, reason: "AI の回答を読み込めませんでした" });
      continue;
    }
    const check = validateIjiDokunAnswers(answers, batch);
    result.rejected += check.rejected.length;
    for (const accepted of check.accepted) result.findings.push({ ...ijiDokunFindingOf(accepted), path: input.path });
  }
  result.findings.sort((a, b) => a.line - b.line);
  return result;
}
