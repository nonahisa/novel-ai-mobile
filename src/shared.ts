/**
 * 本体（統合小説執筆環境の VS Code 拡張機能）と共有する部品の入口。
 *
 * **画面のコードは本体の部品をここから取る。** 本体のファイルを直に
 * あちこちから import すると、どの部品に頼っているかが散らばり、
 * 本体の版を上げたときに確かめる範囲が分からなくなる。
 *
 * 取り込み方は `package.json` の `novel-ai-assistant`（本体のタグを指す依存）。
 * **いつも本体と同じ版で取り込む**（作者の裁定 2026-11-04。`docs/引継ぎ書.md` 2章）。
 * 共有の部品をこちらで直さない。
 */
export {
  hasBodyHashFor,
  isPosted,
  parsePostingLedger,
  postedSites,
  postingEpisodeKey,
  checkedSiteEpisodeIdFor,
  foldAddedSites,
  siteWorkNumberFor,
  sitesNeedingRevision,
  unpostedSites,
  withPost,
  withRevision,
  type PostingEpisodeTarget,
  type PostingLedger,
} from "novel-ai-assistant/src/models/posting";
export {
  postingNotationTextHash,
  postingTextHash,
  postingBodyHash,
  postingTitleHash,
  postingTextHashes,
  postingUnitsOf,
} from "novel-ai-assistant/src/core/postingBodyHash";
/*
  AI への通信。本体の `fetchJson` をそのまま使う。中で読む `./fetchTimeouts` は、
  組み立ての段でモバイル版の `src/platform/fetchTimeouts.ts` へ差し替わる（`substitutions.ts`）
*/
export { fetchJson, type JsonRequest } from "novel-ai-assistant/src/ai/httpClient";
export { AIError } from "novel-ai-assistant/src/ai/types";
/** 縦中横にする半角の1〜2字（本体の規則をそのまま使う。右傍線の縦書き。引継ぎ書 237章） */
export { tcyRuns, type TcyRun } from "novel-ai-assistant/src/core/tateChuYoko";

/** 取り込んでいる本体の版（`vite.config.ts` が本体の package.json から埋める） */
export const SHARED_VERSION: string = __SHARED_VERSION__;

