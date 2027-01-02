import {
  AIError,
  EXTRACT_SCHEMA,
  EXTRACT_SYSTEM_PROMPT,
  EXTRACT_TEMPERATURE,
  ExtractionReplay,
  SettingsExtractionCollector,
  blankMemoLines,
  buildExtractPrompt,
  buildKnownCharacterNamesForPrompt,
  chunksOfEpisodeFile,
  containsConflictMarkers,
  describeChunkScope,
  describeSharedFirstPersonNotices,
  extractNarratorNotesFor,
  findSharedFirstPersonNotices,
  formatChapterLabel,
  isFatalProviderFailure,
  mergeAdjacentChunks,
  parseExtractAnswer,
  workNarratorContextOf,
  type Chunk,
  type ExtractAnswer,
  type MemoMarkers,
  type WorkNarratorContext,
} from "../shared";
import type { FileStore } from "./fileStore";
import { excerptSourcesOfWork } from "./materialEnrich";
import { ledgerProblem, pendingCharacterIds, planExtraction, readExtractLedger, type ExtractLedger, type ExtractProposal } from "./materialMerge";
import { toStorePath } from "./paths";
import { readTextFile } from "./textFile";
import type { ModelCall } from "./typoCheck";
import type { ScannedWork } from "./workScan";

/**
 * **資料の抽出**（本文から、人物・能力・組織・場所・世界観の案を作る。画面なし。調べは `docs/資料の抽出の調べ.md`）。
 *
 * 本体の流れ（`features/extractCharacters.ts`）は vscode に頼るので、同じ順に並べ直す：
 * 区切る → 頼む → 答えを読む → 本文と照らして確かめる → 在る資料に合わせる → 案の一覧を返す。**ここでは書かない**
 * （書くのは `materialMerge.ts` の `writeExtraction`。作者が選んだ分だけ）。
 *
 * - **5種類は1回の頼みで全部返る**ので、種類ごとに頼まない（本体と同じ。種類は、返った案を分けて見せるだけ）
 * - もう分かっている名前を毎回添える。名前は区切りを進むほど増えるので、話の順に1つずつ頼む（並べて頼まない）
 * - **失敗は「0件」にしない**：断り・途中で切れた・読めない答えは、区切りごとの失敗として返す。鍵や残高のように続けても
 *   同じ訳の失敗は、そこで止めて残りを「頼んでいない」に数える
 * - 読めた答えは `answers` で返す。次に渡せば、同じ本文の区切りはもう頼まない（失敗した所だけ頼み直す・資料が変わったあとに
 *   一覧だけ作り直す）
 */

/** 区切りの大きさ（1つの話がこれより長ければ割る）と、短い話をまとめる大きさ（本体の「文字数を指定する」の既定と同じ） */
export const EXTRACT_CHUNK_CHARS = 8000;
export const EXTRACT_MERGE_CHARS = 6000;

/** 頼みに添える、もう分かっている名前の上限（本体と同じ） */
const KNOWN_LIMIT = 50;
const KNOWN_WORLD_LIMIT = 150;

export interface PrepareExtractInput {
  store: FileStore;
  work: ScannedWork;
  settingsDir: string;
  memoMarkers: MemoMarkers;
  /** 抽出する話（置き場の中の場所）。渡さなければ全話 */
  episodes?: ReadonlySet<string>;
  /** 同期で競合したまま選んでいない話（置き場の中の場所）。その話の本文は渡さない */
  undecidedConflicts?: ReadonlySet<string>;
}

export interface ExtractMaterial {
  store: FileStore;
  work: ScannedWork;
  settingsDir: string;
  memoMarkers: MemoMarkers;
  ledger: ExtractLedger;
  chunks: { chunk: Chunk; label: string }[];
  /** 送る話の数 */
  episodeCount: number;
  /** 競合が残っているので外した話 */
  skipped: string[];
  /** 作品の地の文の語り手（全話の本文で決める。抽出する話が1つでも同じ） */
  narrator: WorkNarratorContext | null;
  undecidedConflicts: ReadonlySet<string>;
}

