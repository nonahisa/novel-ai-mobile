import {
  CARRY_OVER_DEFAULT_CHAPTERS,
  CONTRADICTION_CATEGORIES,
  CONTRADICTION_CHECK_SCHEMA,
  CONTRADICTION_CHECK_SYSTEM_PROMPT,
  CONTRADICTION_CHECK_SYSTEM_PROMPT_STRICT,
  CONTRADICTION_CHECK_TEMPERATURE,
  CONTRADICTION_VERIFY_SCHEMA,
  CONTRADICTION_VERIFY_SYSTEM_PROMPT,
  CONTRADICTION_VERIFY_TEMPERATURE,
  LIGHT_CATEGORIES,
  appendVerifyNote,
  buildContradictionCheckPrompt,
  buildContradictionPastSceneIndex,
  buildContradictionTermIndex,
  buildContradictionVerifyUserPrompt,
  buildFutureFacts,
  buildKnownAtIndex,
  buildStoryDateSources,
  capabilityProfile,
  carryOverBodyText,
  chunksOfEpisodeFile,
  contradictionKey,
  contradictionSpeechCheck,
  createContradictionMaterial,
  describeFutureKnownAt,
  describeKnownAt,
  describeStoryDates,
  excerptSourcesOfEpisode,
  inferTier,
  keepWithdrawnSpeechAsLow,
  knownAtScopeOf,
  locateChunkLine,
  parseAbility,
  parseCharacter,
  parseContradictionResult,
  parseLocation,
  parseOrganization,
  parseVerifyOutcome,
  parseWorldItem,
  pastSceneMaxChars,
  readStoryDates,
  selectContradictionPastScenes,
  sortContradictions,
  undecidedOutcome,
  validateContradictions,
  withLineNumbers,
  worldviewMaxChars,
  type AcceptedContradiction,
  type CarryOverBody,
  type Character,
  type Chunk,
  type ContradictionMaterial,
  type EpisodeFile,
  type ExcerptSource,
  type FutureFactsList,
  type KnownAtIndex,
  type MemoMarkers,
  type PastSceneIndex,
  type StoryDate,
  type VerifyOutcome,
} from "../shared";
import type { ComparedFinding } from "./deviationCheck";
import type { FileStore } from "./fileStore";
import { toStorePath } from "./paths";
import { loadSynopses } from "./synopsisStore";
import { readTextFile } from "./textFile";
import { TYPO_CHUNK_CHARS, type ModelCall, type TypoCheckFailure } from "./typoCheck";
import { readWorkLayout, scanWorkFolder } from "./workScan";
import { readKind, type WorkTerms } from "./workTerms";

/**
 * **矛盾検知**（本体の `features/checkContradictions.ts`。設計書6.10・P-12・P-12b。「校正の残り」の3つめ。引継ぎ書 309章）。
 * 1話の本文を設定資料と照らし、食い違う所を挙げる。
 *
 * 材料の選び方・頼みの文・検算・確かめは本体の部品のまま。本体の流れは vscode に頼るので、同じ順に並べ直す：
 * 区切る → 区切りごとに材料を選ぶ → 設定資料と照らす → あとの話で分かる事実と照らす → 検算 → 指摘1件ごとに確かめる → 元の行へ戻す。
 *
 * - **設定資料が1件も無ければ走らせない**（照らす相手が無いと、AI は本文だけを見て矛盾を作り出す。本体と同じ）。
 *   その区切りに照らす相手が無いときも送らず、数を返す（「指摘なし」と混ぜない）
 * - **その話の時点で分かっていることだけを渡す**（本体の 6.10.3）。先の話の設定は「あとで分かる事実」として別に照らす
 * - **確かめられなかった指摘は残す**（通信の失敗で本物の指摘を消さない。本体と同じ）
 * - **直す字は返らない**。設定のほうが古いこともあるので、［採る］は出ない
 * - 本体と違うところ：答えの控え（ChunkCache）を持たない・区切りの大きさは誤字脱字と同じで、入りきらなくても割り直さない
 *   （その区切りの失敗になる）・AI に道具（`CONTRADICTION_TOM_TOOLS`）を渡さない（呼ぶ口に道具が無い）・過去の場面は
 *   名前でだけ引く（意味の近さは端末に索引が無い）・`findings.jsonl` に書かない
 */

/** 作品の中で1度だけ読むもの */
export interface ContradictionGround {
  /** 材料の選び手。世界観に使う字数の上限がモデルの文脈の長さで変わるので、モデルが決まってから作る */
  materialFor(contextWindow: number | undefined): ContradictionMaterial;
  people: readonly Character[];
  knownAt: KnownAtIndex;
  synopses: readonly { chapter: number | null; synopsis: string }[];
  /** 全話の本文（前の話の人物の引き継ぎ・過去の場面・作中の日付に使う） */
  sources: readonly ExcerptSource[];
  storyDates: readonly StoryDate[];
  /** 読めなかった設定資料（黙って減らさない） */
  errors: WorkTerms["errors"];
  /** 読めなかった・競合が残っている話（前の話として使わなかった） */
  skippedEpisodes: string[];
}