/*
  メニューの予定（設計書 4.4.1〜4.4.2）。「すべての機能」の名前は本体の詳細メニューと同じ字にする
  （相談の AI が名前で案内するため）ので、本体の木をそのまま読む
*/
export {
  ACTION_TREE,
  isItemVisibleInRuntime,
  type ActionGroup,
  type ActionItem,
  type ActionSection,
} from "novel-ai-assistant/src/core/actionTree";
/* 縦書きの試し：ルビ・傍点の表示と字数は本体と同じ決まりで */
export {
  rubyToHtml,
  INTERNAL_RUBY_SOURCE,
  INTERNAL_EMPHASIS_SOURCE,
} from "novel-ai-assistant/src/core/ruby";
export { countChars, formatCount } from "novel-ai-assistant/src/core/charCount";
/* 作品ごとのメモの印（本体 1.0.1〜。.aiwriter/config.json の memoMarkers。読むのは platform/memoMarkers.ts） */
export {
  DEFAULT_MEMO_MARKERS,
  MemoMarkersConfigError,
  MEMO_MARKER_DEFS,
  MEMO_MARKER_IDS,
  memoInsertOf,
  memoMarkerLabels,
  memoMarkersOf,
  memoMarkersOfConfigText,
  sameMemoMarkers,
  type MemoMarkerId,
  type MemoMarkers,
} from "novel-ai-assistant/src/core/memoMarkers";
/* 作品の設定（作品の長押し → 作品の設定。2026-11-21 作者の答え「形式・ジャンルも」）：作品の種類の定義と、メモの印を切り替える前に数える行 */
export { WORK_KINDS, parseWorkKind, resolveWorkKind, workKindDef, type WorkKindKey } from "novel-ai-assistant/src/core/workKind";
export { linesStartingWithMarkers } from "novel-ai-assistant/src/core/sceneMemo";
/*
  用語の色付け：索引（Aho-Corasick）・名前の広げ方・種類ごとの色は本体と同じものを使う
  （本体の決まり「画面ごとに違う色にしない」「索引の作り方を2つに分けない」）
*/
export {
  TermIndex,
  expandNameVariants,
  type TermEntry,
  type TermKind,
  type TermMatch,
} from "novel-ai-assistant/src/core/termIndex";
export { TERM_COLORS, type TermColorPair } from "novel-ai-assistant/src/core/termColors";
// シリーズでつないだ作品の語（本体の設計書 6.95.3）：関門と config の読み方は本体と同じものを使う
export { isPlainFolderName, isShareableRecord, parseSeriesConfig, seriesSourceTitle } from "novel-ai-assistant/src/core/seriesLink";
/*
  作品一覧（A）と話の一覧（B）：作品の走査（本体の `core/scanner.ts`）は vscode に頼るので、
  走査が使う vscode に触らない部品を同じ順に通す（`platform/workScan.ts`）。写さない
*/
export {
  acceptManuscriptEntry,
  isKnownNonManuscript,
  resolveManuscriptDirAsync,
  MANUSCRIPT_TREE_DEPTH,
  type EntryKind,
  type Listing,
} from "novel-ai-assistant/src/core/manuscriptFolderRule";
// 台本の書式への変換の前の写し（作品の直下の「以前のバージョン」。統合 1.16.0）。話に数えない
export { isPreviousVersionsPath } from "novel-ai-assistant/src/core/previousVersions";
export { nextChapterNumber, nextDatedName, nextUntitledName, parseEpisodeFileName, sanitizeFileName } from "novel-ai-assistant/src/core/episodeParser";
/*
  話の名前を変えたとき、パスで話を指す台帳を付け替える決まり（本体 1.0.38〜。`core/episodeRenumber.ts` が vscode を読まなくなった。
  サブタイトル案でファイル名を変える：2026-11-21 作者の答え「パソコンと同じにする」。`platform/episodeRename.ts`）
*/
export { renameUnnumberedSynopses, renumberBookPositions, renumberChapterSet, renumberPostingPosts, renumberTimelineEpisodes } from "novel-ai-assistant/src/core/episodeRenumber";
export { READINGS_DIRECTORY, readingDictionaryMoveConflictMessage } from "novel-ai-assistant/src/core/readingDictionaryPlace";
// 設定資料の名前の読み（本体の設計書 6.42.2）を読み上げに当てる（`platform/nameReadings.ts`）。IME の控えは使わない
export { mergeReadingSpans, nameReadingsFrom, nameReadingSpans } from "novel-ai-assistant/src/core/imeReading";
export {
  parseReadingDictionary,
  readingDictionaryFileName,
  readingSpansFor,
  type ReadingSpan,
} from "novel-ai-assistant/src/core/readingDictionary";
export { normalizeEpisodePath } from "novel-ai-assistant/src/models/chapter";
export { BOOK_DIR, BOOK_FILE, BOOK_SCHEMA_VERSION } from "novel-ai-assistant/src/models/book";
export { POSTING_FILE, POSTING_SCHEMA_VERSION } from "novel-ai-assistant/src/models/posting";
// あとから足した投稿先（ネオページ）の分けて置く形（引継ぎ書 406章）
export { POSTING_ADDED_SITES_VERSION, unfoldAddedSites } from "novel-ai-assistant/src/models/postingAddedSites";
export { TIMELINE_SCHEMA_VERSION } from "novel-ai-assistant/src/models/timeline";
export { findLatestEpisode } from "novel-ai-assistant/src/core/latestEpisode";
export { parseEpisodeMetadata } from "novel-ai-assistant/src/core/metadataParser";
export { collectedEpisodeIndexAt, collectedEpisodeStarts, parseCollectedFile } from "novel-ai-assistant/src/core/collectedFile";
export { isWorkInfoFile } from "novel-ai-assistant/src/core/workInfoFile";
export { inferChapterHint, toChapterHintNote } from "novel-ai-assistant/src/core/episodeChapterHint";
export { hasConflictMarkers as containsConflictMarkers, hasLongMarkerLines } from "novel-ai-assistant/src/core/conflictMarkers";
export { decodeBytes } from "novel-ai-assistant/src/core/textDecode";
export { countEpisodeChars, episodeBodyForCount } from "novel-ai-assistant/src/core/episodeCharCount";
export { addCounts, emptyCounts } from "novel-ai-assistant/src/core/charCount";
export { compareEpisodes } from "novel-ai-assistant/src/core/episodeOrder";
export { detectEol } from "novel-ai-assistant/src/core/eolAudit";
export { parsePlotMarkdown, updatePlotMarkdown, writtenPlotSections, type PlotSections } from "novel-ai-assistant/src/core/plotDoc";
export { isNoteStyleTarget } from "novel-ai-assistant/src/core/noteStyle";
export { matchWorkFormat, selectableWorkFormats, suggestWorkFormat, type WorkFormatDef, type WorkFormatKey } from "novel-ai-assistant/src/core/workFormat";
/* 形式・ジャンル（作品の設定。本体の `features/setPlotBasics.ts`）：投稿先ごとのジャンル体系 */
export { GENRE_SITES, formatGenres, listGenres, type GenreChoice, type GenreSite } from "novel-ai-assistant/src/core/genre";
export { CHAPTERS_FILE, CHAPTERS_SCHEMA_VERSION, assertUniqueStarts, findChapterStartingAt, parseChapterSet, withChapterStartingAt, type Chapter, type ChapterSet } from "novel-ai-assistant/src/models/chapter";
export { groupEpisodesByChapter, type ChapterGrouping } from "novel-ai-assistant/src/core/chapterGrouping";
export { collectedChapterLabel, episodeTitle, formatChapterLabel, episodeListLabel, isCollectedFile } from "novel-ai-assistant/src/core/episodeLabel";
export {
  AIWRITER_DIR,
  CONFIG_FILE,
  CONFIG_SCHEMA_VERSION,
  DEFAULT_MANUSCRIPT_DIR,
  DEFAULT_SETTINGS_DIR,
  PLOT_FILE,
  type CharCounts,
  type EpisodeFile,
} from "novel-ai-assistant/src/models/types";
// 話の一覧の印：話数の重複・欠番（本体の作品一覧と同じ点検）と、校閲中の鍵（引継ぎ書 69章）
export { checkWorkEpisodeNumbers, workEpisodeNumberMarks, type WorkEpisodeNumberReport } from "novel-ai-assistant/src/core/episodeNumberCheck";
export { episodeUnit } from "novel-ai-assistant/src/core/episodeLabel";
export { parseLockEvents, resolveLocks, lockOf, normalizeFile, acquireLockEvents, releaseLockEvents, LOCK_DIRECTORY, LOCK_FILE, type FileLock, type LockEvent } from "novel-ai-assistant/src/models/fileLock";
// クラウドの AI の鍵の形の確かめ（本体と同じ。引継ぎ書 71章）
export { validateApiKeyFormat } from "novel-ai-assistant/src/ai/types";
// 有料の AI へ送る前の確認の文言（本体のまま）と、手元の AI かの判定（引継ぎ書 72章）
export { paidUsageNotice, type PaidUsageNotice, type PaidUsageNoticeOptions } from "novel-ai-assistant/src/core/paidUsageNotice";
export { isLocalProviderId } from "novel-ai-assistant/src/core/localProviders";
// 機能ごとの AI の割り当て（本体 1.0.20 で vscode に頼らない部品に切り出された。引継ぎ書 74章）
export {
  ASSIGNABLE_FEATURES,
  ASSIGNABLE_FEATURE_LABELS,
  decideFeatureAI,
  withAssignment,
  withoutAssignment,
  type AssignableFeature,
  type FeatureAssignment,
  type FeatureAssignments,
} from "novel-ai-assistant/src/core/featureAssignment";