/** 材料をそろえる。在る資料が読めない・本文が無いときは、訳を投げる（AI は呼ばない） */
export async function prepareExtract(input: PrepareExtractInput): Promise<ExtractMaterial> {
  const { store, work, settingsDir, memoMarkers } = input;
  const undecided = input.undecidedConflicts ?? new Set<string>();
  const ledger = await readExtractLedger(store, settingsDir);
  const problem = ledgerProblem(ledger);
  if (problem) throw new Error(problem);

  const skipped: string[] = [];
  const raw: Chunk[] = [];
  const labels = new Map<string, string>();
  let episodeCount = 0;
  for (const episode of work.episodes) {
    const path = toStorePath(episode.filePath);
    if (!path || (input.episodes && !input.episodes.has(path))) continue;
    const label = formatChapterLabel(episode, work.format) || episode.fileName;
    if (episode.hasConflictMarkers === true || undecided.has(path)) {
      skipped.push(label);
      continue;
    }
    const text = (await readTextFile(store, path)).text;
    if (containsConflictMarkers(text)) {
      skipped.push(label);
      continue;
    }
    labels.set(path, label);
    const chunks = chunksOfEpisodeFile(path, text.replace(/\r\n?/g, "\n"), episode, { maxChars: EXTRACT_CHUNK_CHARS, mergeChars: EXTRACT_MERGE_CHARS, memoMarkers });
    if (chunks.some((chunk) => chunk.text.trim())) episodeCount++;
    raw.push(...chunks);
  }
  const chunks = mergeAdjacentChunks(raw, { maxChars: EXTRACT_MERGE_CHARS }).filter((chunk) => chunk.text.trim());
  if (chunks.length === 0) {
    throw new Error(skipped.length > 0 ? `競合が残っている話（${skipped.join("・")}）のほかに、抽出できる本文がありません` : "抽出できる本文がありません");
  }
  const sources = await excerptSourcesOfWork(store, work, memoMarkers, undecided);
  const narrator = workNarratorContextOf(sources.map((source) => blankMemoLines(source.text, memoMarkers)).join("\n"), ledger.baseline.characters);
  return {
    store,
    work,
    settingsDir,
    memoMarkers,
    ledger,
    chunks: chunks.map((chunk) => ({ chunk, label: labelOf(chunk, labels) })),
    episodeCount,
    skipped,
    narrator,
    undecidedConflicts: undecided,
  };
}

/** 区切りの呼び名（「第3話」「第4話〜第6話」「第7話(2)」。頼みの文にも、失敗の訳にも使う） */
function labelOf(chunk: Chunk, labels: ReadonlyMap<string, string>): string {
  const scope = describeChunkScope(chunk, (path) => labels.get(path));
  // 合本は、ファイルではなく中の話数で言う
  const chapters = chunk.chapterStart === null ? "" : chunk.chapterEnd === null || chunk.chapterEnd === chunk.chapterStart ? `第${chunk.chapterStart}話` : `第${chunk.chapterStart}〜${chunk.chapterEnd}話`;
  const base = chunk.segments && chunk.segments.length > 1 && chapters ? chapters : scope || chapters || "本文";
  return chunk.index > 0 ? `${base}(${chunk.index + 1})` : base;
}

export interface ExtractEstimate {
  calls: number;
  episodes: number;
  /** 本文の字数 */
  bodyChars: number;
  /** 送る字数の全部（決まった指示・本文・今ある名前）。走るあいだに見つかった名前の分だけ、実際は少し増える */
  sendChars: number;
}

/** 走らせる前の見積もり。前の答え（`answers`）が使える区切りは数えない */
export function estimateExtract(material: ExtractMaterial, answers: ReadonlyMap<string, ExtractAnswer> = new Map()): ExtractEstimate {
  const replay = replayFor(material);
  const waiting = material.chunks.filter(({ chunk }) => !answers.has(chunk.hash));
  return {
    calls: waiting.length,
    episodes: material.episodeCount,
    bodyChars: waiting.reduce((sum, { chunk }) => sum + chunk.text.length, 0),
    sendChars: waiting.reduce((sum, { chunk, label }) => sum + EXTRACT_SYSTEM_PROMPT.length + promptFor(material, replay, chunk, label).length, 0),
  };
}

const replayFor = (material: ExtractMaterial): ExtractionReplay =>
  new ExtractionReplay(material.ledger.baseline, new SettingsExtractionCollector(material.ledger.abilityTerm), material.narrator);

function promptFor(material: ExtractMaterial, replay: ExtractionReplay, chunk: Chunk, label: string): string {
  const { baseline } = material.ledger;
  const { settings } = replay;
  return buildExtractPrompt({
    chunkText: chunk.text,
    chapterLabel: label,
    knownCharacterNames: buildKnownCharacterNamesForPrompt(baseline.characters, replay.extracted),
    knownAbilityNames: settings.knownAbilityNames(baseline.abilities).slice(0, KNOWN_LIMIT),
    knownLocationNames: settings.knownLocationNames(baseline.locations).slice(0, KNOWN_LIMIT),
    knownOrganizationNames: settings.knownOrganizationNames(baseline.organizations).slice(0, KNOWN_LIMIT),
    knownWorldNames: settings.knownWorldNames(baseline.world).slice(0, KNOWN_WORLD_LIMIT),
    abilityTerm: settings.currentAbilityTerm() ?? undefined,
    ...extractNarratorNotesFor(chunk, material.narrator, baseline.characters),
  });
}