/**
 * 設定資料と、前の話の材料を読む。**照らす設定資料が1件も無ければ undefined**。在るのに1件も読めないときは投げる
 * （「まだありません」と言うと、作者は在る資料を作り直そうとする）
 */
export async function readContradictionGround(store: FileStore, root: string): Promise<ContradictionGround | undefined> {
  const layout = await readWorkLayout(store, root);
  const errors: WorkTerms["errors"] = [];
  const [characters, places, abilities, organizations, worldItems] = await Promise.all([
    readKind(store, layout.settings, "characters", parseCharacter, errors),
    readKind(store, layout.settings, "locations", parseLocation, errors),
    readKind(store, layout.settings, "abilities", parseAbility, errors),
    readKind(store, layout.settings, "organizations", parseOrganization, errors),
    readKind(store, layout.settings, "world", parseWorldItem, errors),
  ]);
  const people = characters.filter((item) => !item.isMob);
  if (people.length + places.length + abilities.length + organizations.length + worldItems.length === 0) {
    if (errors.length > 0) throw new Error(`設定資料を読み込めないため、照合できません（${errors.length}件。${errors[0]!.file}：${errors[0]!.message}）`);
    return undefined;
  }

  const skippedEpisodes: string[] = [];
  const sources: ExcerptSource[] = [];
  for (const episode of (await scanWorkFolder(store, root)).episodes) {
    const path = toStorePath(episode.filePath);
    if (!path) continue;
    try {
      const content = await readTextFile(store, path);
      if (content.hasConflictMarkers) {
        skippedEpisodes.push(path);
        continue;
      }
      sources.push(...excerptSourcesOfEpisode(episode, content.text.replace(/\r\n?/g, "\n"), layout.memoMarkers));
    } catch {
      // 前の話は補助の材料。読めなくても照らすのは続ける（本体と同じ）。読めなかったことは返す
      skippedEpisodes.push(path);
    }
  }
  // あらすじが無くても・壊れていても照らせる。時系列の確かめが弱くなるだけ（本体と同じ）
  const synopses = await loadSynopses(store, layout.settings).then(({ set }) => set.episodes.map(({ chapter, synopsis }) => ({ chapter, synopsis })), () => []);
  const index = buildContradictionTermIndex({ people, places });
  return {
    materialFor: (contextWindow) => createContradictionMaterial({ people, places, worldItems, organizations, abilities, index, worldviewMax: worldviewMaxChars(contextWindow) }),
    people,
    knownAt: buildKnownAtIndex(people),
    synopses,
    sources,
    storyDates: readStoryDates(buildStoryDateSources(synopses, carryOverBodiesOf(sources))),
    errors,
    skippedEpisodes,
  };
}

const carryOverBodiesOf = (sources: readonly ExcerptSource[]): CarryOverBody[] => sources.map((source) => ({ chapter: source.chapter ?? null, text: source.text }));

/** モデルの大きさで変える所（本体と同じ境目。大きさは名前から読む。画面では何も言わない） */
export interface ContradictionCapability {
  system: string;
  categories: readonly (typeof CONTRADICTION_CATEGORIES)[number][];
  speechCheck: boolean;
  smallModel: boolean;
  /** モデルの文脈の長さ（手元の AI だけ分かる。無ければ、材料は本体の頭打ちの字数まで） */
  contextWindow?: number;
}
export function contradictionCapabilityFor(providerId: string, model: string, contextWindow?: number): ContradictionCapability {
  const provider = providerId as Parameters<typeof inferTier>[1];
  const capability = capabilityProfile({ providerId: provider, tier: inferTier(model, provider), parameterSize: model });
  const smallModel = capability.suppressUncertainContradictions;
  return {
    system: smallModel ? CONTRADICTION_CHECK_SYSTEM_PROMPT_STRICT : CONTRADICTION_CHECK_SYSTEM_PROMPT,
    categories: capability.narrowContradictionCategories ? LIGHT_CATEGORIES : CONTRADICTION_CATEGORIES,
    speechCheck: contradictionSpeechCheck(smallModel),
    smallModel,
    ...(contextWindow !== undefined ? { contextWindow } : {}),
  };
}

export interface ContradictionInput {
  path: string;
  /** 話の本文（改行は LF） */
  text: string;
  memoMarkers: MemoMarkers;
  episode: EpisodeFile;
  /** 頼みの文に書く話の名前（「第3話 霧笛」） */
  label: string;
}