/* 設定資料の1件を読む（用語の色の語を作る。設計書 5.7。本体の views/termHighlight.ts の load と同じ語の作り方は platform/workTerms.ts） */
export { parseCharacter, type Character } from "novel-ai-assistant/src/models/character";
export { parseAbility, type Ability } from "novel-ai-assistant/src/models/ability";
export { parseLocation, type Location } from "novel-ai-assistant/src/models/location";
export { parseOrganization, type Organization } from "novel-ai-assistant/src/models/organization";

// 変換の候補に出す設定資料の語（`platform/workDictionary.ts`・`app/kanaCandidates.ts`）。語の選び方は本体の IME 辞書と同じ
export { buildDictionary, DICTIONARY_KIND_LABELS, type DictionaryEntry } from "novel-ai-assistant/src/core/imeDictionary";
export { createdAtOf, deriveWorkUid, workUidStateOf } from "novel-ai-assistant/src/core/imeCurrentWork";

/* 設定資料（E）を見る（読むだけ。`platform/workMaterials.ts`）：欄の並びと名前は本体の `settingsSummary.ts` の describe* と同じ */
export { membersOf } from "novel-ai-assistant/src/models/organization";
export { parseWorldItem, WORLD_CATEGORY_LABELS, type WorldItem } from "novel-ai-assistant/src/models/world";
export {
  emptyForeshadow,
  FORESHADOW_ID_PREFIX,
  FORESHADOW_SCHEMA_VERSION,
  foreshadowFileName,
  nextForeshadowId,
  parseForeshadow,
  type Foreshadow,
} from "novel-ai-assistant/src/models/foreshadow";
// 伏線の検知（本体の設計書6.35・P-25）：頼みの文・検算は本体のまま（`platform/foreshadowCheck.ts`）
export {
  buildForeshadowDetectPrompt,
  FORESHADOW_DETECT_SCHEMA,
  FORESHADOW_DETECT_SYSTEM_PROMPT,
  FORESHADOW_DETECT_TEMPERATURE,
} from "novel-ai-assistant/src/prompts/foreshadowDetect";
export {
  parseForeshadowDetectResult,
  parseForeshadowResolveResult,
  validateForeshadowCandidates,
  validateForeshadowResolutions,
  type KnownForeshadow,
} from "novel-ai-assistant/src/core/foreshadowValidation";
// 伏線の回収確認（P-26）
export {
  buildForeshadowResolvePrompt,
  FORESHADOW_RESOLVE_SCHEMA,
  FORESHADOW_RESOLVE_SYSTEM_PROMPT,
  FORESHADOW_RESOLVE_TEMPERATURE,
} from "novel-ai-assistant/src/prompts/foreshadowResolve";
export { targetsFor as foreshadowTargetsFor, toBrief as foreshadowBrief } from "novel-ai-assistant/src/core/foreshadowTargets";
export { lineHoldingQuote } from "novel-ai-assistant/src/core/relocateQuote";
export { normalizeForComparison } from "novel-ai-assistant/src/core/groundedEvidence";
export { FORESHADOW_STATUS_LABELS } from "novel-ai-assistant/src/core/ledgerProposalPlan";
export { formatChapters } from "novel-ai-assistant/src/core/settingsMarkdown";
export {
  KIND_LABELS,
  SETTINGS_KINDS,
  describeAbility,
  describeCharacter,
  describeLocation,
  describeOrganization,
  describeWorldItem,
  type SettingsKind,
} from "novel-ai-assistant/src/core/settingsSummary";