export interface ExtractOutcome {
  /** 案の一覧（新しい資料が先）。まだ何も書いていない */
  proposals: ExtractProposal[];
  /** 答えを読めた区切りの数（前の答えを使った分も入る） */
  read: number;
  /** 区切りの全部の数 */
  total: number;
  /** AI を呼んだ回数 */
  calls: number;
  failures: { label: string; reason: string }[];
  /** 頼まずに終わった区切り（途中で止めた・続けても同じ訳の失敗で止まった） */
  unsent: string[];
  /** 本文と合わないなどで外した物の数 */
  rejected: number;
  /** 外した物の名前と訳（同じ名前・同じ訳は1つ） */
  excluded: { name: string; reason: string }[];
  /** 作者が「別人」と決めた呼び名が付いていて、取り込まなかった人物 */
  skippedPeople: string[];
  /** 同じ物かもしれない組（自動ではまとめない） */
  lookAlikes: [string, string][];
  /** 今の値と違う答えの数（今の値は変えず、食い違いとして記録に残る） */
  conflicts: number;
  /** 同じ一人称の人が何人もいて、誰の語りか決められず、案にしなかった語り手 */
  unplacedNarrators: { firstPerson: string; candidates: string[] }[];
  /** 読み取れた能力の総称と決まり（書かない。見せるだけ） */
  abilitySystem: { term: string | null; rules: string[] };
  /** 語り手の取り違えかもしれない話の知らせ（値は動かしていない） */
  notices: string[];
  /** 読めた答え（区切りの本文の指紋ごと）。次の `runExtract` に渡すと、その区切りは頼まない */
  answers: Map<string, ExtractAnswer>;
}

export interface RunExtractOptions {
  signal?: AbortSignal;
  /** 前に読めた答え */
  answers?: ReadonlyMap<string, ExtractAnswer>;
  /** 1つの区切りに取りかかる前（何番目か・全部でいくつか・区切りの呼び名） */
  onStep?: (index: number, total: number, label: string) => void;
  /** 新しく読めた答え（画面を離れても頼み直さないための控えに使う） */
  onAnswer?: (hash: string, answer: ExtractAnswer) => void;
}

/** 答えの形が崩れていた・途中で切れていたときの訳 */
export const UNREADABLE_ANSWER = "AI の回答を読み込めませんでした";

/** 外した訳の呼び名（本体の `describeRejectedCandidates` と同じ分け方を、ふつうの言葉で） */
const EXCLUDED_REASONS: Readonly<Record<string, string>> = {
  invalid_shape: "AI の回答の形が不正",
  invalid_name: "名前が不正",
  pronoun_name: "代名詞だけの名前",
  descriptive_name: "呼び名ではなく説明",
  non_person: "人物ではない",
  collective: "個人ではなく集団",
  ungrounded: "本文に見つからない",
  foreign_narrator_scene: "ほかの語り手の場面の内容",
  not_an_ability: "能力ではない",
  not_a_place: "場所ではない",
  not_worldview: "世界観の項目ではない",
  instruction_echo: "指示文の写し",
  ungrounded_relation: "位置関係が本文に見つからない",
  reversed_relation: "位置関係の向きが本文と逆",
};

function excludedOf(rejected: readonly { name: string | null; reason: string }[]): { name: string; reason: string }[] {
  const rows = rejected.map(({ name, reason }) => ({ name: name?.trim() || "（名前なし）", reason: EXCLUDED_REASONS[reason] ?? "本文と合わない" }));
  return [...new Map(rows.map((row) => [`${row.name}\n${row.reason}`, row])).values()];
}