const synopsesBefore = (ground: ContradictionGround, chapter: number | null): string =>
  chapter === null
    ? ""
    : ground.synopses
        .filter((item) => item.chapter !== null && item.chapter < chapter)
        .slice(-12)
        .map((item) => `第${item.chapter}話: ${item.synopsis}`)
        .join("\n");

/** 区切り1つぶんの頼み。`future` は、あとの話で分かる事実があるときだけ */
export interface ContradictionSend {
  chunk: Chunk;
  settled: string;
  future?: { user: string; facts: FutureFactsList };
}

/** 送る物を組む。見積もり（字数・回数）と、送るときの両方に使う。`unmatched` は照らす相手が無くて送らない区切りの数 */
export function contradictionSendsOf(input: ContradictionInput, ground: ContradictionGround, capability: ContradictionCapability): { sends: ContradictionSend[]; unmatched: number } {
  const chunks = chunksOfEpisodeFile(input.path, input.text, input.episode, { maxChars: TYPO_CHUNK_CHARS, memoMarkers: input.memoMarkers });
  const bodies = carryOverBodiesOf(ground.sources);
  const material = ground.materialFor(capability.contextWindow);
  const pastIndex = pastIndexOf(ground, chunks);
  const termIndex = buildContradictionTermIndex({ people: ground.people, places: [] });
  const personById = new Map(ground.people.map((person) => [person.id, person]));
  const sends: ContradictionSend[] = [];
  let unmatched = 0;
  for (const chunk of chunks) {
    const chapter = chunk.chapterStart;
    const relevant = material.relevantFor(chunk.text, chapter, { carryOverText: carryOverBodyText({ bodies, chapter, chapters: CARRY_OVER_DEFAULT_CHAPTERS }).text });
    if (!relevant.hasAnything) {
      unmatched++;
      continue;
    }
    const base = {
      chapterLabel: input.label,
      chunkTextWithLineNumbers: withLineNumbers(chunk),
      characterDetails: relevant.characters,
      locationDetails: relevant.locations,
      organizationDetails: relevant.organizations,
      abilityDetails: relevant.abilities,
      worldviewSummary: relevant.worldview,
      previousSynopses: synopsesBefore(ground, chapter),
      categories: capability.categories,
      narrator: relevant.narrator ?? undefined,
      speechCheck: capability.speechCheck,
    };
    // 過去の場面と日付は、設定資料と照らすほうにだけ渡す（本体と同じ）
    const settled = buildContradictionCheckPrompt({
      ...base,
      futureFacts: "",
      pastScenes: selectContradictionPastScenes(pastIndex, chunk, material.namesIn(chunk.text), pastSceneMaxChars(capability.contextWindow)).text,
      storyDates: chapter === null ? "" : describeStoryDates(ground.storyDates, chapter),
    });
    const found = termIndex.find(chunk.text).flatMap((match) => personById.get(match.entry.id) ?? []);
    const facts = chapter === null ? buildFutureFacts([], null) : buildFutureFacts(found, chapter);
    sends.push({ chunk, settled, ...(facts.text ? { future: { user: buildContradictionCheckPrompt({ ...base, futureFacts: facts.text, pastScenes: "", storyDates: "" }), facts } } : {}) });
  }
  return { sends, unmatched };
}

function pastIndexOf(ground: ContradictionGround, chunks: readonly Chunk[]): PastSceneIndex | undefined {
  try {
    return buildContradictionPastSceneIndex(ground.sources, chunks.map((chunk) => chunk.chapterStart));
  } catch {
    // 過去の場面は補助の材料。組めなくても照らすのは続ける（本体と同じ）
    return undefined;
  }
}

export interface ContradictionResult {
  findings: ComparedFinding[];
  failures: TypoCheckFailure[];
  calls: number;
  /** 本文や設定と合わずに捨てた数 */
  rejected: number;
  /** 確かめの段で取り下げた数 */
  withdrawn: number;
  /** 確かめられず、そのまま残した数 */
  unverified: number;
  /** 照らす相手が無くて送らなかった区切りの数 */
  unmatched: number;
  /** 中止で、見終わらないまま返したか（見終わっていれば false。`signal` が立っていても、最後まで済んでいれば false） */
  stopped: boolean;
}

type Origin = { source: "settled" } | { source: "future"; facts: FutureFactsList };