/*
  誤字脱字（段2。設計書 7章）：区切り・行番号・頼みの文・答えの読み方と確かめ・当て方は本体と同じものを使う。
  AI への頼みの部品（本体の ai/*Provider.ts）は vscode に頼るので借りられない（`platform/typoCheck.ts` で写す）
*/
export { withLineNumbers, locateChunkLine, type Chunk } from "novel-ai-assistant/src/core/chunker";
export { chunksOfEpisodeFile, episodeBodySources } from "novel-ai-assistant/src/core/episodeChunks";
export {
  buildTypoCheckPrompt,
  TYPO_CHECK_SCHEMA,
  TYPO_CHECK_SYSTEM_PROMPT,
  TYPO_CHECK_TEMPERATURE,
  TYPO_DICTIONARY_LIMIT,
} from "novel-ai-assistant/src/prompts/typoCheck";
export { parseTypoCheckResult, validateTypoIssues, looksArchaicText, type AcceptedTypoIssue } from "novel-ai-assistant/src/core/typoCheckValidation";
export { canCheckFixedInText, isFixedInText } from "novel-ai-assistant/src/core/findingFixedInText";
export { applyFindingToText, carriedAimOf, type CarriedAim, type LineEdit } from "novel-ai-assistant/src/core/findingApply";
// 同じ行に指摘・提案が2件あるときの付け替え（本体 1.15.2。設計書 6.96.5。`platform/sameLine.ts` が呼ぶ）
export { AMBIGUOUS_AI_REASON, LineEditJournal, SAME_LINE_OVERLAP_REASON, carryAroundDetection } from "novel-ai-assistant/src/core/lineEditJournal";
export { toOpenAIJsonSchema, toGeminiSchema } from "novel-ai-assistant/src/ai/jsonSchema";
// 推敲（段2。2026-11-18）：頼みの文・スキーマ・答えの読み方と確かめ・作品の作法・直さない語
export {
  buildProofreadPrompt,
  issueBudget,
  PROOFREAD_SCHEMA,
  PROOFREAD_SYSTEM_PROMPT,
  PROOFREAD_TEMPERATURE,
} from "novel-ai-assistant/src/prompts/proofread";
export {
  parseProofreadResult,
  validateProofreadIssues,
  locateProofreadIssue,
  sortProofreadIssues,
  type AcceptedProofreadIssue,
} from "novel-ai-assistant/src/core/proofreadValidation";
export { collectWorkStyle, buildStyleNote } from "novel-ai-assistant/src/core/workStyleFacts";
// 設定資料が同期でぶつかったときの、項目ごとの合わせ（作者の裁定 2026-10-01。`platform/settingsMerge.ts`）
export { decideSettingsConflict, isSettingsJsonPath } from "novel-ai-assistant/src/core/settingsConflictRule";
export { KEEP_WORD_SCHEMA_VERSION, isKeptWord, parseKeepWordSet, validateKeepWord, type KeepWord } from "novel-ai-assistant/src/models/keepWord";
// 異字同訓（本体 v1.10.0。設計書6.9.4・P-55）：拾い出し・使い分けの表・頼みの文・検算は本体のまま（モバイル版は流れだけ）
export { findIjiDokunCandidatesInFile, mixedIjiDokunGroups, narrowIjiDokunCandidates, type IjiDokunCandidate } from "novel-ai-assistant/src/core/ijiDokunScan";
export { parseIjiDokunChoiceSet, type IjiDokunChoice } from "novel-ai-assistant/src/models/ijiDokunChoice";
export { ijiDokunGroupById } from "novel-ai-assistant/src/core/ijiDokunTable";
export { ijiDokunFindingOf, parseIjiDokunAnswers, validateIjiDokunAnswers, type IjiDokunFinding } from "novel-ai-assistant/src/core/ijiDokunValidation";
export {
  buildIjiDokunJudgePrompt,
  buildIjiDokunJudgeSchema,
  IJI_DOKUN_BATCH_SIZE,
  IJI_DOKUN_JUDGE_SYSTEM_PROMPT,
  IJI_DOKUN_JUDGE_TEMPERATURE,
  type IjiDokunQuestion,
} from "novel-ai-assistant/src/prompts/ijiDokunJudge";
// プロット逸脱（本体の設計書6.10.2・P-11）：頼みの文・プロットの切り方・前後のあらすじ・検算は本体のまま（`platform/deviationCheck.ts`）
export {
  buildDeviationCheckPrompt,
  deviationBudget,
  DEVIATION_CHECK_SCHEMA,
  DEVIATION_CHECK_SYSTEM_PROMPT,
  DEVIATION_CHECK_TEMPERATURE,
  DEVIATION_TYPES,
  LIGHT_DEVIATION_TYPES,
  type DeviationType,
} from "novel-ai-assistant/src/prompts/deviationCheck";
export { describePlotTrim, deviationBodyOf, nearbyDeviationSynopses, trimPlotForDeviation } from "novel-ai-assistant/src/core/plotForDeviation";
export { parseDeviationResult, sortDeviations, validateDeviations } from "novel-ai-assistant/src/core/deviationValidation";
// 矛盾検知（本体の設計書6.10・P-12・P-12b）：材料の選び方・頼みの文・検算・1件ごとの確かめは本体のまま（`platform/contradictionCheck.ts`）
export {
  buildContradictionTermIndex,
  CARRY_OVER_DEFAULT_CHAPTERS,
  carryOverBodyText,
  createContradictionMaterial,
  type CarryOverBody,
  type ContradictionMaterial,
  type RelevantSettings,
} from "novel-ai-assistant/src/core/contradictionMaterial";
export {
  appendVerifyNote,
  buildContradictionPastSceneIndex,
  buildContradictionVerifyUserPrompt,
  describeKnownAt,
  knownAtScopeOf,
  selectContradictionPastScenes,
} from "novel-ai-assistant/src/core/contradictionAssembly";
export { buildFutureFacts, describeFutureKnownAt, type FutureFactEntry, type FutureFactsList } from "novel-ai-assistant/src/core/contradictionFutureFacts";
export {
  buildKnownAtIndex,
  contradictionKey,
  parseContradictionResult,
  sortContradictions,
  validateContradictions,
  type AcceptedContradiction,
  type KnownAtIndex,
} from "novel-ai-assistant/src/core/contradictionValidation";
export { keepWithdrawnSpeechAsLow, parseVerifyOutcome, undecidedOutcome, type VerifyOutcome } from "novel-ai-assistant/src/core/contradictionVerifyValidation";
export {
  buildContradictionCheckPrompt,
  CONTRADICTION_CATEGORIES,
  CONTRADICTION_CHECK_SCHEMA,
  CONTRADICTION_CHECK_SYSTEM_PROMPT,
  CONTRADICTION_CHECK_SYSTEM_PROMPT_STRICT,
  CONTRADICTION_CHECK_TEMPERATURE,
  LIGHT_CATEGORIES,
} from "novel-ai-assistant/src/prompts/contradictionCheck";
export { CONTRADICTION_VERIFY_SCHEMA, CONTRADICTION_VERIFY_SYSTEM_PROMPT, CONTRADICTION_VERIFY_TEMPERATURE } from "novel-ai-assistant/src/prompts/contradictionVerify";
export { pastSceneMaxChars, type PastSceneIndex } from "novel-ai-assistant/src/core/pastSceneSelect";
export { worldviewMaxChars } from "novel-ai-assistant/src/core/worldviewSelect";
export { buildStoryDateSources, describeStoryDates, readStoryDates, type StoryDate } from "novel-ai-assistant/src/core/storyCalendar";
export { describeChunkScope } from "novel-ai-assistant/src/core/chunker";
export { contradictionSpeechCheck } from "novel-ai-assistant/src/ai/capability";
// モデルの大きさで機能の重さを決める（本体と同じ境目。画面には出さない）
export { capabilityProfile } from "novel-ai-assistant/src/ai/capability";
export { inferTier } from "novel-ai-assistant/src/ai/types";
// 表記ゆれ検知（本体の設計書6.8.9。AI は使わない）：組の見つけ方・数え方は本体のまま（モバイル版は流れだけ。`platform/notationCheck.ts`）
export { detectNotationVariants, dialogueOnlySurfaces, type NotationOccurrence, type NotationSource, type NotationVariantGroup } from "novel-ai-assistant/src/core/notationVariants";
export { describeKoyobunReference } from "novel-ai-assistant/src/core/koyobunNotationTable";
export { DIGIT_WIDTH_FULL, DIGIT_WIDTH_HALF, digitWidthReplacement, isDigitWidthTarget, isFullWidthDigit, isHalfWidthDigit } from "novel-ai-assistant/src/core/digitWidth";
export { buildUniqueContext } from "novel-ai-assistant/src/core/uniqueContext";
export { describeTargetOrdinal, detectionLineOf, originalStartIn, targetOffsetIn } from "novel-ai-assistant/src/models/targetOffset";
// 作者が足した項目の定義（`設定/custom_fields.json`。設定資料の1件に出す。2026-11-21）
export { parseCustomFieldSet, fieldsFor, type CustomFieldDefinition, type CustomFieldSet } from "novel-ai-assistant/src/models/customField";
// 各話あらすじ（段2。2026-11-18）：台帳の形・差し込み・頼みの文・答えの確かめ・本文の分け方とハッシュ
export {
  SYNOPSIS_SCHEMA_VERSION,
  dedupeSynopsisEpisodes,
  emptySynopsisSet,
  findSynopsis,
  parseSynopsisSet,
  upsertSynopsis,
  type ChapterSynopsis,
  type ChapterSynopsisSet,
} from "novel-ai-assistant/src/models/synopsis";
export {
  SYNOPSIS_SCHEMA,
  SYNOPSIS_SYSTEM_PROMPT,
  SYNOPSIS_TEMPERATURE,
  buildSynopsisPrompt,
  synopsisPromptVersion,
  synopsisVersionIsCurrent,
  type SubtitleSuggestion,
} from "novel-ai-assistant/src/prompts/synopsis";
export { parseSynopsisResult, validateSynopsisResult } from "novel-ai-assistant/src/core/synopsisValidation";
export { splitEpisodeBodyParts } from "novel-ai-assistant/src/core/episodeBodyParts";
export { decodeByteFallback } from "novel-ai-assistant/src/core/byteFallback";
// 作品の題を変える（作品の長押し。2026-11-18）：設定ファイルの改行の形を読んだまま書く
export { detectJsonFileFormat, formatJsonForFile } from "novel-ai-assistant/src/core/jsonFileFormat";
// 執筆統計（I。2026-11-19）：字数の言い方だけ本体から。記録の読み方は `platform/writingStatsRead.ts`
// （本体の core/writingStats.ts は型を `import type` で読まず、このアプリの型検査〈verbatimModuleSyntax〉を通らない）
export { describeWrittenAmount } from "novel-ai-assistant/src/core/writingAmountText";
// ［…］→ 書き出し（2026-11-19 夜 作者の決定「投稿サイト向けの本文を写す」）：本体の「コピー（投稿サイト用）」と同じ変換
export { convertForPosting, noteCopyMessage } from "novel-ai-assistant/src/core/postingConvert";
export { longNarouRubyNotice, unescapedKeptNotice } from "novel-ai-assistant/src/core/narouRuby";
export { PAREN_RUBY_KEPT_FILE, parseParenRubyKeptSet, type ParenRubyKept } from "novel-ai-assistant/src/models/parenRubyKept";
export { postingCopyTargets, type PostingCopyTarget } from "novel-ai-assistant/src/core/postingCopyTargets";
export { extractEpisodeParts, postingCopySource } from "novel-ai-assistant/src/core/episodeCopy";
export { postingPageUrl, revisionPageUrl } from "novel-ai-assistant/src/core/postingSiteUrls";
export { postingDoubt, publishedByReaderStats, restsOnLine } from "novel-ai-assistant/src/core/postingDoubt";
export { nothingPostedToSave, withBaselinePosts } from "novel-ai-assistant/src/models/posting";
export { chapterFileBody } from "novel-ai-assistant/src/models/chapter";
export { synopsisFileBody } from "novel-ai-assistant/src/models/synopsis";
export { buildReadingPlan, isReadingMemoLine, READ_ALOUD_MEMO_TEXT, readingRangesOf, type ReadingSentence } from "novel-ai-assistant/src/core/readAloud";
export { notationModeFor, NOTATION_RULES, type NotationMode } from "novel-ai-assistant/src/core/manuscriptRender";
export { postingSiteInfo, siteProfile, type PostingSiteId } from "novel-ai-assistant/src/models/posting";
/*
  横の板の「校正・メモ」（2026-11-20 夜 作者の答え「本体と同じく位置の順に1列」）：付箋の拾い方と、
  編集者の提案と決定の突き合わせは本体と同じものを使う（`app/noteBoard.ts`・`platform/editorProposals.ts`）
*/
export { parseMemos, removeMemoLine, type SceneMemo } from "novel-ai-assistant/src/core/sceneMemo";
export { buildHandProposal, describeDecisionCounts, handProposalTarget, isOpinionOnly, locateProposal, proposalId, resolveProposals, summarizeDecisions, type Proposal, type ProposalDecisionStatus, type ProposalLine, type ProposalView } from "novel-ai-assistant/src/models/proposal";
// 設定資料の1件を本文から読み直す（本体の［AIで再読込］と同じ頼み・検算・反映。2026-11-22）
export {
  MISATTRIBUTED_KEY,
  SETTINGS_ENRICH_TEMPERATURE,
  SETTINGS_ENRICH_VERSION,
  buildEnrichPrompt,
  buildEnrichSchema,
  enrichableFields,
  type EnrichableField,
} from "novel-ai-assistant/src/prompts/settingsEnrich";
export { SETTINGS_ASSISTANT_SYSTEM_PROMPT } from "novel-ai-assistant/src/prompts/settingsChat";
export {
  checkEnrichProposals,
  describeEnrichTarget,
  misattributedAllowedFields,
  otherRecordNamesFor,
  parseEnrichResult,
  searchTermsFor,
  type EnrichProposal,
  type EnrichRecord,
} from "novel-ai-assistant/src/core/settingsEnrichCheck";
export { collectMentionExcerpts, type ExcerptSource, type MentionExcerpt } from "novel-ai-assistant/src/core/mentionExcerpts";
export { excerptSourcesOfEpisode, type ExcerptEpisode } from "novel-ai-assistant/src/core/excerptSourceOf";
export { knownChaptersOf } from "novel-ai-assistant/src/core/chapterCitations";
export {
  insertMisattributedValue,
  parseMisattributedValues,
  planMisattributedRecord,
  resolveMisattributedDestination,
  type MisattributedDestination,
  type MisattributedValue,
} from "novel-ai-assistant/src/core/misattributedValues";
export { enrichForeignNarratorOf, workNarratorContextOf, type WorkNarratorContext } from "novel-ai-assistant/src/core/sceneNarrators";
// 語り手の取り違えを移す案（設計書6.5.12。本体 v1.0.44 で core へ移った部品）
export {
  applyNarratorMoves,
  describeNarratorMove,
  findNarratorMoves,
  type NarratorMoveChoice,
  type NarratorMoveItem,
  type NarratorMoveOutcome,
} from "novel-ai-assistant/src/core/narratorMoves";
export {
  describeDiscardedUpdatesNotice,
  describeMoveOutcome,
  NARRATOR_MOVE_PREFIX,
  narratorMoveChoicesOf,
  staleCharacterUpdates,
  type StaleUpdateCandidate,
} from "novel-ai-assistant/src/core/narratorMoveChoices";
export { PENDING_DIR, readKind as readPendingKind, unwrapPendingCharacter } from "novel-ai-assistant/src/core/pendingUpdateFormat";
export {
  applyAbilityEdits,
  applyCharacterEdits,
  applyLocationEdits,
  applyOrganizationEdits,
  applyWorldItemEdits,
  toRecordEdits,
  formatAliasReadingsForEdit,
  formatRelationsForEdit,
  formatLocationRelationsForEdit,
  describeLocationRelationEditHint,
  SettingsEditError,
  CUSTOM_FIELD_PREFIX,
  type RecordEdits,
} from "novel-ai-assistant/src/core/settingsEdit";
// 設定資料を手で直す欄（［設定資料］→ 1件 →［直す］。本体の設定資料パネルと同じ形）
export { formatDwellingsForEdit } from "novel-ai-assistant/src/core/characterDwelling";
// 地の文の語り手の印（本体 v1.10.0。設計書6.5.9）：欄の書き方・読み方・欄を出すかの決まりは本体のまま
export { formatNarratorChaptersForEdit, hasNarratorMark } from "novel-ai-assistant/src/core/narratorMark";
export { showsNarratorField } from "novel-ai-assistant/src/core/narratorFieldShown";
export { SUMMARY_MAX_CHARS } from "novel-ai-assistant/src/core/summaryLimit";
export { WORLD_CATEGORIES } from "novel-ai-assistant/src/models/world";
export { blankMemoLines, memoLineMask } from "novel-ai-assistant/src/core/sceneMemo";
export { parseAbilitySystem, emptyAbilitySystem, ABILITY_SCHEMA_VERSION, type AbilitySystem } from "novel-ai-assistant/src/models/ability";
export { CHARACTER_SCHEMA_VERSION, characterFileName } from "novel-ai-assistant/src/models/character";
export { NEW_JSON_FILE_FORMAT } from "novel-ai-assistant/src/core/jsonFileFormat";
export { ORGANIZATION_SCHEMA_VERSION } from "novel-ai-assistant/src/models/organization";
export { LOCATION_SCHEMA_VERSION } from "novel-ai-assistant/src/models/location";
export { WORLD_SCHEMA_VERSION } from "novel-ai-assistant/src/models/world";
// 人物相関図の材料（設計書6.38。AI を使わない。設定資料の1件 → 関係を見る）
export { buildRelationGraph, type RelationEdge } from "novel-ai-assistant/src/core/relationGraph";
// コミュニティ（Discord）の招待の URL（本体と同じ1つ。［ほか］→ ヘルプ → コミュニティ（Discord））
export { BUG_REPORT_CHANNEL_URL, COMMUNITY_DISCORD_URL } from "novel-ai-assistant/src/core/community";
/*
  障害報告用の記録（本体 設計書 8.5。core/issueReport.ts）。組み立てと伏せ方は本体のものをそのまま使う。
  モバイル版が足すのは、失敗の記録（`platform/failureLog.ts`）と、環境の行と、渡し方だけ
*/
export {
  buildIssueReport,
  makeIssueReportId,
  ISSUE_REPORT_RANGES,
  type IssueReport,
  type IssueReportInput,
} from "novel-ai-assistant/src/core/issueReport";