/** 話の順に頼み、確かめて、案の一覧を返す。**書かない。** */
export async function runExtract(material: ExtractMaterial, call: ModelCall, options: RunExtractOptions = {}): Promise<ExtractOutcome> {
  const { signal } = options;
  const replay = replayFor(material);
  const answers = new Map<string, ExtractAnswer>();
  const failures: ExtractOutcome["failures"] = [];
  const unsent: string[] = [];
  let calls = 0;
  let read = 0;
  let stopped = false;
  for (const [index, { chunk, label }] of material.chunks.entries()) {
    let answer = options.answers?.get(chunk.hash);
    if (!answer) {
      if (stopped || signal?.aborted) {
        unsent.push(label);
        continue;
      }
      options.onStep?.(index, material.chunks.length, label);
      let text: string;
      try {
        calls++;
        text = await call({
          system: EXTRACT_SYSTEM_PROMPT,
          user: promptFor(material, replay, chunk, label),
          schema: EXTRACT_SCHEMA,
          temperature: EXTRACT_TEMPERATURE,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        if (signal?.aborted) {
          unsent.push(label);
          continue;
        }
        failures.push({ label, reason: error instanceof Error ? error.message : String(error) });
        // 鍵・残高・回数の上限などは、続けても同じ訳で断られる（本体と同じ見分け）
        if (error instanceof AIError && isFatalProviderFailure(error.kind)) stopped = true;
        continue;
      }
      const parsed = parseExtractAnswer(text);
      if (!parsed) {
        failures.push({ label, reason: UNREADABLE_ANSWER });
        continue;
      }
      answer = parsed;
      options.onAnswer?.(chunk.hash, parsed);
    }
    answers.set(chunk.hash, answer);
    replay.accept(answer, chunk);
    read++;
  }

  const plan = planExtraction(material.ledger, replay, await pendingCharacterIds(material.store, material.work.root));
  const collected = replay.settings.candidates();
  return {
    proposals: plan.proposals,
    read,
    total: material.chunks.length,
    calls,
    failures,
    unsent,
    rejected: replay.rejected.length + collected.rejected.length,
    excluded: excludedOf([...replay.rejected, ...collected.rejected]),
    skippedPeople: [...new Set((plan.people?.rejectedDistinct ?? []).map((entry) => entry.characterName))],
    lookAlikes: [
      ...(plan.people?.mergeCandidates ?? []).map((pair) => pair.names),
      ...plan.settings.abilityMerge.mergeCandidates.map((pair) => pair.names),
      ...plan.settings.worldMerge.mergeCandidates.map((pair) => pair.names),
    ],
    conflicts: [plan.people, plan.settings.abilityMerge, plan.settings.organizationMerge, plan.settings.locationMerge, plan.settings.worldMerge].reduce((sum, merge) => sum + (merge?.conflicts.length ?? 0), 0),
    unplacedNarrators: plan.people?.unplacedNarrators ?? [],
    abilitySystem: { term: collected.abilityTerm, rules: collected.rules },
    notices: await narratorNotices(material, plan.people),
    answers,
  };
}

/** 主人公と同じ一人称の脇役が語る話から、主人公へ値が入ったかもしれない話の知らせ（本体と同じ。読めなければ知らせないだけ） */
async function narratorNotices(material: ExtractMaterial, merged: ReturnType<typeof planExtraction>["people"]): Promise<string[]> {
  if (!merged || merged.landed.length === 0) return [];
  try {
    const episodes = await excerptSourcesOfWork(material.store, material.work, material.memoMarkers, material.undecidedConflicts);
    return describeSharedFirstPersonNotices(
      findSharedFirstPersonNotices({
        workBodyText: episodes.map((source) => blankMemoLines(source.text, material.memoMarkers)).join("\n"),
        people: merged.characters,
        landed: merged.landed,
        episodes,
        memoMarkers: material.memoMarkers,
      })
    );
  } catch {
    return [];
  }
}

/** 走らせたあとの一言。**「無かった」と「見てもらえなかった」を混ぜない**（どちらも0件に見える） */
export function extractResultText(outcome: Pick<ExtractOutcome, "proposals" | "read" | "total" | "failures" | "unsent" | "rejected">): string {
  const reasons = [...new Set(outcome.failures.map((failure) => failure.reason))].join("／");
  if (outcome.read === 0) {
    if (outcome.failures.length > 0) return `AI に見てもらえませんでした：${reasons}`;
    return "AI に頼む前に止めました";
  }
  const added = outcome.proposals.filter((proposal) => proposal.status === "new").length;
  const updated = outcome.proposals.length - added;
  const head =
    (outcome.proposals.length === 0 ? "新しい資料も、追加できる項目もありませんでした" : [added > 0 ? `新しい資料 ${added}件` : "", updated > 0 ? `今ある資料への追加 ${updated}件` : ""].filter(Boolean).join("・")) +
    (outcome.rejected > 0 ? `（本文と合わないなどの ${outcome.rejected}件は除外しました）` : "");
  const failed = outcome.failures.length > 0 ? `。${outcome.total}か所のうち${outcome.failures.length}か所は AI で処理できませんでした（${outcome.failures.map((failure) => failure.label).join("・")}）：${reasons}` : "";
  const rest = outcome.unsent.length > 0 ? `。${outcome.unsent.length}か所は未処理です` : "";
  return head + failed + rest;
}