export async function checkEpisodeContradictions(
  input: ContradictionInput,
  ground: ContradictionGround,
  capability: ContradictionCapability,
  call: ModelCall,
  signal?: AbortSignal,
  /** 確かめに頼む回数が決まったときの知らせ（走らせるまで分からないので、進みの分母に足す） */
  toVerify?: (calls: number) => void
): Promise<ContradictionResult> {
  const { sends, unmatched } = contradictionSendsOf(input, ground, capability);
  const result: ContradictionResult = { findings: [], failures: [], calls: 0, rejected: 0, withdrawn: 0, unverified: 0, unmatched, stopped: false };
  const found: { issue: AcceptedContradiction; chunk: Chunk; origin: Origin }[] = [];

  /** 1回頼んで、検算を通った指摘を積む。失敗は訳を残して false */
  const ask = async (index: number, chunk: Chunk, user: string, origin: Origin): Promise<boolean> => {
    let text: string;
    try {
      result.calls++;
      text = await call({ system: capability.system, user, schema: CONTRADICTION_CHECK_SCHEMA, temperature: CONTRADICTION_CHECK_TEMPERATURE, signal });
    } catch (error) {
      if (!signal?.aborted) result.failures.push({ chunk: index + 1, reason: error instanceof Error ? error.message : String(error) });
      return false;
    }
    const parsed = parseContradictionResult(text);
    if (!parsed) {
      result.failures.push({ chunk: index + 1, reason: "AI の回答を読み込めませんでした" });
      return false;
    }
    const checked = validateContradictions(parsed, chunk, { source: origin.source });
    result.rejected += checked.rejected.length;
    for (const issue of checked.accepted) found.push({ issue, chunk, origin });
    return true;
  };

  for (const [index, send] of sends.entries()) {
    if (signal?.aborted) return { ...result, stopped: true };
    // あとの話との照らし合わせは、設定資料との照らし合わせが通った区切りだけ（本体と同じ）
    if (!(await ask(index, send.chunk, send.settled, { source: "settled" }))) continue;
    if (!send.future) continue;
    if (signal?.aborted) return { ...result, stopped: true };
    await ask(index, send.chunk, send.future.user, { source: "future", facts: send.future.facts });
  }
  toVerify?.(found.length);

  // 重なった区切り・2つの照らし合わせから出た同じ指摘は、**確かめたあとに**1つにする（本体と同じ）。先にまとめると、
  // 確かめの文が違う片方の取り下げで、残るはずのもう片方まで消える
  const seen = new Set<string>();
  const kept: (AcceptedContradiction & { path: string })[] = [];
  for (const { issue, chunk, origin } of found) {
    if (signal?.aborted) {
      result.stopped = true;
      break;
    }
    const at = locateChunkLine(chunk, issue.line);
    if (!at) {
      result.rejected++;
      continue;
    }
    const outcome = await verify(input, ground, capability, { issue, chunk, origin }, result, call, signal);
    // 中止したときは、まだ確かめていない指摘を出さない
    if (!outcome) {
      result.stopped = true;
      break;
    }
    if (outcome.undecided) result.unverified++;
    const low = keepWithdrawnSpeechAsLow(issue, outcome, origin.source);
    if (!low && !outcome.keep) {
      result.withdrawn++;
      continue;
    }
    const done = { ...issue, path: input.path, line: at.line };
    const key = contradictionKey(done);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ ...done, ...(low ?? { note: outcome.undecided ? issue.note : appendVerifyNote(issue.note, outcome.explanation) }) });
  }

  result.findings = sortContradictions(kept).map((issue) => ({
    path: input.path,
    line: issue.line,
    original: issue.excerpt,
    target: issue.excerpt,
    suggestion: "",
    reason: issue.category,
    ...(issue.note ? { explanation: issue.note } : {}),
    confidence: issue.confidence,
    compare: [
      { label: "設定では", text: issue.settingSays },
      { label: "本文では", text: issue.textSays },
    ],
  }));
  return result;
}

/** 指摘1件だけを見て、本当に食い違いかを問い直す（本体の 6.10.5）。中止なら undefined */
async function verify(
  input: ContradictionInput,
  ground: ContradictionGround,
  capability: ContradictionCapability,
  { issue, chunk, origin }: { issue: AcceptedContradiction; chunk: Chunk; origin: Origin },
  result: ContradictionResult,
  call: ModelCall,
  signal?: AbortSignal
): Promise<VerifyOutcome | undefined> {
  const scope = knownAtScopeOf(issue, chunk);
  const user = buildContradictionVerifyUserPrompt({
    chapterLabel: input.label,
    chunk,
    issue,
    settingKnownAt:
      origin.source === "future"
        ? describeFutureKnownAt(issue, origin.facts.facts, scope)
        : describeKnownAt(ground.knownAt, issue.settingSays, scope, { smallModel: capability.smallModel }),
    smallModel: capability.smallModel,
    source: origin.source,
    ...(origin.source === "future" ? { futureFacts: origin.facts.facts } : {}),
  });
  try {
    result.calls++;
    return parseVerifyOutcome(await call({ system: CONTRADICTION_VERIFY_SYSTEM_PROMPT, user, schema: CONTRADICTION_VERIFY_SCHEMA, temperature: CONTRADICTION_VERIFY_TEMPERATURE, signal }));
  } catch {
    return signal?.aborted ? undefined : undecidedOutcome("検証できませんでした");
  }
}