/*
  ローカルLLM（作者のパソコンの Ollama・LM Studio。引継ぎ書 221章）：頼みの本体を作る・答えを読む・モデル情報を読む部品は本体のもの
  （統合 v1.4.1 で vscode に頼らない形に切り出された。通信と設定は持たない。送るのはモバイル版の `platform/localCallers.ts`）
*/
export {
  buildOllamaChatBody,
  decideNumCtx,
  effectiveContextWindow,
  isGenerationModel,
  isModelLoadFailure,
  parseOllamaChatResponse,
  parseOllamaShow,
  parseOllamaTags,
  UNKNOWN_CONTEXT_WINDOW,
  type OllamaShowInfo,
} from "novel-ai-assistant/src/core/ollamaChat";
export {
  buildLmStudioChatBody,
  isLmStudioEmbeddingModel,
  parseLmStudioChatResponse,
  parseOpenAiModelEntries,
} from "novel-ai-assistant/src/core/lmstudioChat";
export { resolveTokensPerChar } from "novel-ai-assistant/src/core/sizeBudget";
/** 編集者モード（設計書 13章）：作品フォルダーの印・編集部の置き場・手順の並び（本体の core。vscode に頼らない） */
export { EDITING_HOME_FOLDER, EDITING_SITE_FILE, EDITOR_SHARE_MANIFEST_FILE, LEDGER_DIRECTORY, changesOutsideLedger, describeLockRange, mergeProposalJsonl } from "novel-ai-assistant/src/core/editingRepo";
export { workModeFromMarks, type FolderMarkState } from "novel-ai-assistant/src/core/editorMode";
export { EDITOR_STEP_DEFS } from "novel-ai-assistant/src/core/stepDefs";
/** 編集部の台帳へ足す行（本体 1.14.7 で core へ移った。設計書 13.6。段 4-3〜） */
export { isAppendOnlyPath } from "novel-ai-assistant/src/core/mergePreview";
export { appendJsonlBytes, jsonlText } from "novel-ai-assistant/src/core/jsonlAppend";
// 話を開いたときに、編集者の鍵の台帳を取りに行くか（`platform/editorLockRefresh.ts`）
export { LOCK_REFRESH_INTERVAL_MS, decideLockRefresh } from "novel-ai-assistant/src/core/lockRefreshPolicy";
export { reviewLockBannerText, reviewLockDetail, reviewRangeNotifyFailedMessage, reviewRangeStartedMessage } from "novel-ai-assistant/src/core/reviewLockMessages";
// 編集者の提案を、届いたときの行の文で探す（本体 1.15.8。設計書 6.96.5。`platform/sameLine.ts`・`platform/editorProposals.ts` が呼ぶ）
export { arrivalLineOf, locateProposalLine, proposalLineNeedsLookup } from "novel-ai-assistant/src/core/proposalLineShift";
export { decisionLinesOf, parseProposalLines, proposalLinesOf, withFreeId } from "novel-ai-assistant/src/core/proposalLines";
export { handProposalCategory, handProposalHistory, handSelectionOf, isOpinionOnlyAnswer, matchesSavedText, quoteHandTarget, type HandProposalKind } from "novel-ai-assistant/src/core/handProposalRules";
export { editHistoryEntry } from "novel-ai-assistant/src/core/editHistoryFormat";
/** 作者の側：編集用の写しとの行き来（設計書 13.5.1。段 4-6） */
export { parseEditingSite, parseEditingSiteRecord, withEditingSite, editingSiteFileText, type EditingSite } from "novel-ai-assistant/src/core/editingSiteText";
export { githubComRepoRef, type GithubRepoRef } from "novel-ai-assistant/src/core/githubRepoRef";
export { pickIncomingEditorLines } from "novel-ai-assistant/src/core/editHistoryFormat";
export { SHARED_FILES, replacedDirectories } from "novel-ai-assistant/src/core/editingRepo";
export { editorLockedFiles, hasLockedUnder, isInsideRecoveryDirectory, isLockedFile, nextShareManifest, parseShareManifest, shareManifestText, splitPreviousManifest } from "novel-ai-assistant/src/core/editorShareRules";
// 単話プロットを書きながら見る（2026-12-12。引継ぎ書 318章）。置き場は `設定/episode-plots/第N話.md`
export { parseEpisodePlot, type EpisodePlotDoc } from "novel-ai-assistant/src/core/episodePlotDoc";
export { EPISODE_PLOTS_DIR, episodePlotFileName } from "novel-ai-assistant/src/core/resumeSheet";
export { manuscriptEpisodePlotChapter } from "novel-ai-assistant/src/core/episodePlotOrder";
// 表記ゆれの助言（どちらへ揃えるかを AI に1回訊く。2026-12-12。引継ぎ書 320章）：頼みの文と検算は統合のまま。材料の組み方は `platform/notationAdvice.ts`
export {
  buildNotationAdvicePrompt,
  buildNotationAdviceSchema,
  NOTATION_ADVICE_EXCERPT_MAX_CHARS,
  NOTATION_ADVICE_EXCERPTS_PER_FORM,
  NOTATION_ADVICE_SYSTEM_PROMPT,
  NOTATION_ADVICE_TEMPERATURE,
  notationAdviceChoices,
  type NotationAdviceGroup,
} from "novel-ai-assistant/src/prompts/notationAdvice";
export { notationMaterial } from "novel-ai-assistant/src/core/notationAdviceMaterial";
export { parseNotationAdvice, type NotationAdvice } from "novel-ai-assistant/src/core/notationAdviceValidation";
// AIに相談（本体の相談パネル・P-21。`docs/AIに相談の調べ.md`）：本文の切り出しは本体のまま。頼みの文は `prompts/workChat.ts` が
// vscode の型に届くので借りられず、`platform/consult.ts` に置く（本体と同じ文になるかを `consult.test.ts` が照らす）
export { buildExcerpt } from "novel-ai-assistant/src/core/chatContext";
// 位置関係の照合（AI を使わない。`platform/locationCheck.ts`）：含む関係の輪・方角・距離の食い違い。判定も、本文のどの行に置くかも本体のまま
export {
  buildLocationResolver,
  findLocationInconsistencies,
  placeLocationInconsistencies,
  recordIssueOf,
  regionStatement,
  type LocationRecordIssue,
} from "novel-ai-assistant/src/core/locationConsistency";
/*
  資料の抽出（人物・場所・能力・組織・世界観。`platform/materialExtract.ts`）。頼みの文・答えの確かめ・同じ人物の見分け・在る資料との
  合わせ方は、全部本体のもの（写しを作らない）。1回の答えに5種類が全部入るので、種類ごとに頼まない（本体と同じ）
*/
export {
  BASE_SYSTEM_PROMPT as EXTRACT_SYSTEM_PROMPT,
  CHARACTER_EXTRACT_SCHEMA as EXTRACT_SCHEMA,
  CHARACTER_EXTRACT_TEMPERATURE as EXTRACT_TEMPERATURE,
  buildCharacterExtractPrompt as buildExtractPrompt,
  CHARACTER_EXTRACT_VERSION as EXTRACT_VERSION,
  type CharacterExtractResult as ExtractAnswer,
} from "novel-ai-assistant/src/prompts/characterExtract";
export { parseResult as parseExtractAnswer } from "novel-ai-assistant/src/core/characterExtractionValidation";
export {
  ExtractionReplay,
  initialAbilityTermOf,
  planCharacterSave,
  planSettingsMerge,
  type ExtractionBaseline,
} from "novel-ai-assistant/src/core/externalExtractMerge";
export { SettingsExtractionCollector } from "novel-ai-assistant/src/core/settingsExtractionCollect";
export { buildKnownCharacterNamesForPrompt } from "novel-ai-assistant/src/core/knownCharacterNames";
export { extractNarratorNotesFor } from "novel-ai-assistant/src/core/sceneNarrators";
export { mergeAdjacentChunks } from "novel-ai-assistant/src/core/chunker";
export { diffCharacter, type FieldChange } from "novel-ai-assistant/src/core/characterDiff";
export { diffSettingsRecord } from "novel-ai-assistant/src/core/pendingSettingsMerge";
export { abilityFileName, emptyAbility, nextAbilityId, normalizeAbilityName } from "novel-ai-assistant/src/models/ability";
export { locationFileName, emptyLocation, nextLocationId, normalizeLocationName } from "novel-ai-assistant/src/models/location";
export { organizationFileName, emptyOrganization, nextOrganizationId, normalizeOrganizationName } from "novel-ai-assistant/src/models/organization";
export { worldItemFileName, emptyWorldItem, nextWorldItemId, normalizeWorldItemName } from "novel-ai-assistant/src/models/world";
export { emptyCharacter, nextCharacterId } from "novel-ai-assistant/src/models/character";
export { normalizeName as normalizeCharacterName } from "novel-ai-assistant/src/core/characterMerge";
export { isFatalProviderFailure } from "novel-ai-assistant/src/ai/types";
export { describeSharedFirstPersonNotices, findSharedFirstPersonNotices } from "novel-ai-assistant/src/core/sharedFirstPersonNotice";
export {
  DUPLICATE_ID_FOLDERS,
  DUPLICATE_ID_SINGLE_FILES,
  filesBlockingRepair,
  findDuplicateIds,
  findIdReferences,
  firstMadeMember,
  groupKey,
  likelySameRecord,
  memberByRecordedName,
  mentionsId,
  parseRepairNote,
  planDuplicateIdRepair,
  resumeNotedRepair,
  sameNameElsewhere,
  unreadableDuplicates,
  type DuplicateIdFile,
  type DuplicateIdGroup,
  type DuplicateIdMember,
  type DuplicateIdPlan,
  type DuplicateIdRepairNote,
  type IdReference,
  type NotedGroup,
  type PlannedChange,
} from "novel-ai-assistant/src/core/duplicateIds";
export { applyNoteFormat, noteFormatRefusal, type NoteFormatRequest } from "novel-ai-assistant/src/core/noteSurface";
// 同じ人物の確認（D0166。`platform/samePeople.ts`）：だれを並べるか・何をどう書くかは本体のまま
export { describeGroupClues, findDuplicateGroups } from "novel-ai-assistant/src/core/characterDuplicateGroups";
export { applyCharacterGroup, type GroupApplied, type GroupChoice } from "novel-ai-assistant/src/core/characterGroupDecision";
export { distinctPairRefusal, planDistinctPair } from "novel-ai-assistant/src/core/characterSeparate";
export { unifyCharacters } from "novel-ai-assistant/src/core/characterUnify";
