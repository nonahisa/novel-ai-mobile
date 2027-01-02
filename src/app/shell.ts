import { conflictNameOf, episodeNameOf, isEpisodeFileName, materialKindOf, recordName } from "../platform/paths";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { defaultUpdateFetch, fetchLatestTicket } from "../platform/appUpdate";
import { AppUpdateNative, installUpdate, snapshotSettings } from "../platform/appInstaller";
import { mountUpdateScreen, runAutoUpdateCheck, type UpdateDeps } from "./updateScreen";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { createTrialLog } from "./trialLogFile";
import { SHARED_VERSION } from "../shared";
import { CapacitorFileStore, onStoreChange, setDeletionRecorder } from "../platform/capacitorFileStore";
import { createDeletedRecorder } from "../platform/deletedPaths";
import { createWorkListCache, type WorkListCache } from "../platform/workListCache";
import { createSharedCount, type SharedCount } from "../platform/sharedCount";
import { forgetLineChecked } from "../platform/postingLine";
import type { FileStore } from "../platform/fileStore";
import { readTextFile, setBodyWriteGuard, type TextFileContent } from "../platform/textFile";
import { lockOfFile, reviewLockGuard, reviewLockNoticeFor } from "../platform/reviewLockGate";
import { createEditorLockRefresher, isUnderReview } from "../platform/editorLockRefresh";
import { mountCheckPage } from "./checkPage";
import { editContextSupport, type Orientation } from "./editContextModel";
import { mountEditContextPane, type EditContextPane } from "./editContextPane";
import { SINK_TRIAL_KEY, mountImeSinkPane, readSinkTrial, type SinkTrial } from "./imeSinkPane";
import { mountEditablePane } from "./editablePane";
import { mountComposedPane, type ComposedPane } from "./composedPane";
import {
  SAMPLE_TERM_INPUT,
  TERM_KINDS,
  TERM_KIND_LABELS,
  buildTermIndex,
  findTermSpans,
  termColorCss,
  type TermInput,
} from "./termHighlight";
import { localPendingStore, readPending, type PendingStore } from "../platform/githubPending";
import { TABS, TRIAL_ITEMS, allActions, hiddenActions, searchActions, type PlannedTab, type ScreenId } from "./menuPlan";
import { revealInBox } from "./fitToVisible";
import { NOT_BUILT_MESSAGE, escapeHtml, itemButton, renderActionRows, renderAppBar, renderTab, renderTabBar } from "./menuScreen";
import {
  DRAFT_PATH,
  SAMPLE_TEXT,
  TRIAL_PREFS_KEY,
  countLabel,
  loadDraft,
  parseTrialPrefs,
  previewHtml,
  saveDraft,
  saveFailureMessage,
  type TrialPrefs,
} from "./tategakiDraft";
import { askChoice, askOrLater, askText, chooseFrom, chooseMany, coverScreen, tell } from "./dialog";
import { checkEpisodeName, createEpisode, manuscriptFileNames, suggestEpisodeName } from "./newEpisode";
import { planChapter, saveChapter } from "./newChapter";
import { applyBodyFont, applyBodySize, DEFAULT_BODY_SIZE, parseBodyFont, readBodyFont, readBodySize, renderBodyFontSection, renderBodySizeSection, steppedBodySize, updateBodySizeSection, writeBodyFont, writeBodySize } from "./bodyFont";
import { renameWork } from "../platform/workRename";
import { openWorkSettings } from "./workSettingsMenu";
import { mountForeshadowList } from "./foreshadowListScreen";
import { mountNotation } from "./notationScreen";
import { acceptBulk, bulkGroupsOf, followBulkRecords, readBulkRecords, renderBulkRows, undoBulk, type BulkGroup } from "./bulkAccept";
import { followRenameOnDevice } from "./episodeRenameFollow";
import { RENAMING_TEXT, editableEpisodeName, renameEpisodeWithLedgers, typedEpisodeFileName, typedNameProblem } from "../platform/episodeRename";
import { createWritingRecorder, type WritingRecorder } from "../platform/writingStatsRecord";
import { deviceId as readDeviceId } from "../platform/deviceSettings";
import { readWorkSeries, seriesNeighbors, writeWorkSeries } from "../platform/workSeries";
import { checkRemovable, removeWorkFolder } from "../platform/workRemove";
import { buildUnsentExport, unsentExportName } from "../platform/editorWorkExport";
import { placeTextFile } from "./placeTextFile";
import { watchLongPress } from "./longPress";
import { registerForeshadow, type RegisterForeshadowDeps } from "./foreshadowAccept";
import { dismissProposal } from "./dismissProposal";
import { keepProposalWord, mountKeepWords, type KeepWordDeps } from "./keepWordScreen";
import { finishMemo } from "./memoDone";
import { mountOrphanDrafts } from "./orphanDrafts";
import { createDraftJournal, shouldRestore } from "./draftJournal";
import { findWorkRoots, listWorks, readWorkLayout, scanWorkFolder, scanWorkItem, type ScanOptions, type ScannedWork, type WorkListItem } from "../platform/workScan";
import { readRevisedEpisodes, readUnpostedEpisodes } from "../platform/postingUnposted";
import { classifyWorks, isEditorWork, readEditorMode, readEditorShareEnabled, rememberEditorWork } from "../platform/editorWorkspace";
import { joinAsEditor, joinResultText, readInvitations } from "../platform/editorJoin";
import { EDITING_HOME_FOLDER, EDITOR_SHARE_MANIFEST_FILE, LEDGER_DIRECTORY, describeDecisionCounts, describeLockRange, isOpinionOnly, reviewRangeNotifyFailedMessage, reviewRangeStartedMessage, summarizeDecisions, type ProposalView } from "../shared";
import { EDITOR_PROPOSALS_PATH, acceptEditorProposalInFile, acceptMarkersFor, decideEditorProposal, decisionFailedText, placeDetectedProposal, readEditorProposals } from "../platform/editorProposals";
import { collectNoteGroups, renderNoteFocus, renderNoteGroups, type NoteGroup } from "./noteTab";
import { nextAction } from "../platform/githubCommitApi";
import { copyRepoOf, mergeCopyLedgers, newProposalCount, readAuthorProposals, readCopyFile, readCopyLedgers, readEditingSite, unreturnedDecisionCount } from "../platform/editorCopy";
import { shareFailureText, shareWithEditor } from "../platform/editorShare";
import { editorHeadline, nextAfterDecision, noteKey } from "./noteBoard";
import { locksHeldBy, readWorkLocks, releaseLockAsAuthor, releaseOwnLocks, takeReviewLocks } from "../platform/editorLedger";
import { toStorePath } from "../platform/paths";
import { renderEditorMenu } from "./editorMenu";
import { mountEditorModeScreen } from "./editorModeScreen";
import { readWorkWritingDays, statsDayKey, writingSummary } from "../platform/writingStatsRead";
import { renderWritingStats, todayLineHtml, type WorkWriting } from "./writingStatsView";
import { lastCommitTime, lastCommitTimeCached } from "../platform/git";
import { dayLabel, libraryWorkUnsent, revisedEpisodeLabel, syncFlag, unpostedEpisodeLabel, unpostedWorkFlag, workSummary, type Undecided } from "./workListView";
import { createGitFs, CapacitorGitFsBackend } from "../platform/gitFs";
import { countedState, latestUnsentTime, readWorkSync, workRepo, type WorkSyncState, type WorkSyncView } from "../platform/workSync";
import { libraryOf, renderEpisodeList, renderWorkError, renderWorkList } from "./workScreens";
import { LearningFlow } from "./learningFlow";
import { UserDictionary } from "../platform/userDictionary";
import { mountUserDictionary } from "./userDictionaryScreen";
import { keyboardConversion, workUidOf } from "./keyboardConversion";
import { EDITOR_BLOCKED_TEXT, mountEpisodeScreen, readCompositionLine, readLeftLineTermColors, writeCompositionLine, writeLeftLineTermColors } from "./episodeScreen";
import { renderLocalOnlyScreen, renderSyncScreen, type SyncAccess } from "./syncScreen";
import { KEPT_LABEL, deletedLabel, keptDeleteQuestion, keptNotice, keptWhen, renderKeptList, renderKeptView, type KeptSide } from "./keptScreen";
import { deleteKept, isKeptPath, listKept, readKept, readKeptPath, type KeptContent, type KeptFile } from "../platform/keptFiles";
import { applyFailureText, firstPicks, renderConflictView, renderFieldsView, renderRecordView, theirsQuestion, type ConflictView, type OtherName } from "./conflictScreen";
import { askedFields, resolveFields, type FieldChoice, type FieldSide } from "../platform/settingsFields";
import { isSettingsJsonPath } from "../platform/settingsMerge";
import { hasIncoming, type ConflictChoice, type ConflictMaterial } from "../platform/syncConflict";
import { fetchGithubLogin, pickGithubClientId, mountGithubScreen, readGithubUser, writeGithubUser, type GithubUser } from "./githubScreen";
import { createTouchedRecorder } from "../platform/touchedPaths";
import { createAutoFetch } from "./autoFetch";
import { PULL_READY_PX, PULL_REFRESH_OFFSET_PX, pullAngle, pullOffset, refreshWorks, watchPullDown } from "./pullRefresh";
import { syncAllWorks } from "./syncAll";
import { leaveNotice, takeNotice } from "./arrivalNotice";
import { toastTime } from "./toastTime";
import { checkLocations, locationCheckText } from "../platform/locationCheck";
import { MASS_DELETE_KEEP, MASS_DELETE_RESTORE, MASS_DELETE_SEND, massDeletionCount, massDeletionQuestion, type MassDeletion } from "../platform/massDelete";
import { mountSamePeople } from "./samePeopleScreen";
import { materialsHash, mountMaterialsScreen, samePeopleHash } from "./materialsScreen";
import { usesOwnKeyboard } from "./kanaKeys";
import { mountMaterialExtract } from "./materialExtractScreen";
import { mountMaterialEnrich } from "./materialEnrichScreen";
import { mountMaterialEdit } from "./materialEditScreen";
import { mountSameIdRepair, noteRepaired, showRepairNotice } from "./sameIdRepairScreen";
import { AIWRITER_DIR } from "../shared";
import { KIND_OF_DIRECTORY } from "../platform/sameIdRepair";
import { readStoppedRepair } from "../platform/sameIdStore";
import { createNewWork, newWorkResultText, repoNameProblem } from "../platform/newWork";
import { createLocalWork, linkResultText, linkWorkToGithub } from "../platform/localWork";
import { choosePlace } from "./placeDialog";
import { journalPathsFor } from "./draftJournal";
import { BACKUP_LABEL, backupPicker, mountBackup } from "./backupScreen";
import { forgetExport, placeZipFile, readLastExport, rememberExport } from "./placeZipFile";
import { lostFlagHtml, mountLost, mountLostZip, renderLostNotice, type LostDeps } from "./lostScreen";
import { isRecoveryPath } from "../platform/workPush";
import { checkStories, countLost, settleAfterPush, type LostStory } from "../platform/storyRoll";
import { countUnsaved, listWorkFiles, missingStories, workZipName, zipFolderName, zipWork } from "../platform/workZip";
import { DeviceFontShelf } from "../platform/fontShelf";
import { CLOUD_PROVIDERS, checkApiKey, keyCheckText, saveApiKey, validateApiKeyFormat, type CloudProviderId } from "../platform/aiKeys";
import { loadUsableAis, localMachinesOf, type AiProviderId } from "../platform/usableAi";
import { keyPrompt, LOCAL_ADDRESS_PROMPT, removeQuestion, renderAiScreen, renderAssignmentSections, renderKeyRows, renderLocalRows, renderLocalSection, type KeyRow, type LocalRow } from "./aiScreen";
import { checkLocalAi, LOCAL_AI_KIND_LABELS, LOCAL_MACHINES_KEY, localAiCheckText, localAiLabel, parseLocalAddress, readLocalMachines, replacedBy, withLocalMachine, withoutLocalMachine, type LocalAiKind } from "../platform/localAi";
import { PAID_ASSIGN_NOTICE, describeChoice, featureRows, readAiChoices, saveDefaultChoice, saveFeatureChoice } from "../platform/aiAssignment";
import { DeviceSettings, capacitorPreferencesBackend } from "../platform/deviceSettings";
import { forgetConsult } from "./consultSession";
import { dropFormDrafts } from "./formDraft";
import { addKept, keptShown } from "./keptNotice";
import { markAiOff, pressAiOff, readAiBlocks, type AiAction, type AiBlock } from "./aiReach";
import type { AssignableFeature } from "../shared";
import { MINCHO_FONT, downloadFont, readVerifiedFont, useFont } from "../platform/fontDownload";
import { Rittoku } from "../platform/rittoku";
import { ENGINE_LICENSE_FILE, FONT_FAILURE, renderDisplayScreen, renderFontRow, renderLicenses, renderLineSection, type FontView } from "./displayScreen";
import { isHalfImported } from "../platform/halfImport";
import { importWork, importedRoots, listGithubRepos, restoreAsides, settleAsides, progressLabel, type GithubRepo, type ImportResult } from "../platform/workImport";
import { importResultText, renderImportView, type ImportView } from "./importScreen";
import { DeviceSecretVault, GITHUB_TOKEN_SECRET, MemorySecretVault, type SecretVault } from "../platform/secretVault";
import {
  chooseConflict,
  fetchWork,
  githubIdentity,
  ledgerOutsideChanges,
  readIncomingView,
  type IncomingView,
  outcomeText,
  outsideLedgerText,
  sendLedger,
  pushMessage,
  readChangeSender,
  readConflictMaterial,
  readRepoTarget,
  sendWork,
  type SyncOutcome,
  isSyncing,
} from "../platform/workSyncRun";
import { REMOTE_QUESTIONS, REMOTE_QUESTION_BUTTONS, type RewoundKind } from "../platform/rewoundRemote";
import { keptDeletedHere, listDeleted, wasSynced, planRestore, restoreDeleted, restoredText } from "../platform/restoreDeleted";
import { rescueLostFiles, rescueQuestion, type RescueResult } from "../platform/rescueLost";
import { noteFailure } from "../platform/failureLog";
import { mountIssueReportScreen } from "./issueReportScreen";
import { mountAloudSettings } from "./aloudSettings";
import { deviceSpeaker } from "../platform/speech";
import { nativePostForm } from "../platform/githubDeviceFlow";
import { applyLook, parseLook, readLook, renderLookSection, writeLook } from "./look";
import { applyColorScheme, parseColorScheme, readColorScheme, renderColorSchemeSection, writeColorScheme } from "./colorScheme";
import { syncStatusBar } from "../platform/statusBarStyle";
import { PROPOSALS_CHANGED, followLineText, readProposals, renderEntrySheet, renderTypoEntry, withoutProposal, replaceLocationProposals, writeProposals, type TypoProposal } from "./typoProposals";
import { openCount } from "./fixedByHand";
import { episodeName, mountTypoRun } from "./typoScreen";
import { mountProofreadSuite, readSuiteChoice } from "./proofreadSuite";
import { mountSynopsisRun } from "./synopsisScreen";
import { applyOutcomeText, applyProposal } from "../platform/applyProposal";
import { CONFIG_UNREADABLE_REASON, UNSURE_TARGET_REASON, SAME_LINE_OVERLAP_REASON, setLineChangeFollower } from "../platform/sameLine";
import { lineAfter } from "../platform/applyBulk";
import { readLastEpisode, readRecentEpisodes, readWrittenEpisodes, rememberLastEpisode, rememberWrittenEpisode, renderWriteLead, type LastEpisode, type TimedEpisode } from "./lastEpisode";
import { readResumeEpisode, setResumeEpisode, shouldResumeEpisode } from "./episodeCaret";

/**
 * アプリの外枠（下のタブ4つと、画面の切り替え）。設計書 4.3 の狭い段。
 *
 * 画面は URL の `#/…` で切り替える（端末の［戻る］で前の画面へ戻れるように）。
 *
 * | `#/works` ほか | 下のタブの画面（`menuPlan.ts` の `TABS`）。［作品］の頭に作品一覧（A） |
 * | `#/work/<作品>` | 話の一覧（B）。下のタブは出したまま、［←］で作品一覧へ |
 * | `#/notation/<作品>` | 表記ゆれ（作品の全話の書き方の揃っていない組を選ぶ。`notationScreen.ts`） |
 * | `#/foreshadows/<作品>` | 伏線一覧（作品の伏線の台帳を見る・未回収と意図して開けたままを入れ替える。`foreshadowListScreen.ts`） |
 * | `#/keepwords/<作品>` | 指摘対象外（校正で指摘しない語を見直す・足す・外す。`keepWordScreen.ts`） |
 * | `#/suite/<作品>/<作品の中の場所>` | 上のバーの［校正］のまとめ実行（この話か作品全体は端末に覚えた選び。`proofreadSuite.ts`） |
 * | `#/episode/<作品>/<作品の中の場所>` | 原稿エディター（C）。下のタブを隠し、［←］で話の一覧へ |
 * | `#/kept/<作品>/<中の道>` | 別に残した内容（読むだけ。［←］は開いた元の画面へ。`keptScreen.ts`） |
 * | `#/lost/<作品>[/<中の道>]` | 見つからない話（この端末だけの作品。`lostScreen.ts`） |
 * | `#/lostzip/<作品>` | 書き出した ZIP から、見つからない話を復元 |
 * | `#/all` | すべての機能（検索欄つきの一覧） |
 * | `#/tategaki` | 縦書きの試し |
 * | `#/github` | GitHub と同期（サインイン） |
 * | `#/import` | GitHub から取り寄せる |
 * | `#/backup` | バックアップ取込（［作品］の［＋］で選んだファイルを見せ、作品として足す。`backupScreen.ts`） |
 * | `#/display` | 表示（書体の取り寄せ） |
 * | `#/aloud` | 設定 → 読み上げ（速さと声。`aloudSettings.ts`） |
 * | `#/licenses` | ライセンス |
 * | `#/stats` | 執筆統計（I。今日・今週の字数。読むだけ） |
 * | `#/materials/<作品>/same` | 同じ人に見える組を確かめてまとめる（`samePeopleScreen.ts`） |
 * | `#/materials/<作品>/extract` | 本文から設定資料を作る（`materialExtractScreen.ts`） |
 * | `#/materials[/<作品>[/<種類>/<id>[/enrich|/relations|/edit|/sameId]]]` | 設定資料（E。作品を選ぶ・種類ごとの一覧・1件・本文から読み直す・関係を見る・直す・番号の重なりの修正） |
 * | `#/ai` | 設定 → AI（クラウドの AI の鍵） |
 * | `#/drafts` | 設定 → 書きかけの控え（どの話にも合わない控えを見て消す） |
 * | `#/userDictionary` | ユーザー辞書（キーボードの［形］から。［←］は開いた元の話へ。`userDictionaryScreen.ts`） |
 * | `#/update` | 設定 → 更新（新しい版の確かめ。引継ぎ書 154章） |
 * | `#/check` | 動作確認ページ（開発用） |
 *
 * 原稿エディター・縦書きの試し・動作確認ページを開いている間は、下のタブを隠す（4.3「原稿エディターを
 * 開いているあいだ、下のタブは隠してよい」）。上の［←］で戻る。
 */

type Route =
  | { kind: "tab"; tab: PlannedTab }
  | { kind: "work"; root: string }
  | { kind: "sync"; root: string }
  | { kind: "conflict"; root: string; path: string }
  /** 別に残した内容（読むだけ。`keptScreen.ts`） */
  | { kind: "kept"; root: string; path: string }
  /** 見つからない話（この端末だけの作品。`lostScreen.ts`） */
  | { kind: "lost"; root: string; path?: string }
  | { kind: "lostzip"; root: string }
  | { kind: "episode"; root: string; path: string }
  /** AI で1話を見る（誤字脱字・推敲）。見積もり → 有料の確認 → 指摘は［提案］へ */
  | { kind: "typo"; check: CheckKind; root: string; path: string }
  /** 表記ゆれ（作品の長押し・［校正・メモ］の頭。作品の全話。AI は使わない） */
  | { kind: "notation"; root: string }
  | { kind: "foreshadows"; root: string }
  | { kind: "keepwords"; root: string }
  /** 上のバーの［校正］のまとめ実行（印と「この話／作品全体」は端末に覚えた選び。引継ぎ書 332章） */
  | { kind: "suite"; root: string; path: string }
  /** 各話あらすじ（話の長押し → あらすじ。台帳へ書く） */
  | { kind: "synopsis"; root: string; path: string }
  | { kind: "all" }
  | { kind: "tategaki" }
  | { kind: "check" }
  /** `start`：取り寄せの画面の［サインイン］から来た（サインイン前ならすぐコードを出し、許されたら取り寄せへ戻る） */
  | { kind: "github"; start?: boolean }
  | { kind: "import" }
  | { kind: "backup" }
  | { kind: "display" }
  | { kind: "licenses" }
  | { kind: "issueReport" }
  | { kind: "aloud" }
  | { kind: "ai" }
  | { kind: "drafts" }
  | { kind: "editorMode" }
  | { kind: "userDictionary" }
  | { kind: "stats" }
  | { kind: "materials"; root?: string; materialKind?: string; id?: string; extract?: true; same?: true; enrich?: true; relations?: true; edit?: true; sameId?: true }
  | { kind: "update" };

/** 書庫の中の作品は「書庫/作品」。置き場の外や隠したフォルダーは指させない */
function isWorkRoot(root: string): boolean {
  const parts = root.split("/");
  return parts.length <= 2 && parts.every((part) => part !== "" && !part.startsWith("."));
}

/** 作品の中の話の場所。`..`・隠したフォルダー（`.aiwriter`・退避・控え）は指させない */
function isEpisodeInWork(relative: string): boolean {
  const parts = relative.split("/");
  return isEpisodeFileName(relative) && parts.every((part) => part !== "" && part !== ".." && !part.startsWith("."));
}

export function parseRoute(hash: string): Route {
  const name = hash.replace(/^#\/?/, "");
  if (name.startsWith("episode/")) {
    const pieces = name.slice("episode/".length).split("/");
    try {
      if (pieces.length === 2) {
        const root = decodeURIComponent(pieces[0]!);
        const relative = decodeURIComponent(pieces[1]!);
        if (isWorkRoot(root) && isEpisodeInWork(relative)) return { kind: "episode", root, path: `${root}/${relative}` };
      }
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("synopsis/")) {
    const pieces = name.slice("synopsis/".length).split("/");
    try {
      if (pieces.length === 2) {
        const root = decodeURIComponent(pieces[0]!);
        const relative = decodeURIComponent(pieces[1]!);
        if (isWorkRoot(root) && isEpisodeInWork(relative)) return { kind: "synopsis", root, path: `${root}/${relative}` };
      }
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("suite/")) {
    const pieces = name.slice("suite/".length).split("/");
    try {
      if (pieces.length === 2) {
        const root = decodeURIComponent(pieces[0]!);
        const relative = decodeURIComponent(pieces[1]!);
        if (isWorkRoot(root) && isEpisodeInWork(relative)) return { kind: "suite", root, path: `${root}/${relative}` };
      }
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  const checkOfName = CHECK_KINDS.find((kind) => name.startsWith(`${kind}/`));
  if (checkOfName) {
    const check = checkOfName;
    const pieces = name.slice(`${check}/`.length).split("/");
    try {
      if (pieces.length === 2) {
        const root = decodeURIComponent(pieces[0]!);
        const relative = decodeURIComponent(pieces[1]!);
        if (isWorkRoot(root) && isEpisodeInWork(relative)) return { kind: "typo", check, root, path: `${root}/${relative}` };
      }
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name === "all") return { kind: "all" };
  if (name === "tategaki") return { kind: "tategaki" };
  if (name === "check") return { kind: "check" };
  if (name === "github") return { kind: "github" };
  if (name === "github/import") return { kind: "github", start: true };
  if (name === "import") return { kind: "import" };
  if (name === "backup") return { kind: "backup" };
  if (name === "display") return { kind: "display" };
  if (name === "licenses") return { kind: "licenses" };
  if (name === "issueReport") return { kind: "issueReport" };
  if (name === "aloud") return { kind: "aloud" };
  if (name === "ai") return { kind: "ai" };
  if (name === "drafts") return { kind: "drafts" };
  if (name === "editorMode") return { kind: "editorMode" };
  if (name === "userDictionary") return { kind: "userDictionary" };
  if (name === "stats") return { kind: "stats" };
  if (name === "materials" || name.startsWith("materials/")) {
    const pieces = name === "materials" ? [] : name.slice("materials/".length).split("/");
    try {
      const [root, kind, id] = pieces.map((piece) => decodeURIComponent(piece));
      if (pieces.length === 1 && isWorkRoot(root!)) return { kind: "materials", root };
      if (pieces.length === 2 && kind === "extract" && isWorkRoot(root!)) return { kind: "materials", root, extract: true };
      if (pieces.length === 2 && kind === "same" && isWorkRoot(root!)) return { kind: "materials", root, same: true };
      if (pieces.length === 3 && isWorkRoot(root!)) return { kind: "materials", root, materialKind: kind, id };
      if (pieces.length === 4 && pieces[3] === "enrich" && isWorkRoot(root!)) return { kind: "materials", root, materialKind: kind, id, enrich: true };
      if (pieces.length === 4 && pieces[3] === "edit" && isWorkRoot(root!)) return { kind: "materials", root, materialKind: kind, id, edit: true };
      if (pieces.length === 4 && pieces[3] === "sameId" && isWorkRoot(root!)) return { kind: "materials", root, materialKind: kind, id, sameId: true };
      if (pieces.length === 4 && pieces[3] === "relations" && kind === "character" && isWorkRoot(root!)) return { kind: "materials", root, materialKind: kind, id, relations: true };
    } catch {
      /* 読めない名前は作品を選ぶ所へ */
    }
    return { kind: "materials" };
  }
  if (name === "update") return { kind: "update" };
  if (name.startsWith("kept/")) {
    const pieces = name.slice("kept/".length).split("/");
    try {
      if (pieces.length === 2) {
        const root = decodeURIComponent(pieces[0]!);
        const path = decodeURIComponent(pieces[1]!);
        if (isWorkRoot(root) && path.split("/").every((part) => part !== "" && part !== "..") && isKeptPath(path)) return { kind: "kept", root, path };
      }
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("lost/") || name.startsWith("lostzip/")) {
    const [kind, ...pieces] = name.split("/");
    try {
      const root = decodeURIComponent(pieces[0]!);
      if (isWorkRoot(root)) {
        if (kind === "lostzip" && pieces.length === 1) return { kind: "lostzip", root };
        if (kind === "lost" && pieces.length === 1) return { kind: "lost", root };
        const path = decodeURIComponent(pieces[1] ?? "");
        if (kind === "lost" && pieces.length === 2 && isEpisodeInWork(path)) return { kind: "lost", root, path };
      }
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("conflict/")) {
    const pieces = name.slice("conflict/".length).split("/");
    try {
      if (pieces.length === 2) {
        const root = decodeURIComponent(pieces[0]!);
        const path = decodeURIComponent(pieces[1]!);
        const parts = path.split("/");
        if (isWorkRoot(root) && parts.every((part) => part !== "" && part !== ".." && !part.startsWith("."))) return { kind: "conflict", root, path };
      }
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("notation/")) {
    try {
      const root = decodeURIComponent(name.slice("notation/".length));
      if (isWorkRoot(root)) return { kind: "notation", root };
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("foreshadows/")) {
    try {
      const root = decodeURIComponent(name.slice("foreshadows/".length));
      if (isWorkRoot(root)) return { kind: "foreshadows", root };
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("keepwords/")) {
    try {
      const root = decodeURIComponent(name.slice("keepwords/".length));
      if (isWorkRoot(root)) return { kind: "keepwords", root };
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("sync/")) {
    try {
      const root = decodeURIComponent(name.slice("sync/".length));
      if (isWorkRoot(root)) return { kind: "sync", root };
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  if (name.startsWith("work/")) {
    try {
      const root = decodeURIComponent(name.slice("work/".length));
      if (isWorkRoot(root)) return { kind: "work", root };
    } catch {
      /* 読めない名前は作品一覧へ */
    }
    return { kind: "tab", tab: TABS[0] };
  }
  return { kind: "tab", tab: TABS.find((tab) => tab.id === name) ?? TABS[0] };
}

const GITHUB_START_HASH = "#/github/import";
const SCREEN_HASH = { works: "#/works", tategaki: "#/tategaki", check: "#/check", allActions: "#/all", github: "#/github", import: "#/import", display: "#/display", licenses: "#/licenses", stats: "#/stats", materials: "#/materials", ai: "#/ai", drafts: "#/drafts", proposals: "#/proposals", update: "#/update", issueReport: "#/issueReport", aloud: "#/aloud", editorMode: "#/editorMode", userDictionary: "#/userDictionary" } as const satisfies Record<ScreenId, string>;
// ↑ 画面を足したら、ここにも足す（足し忘れると型の検査が止める。押しても行き先が無く、作品一覧に戻っていた）

/**
 * 鍵の置き場。端末では Keystore／Keychain。ブラウザ（画面のテスト）では手元だけ（開いているあいだ）。
 * Client ID は、ブラウザのときだけテストが `__novelaiTestGithubClientId` で差し込める（端末では使わない）
 */
let vault: SecretVault | undefined;
/** AI が使えない訳を、いまの端末の設定と鍵で読む（通信しない。`aiReach.ts`） */
function aiBlocksNow(actions: readonly AiAction[]): Promise<Map<AiAction, AiBlock>> {
  return readAiBlocks(actions, { settings: DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings), vault: secretVault() }).catch(
    () => new Map<AiAction, AiBlock>()
  );
}

/** 受け口の形（試しの画面の切り替え。端末に覚える。原稿の画面も同じ鍵を読む。引継ぎ書 238・239章） */
function writeSinkTrial(value: SinkTrial): void {
  try {
    if (value === "maptouch") window.localStorage.removeItem(SINK_TRIAL_KEY);
    else window.localStorage.setItem(SINK_TRIAL_KEY, value);
  } catch {
    /* 覚えられなくても、いまの試しは替わる */
  }
}

/** 待っている途中の GitHub のサインインの置き場：端末は鍵の置き場、ブラウザは localStorage（読み込み直しで消えない。`githubPending.ts`） */
function githubPendingStore(): PendingStore {
  return Capacitor.isNativePlatform() ? secretVault() : localPendingStore(globalThis.localStorage);
}
function secretVault(): SecretVault {
  vault ??= Capacitor.isNativePlatform() ? new DeviceSecretVault() : new MemorySecretVault();
  return vault;
}
let learning: LearningFlow | undefined;
/** 学習した文字変換の同期。アプリに1つ（1度だけの問いと、読み込んだ写しの覚えを、画面をまたいで持つ） */
function learningFlow(): LearningFlow {
  return (learning ??= new LearningFlow({
    engine: keyboardConversion().engine,
    fs: () => createGitFs(new CapacitorGitFsBackend(), { snapshot: true }),
    token: () => secretVault().get(GITHUB_TOKEN_SECRET),
    storage: globalThis.localStorage,
    remove: removeLearningRecords,
  }));
}
/** 学習した文字変換の記録を、作品の GitHub から消す。消せたら true（在る物が無いのも済み） */
async function removeLearningRecords(root: string): Promise<boolean> {
  const uncover = coverScreen("GitHub の記録を削除しています…");
  let outcome: SyncOutcome;
  try {
    if (await isEditorRepo(root)) throw new Error("編集部の作品");
    const token = await secretVault().get(GITHUB_TOKEN_SECRET);
    const user = token ? (readGithubUser(globalThis.localStorage) ?? (await fetchGithubLogin(token))) : undefined;
    outcome =
      token && user
        ? await sendWork({ fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), root, token, author: githubIdentity(user.login, user.id), message: "学習した文字変換の記録を削除", removeLearning: true })
        : { kind: "failed", reason: token ? "offline" : "sign_in_again" };
  } catch (error) {
    noteFailure("学習した文字変換の記録の削除", error);
    outcome = { kind: "failed", reason: "unknown" };
  } finally {
    uncover();
  }
  const done = outcome.kind === "pushed" || outcome.kind === "nothing_to_push";
  await tell(done ? "GitHub の記録を削除しました。" : `GitHub の記録を削除できませんでした。${outcomeText(outcome, true)}`);
  return done;
}
function githubClientId(): string {
  return pickGithubClientId(Capacitor.isNativePlatform(), (globalThis as { __novelaiTestGithubClientId?: unknown }).__novelaiTestGithubClientId);
}

/** 話の一覧を開く場所 */
export function workHash(root: string): string {
  return `#/work/${encodeURIComponent(root)}`;
}

/** 別に残した内容を開く場所 */
export function keptHash(root: string, path: string): string {
  return `#/kept/${encodeURIComponent(root)}/${encodeURIComponent(path)}`;
}

/** 見つからない話の画面を開く場所 */
export function lostHash(root: string, path?: string): string {
  return `#/lost/${encodeURIComponent(root)}${path === undefined ? "" : `/${encodeURIComponent(path)}`}`;
}
const lostZipHash = (root: string): string => `#/lostzip/${encodeURIComponent(root)}`;

/** 競合した話を選ぶ画面を開く場所 */
export function conflictHash(root: string, path: string): string {
  return `#/conflict/${encodeURIComponent(root)}/${encodeURIComponent(path)}`;
}

/** 作品の同期の画面（G）を開く場所 */
export function syncHash(root: string): string {
  return `#/sync/${encodeURIComponent(root)}`;
}

/** 上のバーの［校正］のまとめ実行（引継ぎ書 332章） */
export function suiteHash(root: string, path: string): string {
  return episodeHash(root, path).replace("#/episode/", "#/suite/");
}

/** 表記ゆれを見る画面（作品の全話） */
export function notationHash(root: string): string {
  return `#/notation/${encodeURIComponent(root)}`;
}

/** 伏線一覧（作品の台帳） */
export function foreshadowsHash(root: string): string {
  return `#/foreshadows/${encodeURIComponent(root)}`;
}

/** 指摘対象外の一覧 */
export function keepWordsHash(root: string): string {
  return `#/keepwords/${encodeURIComponent(root)}`;
}

/** 話を原稿エディターで開く場所。`path` は置き場の根から（`root` の中） */
export function episodeHash(root: string, path: string): string {
  if (!path.startsWith(`${root}/`)) throw new Error(`作品の外の話です: ${path}`);
  return `#/episode/${encodeURIComponent(root)}/${encodeURIComponent(path.slice(root.length + 1))}`;
}

export function synopsisHash(root: string, path: string): string {
  return episodeHash(root, path).replace("#/episode/", "#/synopsis/");
}

/** AI で1話を見る画面の種類（`#/typo/`・`#/proofread/`・`#/ijidokun/`） */
export const CHECK_KINDS = ["typo", "proofread", "ijidokun", "deviation", "contradiction", "foreshadow", "resolution"] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];
const isCheckKind = (value: string | undefined): value is CheckKind => (CHECK_KINDS as readonly (string | undefined)[]).includes(value);

export function checkHash(kind: CheckKind, root: string, path: string): string {
  return episodeHash(root, path).replace("#/episode/", `#/${kind}/`);
}

/** 覚えていた最後の話。作品の外・隠したフォルダーを指していたら捨てる */
function lastEpisodeInWorks(): LastEpisode | undefined {
  const entry = readLastEpisode(globalThis.localStorage);
  if (!entry) return undefined;
  try {
    return parseRoute(episodeHash(entry.root, entry.path)).kind === "episode" ? entry : undefined;
  } catch {
    return undefined;
  }
}

/** 作品の中の話か（作品の外・隠したフォルダーを指すものは捨てる） */
function inWorks(entry: LastEpisode): boolean {
  try {
    return parseRoute(episodeHash(entry.root, entry.path)).kind === "episode";
  } catch {
    return false;
  }
}

/** 最近開いた話 */
function recentEpisodesInWorks(): TimedEpisode[] {
  return readRecentEpisodes(globalThis.localStorage).filter(inWorks);
}

/** 最近書いた話（2026-12-04 作者の答え B） */
function writtenEpisodesInWorks(): Required<TimedEpisode>[] {
  return readWrittenEpisodes(globalThis.localStorage).filter(inWorks);
}

export function mountShell(root: HTMLElement, store: FileStore = new CapacitorFileStore()): void {
  root.innerHTML = `
    <div class="shell">
      <main class="screen" id="screen"></main>
      <nav class="tabbar" id="tabbar" aria-label="下のタブ"></nav>
      <div class="toast" id="toast" role="status" aria-live="polite"></div>
    </div>`;
  // 戻る（history.back）でブラウザが前の送り位置を戻さないように。画面を移るたびに頭から開く（2026-11-07 Mac）
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  const screen = root.querySelector<HTMLElement>("#screen")!;
  const tabbar = root.querySelector<HTMLElement>("#tabbar")!;
  /** 下のタブの件数：［提案］は未決の指摘の数（設計書 4.3） */
  const tabBadges = () => ({ proposals: openCount(readProposals(globalThis.localStorage)) });
  // 提案が替わったら、件数だけを描き直す（採る・見送る・走らせる・作品を外す）
  globalThis.addEventListener(PROPOSALS_CHANGED, () => {
    const current = tabbar.querySelector<HTMLElement>(".tab.current")?.dataset.tab;
    tabbar.innerHTML = renderTabBar(TABS, current, tabBadges());
  });
  const toastEl = root.querySelector<HTMLElement>("#toast")!;
  let toastTimer: number | undefined;
  /** 離れる前に確かめること（縦書きの試しの未保存）と、離れるときの後片付け */
  let leaveGuard: LeaveGuard | undefined;
  /** 「保存しないで戻る」と答えたあとの1回の移動は、確かめずに通す */
  let leaveConfirmed = false;
  /** いちばん最近に開いた下のタブ（［←］はここへ戻る） */
  let lastTabHash = "#/works";
  /** 原稿の名前の札から設定資料の1件を開いたとき、［←］で戻る原稿 */
  let materialsReturn: string | undefined;
  /** 別に残した内容を開いた画面。［←］で戻る */
  let keptReturn: string | undefined;
  /** ユーザー辞書を開いた元の話 */
  let dictionaryReturn = "#/works";
  /** 描くたびに増やす。作品を読み終えたとき、もう別の画面へ移っていたら描かない */
  let renderSeq = 0;
  /**
   * ［作品］の一覧を描いたあとに、上の知らせの1行・［中止］・［全体同期］の押せる・押せないを今の状態へ戻す
   * （全体同期の途中でほかの画面へ移って戻っても、続いていることが見える。2026-12-05 作者の答え。引継ぎ書 264章）
   */
  let afterWorksRender: () => void = () => undefined;
  /** いま受信・送信している作品（リポジトリ）。自動の受信と全体同期（下で差し替える） */
  let busyRepos: () => string[] = () => [];
  /**
   * 最後に書いた日は git の最後の版の日（端末の置き場のときだけ。git の置き場も同じ `works` を指す）。
   * 書庫の中の作品（`書庫/作品`）は出さない：書庫は1つのリポジトリなので、最後の版はほかの作品のものかもしれない
   */
  const scanOptions: ScanOptions =
    store instanceof CapacitorFileStore
      ? { lastWrittenOf: async (root) => (root.includes("/") ? undefined : lastCommitTime(`/${root}`)) }
      : {};

  const toast = (text: string) => {
    toastEl.textContent = text;
    toastEl.classList.add("shown");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove("shown"), toastTime(text));
  };

  /*
    話の一覧で話を長押し → その話の AI の手（設計書 4.4「話の一覧で話を長押し → その話の誤字脱字・推敲・あらすじ」）。
    作ってあるものだけを並べる（いまは誤字脱字だけ。推敲・あらすじは作ったら足す）
  */
  watchLongPress(root, "[data-episode][data-root]", async (item) => {
    const workRoot = item.dataset.root!;
    const episode = item.dataset.episode!;
    // 編集部の作品では、検出（誤字脱字・推敲・異字同訓）は走らせてよい（指摘は提案として置く。3. 機械による検出）。
    // あらすじは台帳へ書くので灰色にし、押すと訳（設計書 13.1）
    const editorWork = (await isEditorWork(store, workRoot)) !== false;
    // AI が使えない機能は灰色にし、押すと訳を出す（2026-11-30 作者の答え。`aiReach.ts`）
    const blocks = await aiBlocksNow([...CHECK_KINDS, "synopsis"]);
    // 校閲中の話なら、作者はいつでも鍵を外せる（設計書 13.5。本体の「編集者連携を解除」と同じ考え。外し忘れで作者が書けなくならない）
    const inWork = episode.startsWith(`${workRoot}/`) ? episode.slice(workRoot.length + 1) : undefined;
    const lock = inWork && !editorWork ? lockOfFile(await readWorkLocks(store, workRoot), inWork) : undefined;
    void chooseFrom([
      ...(lock ? [{ id: "unlock", label: "校閲中の解除" }] : []),
      { id: "typo", label: "誤字脱字", off: blocks.has("typo") },
      { id: "proofread", label: "推敲", off: blocks.has("proofread") },
      { id: "ijidokun", label: "異字同訓", off: blocks.has("ijidokun") },
      { id: "deviation", label: "プロット逸脱", off: blocks.has("deviation") },
      { id: "contradiction", label: "矛盾検知", off: blocks.has("contradiction") },
      { id: "foreshadow", label: "伏線検知", off: blocks.has("foreshadow") },
      { id: "resolution", label: "伏線回収確認", off: blocks.has("resolution") },
      { id: "synopsis", label: "あらすじ", off: editorWork || blocks.has("synopsis") },
      { id: "rename", label: "名前の変更", off: editorWork },
    ]).then(async (picked) => {
      if (editorWork && (picked === "synopsis" || picked === "rename")) return toast(EDITOR_BLOCKED_TEXT);
      if (picked === "unlock" && inWork) {
        const sure = await askChoice(
          `${episodeName(episode)}の校閲中を解除します。編集部が直している途中なら、編集部に連絡してから解除してください。解除したことは記録に残り、次の同期で編集部にも届きます。`,
          "外す",
          "やめる"
        );
        if (!sure) return;
        await releaseLockAsAuthor(store, workRoot, inWork, readGithubUser(globalThis.localStorage)?.login ?? "作者")
          .then(() => toast("校閲中を解除しました"))
          .catch((error: unknown) => {
            noteFailure("校閲中の解除", error);
            toast("外せませんでした");
          });
        workListCache?.cache.touch(workRoot);
        if (!leaveGuard) render();
        return;
      }
      if (picked === "rename") return void renameEpisode(workRoot, episode);
      if (picked !== "synopsis" && !isCheckKind(picked)) return;
      const go = () => {
        location.hash = picked === "synopsis" ? synopsisHash(workRoot, episode) : checkHash(picked, workRoot, episode);
      };
      // 灰色なら、その場でもう一度確かめ、使えればそのまま始める
      if (blocks.has(picked)) return void pressAiOff(picked, async () => (await aiBlocksNow([picked])).get(picked), go);
      go();
    });
  });

  /*
    作品の一覧で作品を長押し → 題を変える・登録から外す（設計書 4.4.1。作者の答え 2026-11-18）。
    ［シリーズ］はつなぐ・外すまで（2026-11-20 夜 作者の答え。`workSeries.ts`）。
    ［作品の設定］はメモの印・作品の種類・形式・ジャンル（2026-11-21 作者の答え「形式・ジャンルも」。`workSettingsMenu.ts`）
  */
  watchLongPress(root, ".work-card[data-work]", async (item) => {
    const workRoot = item.dataset.work!;
    // 編集部の作品では、作品の設定ファイルを書き換える手（題・シリーズ・作品の設定）を灰色にし、押すと訳を出す（設計書 13.1）
    const editor = (await isEditorWork(store, workRoot)) !== false;
    void chooseFrom([
      { id: "rename", label: "題の変更", off: editor },
      { id: "series", label: "シリーズ", off: editor },
      { id: "settings", label: "作品の設定", off: editor },
      // 作品の全話を見る（2026-12-11 作者の答え「両方に置く」）。結果は本文に当てるので、編集部の作品では灰色
      { id: "notation", label: "表記ゆれ", off: editor },
      // 作者の作品を編集部へ渡す（設計書 13.5.1。段 4-6）。編集部として受け取った作品では出さない
      // 本物の GitHub で試すまでは隠す（2026-12-08 作者の答え「隠して入れておく」。動作確認ページの 13. で入れたときだけ）
      ...(editor || !readEditorShareEnabled(globalThis.localStorage) ? [] : [{ id: "share", label: "編集部へ渡す" }]),
      { id: "remove", label: "登録の解除" },
    ]).then(async (picked) => {
      if (editor && picked !== undefined && picked !== "remove") return toast(EDITOR_BLOCKED_TEXT);
      if (picked === "share" && readEditorShareEnabled(globalThis.localStorage)) return void shareToEditor(workRoot);
      if (picked === "series") return void linkSeries(workRoot);
      if (picked === "notation") {
        location.hash = notationHash(workRoot);
        return;
      }
      if (picked === "settings") {
        await openWorkSettings({ store, toast }, workRoot);
        return render();
      }
      if (picked === "rename") {
        const current = await readWorkLayout(store, workRoot).then((layout) => layout.title).catch(() => undefined);
        if (current === undefined) return toast("作品の設定を読み込めないため、題を変えられません");
        const title = await askText("作品の題", { initial: current, okLabel: "変える", validate: (value) => (value.trim() ? undefined : "題を入れてください") });
        if (title === undefined) return;
        const outcome = await renameWork(store, workRoot, title);
        if (outcome.kind === "failed") return toast(outcome.message);
        if (outcome.kind === "renamed") toast(["題を変えました", ...outcome.notes].join("。"));
        render();
      }
      if (picked === "remove") {
        const backend = new CapacitorGitFsBackend();
        const settledUp = () => Promise.race([asidesSettled, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000))]);
        const busyText = "前回、途中で停止した追加のやり直しを整理しています。少し待ってから、もう一度お試しください";
        if (!(await settledUp())) return tell(busyText);
        const check = await checkRemovable(store, createGitFs(backend), workRoot);
        // 見分けられない作品（unknown）は編集部の作品とみなさない（作者の作品を、送っていないまま外さない）
        if (!check.ok && check.unsentOnly && (await isEditorWork(store, workRoot)) === true) return void exportThenRemove(workRoot);
        if (!check.ok) return tell(check.reason);
        const title = await readWorkLayout(store, workRoot).then((layout) => layout.title).catch(() => workRoot);
        // 作者のデータを消すので、確かめの窓に残す（設計書 4.6）
        if (!(await askChoice(`「${title}」をこの端末から外します。端末の中のフォルダーは消え、元に戻せません。GitHub のリポジトリは消しません（もう一度追加できます）`, "外す", "やめる"))) return;
        // 窓を出しているあいだに、保存や受信で中身が変わっていたら外さない
        if (!(await settledUp())) return tell(busyText);
        const again = await checkRemovable(store, createGitFs(backend), workRoot);
        if (!again.ok) return tell(again.reason);
        try {
          await removeFromDevice(backend, workRoot, editor);
        } catch (error) {
          noteFailure("登録の解除", error, { 作品: workRoot });
          return tell("外せませんでした。もう一度お試しください");
        }
        toast("外しました");
        render();
      }
    });
  });

  /** 端末の中のフォルダーと、この端末の覚えを消す（確かめてから呼ぶ） */
  const removeFromDevice = async (backend: CapacitorGitFsBackend, workRoot: string, editor: boolean): Promise<void> => {
    await removeWorkFolder(backend, workRoot).finally(() => workListCache?.cache.clear()); // 外した作品を、覚えた一覧から出さない
    forgetExport(workRoot);
    writeProposals(globalThis.localStorage, readProposals(globalThis.localStorage).filter((proposal) => proposal.root !== workRoot));
    followBulkRecords(globalThis.localStorage, workRoot);
    forgetLineChecked(globalThis.localStorage, workRoot);
    // 相談のやり取りも消す（消せなくても、作品はもう外れている）
    await forgetConsult(store, workRoot).catch((error: unknown) => noteFailure("相談の会話の削除", error));
    dropFormDrafts(globalThis.localStorage, workRoot);
    // 編集部として受け取った作品なら、その覚えも外す（「この作品の編集終了」。設計書 13.4）
    if (editor) rememberEditorWork(globalThis.localStorage, workRoot, false);
  };
  /**
   * 編集部の作品：送っていない提案を書き出し、置けたのを確かめてから外す（2026-12-10 作者の答え。`editorWorkExport.ts`）。
   * 書き出せない・書き出しをやめた・書き出したあとで中身が変わったときは、何も消さない
   */
  const exportThenRemove = async (workRoot: string): Promise<void> => {
    const backend = new CapacitorGitFsBackend();
    const title = await readWorkLayout(store, workRoot).then((layout) => layout.title).catch(() => workRoot);
    let removing = false;
    try {
      const unsent = await buildUnsentExport(createGitFs(backend), workRoot, title);
      if (unsent.kind === "refused") return void tell(unsent.reason);
      if (unsent.kind === "none") return void tell("未送信の変更がなくなりました。もう一度［登録の解除］を押してください");
      const what = unsent.proposals > 0 ? `未送信の提案・メモが ${unsent.proposals}件` : "未送信の記録";
      const go = await askChoice(
        `「${title}」には、${what}あります。送信できるときは、先に「6. 校閲終了・作者へ返却」で返してください。送信できないときは、ファイルに書き出してから外せます。`,
        "書き出し",
        "やめる"
      );
      if (!go) return;
      const placed = await placeTextFile(unsentExportName(title, new Date()), unsent.body);
      if (!placed.ok) return void tell(placed.cancelled ? "書き出しが終わっていないため、外していません。" : "書き出せなかったため、外していません。");
      const sure = await askChoice(
        `書き出しました（${placed.where}）。「${title}」をこの端末から外します。端末の中のフォルダーは消え、元に戻せません。GitHub のリポジトリは消しません。`,
        "外す",
        "やめる"
      );
      if (!sure) return;
      // 窓を出しているあいだに受信などで中身が変わっていたら、書き出していない物を消さない
      const again = await buildUnsentExport(createGitFs(backend), workRoot, title);
      if (again.kind !== "ready" || again.body !== unsent.body || busyRepos().includes(workRoot)) {
        return void tell("書き出したあとで内容が変わったため、外していません。もう一度［登録の解除］を押してください");
      }
      removing = true;
      await removeFromDevice(backend, workRoot, true);
      toast("外しました");
      render();
    } catch (error) {
      noteFailure("書き出してから外す", error, { 作品: workRoot });
      void tell(removing ? "外している途中で止まりました。提案の書き出しは完了しています。作品の一覧を見直してください。" : "書き出せなかったため、外していません。");
    }
  };

  /** 作品の長押し → シリーズ：隣の作品を選んでつなぐ・全部外して解く（本体の `features/setSeries.ts` と同じ流れ） */
  const linkSeries = async (workRoot: string): Promise<void> => {
    const current = await readWorkSeries(store, workRoot);
    if (current.kind === "failed") return tell(current.message);
    const neighbors = await seriesNeighbors(store, workRoot);
    const already = new Set(current.series?.related ?? []);
    // この端末に無い相手も並べる（並べないと、選び直しただけでつながりが消える。引継ぎ書 379章）
    const absent = [...already].filter((name) => !neighbors.some((n) => n.folderName === name));
    if (neighbors.length + absent.length === 0) return tell("この端末に、つなげるほかの作品がありません。つなげるのは、同じ保存先に並んでいる作品だけです");
    const picked = await chooseMany(
      "同じ世界・同じ人物の作品を選んでください。すべて選択を外すと、シリーズの設定を解除します",
      [
        ...neighbors.map((n) => ({ id: n.folderName, label: n.title === n.folderName ? n.title : `${n.title}（${n.folderName}）`, checked: already.has(n.folderName) })),
        ...absent.map((name) => ({ id: name, label: `${name}（この端末に無い作品）`, checked: true })),
      ]
    );
    if (picked === undefined) return;
    const title = await readWorkLayout(store, workRoot).then((layout) => layout.title).catch(() => workRoot);
    if (picked.length === 0) {
      if (!current.series) return;
      const outcome = await writeWorkSeries(store, workRoot, undefined);
      return toast(outcome.ok ? `「${title}」のシリーズの設定を解除しました` : outcome.message);
    }
    const name = await askText("シリーズの呼び名", { initial: current.series?.name ?? "", okLabel: "つなぐ", validate: (value) => (value.trim() ? undefined : "シリーズの呼び名を入れてください") });
    if (name === undefined || !name.trim()) return;
    const outcome = await writeWorkSeries(store, workRoot, { name: name.trim(), related: picked });
    toast(outcome.ok ? `「${title}」を${name.trim()}としてつなぎました` : outcome.message);
  };

  root.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-screen],[data-github-start],[data-planned],[data-tab],[data-back],[data-work],[data-episode],[data-sync],[data-conflict],[data-kept],[data-lost]");
    if (!target) return;
    if (target.dataset.episode && target.dataset.root) {
      location.hash = episodeHash(target.dataset.root, target.dataset.episode);
      return;
    }
    if (target.dataset.work) {
      location.hash = workHash(target.dataset.work);
      return;
    }
    if (target.dataset.conflict && target.dataset.root) {
      location.hash = conflictHash(target.dataset.root, target.dataset.conflict);
      return;
    }
    if (target.dataset.kept && target.dataset.root) {
      // ［←］は、開いた元の画面（同期の画面か話の一覧）へ
      keptReturn = location.hash;
      location.hash = keptHash(target.dataset.root, target.dataset.kept);
      return;
    }
    if (target.dataset.lost) {
      location.hash = lostHash(target.dataset.lost);
      return;
    }
    if (target.dataset.sync) {
      location.hash = syncHash(target.dataset.sync);
      return;
    }
    if (target.dataset.githubStart !== undefined) {
      // 取り寄せの画面の［サインイン］：1回押せばコードまで進む（2026-12-13 作者「サインインと2回続きます。1回にしてください」）
      location.hash = GITHUB_START_HASH;
      return;
    }
    if (target.dataset.planned) return toast(target.dataset.planned);
    if (target.dataset.screen) {
      const guide = target.dataset.guide;
      // 画面を描き替えると前の知らせは消えるので、描いたあとに出す
      if (guide) window.addEventListener("hashchange", () => toast(guide), { once: true });
      location.hash = SCREEN_HASH[target.dataset.screen as keyof typeof SCREEN_HASH];
      return;
    }
    if (target.dataset.tab) {
      location.hash = `#/${target.dataset.tab}`;
      return;
    }
    if (target.dataset.back !== undefined) {
      /*
        ［←］は、開いていた下のタブへ「移る」（履歴を戻らない）。history.back() で戻ると、iOS は
        scrollRestoration を manual にしても前の送り位置を戻し、［ほか］が前の位置のままだった
        （2026-11-07 Mac H3。すべての機能から戻っても、動作確認ページから戻っても）。
        location.replace なので履歴は増えない
      */
      location.replace(lastTabHash);
    }
  });

  /** 話を開いたとき、編集者の鍵の台帳だけを写しへ取りに行く（作品ごとに5分に1回まで。`editorLockRefresh.ts`） */
  const refreshEditorLocks = createEditorLockRefresher({
    store,
    editorMode: () => readEditorMode(globalThis.localStorage),
    token: () => githubToken(),
    onFailure: (workRoot, reason) => noteFailure("編集者の鍵の取り寄せ（手元の台帳のまま）", reason, { 作品: workRoot }),
  });
  /**
   * 届いた鍵でこの話の状態が変わったら、開き直して帯と読むだけを出す（外れたときも）。打っている最中・保存がまだのときは
   * 欄に触らない（変換中の字を失わない）。知らせだけを出し、保存は書き込み口の関所が止める
   */
  const refreshLocksForEpisode = async (workRoot: string, path: string, stillHere: () => boolean): Promise<void> => {
    // 本物の GitHub で試すまでは隠す（写しを読みにも行かない。動作確認ページの 13.）
    if (!readEditorShareEnabled(globalThis.localStorage) || busyRepos().includes(workRoot.split("/")[0]!)) return;
    const file = path.slice(workRoot.length + 1);
    const before = await isUnderReview(store, workRoot, file);
    if ((await refreshEditorLocks(workRoot)) === 0) return;
    workListCache?.cache.touch(workRoot);
    const after = await isUnderReview(store, workRoot, file);
    if (before === after || !stillHere()) return;
    const typing = screen.querySelector("#msHost")?.contains(document.activeElement) ?? false;
    if (!typing && !leaving && !leaveGuard?.isDirty()) {
      // 同じ話を開き直す。保存済みなので、離れる前の保存は要らない（`render` は印を見て、すぐ下ろす。ふつうに呼ぶと
      // 場所が変わらないので描き直されず、印だけが残って次に離れるときの保存を飛ばす）
      leaveConfirmed = true;
      render();
      return;
    }
    if (after) toast((await reviewLockNoticeFor(store, workRoot, file))?.banner ?? "この話は校閲中です");
  };

  let currentHash = location.hash;
  /** 原稿エディターで名前が出る行へ飛ぶとき、開いた先でカーソルを置く所 */
  let pendingCaret: { path: string; offset: number } | undefined;
  /** 保存を済ませている最中（重ねて離れようとしても1回だけ） */
  let leaving = false;
  /** ［…］→ 新しい話（`newEpisode.ts`）。名前の案を出して訊き、空の話を作って開く */
  const addEpisode = async (root: string) => {
    try {
      const work = await scanWorkFolder(store, root, scanOptions);
      const existing = await manuscriptFileNames(store, root, work);
      const name = await askText("新しい話のファイルの名前", {
        initial: suggestEpisodeName(work),
        okLabel: "作る",
        validate: (value) => checkEpisodeName(value, existing),
      });
      if (name === undefined) return;
      const path = await createEpisode(store, root, name, work);
      location.hash = episodeHash(root, path);
    } catch (error) {
      noteFailure("新しい話を作る", error);
      toast(`新しい話を作れませんでした（${error instanceof Error ? error.message : String(error)}）`);
    }
  };
  /** 話の名前を変えたあと：端末の中の記録を新しい名前へ・字数の基準を置き直す（名前だけでは字は増えない） */
  const episodeRenamed = async (root: string, from: string, to: string) => {
    followRenameOnDevice(globalThis.localStorage, root, from, to);
    await recorderOf(store).rebaseline(root);
  };
  /** 話の長押し → 名前の変更（作者の決定 D0210）。台帳の付け替えは、サブタイトル案と同じ道（`episodeRename.ts`） */
  const renameEpisode = async (root: string, path: string): Promise<void> => {
    const here = location.hash;
    const openPath = (): string | undefined => {
      const route = parseRoute(location.hash);
      return route.kind === "episode" ? route.path : undefined;
    };
    // 開いたまま名前を変えると、欄の保存が前の名前へ書きに行く
    if (openPath() === path) return tell("いま開いている話です。話の一覧に戻ってから、名前を変えてください");
    const busy = () => busyRepos().includes(root.split("/")[0]!);
    const busyText = "この作品は同期中です。完了後に、もう一度お試しください";
    if (busy()) return toast(busyText);
    const fileName = path.slice(path.lastIndexOf("/") + 1);
    const name = await askText("話の名前", {
      initial: editableEpisodeName(fileName),
      okLabel: "名前の変更",
      note: "本文は変わりません。章立てや投稿状態など、この話を指す記録も新しい名前に合わせます。",
      validate: (value) => typedNameProblem(fileName, value),
    });
    if (name === undefined || typedEpisodeFileName(fileName, name) === fileName) return;
    if (location.hash !== here) return;
    if (busy()) return toast(busyText);
    // 変え終わるまでに同じ話を一覧から開くと、前の名前のまま開いた画面が残り、打った字が保存できない
    const uncover = coverScreen(RENAMING_TEXT);
    let outcome: Awaited<ReturnType<typeof renameEpisodeWithLedgers>>;
    try {
      let undecided: string[];
      try {
        undecided = await undecidedConflictPaths(store, root);
      } catch {
        return void tell("競合が残っていないかを確認できなかったため、名前を変えませんでした。もう一度お試しください");
      }
      const beforeWrite = touchedRecorder(store);
      outcome = await renameEpisodeWithLedgers({ store, root, path, rename: { name }, undecidedConflicts: undecided, ...(beforeWrite ? { beforeWrite } : {}) });
      if (!outcome.ok) return void tell(outcome.message);
      await episodeRenamed(root, path, outcome.newPath).catch((error: unknown) => noteFailure("名前を変えたあとの記録", error));
    } finally {
      uncover();
    }
    const done = `「${editableEpisodeName(outcome.newFileName)}」に変えました`;
    if (outcome.notes.length > 0) void tell([done, ...outcome.notes].join("。\n"));
    else toast(done);
    if (location.hash !== here) return;
    const open = openPath();
    const seq = renderSeq;
    if (open !== undefined) fillEpisodeSide(screen, store, root, open, scanOptions, () => seq === renderSeq);
    else render();
  };
  /** ［…］→ 章を立てる（`newChapter.ts`）。その話から始まる章があれば改名 */
  const addChapter = async (root: string, path: string, stillHere: () => boolean) => {
    try {
      const plan = await planChapter(store, root, path);
      const name = await askText("この話から始まる章の名前", {
        initial: plan.current ?? "",
        okLabel: plan.current !== undefined ? "名前の変更" : "追加",
        validate: (value) => (value.trim() ? undefined : "章の名前を入れてください"),
      });
      if (name === undefined) return;
      const outcome = await saveChapter(store, plan, name);
      toast(outcome === "renamed" ? "章の名前を変えました" : `「${name.trim()}」を立てました`);
      if (stillHere()) fillEpisodeSide(screen, store, root, path, scanOptions, stillHere);
    } catch (error) {
      noteFailure("章を立てる", error);
      toast(`章を立てられませんでした（${error instanceof Error ? error.message : String(error)}）`);
    }
  };
  /** 全体同期が走っているか（描き直してもボタンを押せないままにする。引き下げ・自動の取得と重ねない） */
  let syncingAll = false;
  /**
   * 受け取りのあとの描き直しで、読み終わるまで前の一覧を出したままにする（一覧が約0.1秒空になった。作品が多いと長くなる。
   * 2026-12-23 Mac の 0.9.56 の録画）。外した・題を変えたあとの描き直しでは使わない（もう無い作品を押せてしまう）
   */
  let keepWorkList = false;
  const renderKeepingList = () => {
    keepWorkList = true;
    try {
      render();
    } finally {
      keepWorkList = false;
    }
  };
  const render = () => {
    if (leaveGuard?.beforeLeave && !leaveConfirmed) {
      // 原稿エディター：URL を戻して保存を済ませ、済んだら（済まなければ訊いて）移る
      const target = location.hash;
      history.replaceState(null, "", currentHash || "#/works");
      if (leaving) return;
      leaving = true;
      void leaveGuard.beforeLeave().then(
        (go) => {
          leaving = false;
          if (!go) return;
          leaveConfirmed = true;
          // 戻るで来た1つ前の履歴へ、積み増さずに移る
          location.replace(target);
        },
        () => {
          leaving = false;
        }
      );
      return;
    }
    if (leaveGuard && leaveGuard.isDirty() && !leaveConfirmed) {
      // いったん URL を元に戻し（描き直さない）、画面の中の日本語のボタンで訊く
      const target = location.hash;
      history.replaceState(null, "", currentHash || "#/works");
      void askChoice("保存していない書き換えがあります。保存しないで戻りますか？", "保存しないで戻る", "編集を続ける").then((go) => {
        if (!go) return;
        leaveConfirmed = true;
        location.hash = target;
      });
      return;
    }
    leaveConfirmed = false;
    leaveGuard?.destroy();
    leaveGuard = undefined;
    const previousHash = currentHash;
    currentHash = location.hash;
    // 前の画面の知らせを次の画面へ持ち越さない。同じ画面の描き直しでは消さない：全体同期・引き下げ・題の変更・登録の解除は、
    // 結果を知らせてすぐ一覧を描き直すので、出した知らせが1度も見えなかった（2026-12-25 Mac の確かめ。引継ぎ書 383章）
    if (currentHash !== previousHash) toastEl.classList.remove("shown");
    const route = parseRoute(location.hash);
    // いま受信・送信している作品の画面（話・話の一覧・同期・競合など）へは入らない（開いている話を取り込みで書き換えない。
    // 2026-12-05 作者の答え「同期中もほかの画面へ移れる」。引継ぎ書 264章）。前の画面のまま、ひとこと断る
    if ("root" in route && route.root && busyRepos().includes(route.root.split("/")[0]!)) {
      history.replaceState(null, "", previousHash || "#/works");
      currentHash = previousHash;
      toast(`「${route.root.split("/")[0]}」は同期中です。完了後に、もう一度開いてください（ほかの作品は開けます）`);
      return;
    }
    // 移る前に預けた知らせは、着いたここで出す（`arrivalNotice.ts`）
    const arrived = currentHash === previousHash ? undefined : takeNotice(currentHash);
    if (arrived) toast(arrived);
    // 作り直されたら戻す話（話の画面にいるあいだだけ覚える。`episodeCaret.ts`。引継ぎ書 331章）
    setResumeEpisode(globalThis.localStorage, route.kind === "episode" ? { root: route.root, path: route.path } : undefined);
    const full = route.kind === "tategaki" || route.kind === "check" || route.kind === "episode";
    tabbar.hidden = full;
    // 話の画面は窓にぴったり収め、ページを送れないようにする（`style.css` の data-episode。引継ぎ書 336章）
    document.documentElement.toggleAttribute("data-episode", route.kind === "episode");
    const currentTab =
      route.kind === "tab" ? route.tab.id : route.kind === "typo" || route.kind === "notation" || route.kind === "foreshadows" || route.kind === "keepwords" || route.kind === "suite" ? "proposals" : route.kind === "synopsis" || route.kind === "work" || route.kind === "sync" || route.kind === "conflict" || route.kind === "kept" || route.kind === "lost" || route.kind === "lostzip" || route.kind === "episode" || route.kind === "userDictionary" || route.kind === "import" || route.kind === "backup" ? "works" : route.kind === "all" || route.kind === "github" || route.kind === "display" || route.kind === "licenses" || route.kind === "issueReport" || route.kind === "aloud" || route.kind === "stats" || route.kind === "materials" || route.kind === "ai" || route.kind === "drafts" || route.kind === "editorMode" || route.kind === "update" ? "other" : undefined;
    const seq = ++renderSeq;
    const stillHere = () => seq === renderSeq;
    tabbar.innerHTML = renderTabBar(TABS, currentTab, tabBadges());
    screen.scrollTop = 0;
    // 送っているのはページ（body）なので、移るたびに頭へ戻す（前の画面の送り位置が残っていた。2026-11-07 Mac）
    window.scrollTo(0, 0);
    // iOS は戻ったとき、描き終えたあとで前の送り位置を戻すことがある（scrollRestoration を manual にしても
    // ［ほか］が前の位置のままだった。2026-11-07 Mac D4）。描いたあとでもう一度頭へ
    requestAnimationFrame(() => window.scrollTo(0, 0));
    switch (route.kind) {
      case "tab":
        lastTabHash = `#/${route.tab.id}`;
        const shownList = keepWorkList && route.tab.id === "works" ? screen.querySelector("#workListSlot")?.innerHTML : undefined;
        screen.innerHTML = renderTab(
          route.tab,
          route.tab.id === "other" ? `モバイル版 ${__APP_VERSION__}（本体の部品 ${SHARED_VERSION}）` : undefined,
          route.tab.id === "works"
            ? `<div class="pull-zone"><div class="pull-spinner" id="pullSpinner" aria-hidden="true" hidden><span class="pull-ring"></span></div><div class="pull-body" id="pullBody"><p class="pull-hint" id="pullHint" role="status" hidden></p><div class="pull-cancel"><button type="button" class="ghost" id="syncAllCancel" hidden>中止</button></div><div id="workListSlot" aria-busy="true"></div></div></div>`
            : route.tab.id === "write"
              ? renderWriteLead(lastEpisodeInWorks(), recentEpisodesInWorks(), writtenEpisodesInWorks())
              : route.tab.id === "proposals"
                ? `<div id="proposalsRoot">${renderTypoEntry(lastEpisodeInWorks())}<div id="proposalSlot" aria-busy="true"></div></div>`
                : undefined
        );
        if (route.tab.id === "proposals") wireProposals(screen, store, toast, () => busyRepos());
        if (route.tab.id === "works") {
          if (shownList) screen.querySelector<HTMLElement>("#workListSlot")!.innerHTML = shownList;
          mountWorkList(screen.querySelector<HTMLElement>("#workListSlot")!, store, scanOptions, stillHere, !shownList);
          // 上のバーの［全体同期］（2026-12-03 作者「上のバーに全体同期のボタン」。引継ぎ書 247章。`syncAll.ts`）
          const syncAll = document.createElement("button");
          syncAll.className = "appbar-action";
          syncAll.id = "syncAll";
          syncAll.textContent = "全体同期";
          syncAll.disabled = syncingAll;
          screen.querySelector<HTMLElement>(".appbar")!.appendChild(syncAll);
          // 右下の［＋］：取り寄せる／新しく作る（設計書 4.4.3）
          const add = document.createElement("button");
          add.className = "fab";
          add.id = "addWork";
          add.setAttribute("aria-label", "作品の追加");
          add.textContent = "＋";
          add.addEventListener("click", () => {
            void chooseFrom([
              { id: "import", label: "GitHub から追加" },
              { id: "new", label: "新規作成" },
              { id: "backup", label: BACKUP_LABEL },
            ]).then((choice) => {
              if (choice === "backup") return picker.click();
              if (choice === "import") location.hash = "#/import";
              else if (choice === "new") void startNewWork(store, toast);
            });
          });
          screen.appendChild(add);
          const picker = backupPicker(screen, () => (location.hash = "#/backup"));
          afterWorksRender();
        }
        return;
      case "work":
        lastTabHash = "#/works";
        mountEpisodeList(screen, store, route.root, scanOptions, stillHere, (slot) => void showEditorCopyBanner(slot, route.root, stillHere));
        // 右下の［＋］：新しい話（2026-12-23 作者の答え「話の一覧から新しい話を作る」）。編集部から受け取った作品では出さない
        void isEditorWork(store, route.root).then((editor) => {
          if (editor !== false || !stillHere()) return;
          const add = document.createElement("button");
          add.className = "fab";
          add.id = "addEpisode";
          add.setAttribute("aria-label", "新しい話");
          add.textContent = "＋";
          add.addEventListener("click", () => {
            if (busyRepos().includes(route.root.split("/")[0]!)) return toast("この作品は同期中です。完了後に、もう一度お試しください");
            void addEpisode(route.root);
          });
          screen.appendChild(add);
        });
        return;
      case "conflict":
        // ［←］は同期の画面へ
        lastTabHash = syncHash(route.root);
        mountConflictScreen(screen, store, route.root, route.path, stillHere);
        return;
      case "kept":
        // 直に開いたときは同期の画面へ
        lastTabHash = keptReturn ?? syncHash(route.root);
        mountKeptScreen(screen, store, route.root, route.path, stillHere, toast, lastTabHash);
        return;
      case "lost":
      case "lostzip": {
        const lostRoot = route.root;
        const list = workHash(lostRoot);
        const deps: LostDeps = {
          store,
          root: lostRoot,
          toast,
          stillHere,
          lastExport: lastExportLabel(lostRoot),
          openStory: (path, replace) => {
            if (replace) location.replace(lostHash(lostRoot, path));
            else location.hash = lostHash(lostRoot, path);
          },
          openZip: () => (location.hash = lostZipHash(lostRoot)),
          done: (notice, restored) => {
            // 戻した字を、今日書いた字に数えない
            void (restored ? recorderOf(store).rebaseline(lostRoot).catch((error: unknown) => noteFailure("復元したあとの記録", error, { 作品: lostRoot })) : Promise.resolve()).then(() => (stillHere() ? replaceWith(list, notice) : toast(notice)));
          },
        };
        // ［←］：ZIP・1つの話 → 話の一覧
        lastTabHash = list;
        if (route.kind === "lost") mountLost(screen, deps, route.path);
        else if (!mountLostZip(screen, deps)) location.replace(lostHash(lostRoot));
        return;
      }
      case "sync":
        // ［←］は話の一覧へ。書庫の見出しの札から開いた書庫の同期の画面は、作品一覧へ
        lastTabHash = knownLibraries.has(route.root) ? "#/works" : workHash(route.root);
        mountSyncScreen(screen, store, route.root, stillHere);
        return;
      case "episode":
        // ［←］は話の一覧へ（話の一覧の［←］は作品一覧へ）
        lastTabHash = workHash(route.root);
        rememberLastEpisode(globalThis.localStorage, { root: route.root, path: route.path });
        ensureTermColorStyle();
        {
          // 名前が出る行へ飛んで来たときは、その字にカーソルを置く（1回だけ使う）
          const caret = pendingCaret?.path === route.path ? pendingCaret.offset : undefined;
          pendingCaret = undefined;
          const episodeRoot = route.root;
          // 編集部の作品は読むだけで開く（設計書 13.1）。見分けられない作品も読むだけ（作者の作品として書き換えない）
          const editorWork = isEditorWork(store, episodeRoot).then((kind) => kind !== false);
          leaveGuard = mountEpisodeScreen(screen, store, route.path, {
            editorWork,
            toast,
            stillHere,
            workRoot: episodeRoot,
            learning: learningFlow(),
            userDictionary: {
              words: () => new UserDictionary().read(),
              open: () => {
                location.hash = "#/userDictionary";
              },
            },
            openEpisodeAt: (target, offset) => {
              pendingCaret = { path: target, offset };
              location.hash = episodeHash(episodeRoot, target);
            },
            ...(caret !== undefined ? { initialCaret: caret } : {}),
            ...(touchedRecorder(store) ? { beforeWrite: touchedRecorder(store)! } : {}),
            // ［…］→ AI（離れるときに書きかけは保存される）
            aiBlocks: aiBlocksNow,
            runAi: (kind) => {
              location.hash = kind === "synopsis" ? synopsisHash(episodeRoot, route.path) : checkHash(kind, episodeRoot, route.path);
            },
            // 字を選んだときの帯・［…］→ AIに相談
            consult: {
              settings: () => DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings),
              vault: secretVault(),
              undecidedConflicts: () => undecidedConflictPaths(store, episodeRoot),
            },
            ...(store instanceof CapacitorFileStore ? { gitFs: () => createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }) } : {}),
            rescue: () => rescueOnce(store, episodeRoot).then(({ restored }) => restored.includes(route.path.normalize("NFC")), () => false),
            registerForeshadow: (id) => registerForeshadow(keepWordDeps(store, toast, () => busyRepos()), id),
            keepWord: (id) => keepProposalWord({ ...keepWordDeps(store, toast, () => busyRepos()), storage: globalThis.localStorage }, id),
            // 上のバーの［校正］：窓で選んだら、まとめ実行の画面へ（離れるときに書きかけは保存される。引継ぎ書 332章）
            runSuite: () => {
              location.hash = suiteHash(episodeRoot, route.path);
            },
            // ［…］→ 新しい話：名前を訊いて空の話を作り、開く（`newEpisode.ts`。在るファイルは上書きしない）
            newEpisode: () => void addEpisode(episodeRoot),
            // ［…］→ 章を立てる：この話から始まる章の名前を訊き、章立て（設定/章立て.json）に置く（`newChapter.ts`）
            newChapter: () => void addChapter(episodeRoot, route.path, stillHere),
            // この端末で書いた字数の記録（2026-11-20 夜 作者の答え。`writingStatsRecord.ts`）
            // 編集部の作品では書かない（編集部の端末の記録が作者の執筆統計に混ざる。設計書 13.1）
            onOpened: () => void editorWork.then((editor) => (editor ? undefined : recorderOf(store).noteOpened(episodeRoot, route.path))),
            onSaved: () => {
              void recorderOf(store).record(episodeRoot);
              // ［書く］の「最近書いた話」に、書いた時刻と一緒に覚える（2026-12-04 作者の答え B）
              rememberWrittenEpisode(globalThis.localStorage, { root: route.root, path: route.path });
            },
          });
        }
        fillEpisodeSide(screen, store, route.root, route.path, scanOptions, stillHere);
        void refreshLocksForEpisode(route.root, route.path, stillHere).catch((error: unknown) => noteFailure("編集者の鍵の取り寄せ", error));
        return;
      case "all":
        mountAllActions(screen);
        return;
      case "typo": {
        lastTabHash = "#/proposals";
        const stop = mountTypoRun(screen, {
          undecidedConflicts: () => undecidedConflictPaths(store, route.root),
          check: route.check,
          // 画面の試験だけ、iOS の「裏に回ったら止める」を確かめられるようにする（端末では使わない）
          ...(!Capacitor.isNativePlatform() && (globalThis as { __novelaiTestPauseWhenHidden?: boolean }).__novelaiTestPauseWhenHidden ? { pauseWhenHidden: true } : {}),
          store,
          root: route.root,
          path: route.path,
          settings: DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings),
          vault: secretVault(),
          toast,
          stillHere,
        });
        leaveGuard = { isDirty: () => false, destroy: stop };
        return;
      }
      case "suite": {
        lastTabHash = "#/proposals";
        const stop = mountProofreadSuite(screen, {
          undecidedConflicts: () => undecidedConflictPaths(store, route.root),
          choice: readSuiteChoice(),
          // 画面の試験だけ、iOS の「裏に回ったら止める」を確かめられるようにする（端末では使わない）
          ...(!Capacitor.isNativePlatform() && (globalThis as { __novelaiTestPauseWhenHidden?: boolean }).__novelaiTestPauseWhenHidden ? { pauseWhenHidden: true } : {}),
          store,
          root: route.root,
          path: route.path,
          settings: DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings),
          vault: secretVault(),
          toast,
          stillHere,
          openNotation: () => {
            location.hash = notationHash(route.root);
          },
        });
        leaveGuard = { isDirty: () => false, destroy: stop };
        return;
      }
      case "notation":
        lastTabHash = previousHash === "#/proposals" ? "#/proposals" : "#/works";
        {
          const stop = mountNotation(screen, {
            store,
            root: route.root,
            title: readWorkLayout(store, route.root).then((layout) => layout.title, () => route.root),
            undecidedConflicts: () => undecidedConflictPaths(store, route.root),
            toast,
            stillHere,
            settings: DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings),
            vault: secretVault(),
            aiBlocks: aiBlocksNow,
          });
          leaveGuard = { isDirty: () => false, destroy: stop };
        }
        return;
      case "foreshadows":
        lastTabHash = "#/proposals";
        mountForeshadowList(screen, {
          toast,
          busyRepos: () => busyRepos(),
          undecidedConflicts: () => undecidedConflictPaths(store, route.root),
          ...(touchedRecorder(store) ? { beforeWrite: touchedRecorder(store)! } : {}),
          store,
          root: route.root,
          title: readWorkLayout(store, route.root).then((layout) => layout.title, () => route.root),
          stillHere,
        });
        leaveGuard = { isDirty: () => false, destroy: () => undefined };
        return;
      case "keepwords":
        lastTabHash = "#/proposals";
        mountKeepWords(screen, {
          ...keepWordDeps(store, toast, () => busyRepos()),
          root: route.root,
          title: readWorkLayout(store, route.root).then((layout) => layout.title, () => route.root),
          stillHere,
        });
        leaveGuard = { isDirty: () => false, destroy: () => undefined };
        return;
      case "synopsis": {
        lastTabHash = "#/works";
        const stop = mountSynopsisRun(screen, {
          undecidedConflicts: () => undecidedConflictPaths(store, route.root),
          ...(touchedRecorder(store) ? { beforeWrite: touchedRecorder(store)! } : {}),
          // サブタイトル案でファイル名を変えたら、端末の中の記録を新しい名前へ・字数の基準を置き直す（名前だけでは字は増えない）
          afterRename: (from, to) => episodeRenamed(route.root, from, to),
          // 画面の試験だけ、iOS の「裏に回ったら止める」を確かめられるようにする（端末では使わない）
          ...(!Capacitor.isNativePlatform() && (globalThis as { __novelaiTestPauseWhenHidden?: boolean }).__novelaiTestPauseWhenHidden ? { pauseWhenHidden: true } : {}),
          store,
          root: route.root,
          path: route.path,
          settings: DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings),
          vault: secretVault(),
          toast,
          stillHere,
        });
        leaveGuard = { isDirty: () => false, destroy: stop };
        return;
      }
      case "tategaki":
        leaveGuard = mountTategaki(screen, store);
        return;
      case "drafts":
        lastTabHash = "#/other";
        mountOrphanDrafts(screen, store, stillHere, toast);
        return;
      case "userDictionary":
        if (["episode", "all"].includes(parseRoute(previousHash).kind)) dictionaryReturn = previousHash;
        lastTabHash = dictionaryReturn;
        screen.innerHTML = `${renderAppBar("ユーザー辞書", { back: true })}<div id="dictionarySlot" aria-busy="true"></div>`;
        mountUserDictionary(screen.querySelector<HTMLElement>("#dictionarySlot")!, stillHere);
        return;
      case "editorMode":
        lastTabHash = "#/other";
        mountEditorModeScreen(screen, toast);
        return;
      case "ai":
        lastTabHash = "#/other";
        mountAiScreen(screen, stillHere, toast);
        return;
      case "display":
        lastTabHash = "#/other";
        mountDisplayScreen(screen, stillHere);
        return;
      case "aloud":
        lastTabHash = "#/other";
        mountAloudSettings(screen, { storage: globalThis.localStorage, speaker: deviceSpeaker(), stillHere, toast });
        return;
      case "stats":
        lastTabHash = "#/other";
        screen.innerHTML = `${renderAppBar("執筆統計", { back: true })}<div id="statsSlot" aria-busy="true"></div>`;
        void readAllWriting(store).then((rows) => {
          if (!stillHere()) return;
          const slot = screen.querySelector<HTMLElement>("#statsSlot")!;
          slot.innerHTML = renderWritingStats(rows, statsDayKey(new Date()));
          slot.removeAttribute("aria-busy");
        });
        return;
      case "materials":
        // ［←］：1件 → 一覧 → 作品を選ぶ → ［ほか］。原稿の名前の札から来た1件は、原稿へ戻る
        if (route.id !== undefined && !route.enrich && !route.relations && !route.edit && !route.sameId && parseRoute(previousHash).kind === "episode") materialsReturn = previousHash;
        else if (route.id === undefined) materialsReturn = undefined;
        lastTabHash = route.root === undefined ? "#/other" : route.id === undefined ? materialsHash() : (materialsReturn ?? materialsHash(route.root));
        if (route.same && route.root !== undefined) {
          const sameRoot = route.root;
          const list = materialsHash(sameRoot);
          lastTabHash = list;
          leaveGuard = mountSamePeople(screen, {
            store,
            root: sameRoot,
            ...(touchedRecorder(store) ? { beforeWrite: touchedRecorder(store)! } : {}),
            syncing: () => isSyncing(sameRoot),
            toast,
            stillHere,
            done: (notice) => replaceWith(list, notice),
          });
          return;
        }
        if (route.extract && route.root !== undefined) {
          const extractRoot = route.root;
          const list = materialsHash(extractRoot);
          lastTabHash = list;
          const from = readLastEpisode(globalThis.localStorage);
          const stop = mountMaterialExtract(screen, {
            store,
            root: extractRoot,
            ...(from?.root === extractRoot ? { episode: from.path } : {}),
            undecidedConflicts: () => undecidedConflictPaths(store, extractRoot),
            ...(touchedRecorder(store) ? { beforeWrite: touchedRecorder(store)! } : {}),
            syncing: () => isSyncing(extractRoot),
            settings: DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings),
            vault: secretVault(),
            toast,
            stillHere,
            done: (samePeople, notice) => replaceWith(samePeople ? samePeopleHash(extractRoot) : list, notice),
          });
          leaveGuard = { isDirty: () => false, destroy: stop };
          return;
        }
        if (route.enrich && route.root !== undefined && route.materialKind !== undefined && route.id !== undefined) {
          // 読み直しの［←］・反映・破棄は、その1件へ
          const detail = materialsHash(route.root, route.materialKind, route.id);
          lastTabHash = detail;
          const stop = mountMaterialEnrich(screen, {
            store,
            root: route.root,
            kind: route.materialKind,
            id: route.id,
            undecidedConflicts: () => undecidedConflictPaths(store, route.root!),
            ...(touchedRecorder(store) ? { beforeWrite: touchedRecorder(store)! } : {}),
            settings: DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings),
            vault: secretVault(),
            toast,
            stillHere,
            done: (notice) => replaceWith(detail, notice),
          });
          leaveGuard = { isDirty: () => false, destroy: stop };
          return;
        }
        if (route.edit && route.root !== undefined && route.materialKind !== undefined && route.id !== undefined) {
          // 直す画面の［←］・保存・やめるは、その1件へ（保存していない書き換えがあれば訊く）
          const detail = materialsHash(route.root, route.materialKind, route.id);
          lastTabHash = detail;
          leaveGuard = mountMaterialEdit(screen, {
            store,
            root: route.root,
            kind: route.materialKind,
            id: route.id,
            ...(touchedRecorder(store) ? { beforeWrite: touchedRecorder(store)! } : {}),
            toast,
            stillHere,
            done: (notice) => replaceWith(detail, notice),
          });
          return;
        }
        if (route.sameId && route.root !== undefined && route.materialKind !== undefined && route.id !== undefined) {
          const repairRoot = route.root;
          lastTabHash = materialsHash(repairRoot, route.materialKind, route.id);
          leaveGuard = mountSameIdRepair(screen, {
            root: repairRoot,
            kind: route.materialKind,
            id: route.id,
            repair: async () => {
              if (!(await canRepairSameId(store, repairRoot))) throw new Error("編集者モードと、編集部として受信した作品では、設定資料の番号を直せません。");
              return {
                store,
                roots: { settings: (await readWorkLayout(store, repairRoot)).settings, aiwriter: `${repairRoot}/${AIWRITER_DIR}` },
                device: await readDeviceId((await DeviceSettings.load(capacitorPreferencesBackend)).settings),
                undecidedConflicts: () => undecidedConflictPaths(store, repairRoot),
                incoming: async () => store instanceof CapacitorFileStore && (await hasIncoming(createGitFs(new CapacitorGitFsBackend()), workRepo(repairRoot).dir)),
                syncing: () => isSyncing(repairRoot),
                ...(touchedRecorder(store) ? { beforeWrite: touchedRecorder(store)! } : {}),
              };
            },
            stillHere,
            done: (kind, id) => location.replace(materialsHash(repairRoot, kind, id)),
            repaired: () => noteRepaired(repairRoot),
            onError: (error) => noteFailure("番号の重なりの修正", error),
          });
          return;
        }
        // 関係の［←］は、その1件へ
        if (route.relations && route.root !== undefined && route.materialKind !== undefined && route.id !== undefined) lastTabHash = materialsHash(route.root, route.materialKind, route.id);
        mountMaterialsScreen(screen, store, { root: route.root, kind: route.materialKind, id: route.id, ...(route.relations ? { relations: true as const } : {}) }, stillHere, aiBlocksNow, {
          allowed: async () => route.root !== undefined && (await canRepairSameId(store, route.root)),
          stopped: async () => {
            const note = await readStoppedRepair(store, `${route.root}/${AIWRITER_DIR}`);
            const group = note?.groups[0];
            if (!note || !group || note.device !== (await readDeviceId((await DeviceSettings.load(capacitorPreferencesBackend)).settings))) return undefined;
            return { kind: KIND_OF_DIRECTORY[group.directory]!, id: group.id };
          },
        });
        if (route.root !== undefined) {
          const syncRoot = route.root;
          showRepairNotice(screen, syncRoot, () => (location.hash = syncHash(syncRoot)));
        }
        return;
      case "update":
        lastTabHash = "#/other";
        screen.innerHTML = `${renderAppBar("更新", { back: true })}<div id="updateSlot"></div>`;
        mountUpdateScreen(screen.querySelector<HTMLElement>("#updateSlot")!, updateDeps(toast), stillHere);
        return;
      case "issueReport":
        lastTabHash = "#/other";
        mountIssueReportScreen(screen, {
          store,
          vault: secretVault(),
          settings: () => DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings),
          toast,
          stillHere,
        });
        return;
      case "licenses":
        lastTabHash = "#/other";
        screen.innerHTML = `${renderAppBar("ライセンス", { back: true })}<div id="licenseSlot"></div>`;
        void (async () => {
          const read = (file: string) => fetch(file).then((response) => (response.ok ? response.text() : undefined)).catch(() => undefined);
          // 変換のエンジンは、入っているアプリでだけ出す（iOS・ブラウザー・エンジン抜きの組み立てには無い）
          const engine = await Rittoku.available().then(({ available }) => available, () => false);
          const texts = await Promise.all([read(MINCHO_FONT.licenseFile), engine ? read(ENGINE_LICENSE_FILE) : undefined]);
          if (stillHere()) screen.querySelector<HTMLElement>("#licenseSlot")!.innerHTML = renderLicenses(...texts);
        })();
        return;
      case "backup": {
        lastTabHash = "#/works";
        const backend = store instanceof CapacitorFileStore ? new CapacitorGitFsBackend() : undefined;
        const mounted = mountBackup(screen, {
          store,
          backend,
          stillHere,
          toast,
          done: (added, notice) => {
            forgetExport(added.root);
            // 取り込んだ字を、今日書いた字に数えない
            void recorderOf(store)
              .rebaseline(added.root)
              .catch((error: unknown) => noteFailure("取り込んだあとの記録", error, { 作品: added.root }))
              .then(() => (stillHere() ? replaceWith(workHash(added.root), notice) : toast(notice)));
          },
        });
        if (!mounted) location.replace("#/works");
        return;
      }
      case "import":
        lastTabHash = "#/works";
        mountImportScreen(screen, store, stillHere);
        return;
      case "github": {
        const github = mountGithubScreen(screen, {
          vault: secretVault(),
          post: nativePostForm,
          clientId: githubClientId(),
          fetchUser: fetchGithubLogin,
          storage: globalThis.localStorage,
          stillHere,
          pending: githubPendingStore(),
          ...(route.start
            ? {
                start: true,
                afterSignIn: () => {
                  location.hash = SCREEN_HASH.import;
                },
              }
            : {}),
        });
        leaveGuard = { isDirty: () => false, destroy: () => github.destroy() };
        return;
      }
      case "check":
        screen.innerHTML = `${renderAppBar("動作確認ページ", { back: true })}<div id="checkRoot"></div>`;
        mountCheckPage(screen.querySelector<HTMLElement>("#checkRoot")!);
        return;
    }
  };
  // 編集者が校閲中の話は、作者は書かない（本体の書き込み口の関所と同じ。`reviewLockGate.ts`。引継ぎ書 286章）
  // アプリの中で1行を替えたら、同じ行に残った表記ゆれの「見つけたときの行の文」も追って直す（まとめて採るとき、行が同じかを見る）
  setLineChangeFollower((path, change) => {
    const list = readProposals(globalThis.localStorage);
    if (list.some((item) => item.lineText === change.lineBefore || item.onlyLine === change.lineBefore)) writeProposals(globalThis.localStorage, followLineText(list, path, change.line, change.lineBefore, lineAfter(change), change.alone === true));
  });
  setBodyWriteGuard(reviewLockGuard(store, () => readEditorMode(globalThis.localStorage)));
  // 話の画面にいるあいだに作り直されたら、その話へ戻す（`episodeCaret.ts`。引継ぎ書 331章）。最初の render の前に画面を替える：
  // 一覧を先に描くと、すぐあとの自動の受信がその作品を触り始め、話へ移ると「いま同期しています」で止まる。
  // 話が無くなっていたら、話の画面が「読めませんでした」を出す（話の画面を離れると覚えは消えるので、名前替え・受信で消えた話は覚えていない）
  const resumeEntry = readResumeEpisode(globalThis.localStorage);
  if (shouldResumeEpisode(location.hash, resumeEntry)) {
    const resumeHash = episodeHash(resumeEntry.root, resumeEntry.path);
    if (parseRoute(resumeHash).kind === "episode") history.replaceState(null, "", resumeHash);
  }
  // アプリの操作で消した物を控える（控えに無い物が無くなっていたら、送る前に訊く。引継ぎ書 377章）
  if (store instanceof CapacitorFileStore) setDeletionRecorder(createDeletedRecorder(() => createGitFs(new CapacitorGitFsBackend())));
  window.addEventListener("hashchange", render);
  startAsides(store);
  render();
  // GitHub のサインインを待っている途中でアプリが作り直されたら（端末のメモリーが足りず、ほかのアプリにいるあいだに止められる）、
  // コードの画面へ戻して続きから待つ（2026-12-13 AQUOS。引継ぎ書 326章）
  void readPending(githubPendingStore(), Date.now()).then((pending) => {
    if (pending && parseRoute(location.hash).kind !== "github") location.hash = pending.start ? GITHUB_START_HASH : SCREEN_HASH.github;
  });
  // 取り寄せてある明朝を使う（照らして合うときだけ。引継ぎ書 68章）
  void loadInstalledFont();

  // 自動の取得（設計書 6章。引継ぎ書 66章）：開いたとき・前に出たとき。原稿を開いていないときだけ、早送りだけ
  const gitRepos = async (): Promise<string[]> => {
    if (!(store instanceof CapacitorFileStore)) return [];
    const backend = new CapacitorGitFsBackend();
    const repos: string[] = [];
    for (const name of await backend.readdir("/").catch(() => [] as string[])) {
      if (!name.startsWith(".") && (await backend.stat(`/${name}/.git`).catch(() => undefined))) repos.push(name);
    }
    return repos;
  };
  const githubToken = async () => (store instanceof CapacitorFileStore ? secretVault().get(GITHUB_TOKEN_SECRET) : undefined);
  /** 引き下げての最新化が走っているか（自動の取得と重ねない） */
  let pulling = false;
  /** 自動の受信がいま触っている作品と、それが変わるのを待つ札の数え */
  let autoFetchCurrent: string | undefined;
  const countWaiters: (() => void)[] = [];
  /** いま開いている画面が触る作品（リポジトリ）。話・話の一覧（名前の変更・削除）・同期・競合・あらすじ・AI の画面など */
  const openRepo = (): string | undefined => {
    const route = parseRoute(location.hash);
    if (!("root" in route) || !route.root) return undefined;
    return route.root.split("/")[0];
  };
  /** 全体同期がいま受信・送信している作品 */
  let syncAllCurrent: string | undefined;
  const autoFetch = createAutoFetch({
    listRepos: gitRepos,
    token: githubToken,
    // 1回の取得ごとに置き場を作る（`.git` を覚えるのはその1回のあいだだけ。`createGitFs` の `steadyGitDir`）
    fetchOne: (root, token) =>
      timed(`自動の受信：${root}`, () =>
        fetchAfterRescue({ fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), root, token, store, fastForwardOnly: true, timing: stageTiming(`自動の受信：${root}`) }).then(afterIntegrated(store, root))
      ),
    canRun: () => {
      const kind = parseRoute(location.hash).kind;
      // ユーザー辞書も外す：ファイルを選んで戻ったときに受信が始まると、開いていた話へすぐ戻れない
      if (kind === "userDictionary") return false;
      // 同期の画面（G）も外す（［取ってくる］［送る］と同じ作品の git を重ねて触らない）
      return !pulling && !leaveGuard && !bulkRunning && kind !== "episode" && kind !== "conflict" && kind !== "kept" && kind !== "lost" && kind !== "lostzip" && kind !== "tategaki" && kind !== "import" && kind !== "backup" && kind !== "sync";
    },
    onHeld: (root, outcome) => noteFailure("自動の受信", outcomeText(outcome), { 種別: outcome.kind, 作品: root }),
    onCurrent: (root) => {
      autoHint = root === undefined ? undefined : `GitHub に新しい変更がないか確認しています（${root}）。ほかの作品は開けます`;
      paintHint();
      autoFetchCurrent = root;
      for (const wake of countWaiters.splice(0)) wake();
    },
  });
  // 札の数えは、自動の受信がいま触っている作品（リポジトリ）を数えない。同じ書庫を2つが同時にたどると、どちらも遅くなる
  // （2026-12-05 iPad。引継ぎ書 264章）。自動の受信がその作品を済ませるまで、札は「確認中…」のまま待つ
  busyRepos = () => [autoFetchCurrent, syncAllCurrent].filter((repo): repo is string => repo !== undefined);
  waitBeforeCount = async (repo) => {
    while (autoFetchCurrent === repo) await new Promise<void>((resolve) => countWaiters.push(resolve));
  };
  // 引き下げての最新化（2026-11-29 作者「作品タブで下にスライドさせたら、状況を最新化したりできないでしょうか？」。`pullRefresh.ts`）：
  // 作品の一覧のいちばん上で下へ引いて離すと、GitHub とつないだ作品を［取ってくる］と同じ取り方で取ってきて、札と字数を出し直す
  const onWorkList = () => {
    const route = parseRoute(location.hash);
    return route.kind === "tab" && route.tab.id === "works";
  };
  /** 引き下げ・全体同期の1行（あれば、自動の受信の1行より先に出す） */
  let listHint: string | undefined;
  /** 自動の受信の1行（2026-12-05 作者「確認中はその旨を記載した上で表示し、並行して操作可能に」。引継ぎ書 264章） */
  let autoHint: string | undefined;
  const paintHint = () => {
    const hint = screen.querySelector<HTMLElement>("#pullHint");
    if (!hint) return;
    const text = listHint ?? autoHint;
    hint.hidden = text === undefined;
    hint.textContent = text ?? "";
  };
  const pullHint = (text: string | undefined) => {
    listHint = text;
    paintHint();
  };
  /**
   * 引いているあいだは一覧が指について下がり、回る印が引くほど回る。離して受け取っているあいだは、一覧を少し下げたまま
   * 印がぐるぐる回り、済んだら一覧が元へ戻る（2026-12-06 作者「ちょっと下がってぐるぐる回り出すUI」。引継ぎ書 272章）
   */
  let pullLook: "idle" | "spin" = "idle";
  const paintPull = (look: { kind: "idle" } | { kind: "drag"; distance: number; ready: boolean } | { kind: "spin" }) => {
    const body = screen.querySelector<HTMLElement>("#pullBody");
    const spinner = screen.querySelector<HTMLElement>("#pullSpinner");
    if (!body || !spinner) return;
    pullLook = look.kind === "spin" ? "spin" : "idle";
    const offset = look.kind === "drag" ? pullOffset(look.distance) : look.kind === "spin" ? PULL_REFRESH_OFFSET_PX : 0;
    body.classList.toggle("dragging", look.kind === "drag");
    body.style.transform = offset > 0 ? `translateY(${offset}px)` : "";
    spinner.hidden = offset <= 0;
    spinner.classList.toggle("ready", look.kind === "drag" && look.ready);
    spinner.classList.toggle("spinning", look.kind === "spin");
    spinner.style.setProperty("--pull-offset", `${offset}px`);
    spinner.style.setProperty("--pull-angle", look.kind === "drag" ? `${pullAngle(look.distance)}deg` : "0deg");
    spinner.style.opacity = look.kind === "drag" ? String(Math.min(1, look.distance / PULL_READY_PX)) : "";
  };
  /** 自動の受信のあいだに引いて離したとき、その受信が済むのを待っている（2026-12-06 作者の答え「自動の受信中に引いても回る印を出す」） */
  let pullWaiting = false;
  watchPullDown(screen, {
    atTop: () => onWorkList() && window.scrollY <= 0,
    busy: () => pulling || pullWaiting,
    onStage: (stage, distance) => {
      if (pulling || pullWaiting) return;
      paintPull(stage === "idle" ? { kind: "idle" } : { kind: "drag", distance, ready: stage === "ready" });
      // 自動の受信のあいだは、その1行（確認している作品）を消さない
      if (!autoFetch.isRunning()) pullHint(stage === "ready" ? "離すと最新にします" : stage === "pulling" ? "下に引いて離すと更新します" : undefined);
    },
    onPull: () => {
      if (autoFetch.isRunning()) {
        // 自動の受信と重ねて取りに行かない（同じ作品の git を2つが触ると遅くなる）。印を回して、済むのを待つ
        pullWaiting = true;
        paintPull({ kind: "spin" });
        void autoFetch.whenIdle().finally(() => {
          pullWaiting = false;
          paintPull({ kind: "idle" });
          workListCache?.cache.clear();
          if (onWorkList() && !leaveGuard) {
            toast("自動の受信が済みました");
            renderKeepingList();
          }
        });
        return;
      }
      pulling = true;
      paintPull({ kind: "spin" });
      pullHint("更新しています…");
      void refreshWorks({
        listRepos: gitRepos,
        token: githubToken,
        fetchOne: (root, token) =>
          fetchAfterRescue({ fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), root, token, store }).then(afterIntegrated(store, root)),
        canRun: () => !leaveGuard && onWorkList(),
      })
        .then((result) => {
          for (const failure of result.failures) noteFailure("引き下げての最新化", failure.text, { 種別: failure.kind, 作品: failure.root });
          if (result.message) toast(result.message);
        })
        .catch((error: unknown) => noteFailure("引き下げての最新化", error))
        .finally(() => {
          pulling = false;
          paintPull({ kind: "idle" });
          pullHint(undefined);
          // 札（同期済み・競合・未投稿）と字数を出し直す。引き下げは「最新にする」ので、覚えた一覧も全部読み直す
          workListCache?.cache.clear();
          if (onWorkList() && !leaveGuard) renderKeepingList();
        });
    },
  });
  afterWorksRender = () => {
    paintHint();
    // 受け取っているあいだに描き直したら、一覧を下げたまま印を回し続ける
    if (pullLook === "spin") paintPull({ kind: "spin" });
    syncAllCancelButton(cancelAll !== undefined);
  };

  /*
    編集者メニュー（設計書 13.3・13.4。段 4-2）：「招待から作品を追加」と「1. 最新原稿の受け取り」。
    受け取りは編集部の作品だけを受信する（作者へは何も送らない。本体の編集者モードの「保存・同期」と同じ）
  */
  let editorBusy = false;
  const startEditorJoin = async (): Promise<void> => {
    if (!(store instanceof CapacitorFileStore)) return toast(NOT_BUILT_MESSAGE);
    const token = await githubToken();
    if (!token) {
      goSignIn();
      return;
    }
    const listed = await readInvitations(token);
    if (!listed.ok) return toast(listed.offline ? "通信できないため、招待を読み込めませんでした" : "招待を読み込めませんでした");
    const picked = await chooseFrom([
      ...listed.invitations.map((invitation) => ({ id: invitation.fullName, label: invitation.fullName })),
      { id: "__link", label: "リンクの貼り付け" },
    ]);
    if (picked === undefined) return;
    const link = picked === "__link" ? await askText("作者から届いた GitHub のリンク", { okLabel: "受信", validate: (value) => (value.trim() ? undefined : "リンクを入れてください") }) : picked;
    if (!link) return;
    editorBusy = true;
    pullHint("作品を受信しています…");
    try {
      const result = await joinAsEditor({ link: link.trim(), token, backend: new CapacitorGitFsBackend(), onKept: tellKept });
      toast(joinResultText(result));
      if (result.kind === "joined") {
        workListCache?.cache.clear();
        if (onWorkList() && !leaveGuard) render();
      }
    } catch (error) {
      noteFailure("招待から作品を追加", error);
      toast("作品を受信できませんでした");
    } finally {
      editorBusy = false;
      pullHint(undefined);
    }
  };
  /** 前に招いた編集部の人（全作品の editing.json から。本体の `collectEditorCandidates` と同じく、この作品を先に・大文字小文字を1つに） */
  const editorCandidates = async (workRoot: string): Promise<string[]> => {
    const roots = [workRoot, ...(await gitRepos()).filter((root) => root !== workRoot)];
    const seen = new Map<string, string>();
    for (const root of roots) {
      const site = await readEditingSite(store, root);
      for (const login of [site.formerEditorLogin, site.editorLogin]) {
        if (login && /^[A-Za-z0-9-]+$/.test(login) && !seen.has(login.toLowerCase())) seen.set(login.toLowerCase(), login);
      }
    }
    return [...seen.values()];
  };
  /** 渡す・採否を返す（同じ写しを送る。返すときは写しを作らない） */
  const runShare = async (workRoot: string, editorLogin: string | undefined, allowCreate: boolean): Promise<void> => {
    const token = await editorToken();
    if (!token) return;
    const user = await editorUser(token);
    if (!user) return toast("通信できないため、GitHub の名前を読み込めませんでした");
    editorBusy = true;
    pullHint(allowCreate ? "編集部へ渡しています…" : "採否を編集部へ返しています…");
    try {
      const result = await shareWithEditor({ store, workRoot, token, author: githubIdentity(user.login, user.id), editorLogin, allowCreate, scanOptions });
      if (!result.ok) return void tell(shareFailureText(result.failure));
      const notes = [
        allowCreate ? (result.sent ? "編集部へ渡しました" : "コピーはすでに最新です") : "採否を編集部へ返しました",
        ...(result.skipped > 0 ? [`校閲中の${result.skipped}件は置き換えていません`] : []),
        ...(result.invite === "invited" ? [`${editorLogin} さんへ招待を送りました（GitHub の通知から承認してもらいます）`] : []),
        ...(result.invite && typeof result.invite === "object" ? [result.invite.failed] : []),
      ];
      await tell(`${notes.join("。")}。`);
    } catch (error) {
      noteFailure(allowCreate ? "編集部へ渡す" : "採否を返す", error);
      void tell(allowCreate ? "渡せませんでした。" : "返せませんでした。");
    } finally {
      editorBusy = false;
      pullHint(undefined);
      workListCache?.cache.touch(workRoot);
      if (!leaveGuard) render();
    }
  };
  /*
    作品の長押し →［編集部へ渡す］（設計書 13.5.1）。初めては編集部の GitHub の名前を訊き（前に招いた人は候補に並ぶ）、
    何をするかを出してから渡す。2回目からは同じ写しを置き換える
  */
  const shareToEditor = async (workRoot: string): Promise<void> => {
    if (pulling || editorBusy) return;
    const site = await readEditingSite(store, workRoot);
    const title = await readWorkLayout(store, workRoot).then((layout) => layout.title).catch(() => workRoot);
    let login = site.editorLogin;
    if (!login) {
      const candidates = await editorCandidates(workRoot);
      const picked = candidates.length
        ? await chooseFrom([...candidates.map((name) => ({ id: name, label: name })), { id: "__new", label: "名前を入れる" }], "やめる", "渡す相手（編集部の GitHub の名前）")
        : "__new";
      if (picked === undefined) return;
      login =
        picked === "__new"
          ? (await askText("編集部の GitHub の名前", { okLabel: "次へ", validate: (value) => (/^[A-Za-z0-9-]+$/.test(value.trim()) ? undefined : "GitHub の名前（英数字と -）を入れてください") }))?.trim()
          : picked;
      if (!login) return;
    }
    const first = !copyRepoOf(site);
    const sure = await askChoice(
      first
        ? `「${title}」を編集部（${login}）へ渡します。本文と設定資料を、渡す作品だけの非公開のリポジトリへ送り、招待を送ります。`
        : `編集部（${login}）のコピーを、現在の本文と設定資料で置き換えます。校閲中の話は置き換えません。`,
      "渡す",
      "やめる"
    );
    if (!sure) return;
    await runShare(workRoot, login, true);
  };
  /*
    作者の側：編集部の提案の取り込み（設計書 13.5.1。段 4-6）。話の一覧を開いたとき、作品に写し（`.aiwriter/editing.json` の
    `remoteUrl`）があれば、写しの提案の台帳だけを API で読み（リポジトリ全体は取らない）、まだ取り込んでいない提案があれば
    「編集部の提案：N件［取り込み］」を出す。圏外・読めなければ出さない
  */
  async function showEditorCopyBanner(slot: HTMLElement, workRoot: string, stillHere: () => boolean): Promise<void> {
    // 本物の GitHub で試すまでは隠す（写しを読みにも行かない）
    if (!readEditorShareEnabled(globalThis.localStorage)) return;
    if ((await isEditorWork(store, workRoot)) !== false) return;
    const ref = copyRepoOf(await readEditingSite(store, workRoot));
    if (!ref) return;
    const token = await githubToken();
    if (!token) return;
    const copy = await readCopyFile(ref, EDITOR_PROPOSALS_PATH, token);
    if (!copy.ok || !stillHere()) return;
    const mine = await readAuthorProposals(store, workRoot);
    const count = newProposalCount(mine, copy.text);
    if (!stillHere()) return;
    if (count > 0) {
      slot.insertAdjacentHTML(
        "afterbegin",
        `<p class="flag warn long editor-import">編集部の提案：${count}件<button type="button" class="ghost" data-editor-import="${escapeHtml(workRoot)}">取り込み</button></p>`
      );
      return;
    }
    // 採否を決め終えたら（未決が0件。本体の `shouldReturnDecisions`）、まだ写しに無い決定を返す
    const unreturned = unreturnedDecisionCount(mine, copy.text);
    if (unreturned > 0 && (await readEditorProposals(store, workRoot)).every((view) => view.status !== "pending") && stillHere()) {
      slot.insertAdjacentHTML(
        "afterbegin",
        `<p class="flag warn long editor-import">採否を編集部へ返す：${unreturned}件<button type="button" class="ghost" data-editor-return="${escapeHtml(workRoot)}">返す</button></p>`
      );
    }
  }
  root.addEventListener("click", (event) => {
    const workRoot = (event.target as HTMLElement).closest<HTMLElement>("[data-editor-return]")?.dataset.editorReturn;
    if (!workRoot || pulling || editorBusy || !readEditorShareEnabled(globalThis.localStorage)) return;
    void (async () => {
      const site = await readEditingSite(store, workRoot);
      // 相手の名前は無くてよい（送り先は写しの場所で決まる。持ち主自身は招待を断られて名前を覚えないので、名前を求めると返せなかった。
      // 引継ぎ書 335章）。写しを覚えていなければ、送る所が「写しが無い」と出す
      await runShare(workRoot, site.editorLogin, false);
    })();
  });
  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-editor-import]");
    const workRoot = button?.dataset.editorImport;
    if (!button || !workRoot || !readEditorShareEnabled(globalThis.localStorage)) return;
    button.setAttribute("disabled", "");
    void (async () => {
      const token = await githubToken();
      const ref = copyRepoOf(await readEditingSite(store, workRoot));
      if (!token || !ref) return toast("GitHub にサインインしていないため、取り込めません");
      const read = await readCopyLedgers(ref, token);
      if (!read.ok) return toast(read.kind === "offline" ? "通信できないため、取り込めませんでした" : nextAction(read.kind));
      const site = await readEditingSite(store, workRoot);
      const added = await mergeCopyLedgers(store, workRoot, read.ledgers, site.editorLogin);
      // 大事な結果なので窓で出す（トーストは見逃す。287章の3）
      void tell(added.proposals > 0 ? `編集部の提案を取り込みました（${added.proposals}件）。原稿の［校正・メモ］に並びます。` : "新しい提案はありません。");
      workListCache?.cache.touch(workRoot);
      if (!leaveGuard) render();
    })()
      .catch((error: unknown) => {
        noteFailure("編集部の提案の取り込み", error);
        void tell("取り込めませんでした。");
      })
      .finally(() => button.removeAttribute("disabled"));
  });
  const receiveEditorWorks = async (): Promise<void> => {
    if (pulling || editorBusy) return;
    pulling = true;
    pullHint("最新の原稿を受信しています…");
    try {
      const result = await refreshWorks({
        listRepos: async () => {
          const repos = await gitRepos();
          const kinds = await Promise.all(repos.map((repo) => isEditorWork(store, repo)));
          return repos.filter((_, index) => kinds[index] === true);
        },
        token: githubToken,
        fetchOne: (root, token) => fetchAfterRescue({ fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), root, token, store }).then(afterIntegrated(store, root)),
        canRun: () => !leaveGuard,
      });
      for (const failure of result.failures) noteFailure("編集者メニューの受け取り", failure.text, { 種別: failure.kind, 作品: failure.root });
      toast(result.message ?? "受信する編集部の作品がありません");
    } catch (error) {
      noteFailure("編集者メニューの受け取り", error);
    } finally {
      pulling = false;
      pullHint(undefined);
      workListCache?.cache.clear();
      if (onWorkList() && !leaveGuard) render();
    }
  };
  /** 編集部の作品（招待から受け取ったリポジトリ） */
  const editorRoots = async (): Promise<string[]> => {
    const repos = await gitRepos();
    const kinds = await Promise.all(repos.map((repo) => isEditorWork(store, repo)));
    return repos.filter((_, index) => kinds[index] === true);
  };
  /** 手順を当てる編集部の作品を選ぶ（1つなら訊かない） */
  const pickEditorWork = async (title: string): Promise<string | undefined> => {
    const roots = await editorRoots();
    if (roots.length === 0) {
      toast("編集部の作品がありません。「招待から作品を追加」で受信してください");
      return undefined;
    }
    if (roots.length === 1) return roots[0];
    return chooseFrom(
      roots.map((root) => ({ id: root, label: root })),
      "やめる",
      title
    );
  };
  /** 編集者の名前（GitHub のログイン名。設計書 13.2。送るときの著者と同じ） */
  const editorUser = async (token: string): Promise<GithubUser | undefined> => {
    let user = readGithubUser(globalThis.localStorage);
    if (!user) {
      user = await fetchGithubLogin(token);
      if (user) writeGithubUser(globalThis.localStorage, user);
    }
    return user;
  };
  const editorToken = async (): Promise<string | undefined> => {
    if (!(store instanceof CapacitorFileStore)) {
      toast(NOT_BUILT_MESSAGE);
      return undefined;
    }
    const token = await githubToken();
    if (!token) {
      goSignIn();
    }
    return token;
  };
  /** 編集部の作品の受信（早送りに限らない。台帳の .jsonl は両側の行を残す。編集者メニューの受け取りと同じ形） */
  const receiveEditorWork = (workRoot: string, token: string): Promise<SyncOutcome> =>
    fetchAfterRescue({ fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), root: workRoot, token, store }).then(afterIntegrated(store, workRoot));
  /**
   * 台帳だけを送る（2. で範囲を知らせる・6. で返す）。送れたかを返す。
   * 送ったあと手元へ取り込めなければ、その場で受信する（2. と 6. のあいだに受信が無くても 6. が止まらない。引継ぎ書 287章の不具合1）
   */
  const sendEditorLedger = async (workRoot: string, token: string, user: GithubUser, message: string): Promise<{ ok: boolean; text: string }> => {
    const outcome = await sendLedger({
      fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }),
      root: workRoot,
      token,
      author: githubIdentity(user.login, user.id),
      message,
      receive: () => receiveEditorWork(workRoot, token),
    });
    if (outcome.kind === "pushed" && !outcome.adopted) noteFailure(`台帳の送信（${message}）`, "送れたが手元へ取り込めなかった", { 作品: workRoot });
    if (outcome.kind === "outside_ledger") return { ok: false, text: outsideLedgerText(outcome.files) };
    if (outcome.kind === "pushed" || outcome.kind === "nothing_to_push") return { ok: true, text: outcomeText(outcome) };
    // 編集部の作品は同期の画面から送れないので、そこへは案内しない
    if (outcome.kind === "mass_delete") return { ok: false, text: `記録の${massDeletionCount(outcome.found)}、この端末で見つからないため、送信を中止しました。アプリを開き直して、もう一度試してください` };
    return { ok: false, text: outcomeText(outcome) };
  };
  /*
    2. 校閲範囲の選択（設計書 13.4。本体の 5.6.6）：話を続けて選び、鍵（校閲中）を取って、すぐ作者へ知らせる（台帳だけを送る）。
    送れなくても校閲は始められる（範囲は 6. で提案と一緒に届く。本体の `reviewRangeNotifyFailedMessage` と同じ考え）
  */
  const startEditorRange = async (): Promise<void> => {
    if (pulling || editorBusy) return;
    const token = await editorToken();
    if (!token) return;
    const workRoot = await pickEditorWork("校閲する作品");
    if (!workRoot) return;
    const user = await editorUser(token);
    if (!user) return toast("通信できないため、GitHub の名前を読み込めませんでした");
    const work = await scanWorkFolder(store, workRoot, scanOptions);
    const locks = await readWorkLocks(store, workRoot);
    const rows = work.episodes.flatMap((episode) => {
      const path = toStorePath(episode.filePath);
      if (!path?.startsWith(`${workRoot}/`) || episode.hasConflictMarkers) return [];
      const file = path.slice(workRoot.length + 1);
      const lock = lockOfFile(locks, file);
      return [{ file, name: episodeName(path), lockedByOther: !!lock && !(lock.holderKind === "editor" && lock.holder === user.login) }];
    });
    if (rows.length === 0) return toast("校閲できる話がありません");
    const label = (row: (typeof rows)[number]) => (row.lockedByOther ? `${row.name}（ほかの人が校閲中）` : row.name);
    const first = await chooseFrom(
      rows.map((row, index) => ({ id: String(index), label: label(row) })),
      "やめる",
      "校閲する範囲のはじめの話"
    );
    if (first === undefined) return;
    const from = Number(first);
    const last =
      from === rows.length - 1
        ? String(from)
        : await chooseFrom(
            rows.slice(from).map((row, index) => ({ id: String(from + index), label: label(row) })),
            "やめる",
            "校閲する範囲のおわりの話"
          );
    if (last === undefined) return;
    const picked = rows.slice(from, Number(last) + 1);
    const files = picked.filter((row) => !row.lockedByOther).map((row) => row.file);
    if (files.length === 0) return toast("選んだ話は、どれもほかの人が校閲中です");
    const range = describeLockRange(files);
    const skipped = picked.length - files.length;
    const sure = await askChoice(
      `${range}を校閲中にします。作者のモバイル版とパソコンにも「校閲中」と出て、作者はそのあいだ書き換えずに待ちます。` +
        (skipped > 0 ? `（ほかの人が校閲中の ${skipped}話は除外します）` : ""),
      "校閲中にする",
      "やめる"
    );
    if (!sure) return;
    editorBusy = true;
    pullHint("校閲中にしています…");
    try {
      await takeReviewLocks(store, workRoot, files, user.login);
      const message = reviewRangeStartedMessage(range);
      const sent = await sendEditorLedger(workRoot, token, user, `校閲範囲：${range}`).catch((error: unknown) => {
        noteFailure("校閲範囲の選択（作者へ知らせる）", error);
        return { ok: false, text: "" };
      });
      await tell(`${message.headline}${message.note}` + (sent.ok ? "" : `\n\n${reviewRangeNotifyFailedMessage()}`));
    } catch (error) {
      noteFailure("校閲範囲の選択", error);
      toast("校閲中にできませんでした");
    } finally {
      editorBusy = false;
      pullHint(undefined);
      workListCache?.cache.clear();
      if (onWorkList() && !leaveGuard) render();
    }
  };
  /*
    6. 校閲終了・作者へ返却（設計書 13.4。本体の `features/finishReview.ts`）：本文が変わっていれば何もせずに止め、
    自分の鍵を全部外して、台帳（提案・鍵・履歴）だけを送る
  */
  const finishEditorReview = async (): Promise<void> => {
    if (pulling || editorBusy) return;
    const token = await editorToken();
    if (!token) return;
    const workRoot = await pickEditorWork("返却する作品");
    if (!workRoot) return;
    const user = await editorUser(token);
    if (!user) return toast("通信できないため、GitHub の名前を読み込めませんでした");
    const outside = await ledgerOutsideChanges(createGitFs(new CapacitorGitFsBackend(), { snapshot: true }), workRoot).catch(() => [] as string[]);
    if (outside.length > 0) return void tell(outsideLedgerText(outside));
    const held = locksHeldBy(await readWorkLocks(store, workRoot), user.login);
    const sure = await askChoice(
      `校閲を終えて、追加した提案を作者へ返します。` + (held.length > 0 ? `校閲中の${describeLockRange(held)}は解除します。` : "") + `本文は送りません。`,
      "返却",
      "やめる"
    );
    if (!sure) return;
    editorBusy = true;
    pullHint("作者へ返しています…");
    try {
      // 先に受け取る（手元が遅れていれば、鍵を外す前にそろえる。受け取れなければ何も書かずに止める）
      const received = await receiveEditorWork(workRoot, token);
      if (received.kind !== "fetched" && received.kind !== "up_to_date") {
        await tell(`返せませんでした。先に GitHub から受信できませんでした（${outcomeText(received)}）。`);
        return;
      }
      await releaseOwnLocks(store, workRoot, user.login);
      const sent = await sendEditorLedger(workRoot, token, user, "校閲終了");
      // 大事な結果なので窓で出す（トーストは見逃す。287章の不具合3）
      await tell(sent.ok ? "作者へ返しました。" : `返せませんでした。${sent.text}`);
    } catch (error) {
      noteFailure("校閲終了・作者へ返却", error);
      await tell("返せませんでした。");
    } finally {
      editorBusy = false;
      pullHint(undefined);
      workListCache?.cache.clear();
      if (onWorkList() && !leaveGuard) render();
    }
  };
  /** 4. 修正提案・メモ：置き方の案内（置くのは原稿の画面の［…］。本体も原稿で選んで置く） */
  const explainEditorPropose = async (): Promise<void> => {
    const workRoot = await pickEditorWork("提案を追加する作品");
    if (!workRoot) return;
    await tell(
      "原稿で直したい文字を選び、右上の［…］→［修正提案］を押すと、直した案と理由を作者への提案に追加します（本文は書き換えません）。" +
        "選ばずに［…］→［メモ］を押すと、その行への意見を追加します。追加した提案は「6. 校閲終了・作者へ返却」で作者へ届きます。"
    );
    location.hash = `#/work/${encodeURIComponent(workRoot)}`;
  };
  /** 3. 機械による検出：走らせ方の案内（走らせるのは原稿の［…］か話の長押し。指摘は［提案として置く］で台帳へ） */
  const explainEditorDetect = async (): Promise<void> => {
    const workRoot = await pickEditorWork("検出をかける作品");
    if (!workRoot) return;
    await tell(
      "話の一覧で話を長押しするか、原稿の右上の［…］から、誤字脱字・推敲・異字同訓を実行します（AI はこの端末に登録した APIキーで動きます）。" +
        "指摘は［校正・メモ］に並び、［提案に追加］を押すと作者への提案になります（本文は書き換えません）。"
    );
    location.hash = `#/work/${encodeURIComponent(workRoot)}`;
  };
  /** 置いた提案（自分の）を新しい順に。作者の決定の印つき */
  const ownProposals = async (workRoot: string, login: string): Promise<ProposalView[]> =>
    (await readEditorProposals(store, workRoot)).filter((view) => view.proposer === login).sort((a, b) => b.time.localeCompare(a.time));
  const proposalStatusLabel = (view: ProposalView): string =>
    view.status === "pending" ? "未決" : view.status === "rejected" ? "見送り" : view.status === "read" || isOpinionOnly(view) ? "読まれた" : "採用";
  const proposalLabel = (view: ProposalView): string => `${episodeNameOf(view.file)} ${view.line}行 ${editorHeadline(view)}（${proposalStatusLabel(view)}）`;
  /*
    5. 置いた提案の見直し・7. 作者の採否（設計書 13.4。本体の「置いた提案の一覧」「作者の採否」）：自分の提案を新しい順に並べ、
    選ぶと本文のその話を開く。7. は頭に採否の数（本体の `describeDecisionCounts`）
  */
  const listEditorProposals = async (decisions: boolean): Promise<void> => {
    const workRoot = await pickEditorWork(decisions ? "採否を見る作品" : "見直す作品");
    if (!workRoot) return;
    const login = readGithubUser(globalThis.localStorage)?.login;
    if (!login) return toast("先に GitHub にサインインしてください");
    const views = (await ownProposals(workRoot, login)).filter((view) => !decisions || view.status !== "pending");
    if (views.length === 0) return toast(decisions ? "作者が採否を決めた提案はありません" : "追加した提案はありません");
    const title = decisions ? `作者の採否：${describeDecisionCounts(summarizeDecisions(views))}` : `追加した提案：${views.length}件（新しい順）`;
    const picked = await chooseFrom(
      views.map((view, index) => ({ id: String(index), label: proposalLabel(view) })),
      "閉じる",
      title
    );
    if (picked === undefined) return;
    const view = views[Number(picked)]!;
    location.hash = episodeHash(workRoot, `${workRoot}/${view.file}`);
  };
  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-editor-join]")) return void startEditorJoin();
    const step = target.closest<HTMLElement>("[data-editor-step]");
    if (!step) return;
    const key = step.dataset.editorStep!;
    if (!EDITOR_READY_STEPS.has(key)) return toast("この手順は未対応です");
    if (key === "receive") void receiveEditorWorks();
    if (key === "range") void startEditorRange();
    if (key === "return") void finishEditorReview();
    if (key === "propose") void explainEditorPropose();
    if (key === "detect") void explainEditorDetect();
    if (key === "review") void listEditorProposals(false);
    if (key === "decisions") void listEditorProposals(true);
  });
  // 全体同期の［中止］（2026-12-05 iPad で「同期しています…」のまま26分止まり、止める手が無かった。引継ぎ書 261章）。
  // いまの作品の受信・送信は途中で切らず（書きかけで止めない）、済んだ所で次へ進まない
  let cancelAll: (() => void) | undefined;
  const syncAllCancelButton = (shown: boolean) => {
    const cancel = screen.querySelector<HTMLButtonElement>("#syncAllCancel");
    if (cancel) cancel.hidden = !shown;
  };
  screen.addEventListener("click", (event) => {
    if (!(event.target as HTMLElement).closest("#syncAllCancel") || !cancelAll) return;
    cancelAll();
    syncAllCancelButton(false);
    pullHint("中止しています…（現在の作品が完了したら停止します）");
  });
  // 全体同期（`syncAll.ts`）：GitHub とつないだ作品を1つずつ、受信してから送信する。済むまでボタンを押せなくする
  screen.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("#syncAll");
    if (!button || syncingAll) return;
    if (pulling) {
      toast("GitHub から受信中です。完了後に、もう一度お試しください");
      return;
    }
    syncingAll = true;
    pulling = true;
    button.disabled = true;
    let cancelled = false;
    let onCancel: () => void = () => undefined;
    const cancelledSignal = new Promise<void>((resolve) => (onCancel = resolve));
    cancelAll = () => {
      cancelled = true;
      onCancel();
    };
    syncAllCancelButton(true);
    pullHint("同期しています…");
    // 自動の受信が走っていても待たずに始める（2026-12-05 作者の答え 3A。引継ぎ書 264章）。自動の受信は、いま触っている作品が
    // 済んだら止め（残りは全体同期が受け持つ）、その作品だけを最後に回して、自動の受信が済んでから受信する
    const busyRoot = autoFetch.isRunning() ? autoFetch.current() : undefined;
    autoFetch.stopAfterCurrent();
    const idle = autoFetch.whenIdle();
    void syncAllWorks<WorkSyncState | undefined>({
          listRepos: gitRepos,
          token: githubToken,
          fetchOne: (root, token) =>
            timed(`全体同期の受信：${root}`, () =>
              fetchAfterRescue({ fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), root, token, store, timing: stageTiming(`全体同期の受信：${root}`) }).then(afterIntegrated(store, root))
            ),
          // 受信のあとに数えた送っていない話を、版の見出しにそのまま使う（数え直すと書庫ぜんぶをもう一度たどる）
          sendOne: (root, token, state) => timed(`全体同期の送信：${root}`, () => sendRepo(root, token, state)),
          // 消した話は、同期の画面で「消した」の印を見てから送る
          unsent: async (root) => {
            const state = await syncStateOf(store, root);
            return state === "unreadable" || state === "half" ? "unknown" : { deleted: (state?.unsent ?? []).filter((file) => file.deleted).length, state };
          },
          // ほかの画面へ移っても続ける（2026-12-05 作者の答え「同期中もほかの画面へ移れる」）。止めるのは［中止］と、
          // 作品を消す・取り寄せるなどの書き換え中（leaveGuard）だけ
          canRun: () => !cancelled && !leaveGuard,
          // その作品の話・同期の画面・競合の画面などを開いていたら、その作品は次の同期に回す（開いている話を取り込みで書き換えない）
          skip: (root) => openRepo() === root,
          later: () => (busyRoot ? { root: busyRoot, ready: idle } : undefined),
          cancelled: cancelledSignal,
          onProgress: (progress) => {
            syncAllCurrent = progress.waiting ? undefined : progress.root;
            if (cancelled) return;
            pullHint(
              progress.waiting
                ? `同期しています（${progress.index}/${progress.total}）：${progress.root} は自動の受信の完了を待っています。ほかの作品は開けます`
                : `同期しています（${progress.index}/${progress.total}）：${progress.root} の${progress.step === "receive" ? "受信" : "送信"}。ほかの作品は開けます`
            );
          },
          onError: (root, step, error) => noteFailure(step === "receive" ? "全体同期（受け取る）" : "全体同期（送る）", error, { 作品: root }),
        })
      .then((result) => {
        for (const failure of result.failures) {
          noteFailure(failure.step === "receive" ? "全体同期（受け取る）" : "全体同期（送る）", failure.text, { 種別: failure.kind, 作品: failure.root });
        }
        if (result.signIn) {
          location.hash = "#/github";
          return;
        }
        if (result.message) toast(result.message);
      })
      .catch((error: unknown) => {
        noteFailure("全体同期", error);
        toast(outcomeText({ kind: "failed", reason: "unknown" }));
      })
      .finally(() => {
        syncingAll = false;
        pulling = false;
        syncAllCurrent = undefined;
        cancelAll = undefined;
        syncAllCancelButton(false);
        pullHint(undefined);
        // 札（送り済み・競合・未投稿）と字数を出し直す。ボタンも押せるように戻る（話の一覧にいても。自動の受信と同じ）
        const kind = parseRoute(location.hash).kind;
        if ((onWorkList() || kind === "work") && !leaveGuard) renderKeepingList();
        else screen.querySelector<HTMLButtonElement>("#syncAll")?.removeAttribute("disabled");
      });
  });
  const autoFetchNow = () =>
    void autoFetch.run().then((result) => {
      // 取り込んだら、一覧の画面だけ描き直す（印と最後に書いた日を新しくする）
      const kind = parseRoute(location.hash).kind;
      if (result && result.fetched.length > 0 && !leaveGuard && (kind === "tab" || kind === "work")) renderKeepingList();
    });
  autoFetchNow();
  // 話の画面から一覧（作品一覧・話の一覧）へ戻ったときにも取る（2026-11-29 作者の答え「両方」。5分に1回までは同じ。
  // 話の画面を開いているあいだは取らないので、戻った所で取らないと、前に出し直すまで新しい分が来なかった）
  let lastRouteKind = parseRoute(location.hash).kind;
  window.addEventListener("hashchange", () => {
    const route = parseRoute(location.hash);
    const backToList = lastRouteKind === "episode" && (route.kind === "work" || (route.kind === "tab" && route.tab.id === "works"));
    lastRouteKind = route.kind;
    if (backToList) autoFetchNow();
  });
  // 新しい版の確かめ（設定がオンのとき、1日1回まで。引継ぎ書 154章）
  const updateCheckNow = () => void runAutoUpdateCheck(updateDeps(toast));
  updateCheckNow();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      autoFetchNow();
      updateCheckNow();
    }
  });
}

/** 更新の確かめに渡すもの。GitHub への GET だけ（合言葉は付けない）。Android は［入れる］で取り寄せて端末のインストーラーへ（引継ぎ書 156章） */
/** この端末で書いた字数の記録（置き場ごとに1つ。同じ作品の読み書きを1つずつにする。`writingStatsRecord.ts`） */
const recorders = new WeakMap<FileStore, WritingRecorder>();
function recorderOf(store: FileStore): WritingRecorder {
  let recorder = recorders.get(store);
  if (!recorder) {
    const settings = DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings);
    recorder = createWritingRecorder({ store, deviceId: async () => readDeviceId(await settings) });
    recorders.set(store, recorder);
  }
  return recorder;
}

/**
 * 取ってきて取り込んだあと（自動の取得・［取ってくる］・競合を選んだあと）、そのリポジトリの作品の字数の基準を置き直す
 * （パソコンで書いた字を、この端末で書いたことにしない。本体の `rebaseline`）。結果はそのまま返す
 */
function afterIntegrated<T extends { kind: string }>(store: FileStore, repo: string): (outcome: T) => Promise<T> {
  return async (outcome) => {
    if (outcome.kind !== "fetched") return outcome;
    touchWorkList(repo);
    try {
      for (const root of await findWorkRoots(store)) if (root === repo || root.startsWith(`${repo}/`)) await recorderOf(store).rebaseline(root);
    } catch {
      // 置き直せなくても取り込みは済んでいる
    }
    return outcome;
  };
}

function updateDeps(toast: (text: string) => void): UpdateDeps {
  const native = Capacitor.isNativePlatform();
  const net = defaultUpdateFetch(native, async (url) => {
    const response = await CapacitorHttp.get({ url, responseType: "text" });
    if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
    return typeof response.data === "string" ? response.data : JSON.stringify(response.data);
  });
  return {
    storage: globalThis.localStorage,
    current: __APP_VERSION__,
    platform: Capacitor.getPlatform(),
    check: () => fetchLatestTicket(net),
    ...(Capacitor.getPlatform() === "android"
      ? {
          install: (asset) =>
            installUpdate(asset, {
              current: __APP_VERSION__,
              settingsSnapshot: () => snapshotSettings(globalThis.localStorage),
              saveBackup: async (name, text) => {
                await Filesystem.writeFile({ path: `update-backup/${name}`, data: text, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
              },
              plugin: AppUpdateNative,
              ask: askChoice,
              tell: (message) => tell(message),
              toast,
            }),
        }
      : {}),
    // 端末では既定のオン。パソコンの試しのブラウザでは、選ぶまで見に行かない（画面の試験が本物の GitHub へ行かないように）
    autoDefault: native,
  };
}

/* ---------- 作品一覧（A）と話の一覧（B） ---------- */

/**
 * 作品の同期の状態（送っていない話。設計書 6章）。端末の置き場のときだけ（git の置き場も同じ `works` を指す）。
 * 読めなければ出さない（同期の状態が分からないだけで、一覧は出す）
 */
async function syncStateOf(store: FileStore, root: string): Promise<WorkSyncView> {
  if (!(store instanceof CapacitorFileStore)) return undefined;
  try {
    // 1回の読み取りのあいだだけ見たものを覚える置き場（読み終えたら捨てる。`createGitFs` の `snapshot`）
    if (await isHalfImported(createGitFs(new CapacitorGitFsBackend()), workRepo(root).dir)) return "half";
    const state = await readWorkSync(createGitFs(new CapacitorGitFsBackend(), { snapshot: true }), root);
    // 編集部の作品からは、本文をそろえて送らない。送信が要ると言わない
    if (state?.toAlign && (await isEditorWork(store, root)) !== false) return { ...state, toAlign: 0 };
    if (state) return state;
    // 版を読めなかった。git で持っていなければ札を出さない。`.git` が在るのに読めなければ「状態を読めません」
    const repo = workRepo(root).dir;
    // 在るかを調べられなければ、下で「状態を読めません」（「この端末だけ」と言わない）
    if (!(await new CapacitorGitFsBackend().stat(`${repo}/.git`))) return undefined;
    noteFailure("同期の状態を数える", "版（HEAD）を読めません", { 作品: root });
    return "unreadable";
  } catch (error) {
    // 数えられないと札が出ず、同期の画面へも入れない。黙らずに障害報告用の記録へ残す（2026-12-04 作者の iPad で、
    // 送っていない話があるのに札が出ていない疑い。引継ぎ書 250章）
    noteFailure("同期の状態を数える", error, { 作品: root });
    return "unreadable";
  }
}

/**
 * 同期の札。押すと同期の画面（G）。作品一覧の作品の行・書庫の見出し・話の一覧の頭に置く。
 * 「同期」の字を添えた大きいボタンにする（2026-12-03 作者「各作品の札を大きくして同期の字を添えてください」。引継ぎ書 247章）
 */
function flagButtonHtml(state: WorkSyncView, root: string, undecided: Undecided = [], inCard = false): string {
  const flag = syncFlag(state, undecided);
  if (!flag) return "";
  const inner = `<span class="sync-open-word">同期</span><span class="sync-open-state" data-sync-flag>${escapeHtml(flag.text)}</span>`;
  // 作品一覧の行はそれ自体がボタンなので、中にボタンを入れ子にしない（押しは画面の `[data-sync]` の受け口が拾う。行より先に当たる）
  return inCard
    ? `<span class="flag ${flag.tone} work-warn sync-open" data-sync="${escapeHtml(root)}">${inner}</span>`
    : `<button class="flag ${flag.tone} work-warn sync-open" data-sync="${escapeHtml(root)}">${inner}</button>`;
}

/** アプリが書いた話を控える係（端末の置き場のときだけ。1つを使い回して、控えの書き込みを並べる） */
let recorder: ((storePath: string) => Promise<void>) | undefined;
function touchedRecorder(store: FileStore): ((storePath: string) => Promise<void>) | undefined {
  if (!(store instanceof CapacitorFileStore)) return undefined;
  recorder ??= createTouchedRecorder(createGitFs(new CapacitorGitFsBackend()));
  return recorder;
}

/** 指摘対象外を書くときに要る物（一覧の画面と、指摘の［対象外］で同じ） */
function keepWordDeps(store: FileStore, toast: (text: string) => void, busyRepos: () => readonly string[]): KeepWordDeps & RegisterForeshadowDeps {
  const beforeWrite = touchedRecorder(store);
  return { store, toast, busyRepos, undecidedConflicts: (root) => undecidedConflictPaths(store, root), ...(beforeWrite ? { beforeWrite } : {}) };
}

/** 取ってきた版と競合して、まだ選んでいない物の道（作品一覧・話の一覧の印。読めなければ空）。名前で受信が止まっていれば `same_names` */
async function undecidedOf(store: FileStore, root: string): Promise<Undecided> {
  const incoming = await incomingOf(store, root).catch((): IncomingView => ({ conflicts: [] }));
  return incoming.sameNames ? "same_names" : incoming.conflicts.filter((row) => !row.decision).map((row) => row.path);
}

/** 取ってきた版と競合している話と、受信が止まっている名前（端末の置き場のときだけ） */
async function incomingOf(store: FileStore, root: string, strict = false): Promise<IncomingView> {
  if (!(store instanceof CapacitorFileStore)) return { conflicts: [] };
  return readIncomingView(createGitFs(new CapacitorGitFsBackend()), root, "", strict);
}

/**
 * 競合したまま、まだ選んでいない話（置き場の中の場所）。AI の画面に渡し、選ぶまで当てない（設計書 6章）。
 * 競合の道はリポジトリの中の道なので、頭にリポジトリ（作品の場所の頭）を付ける。画面の試験だけ（端末でないとき）、
 * `__novelaiTestUndecidedConflicts` があればそれを使う
 */
async function undecidedConflictPaths(store: FileStore, root: string): Promise<string[]> {
  const fake = (globalThis as { __novelaiTestUndecidedConflicts?: string[] }).__novelaiTestUndecidedConflicts;
  if (!Capacitor.isNativePlatform() && Array.isArray(fake)) return fake;
  const repo = root.split("/")[0];
  // 書く前の守りに使うので、調べに失敗したら投げる
  return (await incomingOf(store, root, true)).conflicts.filter((row) => !row.decision).map((row) => `${repo}/${row.path}`);
}

/** 番号の重なりを直せる作品か（本体と同じく、設定資料を書き換えない編集者モードと、編集部として受け取った作品では直さない） */
async function canRepairSameId(store: FileStore, root: string): Promise<boolean> {
  return !readEditorMode(globalThis.localStorage) && (await isEditorWork(store, root)) === false;
}

/** 選ぶ画面から同期の画面へ持ち帰る1行（作品ごと。読んだら消す） */
const syncNotices = new Map<string, string>();
function takeSyncNotice(root: string): string | undefined {
  const notice = syncNotices.get(root);
  syncNotices.delete(root);
  return notice;
}

/**
 * 競合した話を選ぶ画面（引継ぎ書 60章）。［こちら｜あちら］で見る文を替え、下のボタンで選ぶ。
 * ［GitHub の版］は確かめてから。選んだら同期の画面へ戻る（全部選び終えていれば取り込んで、その結果を出す）
 */
function mountConflictScreen(screen: HTMLElement, store: FileStore, root: string, path: string, stillHere: () => boolean): void {
  screen.innerHTML = `${renderAppBar(conflictNameOf(path).name, { back: true, sub: "競合" })}<div id="conflictSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#conflictSlot")!;
  if (!(store instanceof CapacitorFileStore)) return;
  const fs = createGitFs(new CapacitorGitFsBackend());
  let material: ConflictMaterial | undefined;
  let view: ConflictView = "ours";
  let other: OtherName = "GitHub";
  /** 項目ごとに選ぶ設定資料（選べない資料・話では無い） */
  let fields: FieldChoice[] | undefined;
  let picks: Record<string, FieldSide> = {};
  let busy = false;
  const textsOf = ({ path, base, ours, theirs }: ConflictMaterial) => ({ path, ...(base.exists ? { base: base.text } : {}), ours: ours.text, theirs: theirs.text });
  const back = (notice?: string) => {
    if (notice) syncNotices.set(root, notice);
    location.replace(syncHash(root));
  };
  const show = () => {
    if (!stillHere() || !material) return;
    slot.innerHTML = fields ? renderFieldsView(fields, picks, other) : (renderRecordView(material, other) ?? renderConflictView(material, view, other));
    slot.removeAttribute("aria-busy");
  };
  slot.addEventListener("change", (event) => {
    const { cfField, cfSide } = (event.target as HTMLElement).dataset;
    if (cfField !== undefined) picks[cfField] = cfSide === "theirs" ? "theirs" : "ours";
  });
  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-cf-view],[data-cf-choice],[data-cf-save]");
    if (!target || !material || busy) return;
    if (target.dataset.cfView) {
      view = target.dataset.cfView === "theirs" ? "theirs" : "ours";
      return show();
    }
    const chosen = material;
    const text = target.dataset.cfSave === undefined ? undefined : resolveFields(textsOf(chosen), picks);
    if (target.dataset.cfSave !== undefined && text === undefined) {
      // 選んだ組み合わせのとおりに合わせられない（ほかの項目と組で決まる値など）。資料ごとに選ぶ形にする
      fields = undefined;
      show();
      return void tell("この組み合わせでは保存できません。どちらか一方の内容を選んでください");
    }
    const choice = text === undefined ? (target.dataset.cfChoice as ConflictChoice) : { text };
    void (async () => {
      if (choice === "theirs") {
        const question = theirsQuestion(chosen, other);
        if (!(await askChoice(question.message, question.yes, "やめる"))) return;
      }
      busy = true;
      slot.setAttribute("aria-busy", "true");
      try {
        const { applied, outcome, unfinished } = await chooseConflict({ fs, root, store, material: chosen, choice });
        // 選んだことも取り込みも済んでいる。一覧の数え直しに失敗しても「保存できませんでした」と言わない
        if (outcome) await Promise.resolve(afterIntegrated(store, root)(outcome)).catch((error: unknown) => noteFailure("競合を選んだあとの数え直し", error, { 作品: root }));
        if (unfinished !== undefined) noteFailure("競合を選んで取り込む", unfinished, { 作品: root });
        if (!applied.ok) {
          noteFailure("競合を選ぶ", applyFailureText(applied), { 種別: applied.reason });
          await tell(applyFailureText(applied));
          return back();
        }
        if (outcome?.kind === "failed" || outcome?.kind === "changed_meanwhile") {
          noteFailure("競合を選んで取り込む", outcomeText(outcome), { 種別: outcome.kind === "failed" ? outcome.reason : outcome.kind });
        }
        // ［両方残す］で残した内容は話の一覧に並ばないので、どこに在るかを言う
        const told = [...(outcome ? [outcomeText(outcome)] : []), ...(unfinished !== undefined ? [CHOSEN_NOT_RECEIVED] : []), ...(applied.sidePath && isKeptPath(applied.sidePath) ? [keptNotice(otherWorkOf(root, applied.sidePath))] : [])];
        back(told.length > 0 ? told.join("。") : undefined);
      } catch (error) {
        noteFailure("競合を選ぶ", error);
        await tell("保存できませんでした。原稿は変えていません");
        back();
      } finally {
        busy = false;
      }
    })();
  });
  void readConflictMaterial({ fs, root, store, path }).then(
    async (read) => {
      if (!stillHere()) return;
      if (!read) return back();
      other = (await readChangeSender(fs, root, read, () => secretVault().get(GITHUB_TOKEN_SECRET))) ?? "GitHub";
      if (!stillHere()) return;
      material = read;
      if (read.ours.exists && read.theirs.exists && isSettingsJsonPath(path)) fields = askedFields(textsOf(read));
      if (fields) picks = firstPicks(fields);
      const name = recordName(read.ours.exists ? read.ours.text : read.theirs.text);
      if (name && materialKindOf(path)) screen.querySelector(".appbar-title")!.firstChild!.textContent = name;
      show();
    },
    () => back()
  );
}

/** 選んだことは記録したのに、そのあとの受信に失敗したとき */
const CHOSEN_NOT_RECEIVED = "選んだ内容は記録しましたが、受信が終わっていません。もう一度［GitHub から受信］を押してください";

/** 読めないフォルダーを記録した作品（画面を出すたびに探すので、起こしてから1度だけ記録する） */
const keptSkipped = new Set<string>();
/** 別に残した内容を探す。読めないフォルダーがあれば、失敗の記録に残す */
function findKept(store: FileStore, root: string): Promise<KeptFile[]> {
  return listKept(store, root, (error) => {
    if (keptSkipped.has(root)) return;
    keptSkipped.add(root);
    noteFailure("別に残した内容を探す", error, { 作品: root });
  });
}

/** 書庫の中の道（リポジトリから）が、開いている作品と別の作品の物なら、その作品の名前 */
function otherWorkOf(root: string, path: string): string | undefined {
  const { prefix } = workRepo(root);
  return prefix && !path.startsWith(prefix) ? path.split("/")[0] : undefined;
}

/** 同期の画面で送信・受信をしているリポジトリ（画面を離れても続く） */
const screenSyncing = new Set<string>();

/** 画面を移り、着いた先で知らせを出す（出してから移ると、読む前に消える。`arrivalNotice.ts`） */
function replaceWith(hash: string, notice: string | undefined): void {
  leaveNotice(hash, notice);
  location.replace(hash);
}

/** サインインの画面を開き、先にサインインが要ることを知らせる */
function goSignIn(): void {
  leaveNotice("#/github", "先に GitHub にサインインしてください");
  location.hash = "#/github";
}

/** 別に残した内容の画面（読むだけ。`keptScreen.ts`）。全文のコピーと削除だけができる */
function mountKeptScreen(screen: HTMLElement, store: FileStore, root: string, path: string, stillHere: () => boolean, toast: (text: string) => void, back: string): void {
  const kept = readKeptPath(path);
  const when = keptWhen(kept);
  screen.innerHTML = `${renderAppBar(episodeNameOf(kept.of), { back: true, sub: when ? `${KEPT_LABEL}　${when}` : KEPT_LABEL })}<div id="keptSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#keptSlot")!;
  let content: KeptContent | undefined;
  let removable = false;
  let side: KeptSide = "kept";
  let busy = false;
  const show = () => {
    if (!stillHere() || !content) return;
    slot.innerHTML = renderKeptView(content, side, removable);
    slot.removeAttribute("aria-busy");
  };
  const remove = async (shown: KeptContent): Promise<void> => {
    // 調べられなければ、GitHub に在るものとして言う
    const sent = !(store instanceof CapacitorFileStore) || (await wasSynced({ fs: createGitFs(new CapacitorGitFsBackend()), root }, path).catch(() => true));
    if (!stillHere() || !(await askChoice(keptDeleteQuestion(sent), "削除", "やめる")) || !stillHere()) return;
    // 送っている最中に消すと、送信が失敗するか、アプリが消した控えが一緒に片づいて、次の送信で訊かれる
    if (screenSyncing.has(root.split("/")[0]!)) return toast("この作品は同期中です。完了後に、もう一度お試しください");
    if (!(await deleteKept(store, root, path, shown.kept))) {
      noteFailure("別に残した内容の削除", "削除できなかった", { 作品: root });
      return toast("削除できませんでした。もう一度開いてから、お試しください");
    }
    if (stillHere()) location.replace(back);
  };
  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-kept-view],[data-kept-copy],[data-kept-delete]");
    if (!target || !content || busy) return;
    if (target.dataset.keptView) {
      side = target.dataset.keptView === "current" ? "current" : "kept";
      return show();
    }
    if (target.dataset.keptCopy !== undefined) {
      const shown = side === "kept" ? content.kept : content.current;
      if (!shown) return;
      // 見ている側の全文
      void navigator.clipboard.writeText(shown.text).then(
        () => toast("全文をコピーしました"),
        () => toast("コピーできませんでした")
      );
      return;
    }
    busy = true;
    void remove(content)
      .catch((error: unknown) => {
        noteFailure("別に残した内容の削除", error, { 作品: root });
        toast("削除できませんでした。もう一度開いてから、お試しください");
      })
      .finally(() => (busy = false));
  });
  // 編集部から受け取った作品の本文は変えない。書庫から開いたときは作品がその1つ下なので、両方のフォルダーで見る
  const owners = [root, `${root}/${path.split("/")[0]}`];
  void Promise.all([readKept(store, root, path), ...owners.map((owner) => isEditorWork(store, owner).catch(() => "unknown" as const))]).then(
    ([read, ...editors]) => {
      content = read;
      removable = editors.every((editor) => editor === false);
      show();
    },
    (error: unknown) => {
      noteFailure("別に残した内容を開く", error, { 作品: root });
      if (!stillHere()) return;
      replaceWith(back, "残した内容を読み込めませんでした");
    }
  );
}

/** ［取ってくる］［送る］が押せるか（サインイン・作品の GitHub の置き場） */
async function syncAccessOf(store: FileStore, root: string): Promise<SyncAccess> {
  if (!(store instanceof CapacitorFileStore)) return "noRemote";
  try {
    const target = await readRepoTarget(createGitFs(new CapacitorGitFsBackend()), workRepo(root).dir);
    if (!target) return "noRemote";
    return (await secretVault().get(GITHUB_TOKEN_SECRET)) ? "ready" : "signedOut";
  } catch {
    return "noRemote";
  }
}

/** 編集部の作品のリポジトリか（`編集部/` の下か、写しの印がある。端末の置き場の git の道で見る） */
async function isEditorRepo(root: string): Promise<boolean> {
  if (root === EDITING_HOME_FOLDER || root.startsWith(`${EDITING_HOME_FOLDER}/`)) return true;
  return !!(await new CapacitorGitFsBackend().stat(`/${root}/${LEDGER_DIRECTORY}/${EDITOR_SHARE_MANIFEST_FILE}`).catch(() => undefined));
}

/**
 * 作品（`作品` か `書庫` か `書庫/作品`）を GitHub へ送る。同期の画面の［GitHub へ送信］と全体同期で同じ送り方。
 * 版の見出しは送っていない話の名前（`state` が無ければ数え直す）
 */
/**
 * 保存の途中で止まって無くなったファイルを戻す（`rescueLost.ts`）。同じリポジトリの調べは、アプリを起こすたび1つにまとめる
 * （一覧・受信・送信が重なっても、訊く窓は1つ）。調べに失敗したら投げる。次の機会にもう一度
 */
const rescues = new Map<string, Promise<RescueResult>>();
/** ［あとで］と答えた物。次にアプリを起こすまで訊かない（一覧や受信のたびに同じ窓を出さない） */
const rescueLater = new Set<string>();
const fileTitle = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.(txt|md|json)$/i, "");
function rescueOnce(store: FileStore, root: string): Promise<RescueResult> {
  const repo = root.split("/")[0]!;
  if (!(store instanceof CapacitorFileStore)) return Promise.resolve({ restored: [], unsure: [] });
  const known = rescues.get(repo);
  if (known) return known;
  // 話を開いて打てるあいだは窓を出さない（打っている途中に割り込まない）。次に調べたときに訊く
  const ask = async (path: string, text: string) => {
    if (rescueLater.has(path) || document.querySelector('#msHost:not([aria-busy="true"])')) return undefined;
    const answer = await askOrLater(rescueQuestion(fileTitle(path), text), "戻す", "戻さない");
    if (answer === undefined) rescueLater.add(path);
    return answer;
  };
  const run = rescueLostFiles(store, createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), repo, { ask }).then(
    (result) => {
      if (result.again) rescues.delete(repo);
      const names = (paths: readonly string[]) => `${paths.slice(0, 8).map((path) => `・${fileTitle(path)}`).join("\n")}${paths.length > 8 ? `\nほか ${paths.length - 8}件` : ""}`;
      if (result.untold && result.untold.length > 0) {
        void tell(`次のファイルが、この端末で見つかりません。前回の保存が途中で止まった可能性があります。残っていた内容がどのファイルのものか特定できないため、復元していません。自分で削除した場合は、このままで問題ありません\n${names(result.untold)}`);
      }
      if (result.failed && result.failed.length > 0) {
        noteFailure("見つからないファイルの復元", "書けなかった", { 作品: repo, 数: String(result.failed.length) });
        void tell(`見つからないファイルを復元できませんでした（端末の空き容量が不足している可能性があります）。内容は端末に残っていて、次に開いたときにもう一度復元します\n${names(result.failed)}`);
      }
      if (result.unsure.length > 0) noteFailure("見つからないファイルの復元", "戻さなかったファイルが在る", { 作品: repo, 数: String(result.unsure.length) });
      if (result.restored.length > 0) {
        touchWorkList(repo);
        noteFailure("見つからないファイルの復元", "戻した", { 作品: repo, 数: String(result.restored.length) });
        void tell(`前回の保存が途中で止まって見つからなくなっていたファイルを、元の場所に復元しました。内容を確認してください\n${names(result.restored)}`);
      }
      return result;
    },
    (error: unknown) => {
      rescues.delete(repo);
      noteFailure("見つからないファイルの復元", error, { 作品: repo });
      throw error;
    }
  );
  rescues.set(repo, run);
  return run;
}
/** 無くなったファイルを戻してから受信する（先に受信すると「こちらが消した」と見える）。調べられなければ受信しない */
const fetchAfterRescue = async (deps: Parameters<typeof fetchWork>[0]): Promise<SyncOutcome> => {
  try {
    await rescueOnce(deps.store, deps.root);
  } catch {
    return { kind: "unchecked_loss" };
  }
  return fetchWork(deps);
};

async function sendRepo(
  root: string,
  token: string,
  state?: WorkSyncState,
  fs = createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }),
  /** 消える物が多すぎるときの確かめ（同期の画面だけが渡す。全体同期では訊かずに、その作品を送らない） */
  confirmMassDelete?: (found: MassDeletion) => Promise<boolean>
): Promise<SyncOutcome> {
  // 編集部の作品（書庫ごとの写しも）はふつうの送信では送らない（設計書 13.1）。作者の作品を送る道で編集部の書きかけを流さない
  if (await isEditorRepo(root)) return { kind: "editor_work" };
  let user = readGithubUser(globalThis.localStorage);
  if (!user) {
    user = await fetchGithubLogin(token);
    writeGithubUser(globalThis.localStorage, user);
  }
  if (!user) return { kind: "failed", reason: "offline" };
  // 無くなったファイルを戻してから数える。戻せなかった物は、消した話に数えて黙って送らずに訊く
  let rescued: RescueResult;
  try {
    rescued = await rescueOnce(new CapacitorFileStore(), root);
  } catch {
    return { kind: "unchecked_loss" };
  }
  if (rescued.restored.length > 0) state = undefined;
  const askDeleted = rescued.unsure.map((path) => path.slice(path.indexOf("/") + 1));
  const unsent = (state ?? (await readWorkSync(createGitFs(new CapacitorGitFsBackend(), { snapshot: true }), root).catch(() => undefined)))?.unsent ?? [];
  const message = pushMessage(unsent.map((file) => file.path));
  const prepareLearning = learningFlow().preparer(token, fs);
  const outcome = await sendWork({ fs, root, token, author: githubIdentity(user.login, user.id), message, ...(prepareLearning ? { prepareLearning } : {}), ...(askDeleted.length > 0 ? { askDeleted } : {}), ...(confirmMassDelete ? { confirmMassDelete } : {}) });
  // 送ると最後の版の日（一覧の「最後に書いた日」）が変わる
  if (outcome.kind === "pushed") {
    touchWorkList(root);
    await settleAfterPush(new CapacitorFileStore(), root);
  }
  return outcome;
}

/** 残っている中身を読めない・書けないので、1度戻すのを控えた物（2度目は、前の中身で戻してよいかを訊く） */
const restoreStuck = new Set<string>();
/** 無くなった物を戻し、結果の1行を返す（`restoreDeleted.ts`）。`paths` はリポジトリの中の道 */
async function restoreInto(store: FileStore, root: string, paths: readonly string[]): Promise<string> {
  const repo = root.split("/")[0]!;
  /*
    **前に同期した中身で戻す前に、端末に残っている新しい中身を先に見せる**（［あとで］と答えた物も、もう一度訊く）。先に古い中身で
    戻すと、話が「在る」ようになって、残っていた新しい字は二度と訊かれない。また［あとで］・書けない・読めないなら、その話は戻さない
  */
  await rescues.get(repo)?.catch(() => undefined); // 走っている調べと並べて訊かない
  for (const path of [...rescueLater]) if (path.startsWith(`${repo}/`)) rescueLater.delete(path);
  rescues.delete(repo);
  const plan = planRestore(repo, paths, await rescueOnce(store, root), rescueLater);
  let stuck = plan.stuck;
  const wanted = [...plan.wanted];
  if (stuck.length > 0 && stuck.every((path) => restoreStuck.has(`${repo}/${path}`))) {
    // 2度目も読めない・書けない：残っている中身は消さずに、GitHub の中身で戻してよいかを訊く
    const names = stuck.slice(0, 8).map((path) => `・${fileTitle(path)}`).join("\n");
    if (await askChoice(`端末に残っている内容を、読み込めないか保存できません。より新しい内容が残っている可能性がありますが、前回同期したときの内容で復元しますか？\n${names}`, "前の中身で戻す", "やめる", { stacked: true })) {
      wanted.push(...stuck);
      stuck = [];
    }
  }
  for (const path of stuck) restoreStuck.add(`${repo}/${path}`);
  const result = await restoreDeleted({ store, fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), root }, wanted);
  const restored = [...plan.back, ...result.restored];
  const failed = result.failed;
  // 戻した分を「書いた字」に数えない・一覧を数え直す（受信のあとと同じ）
  if (restored.length > 0) await afterIntegrated(store, root.split("/")[0]!)({ kind: "fetched" });
  if (failed.length > 0) noteFailure("削除された話の復元", "戻せなかった", { 作品: root, 数: String(failed.length) });
  // 数えられなければ、送っていない変更が在るほうで言う
  const left = countedState(await syncStateOf(store, root));
  return restoredText({ restored: restored.length, failed: failed.length, later: plan.later.length, stuck: stuck.length }, !left || left.unsent.length > 0 || left.otherCount > 0);
}

/**
 * 同期の画面（G）。数え終えるまでは空の枠。［取ってくる］［送る］を押すと、済むまで両方を押せなくし、
 * 結果を1行出して、送っていない話を数え直す（引継ぎ書 59章）
 */
function mountSyncScreen(screen: HTMLElement, store: FileStore, root: string, stillHere: () => boolean): void {
  screen.innerHTML = `${renderAppBar("同期", { back: true, sub: root })}<div id="syncSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#syncSlot")!;
  let state: WorkSyncView;
  let running = false;
  const paint = async (result?: string) => {
    const [next, access, incoming, library, kept] = await Promise.all([
      syncStateOf(store, root),
      syncAccessOf(store, root),
      // 調べられない回に「競合なし・送り済み」と見せない（「状態を読めません」にする。引継ぎ書 392章）
      incomingOf(store, root, true).catch((error: unknown) => {
        noteFailure("競合を調べる", error, { 作品: root });
        return undefined;
      }),
      // 書庫か（中に作品がある）。作品一覧を通らずに来ても見分ける（話の行に書庫を作品として渡さない）
      findWorkRoots(store).then(
        (roots) => roots.some((work) => work.startsWith(`${root}/`)),
        () => knownLibraries.has(root)
      ),
      findKept(store, root),
    ]);
    if (!stillHere()) return;
    state = incoming ? next : "unreadable";
    if (library) knownLibraries.add(root);
    // 書庫の中の作品は、書庫ごと同期するので出さない
    const local = state === undefined && !library && !root.includes("/") && store instanceof CapacitorFileStore;
    // 止まっている訳は、画面を開き直しても出す
    const stopped = incoming?.sameNames ? outcomeText({ kind: "same_names", paths: incoming.sameNames }, true) : undefined;
    slot.innerHTML = local ? renderLocalOnlyScreen(lastExportLabel(root)) : renderSyncScreen(root, state, access, incoming?.conflicts ?? [], library, stopped, kept);
    // 競合を選び終えて取り込んだ結果は、戻ってきたこの画面に出す
    const shown = result ?? takeSyncNotice(root);
    if (shown) slot.querySelector<HTMLElement>("#syncResult")!.textContent = shown;
    slot.removeAttribute("aria-busy");
  };
  /** 同期の結果を1行にする。うまくいかなかったものは失敗の記録にも残す（障害報告用の記録の材料） */
  const told = (kind: "fetch" | "send", outcome: SyncOutcome): string => {
    if (outcome.kind === "failed" || outcome.kind === "changed_meanwhile" || outcome.kind === "mass_delete" || outcome.kind === "conflict_markers" || outcome.kind === "same_names" || outcome.kind === "rewound" || outcome.kind === "rewritten" || outcome.kind === "unchecked") {
      noteFailure(kind === "fetch" ? "同期（受け取る）" : "同期（送る）", outcomeText(outcome), {
        種別: outcome.kind === "failed" ? outcome.reason : outcome.kind,
      });
    }
    return outcomeText(outcome, true);
  };
  const run = async (kind: "fetch" | "send"): Promise<string> => {
    const token = await secretVault().get(GITHUB_TOKEN_SECRET);
    if (!token) return told(kind, { kind: "failed", reason: "sign_in_again" });
    // 1回の［取ってくる］［送る］ごとに置き場を作る（`.git` を覚えるのはその1回のあいだだけ。`createGitFs` の `steadyGitDir`）
    const fs = createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true });
    // 合わせると、GitHub に残っていない文章が本文から消える。［受信しない］が先（焦点・背景・端末の［戻る］も）
    const confirmRewound = (found: RewoundKind) =>
      !stillHere()
        ? Promise.resolve(false)
        : askChoice(REMOTE_QUESTIONS[found], REMOTE_QUESTION_BUTTONS.take, REMOTE_QUESTION_BUTTONS.keep, { stacked: true });
    if (kind === "fetch") return told(kind, await fetchAfterRescue({ fs, root, token, store, confirmRewound }).then(afterIntegrated(store, root)));
    // ［消していない］が先（焦点・背景・端末の［戻る］も送らない側）。［GitHub から戻す］なら、送らずに止めて戻す
    let restoring: MassDeletion | undefined;
    const confirm = async (found: MassDeletion): Promise<boolean> => {
      if (!stillHere()) return false;
      const answer = await askOrLater(massDeletionQuestion(found), MASS_DELETE_SEND, MASS_DELETE_RESTORE, MASS_DELETE_KEEP);
      if (answer === false) restoring = found;
      return answer === true;
    };
    const outcome = await sendRepo(root, token, countedState(state), fs, confirm);
    if (restoring) {
      // 2件以上なら、自分で消した物も混ざりうるので選んでもらう
      const lost = [...restoring.stories, ...restoring.others];
      return (lost.length === 1 ? await restoreInto(store, root, lost) : await pickAndRestore(lost)) ?? told(kind, outcome);
    }
    return told(kind, outcome);
  };
  /** ［無くなった話を戻す］：無くなった物を並べ、選んだ物だけを戻す。やめれば undefined */
  const pickAndRestore = async (found?: readonly string[]): Promise<string | undefined> => {
    const lost = found ?? (await listDeleted({ store, fs: createGitFs(new CapacitorGitFsBackend(), { steadyGitDir: true }), root }));
    if (lost.length === 0) return "削除された話はありません";
    const base = root.includes("/") ? root.slice(root.indexOf("/") + 1).length + 1 : 0;
    // 自分で削除した「別に残した内容」は、初めは選ばない（話を戻すついでに、また増えないように）
    const ownKept = await keptDeletedHere({ fs: createGitFs(new CapacitorGitFsBackend()), root }, lost);
    const options = lost.map((path) => ({ id: path, label: deletedLabel(path.slice(base)), checked: !ownKept.has(path) }));
    const picked = await chooseMany("この端末から削除されたファイルです。選択したファイルを、前回同期したときの内容で復元します。現在ある話は変更しません。", options, "戻す", "やめる");
    return picked && picked.length > 0 ? restoreInto(store, root, picked) : undefined;
  };
  slot.addEventListener("click", (event) => {
    const zip = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-export-zip]");
    if (zip) {
      if (running) return;
      running = true;
      zip.disabled = true;
      slot.querySelector<HTMLElement>("#syncResult")!.textContent = "書き出しています…";
      void exportWorkZip(store, root, stillHere)
        .catch((error: unknown) => {
          noteFailure("作品の書き出し（ZIP）", error, { 作品: root });
          return `書き出せませんでした（${error instanceof Error ? error.message : String(error)}）`;
        })
        .then((result) => {
          running = false;
          // 画面を離れていても、結果は知らせる（書き出せたと思わせない）
          return stillHere() ? paint(result) : tell(`${root}：${result}`);
        });
      return;
    }
    const link = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-link-cloud]");
    if (link) {
      if (running) return;
      running = true;
      void linkToCloud(store, root, (busy) => {
        if (!stillHere()) return;
        link.disabled = busy;
        slot.querySelector<HTMLElement>("#syncResult")!.textContent = busy ? "連携しています…" : "";
      })
        .catch((error: unknown) => {
          noteFailure("クラウドに保存", error, { 作品: root });
          return "連携できませんでした。作品はこの端末にそのままあります。もう一度お試しください";
        })
        .then((result) => {
          running = false;
          if (result === undefined) return;
          // 画面を離れていても、結果は知らせる（リポジトリだけできたことがある）
          return stillHere() ? paint(result) : tell(`${root}：${result}`);
        });
      return;
    }
    const pick = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-restore-deleted]");
    if (pick && !running) {
      running = true;
      void pickAndRestore()
        .catch((error: unknown) => {
          noteFailure("削除された話の復元", error);
          return "削除された話を確認できませんでした。もう一度お試しください";
        })
        .then((result) => {
          running = false;
          return result === undefined ? undefined : paint(result);
        });
      return;
    }
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-sync-run]");
    if (!target || running) return;
    running = true;
    screenSyncing.add(root.split("/")[0]!);
    slot.setAttribute("aria-busy", "true");
    for (const button of slot.querySelectorAll<HTMLButtonElement>("[data-sync-run]")) button.disabled = true;
    slot.querySelector<HTMLElement>("#syncResult")!.textContent = "";
    const kind = target.dataset.syncRun === "fetch" ? "fetch" : "send";
    void run(kind)
      .catch((error: unknown) => {
        noteFailure(kind === "fetch" ? "同期（受け取る）" : "同期（送る）", error);
        return outcomeText({ kind: "failed", reason: "unknown", ...(kind === "fetch" ? { receiving: true as const } : {}) }, true);
      })
      .then(async (result) => {
        running = false;
        screenSyncing.delete(root.split("/")[0]!);
        await paint(result);
        // 学習の記録の在る作品が、公開・共有に変わっていたら知らせる
        if (stillHere()) await learningFlow().synced(root, (await workUidOf(store, root)).title);
      });
  });
  void paint();
}

/** 段ごとの時間を、作品一覧の時間の記録へ（2026-12-05 作者の答え「各段の時間の記録で、前後の数字を見せて」。引継ぎ書 264章） */
function stageTiming(label: string): (stage: string, ms: number) => void {
  return (stage, ms) => worksTiming(`${label}：${stage} ${ms}ms`);
}

/** 1つの仕事の全体の時間と結果の種類を、作品一覧の時間の記録へ */
async function timed<T extends { kind: string }>(label: string, run: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    const result = await run();
    worksTiming(`${label}：ぜんぶ ${Math.round(performance.now() - started)}ms（${result.kind}）`);
    return result;
  } catch (error) {
    worksTiming(`${label}：ぜんぶ ${Math.round(performance.now() - started)}ms（失敗）`);
    throw error;
  }
}

/** 札の数え（同じ書庫は1つにまとめる。`sharedCount.ts`）。書いた所は一覧の覚えが知らせる */
let flagCounts: { store: FileStore; shared: SharedCount<[WorkSyncView, Undecided]> } | undefined;
function countFlag(store: FileStore, options: ScanOptions, repo: string): Promise<[WorkSyncView, Undecided]> {
  workListOf(store, options); // 書いた所の知らせを受け始める
  if (flagCounts?.store !== store) flagCounts = { store, shared: createSharedCount((root) => Promise.all([syncStateOf(store, root), undecidedOf(store, root)])) };
  return flagCounts.shared.count(repo);
}

/** 札を数える前に待つ（自動の受信がその作品を触っているあいだ。`runShell` が差し替える。引継ぎ書 264章） */
let waitBeforeCount: (repo: string) => Promise<void> = async () => undefined;

/**
 * 数え終わるまでの札（2026-12-05 作者「何も出さないのではなく、確認中はその旨を記載した上で表示し」。字は作者の答え「確認中」。
 * 引継ぎ書 264章）。押すと、数え終えた札と同じく同期の画面
 */
export function checkingFlagHtml(root: string, inCard: boolean): string {
  const inner = `<span class="sync-open-word">同期</span><span class="sync-open-state" data-sync-flag>確認中…</span>`;
  return inCard
    ? `<span class="flag muted work-warn sync-open" data-sync="${escapeHtml(root)}" data-sync-checking>${inner}</span>`
    : `<button class="flag muted work-warn sync-open" data-sync="${escapeHtml(root)}" data-sync-checking>${inner}</button>`;
}

/** この端末だけの作品の札（数えないので、はじめから出す）。押すと同期の画面 */
function localOnlyFlagHtml(root: string): string {
  return `<span class="flag warn work-warn sync-open" data-sync="${escapeHtml(root)}"><span class="sync-open-state">この端末だけ</span></span>`;
}

/** 「確認中…」の札を、数えた札に替える（札が出ない作品なら消す） */
function replaceChecking(holder: Element | null, html: string): void {
  const checking = holder?.querySelector("[data-sync-checking]");
  if (checking) checking.outerHTML = html;
  else if (html) holder?.insertAdjacentHTML("beforeend", html);
}

/**
 * 一覧を描いたあとで、札ごとに同期の状態を足す（数えるのに作品のファイルを全部見るので、描くのを待たせない）。
 * 送っていない話があれば、「最後に書いた日」はその話を書いた日にする（2026-11-16 作者の答え。引継ぎ書 48章）
 */
async function fillWorkSync(slot: HTMLElement, store: FileStore, options: ScanOptions, stillHere: () => boolean): Promise<void> {
  /** 「最後に書いた日」を新しくする（無ければ足す） */
  const setLastWritten = (meta: HTMLElement | null, latest: number | undefined) => {
    if (latest === undefined || !meta) return;
    const label = `最後に書いた日：${dayLabel(new Date(latest), new Date())}`;
    const dateSpan = [...meta.children].find((el) => el.textContent?.startsWith("最後に書いた日："));
    if (dateSpan) dateSpan.textContent = label;
    else meta.insertAdjacentHTML("beforeend", `<span>${escapeHtml(label)}</span>`);
  };
  /*
    数え終わるまで「確認中…」を出す。**git で持っている作品だけ**（`.git` が在るかだけを先に見る）。
    git で持っていない作品に出すと、数え終わって札が消えたとき行が低くなり、押そうとした指の下に1つ下の作品が来る
    （2026-12-06 #290 の CI：作品の長押しが下の作品に効いた。会員が押す瞬間にも起きる）
  */
  // 調べられなければ undefined（「この端末だけ」と言わない）
  const hasGit = async (root: string): Promise<boolean | undefined> =>
    store instanceof CapacitorFileStore
      ? new CapacitorGitFsBackend().stat(`${workRepo(root).dir}/.git`).then(
          (stat) => stat !== undefined,
          () => undefined
        )
      : undefined;
  const sections = [...slot.querySelectorAll<HTMLElement>("section.library[data-library]")];
  const cards = [...slot.querySelectorAll<HTMLElement>(".work-card[data-work]")].filter((card) => libraryOf(card.dataset.work!) === undefined);
  const [sectionGit, cardGit] = await Promise.all([Promise.all(sections.map((section) => hasGit(section.dataset.library!))), Promise.all(cards.map((card) => hasGit(card.dataset.work!)))]);
  // 調べているあいだに離れていても覚える（次に開いたとき、札があとから足されて行が動かないように）
  sections.forEach((section, index) => rememberedMarks.git.set(section.dataset.library!, sectionGit[index]));
  cards.forEach((card, index) => rememberedMarks.git.set(card.dataset.work!, cardGit[index]));
  if (!stillHere()) return;
  sections.forEach((section, index) => putGitFlag(section, sectionGit[index]));
  cards.forEach((card, index) => putGitFlag(card, cardGit[index]));
  void fillLost();
  // 書庫と、書庫の外の作品は、並べて数える（2026-12-05 iPad：18作品の書庫を数え終わるまで、ほかの作品の札も出なかった。
  // 引継ぎ書 261章）。書庫の外の作品から先に始める（1作品ずつで、早く済む）
  await Promise.all([fillSingleWorks(), fillLibraries()]);

  async function fillLost(): Promise<void> {
    for (const [index, card] of cards.entries()) {
      const root = card.dataset.work!;
      // GitHub と連携しているか分からないときは、何も言わない（話の一覧と同じ）
      if (cardGit[index] === undefined) continue;
      const html = lostFlagHtml(
        await countLost(store, root).catch((error: unknown) => {
          noteFailure("見つからない話の確認（作品の一覧）", error, { 作品: root });
          return 0;
        })
      );
      rememberedMarks.lost.set(root, html);
      if (!stillHere()) return;
      putLostFlag(card, html);
    }
  }

  async function fillLibraries(): Promise<void> {
    // 書庫（2026-11-29 作者の答え「案C」）：書庫ぜんぶの同期の状態は1回だけ調べ、札と最後に書いた日は見出しへ。
    // 作品の行には、その作品の中で送っていない話の数だけ（本体の設計書 5.5.17）。見出しの札を押すと書庫の同期の画面
    for (const section of [...slot.querySelectorAll<HTMLElement>("section.library[data-library]")]) {
      const library = section.dataset.library!;
      await waitBeforeCount(library);
      if (!stillHere()) return;
      const counting = performance.now();
      const [state, undecided] = await countFlag(store, options, library);
      worksTiming(
        `作品一覧：書庫の札を数える ${Math.round(performance.now() - counting)}ms（${typeof state === "string" ? "数えられない" : state ? `送っていない話 ${state.unsent.length}・ほかの変更 ${state.otherCount}` : "git で持っていない"}・競合 ${typeof undecided === "string" ? undecided : undecided.length}）`
      );
      if (!stillHere()) return;
      const head = section.querySelector<HTMLElement>(".library-head")!;
      replaceChecking(head, flagButtonHtml(state, library, undecided));
      const counted = countedState(state);
      // 送っていない話が無ければ、書庫の最後の版の日（2026-12-06 作者の答え A。作品の行は今のまま出さない：書庫は1つの
      // リポジトリなので、最後の版がほかの作品のものかもしれない。引継ぎ書 206章）。git で持っていない書庫・端末の外では出さない
      const lastVersion = counted && latestUnsentTime(counted) === undefined && store instanceof CapacitorFileStore ? await lastCommitTimeCached(`/${library}`).catch(() => undefined) : undefined;
      if (!stillHere()) return;
      setLastWritten(head.querySelector<HTMLElement>(".work-meta"), latestUnsentTime(counted) ?? lastVersion);
      for (const card of [...section.querySelectorAll<HTMLElement>(".work-card[data-work]")]) {
        const mine = libraryWorkUnsent(counted, card.dataset.work!);
        if (mine.count > 0) card.insertAdjacentHTML("beforeend", `<span class="flag warn" data-work-unsent>${escapeHtml(`未送信の話：${mine.count}`)}</span>`);
        setLastWritten(card.querySelector<HTMLElement>(".work-meta"), mine.latest);
      }
    }
  }

  async function fillSingleWorks(): Promise<void> {
    for (const card of [...slot.querySelectorAll<HTMLElement>(".work-card[data-work]")]) {
      if (libraryOf(card.dataset.work!) !== undefined) continue;
      await waitBeforeCount(card.dataset.work!);
      if (!stillHere()) return;
      const [state, undecided] = await countFlag(store, options, card.dataset.work!);
      if (!stillHere()) return;
      replaceChecking(card, flagButtonHtml(state, card.dataset.work!, undecided, true));
      setLastWritten(card.querySelector<HTMLElement>(".work-meta"), latestUnsentTime(countedState(state)));
    }
  }
}

/**
 * 前に出した印（今日の字数の行・「未投稿」・git で持っているか）。覚えた一覧をすぐ出すとき、これも一緒に出す：あとから足すと行の高さが
 * 変わり、押そうとした指の下に別の作品が来る（#290）。**送っていない話の数と同期の状態は入れない**（古い数を今の数に見せない。「確認中…」）
 */
const rememberedMarks = { today: "", unposted: new Map<string, string>(), git: new Map<string, boolean | undefined>(), lost: new Map<string, string>() };

/** 「確認中…」か「この端末だけ」の札を付ける（もう札があれば付けない） */
function putGitFlag(holder: HTMLElement, git: boolean | undefined): void {
  const library = holder.dataset.library;
  if (library !== undefined) {
    if (git && !holder.querySelector(".library-head [data-sync]")) holder.querySelector(".library-fold")?.insertAdjacentHTML("beforebegin", checkingFlagHtml(library, false));
    return;
  }
  if (holder.querySelector("[data-sync]")) return;
  if (git) holder.insertAdjacentHTML("beforeend", checkingFlagHtml(holder.dataset.work!, true));
  else if (git === false) holder.insertAdjacentHTML("beforeend", localOnlyFlagHtml(holder.dataset.work!));
}

function putUnpostedFlag(card: HTMLElement, html: string): void {
  const old = card.querySelector("[data-unposted-flag]");
  if (old) old.outerHTML = html;
  else if (html) card.insertAdjacentHTML("beforeend", html);
}

function putLostFlag(card: HTMLElement, html: string): void {
  const old = card.querySelector("[data-lost-flag]");
  if (old) old.outerHTML = html;
  else if (html) card.insertAdjacentHTML("beforeend", html);
}

function putTodayLine(slot: HTMLElement, html: string): void {
  const old = slot.querySelector(".today-amount");
  if (old) old.outerHTML = html;
  else if (html) slot.insertAdjacentHTML("afterbegin", html);
}

/** 描いたばかりの一覧に、前に出した印を付ける */
function putRememberedMarks(slot: HTMLElement): void {
  putTodayLine(slot, rememberedMarks.today);
  for (const section of slot.querySelectorAll<HTMLElement>("section.library[data-library]")) putGitFlag(section, rememberedMarks.git.get(section.dataset.library!));
  for (const card of slot.querySelectorAll<HTMLElement>(".work-card[data-work]")) {
    if (libraryOf(card.dataset.work!) === undefined) putGitFlag(card, rememberedMarks.git.get(card.dataset.work!));
    putUnpostedFlag(card, rememberedMarks.unposted.get(card.dataset.work!) ?? "");
    putLostFlag(card, rememberedMarks.lost.get(card.dataset.work!) ?? "");
  }
}

/** たたんだ書庫（この端末で覚える。2026-11-29 作者の答え「案C」） */
export const LIBRARY_FOLDED_KEY = "novelai.libraryFolded";

function readFoldedLibraries(): Set<string> {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(LIBRARY_FOLDED_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : []);
  } catch {
    return new Set();
  }
}

function writeFoldedLibraries(folded: ReadonlySet<string>): void {
  try {
    globalThis.localStorage?.setItem(LIBRARY_FOLDED_KEY, JSON.stringify([...folded]));
  } catch {
    // 覚えられなくても、たたむのは効く
  }
}

/** 作品一覧に出ている書庫（同期の画面の［←］を、書庫なら作品一覧へ戻すため） */
const knownLibraries = new Set<string>();

/**
 * まだ投稿していない話（2026-11-29 作者の答え「両方に出す」）。作品一覧の札に「未投稿：N話」を足す。
 * 台帳を読むので、描くのを待たせない。読めない作品は出さない
 */
async function fillWorkUnposted(slot: HTMLElement, store: FileStore, items: readonly WorkListItem[], stillHere: () => boolean): Promise<void> {
  for (const item of items) {
    if (!item.ok) continue;
    const { episodes } = await readUnpostedEpisodes(store, item.work);
    const flag = unpostedWorkFlag(episodes.size);
    const html = flag ? `<span class="flag ${flag.tone}" data-unposted-flag>${escapeHtml(flag.text)}</span>` : "";
    rememberedMarks.unposted.set(item.work.root, html);
    if (!stillHere()) return;
    const card = [...slot.querySelectorAll<HTMLElement>(".work-card[data-work]")].find((el) => el.dataset.work === item.work.root);
    if (card) putUnpostedFlag(card, html);
  }
}

/** 話の一覧（と原稿の左の一覧）の行に「未投稿」の印を足す */
async function fillEpisodeUnposted(list: HTMLElement, store: FileStore, work: ScannedWork, stillHere: () => boolean): Promise<void> {
  const { registered, episodes } = await readUnpostedEpisodes(store, work);
  if (!stillHere() || registered === 0) return;
  for (const row of list.querySelectorAll<HTMLElement>(".ep[data-episode]")) {
    const sites = episodes.get(row.dataset.episode!);
    if (!sites) continue;
    row.querySelector(".chars")?.insertAdjacentHTML("afterbegin", `<span class="flag warn" data-unposted>${escapeHtml(unpostedEpisodeLabel(sites, registered))}</span>`);
  }
  // 出したあとで直した話（2026-12-06 作者の答え「出し直しの記録：大」）。直した話だけを読むので、未投稿の印のあとに足す
  const reading = performance.now();
  const revised = await readRevisedEpisodes(store, work);
  // 読む量の見張り（作者の頼み「遅い」。話の一覧を開くたびに、印のある投稿済みの話を読む）
  worksTiming(`話の一覧：直した話を見分ける ${Math.round(performance.now() - reading)}ms（${work.root}・直した話 ${revised.size}）`);
  if (!stillHere()) return;
  for (const row of list.querySelectorAll<HTMLElement>(".ep[data-episode]")) {
    const sites = revised.get(row.dataset.episode!);
    if (!sites) continue;
    row.querySelector(".chars")?.insertAdjacentHTML("afterbegin", `<span class="flag warn" data-revised>${escapeHtml(revisedEpisodeLabel(sites))}</span>`);
  }
}

/** 作品ごとの今日・今週の字数（執筆統計 I。記録の読めない作品は「記録なし」） */
async function writingOf(store: FileStore, items: readonly WorkListItem[]): Promise<WorkWriting[]> {
  const now = new Date();
  return Promise.all(
    items.map(async (item): Promise<WorkWriting> => {
      const root = item.ok ? item.work.root : item.root;
      const title = item.ok ? item.work.title : item.title;
      const days = await readWorkWritingDays(store, root).catch(() => []);
      return { root, title, summary: writingSummary(days, now), recorded: days.length > 0, days };
    })
  );
}

async function readAllWriting(store: FileStore): Promise<WorkWriting[]> {
  return writingOf(store, await listWorks(store).catch(() => []));
}

/** 編集者メニューで押せる手順（作った段のもの。設計書 13.7） */
const EDITOR_READY_STEPS: ReadonlySet<string> = new Set(["receive", "range", "detect", "propose", "review", "return", "decisions"]);

/** 作品を読み終えたら一覧を描く（読む間は空の枠のまま） */
function mountWorkList(slot: HTMLElement, store: FileStore, options: ScanOptions, stillHere: () => boolean, mayQuick: boolean): void {
  const show = (html: string) => {
    if (!stillHere()) return false;
    slot.innerHTML = html;
    slot.removeAttribute("aria-busy");
    return true;
  };
  // 書庫の［たたむ］［広げる］：描き直さずに、その書庫の作品の行を隠す・出す
  slot.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-library-fold]");
    if (!button) return;
    const name = button.dataset.libraryFold!;
    const folded = readFoldedLibraries();
    const close = !folded.has(name);
    if (close) folded.add(name);
    else folded.delete(name);
    writeFoldedLibraries(folded);
    const works = button.closest("section.library")?.querySelector<HTMLElement>(".library-works");
    if (works) works.hidden = close;
    button.setAttribute("aria-expanded", close ? "false" : "true");
    button.textContent = close ? "広げる" : "たたむ";
  });
  const started = performance.now();
  const editorMode = readEditorMode(globalThis.localStorage);
  const rootOf = (item: WorkListItem) => (item.ok ? item.work.root : item.root);
  let drawn: string | undefined;
  /** 一覧を描く。すぐ出した物と同じなら触らない（印を付け直さない・押している指の下を替えない） */
  const draw = (items: readonly WorkListItem[]): boolean => {
    const html = (editorMode ? renderEditorMenu({ ready: EDITOR_READY_STEPS, works: items.length }) : "") + renderWorkList(items, new Date(), readFoldedLibraries());
    if (html === drawn) return stillHere();
    if (!show(html)) return false;
    drawn = html;
    putRememberedMarks(slot);
    return true;
  };
  const cache = workListOf(store, options);
  /*
    覚えた一覧をすぐ出し、そのあと下でいつもどおり確かめる（2027-01-01 作者「タブ切り替えで一覧が出るまで3秒ぐらい」）。
    札は確かめたあとに1回だけ数える
  */
  const quick = async (): Promise<void> => {
    if (!mayQuick || lastWorkRoots?.editorMode !== editorMode) return;
    const wanted = lastWorkRoots.roots;
    const items = (await cache.quick())?.filter((item) => wanted.has(rootOf(item)));
    if (!items || !draw(items)) return;
    worksTiming(`作品一覧：覚えた一覧を出すまで ${Math.round(performance.now() - started)}ms（作品 ${items.length}）`);
  };
  quick().catch(() => undefined).then(() => cache.list()).then(
    async ({ items: all, scanned, reused, findMs }) => {
      /*
        一覧はモードでまるごと替える（設計書 13.2。2026-12-06 作者の答え「編集者画面では編集のために受け取った作品だけ、作者モードでは
        自分の作品だけ」）。編集者モードでは上に編集者メニュー。見分けられない作品（印の組がありえない）はどちらにも出さない
      */
      const sorting = performance.now();
      const kinds = await classifyWorks(store, all.map(rootOf));
      const sortMs = performance.now() - sorting;
      const wanted = new Set(editorMode ? kinds.editor : kinds.author);
      const items = all.filter((item) => wanted.has(rootOf(item)));
      lastWorkRoots = { editorMode, roots: wanted };
      if (drawn !== undefined) await fingerLifted(slot);
      if (!stillHere()) return;
      for (const item of items) {
        const library = libraryOf(item.ok ? item.work.root : item.root);
        if (library !== undefined) knownLibraries.add(library);
      }
      const episodes = items.reduce((sum, item) => sum + (item.ok ? item.work.episodes.length : 0), 0);
      worksTiming(`作品一覧：描くまで ${Math.round(performance.now() - started)}ms（作品 ${items.length}・読み直し ${scanned}・覚えていた ${reused}・話 ${episodes}）`);
      worksTiming(`作品一覧：内訳 探す ${Math.round(findMs)}ms・見分ける ${Math.round(sortMs)}ms`);
      if (!draw(items)) return;
      void fillWorkSync(slot, store, options, stillHere).then(() => worksTiming(`作品一覧：札まで ${Math.round(performance.now() - started)}ms`));
      void fillWorkUnposted(slot, store, items, stillHere);
      void writingOf(store, items).then((rows) => {
        rememberedMarks.today = todayLineHtml(rows) ?? "";
        if (stillHere()) putTodayLine(slot, rememberedMarks.today);
      });
    },
    (error) => show(renderWorkError(error instanceof Error ? error.message : String(error)))
  );
}

/** 前に並べた作品（作者モードと編集者モードで違うので、モードも覚える） */
let lastWorkRoots: { editorMode: boolean; roots: ReadonlySet<string> } | undefined;

/** 一覧を押している指が離れるまで待つ（押している途中で描き直すと、押したことにならない・別の作品に当たる） */
let pressing = false;
globalThis.addEventListener?.("pointerdown", () => (pressing = true), true); // 単体の試験には画面が無い
for (const type of ["pointerup", "pointercancel"] as const) globalThis.addEventListener?.(type, () => (pressing = false), true);
async function fingerLifted(slot: HTMLElement): Promise<void> {
  if (!pressing) return;
  await new Promise<void>((resolve) => {
    const done = () => setTimeout(resolve, 0); // 離したあとの click が届いてから
    window.addEventListener("pointerup", done, { once: true, capture: true });
    window.addEventListener("pointercancel", done, { once: true, capture: true });
    // 画面が替わって離した知らせが来なくても、待ち続けない
    setTimeout(resolve, slot.isConnected ? 3_000 : 0);
  });
}

/**
 * ［作品］タブの一覧の覚え（2026-12-04 作者「［作品］に戻るたびに10秒ほど待つ」。引継ぎ書 250章。`workListCache.ts`）。
 * 置き場に書いた所を知らせてもらい、二度目からは書いた作品と増えた作品だけを読み直す。札（送っていない話）は覚えない
 */
let workListCache: { store: FileStore; cache: WorkListCache } | undefined;
let asidesRestored: Promise<unknown> | undefined;
/** 裏の片づけが済んだか（登録の解除は、これを待つ：片づけの途中で外すと、移したばかりの字が作品ごと消える） */
let asidesSettled: Promise<boolean> = Promise.resolve(true);
/** 残した物の知らせ。話は名前を並べ、話のほか（退避へ入れた物）は数だけ */
function keptText(head: string, kept: readonly string[]): string {
  const saved = kept.filter((path) => path.split("/").includes(".novelai-recovery"));
  const named = kept.filter((path) => !saved.includes(path));
  return [
    `${head}。この端末だけにあった内容を残しました。内容を確認し、必要な部分を元の話へコピーしてください`,
    ...named.slice(0, 8).map((path) => `・${path.slice(path.lastIndexOf("/") + 1)}`),
    ...(named.length > 8 ? [`ほか ${named.length - 8}件`] : []),
    ...(saved.length > 0 ? [`話のほかのファイル ${saved.length}件は、退避に残しました`] : []),
  ].join("\n");
}
/** ほかの作品を取り寄せる前の片づけで残した物の知らせ */
function tellKept(paths: readonly string[]): void {
  void tell(keptText("前回、途中で停止した追加のやり直しを整理しました", paths));
}
/** 取り直しの途中で止まって残った物を、一覧を待たせずに片づけ、残した物を知らせる（打てるあいだは窓を出さず、話を離れるまで待つ） */
async function settleLeftAsides(): Promise<void> {
  const settled = await settleAsides(new CapacitorGitFsBackend());
  for (const root of new Set(settled.map((one) => one.root))) touchWorkList(root);
  // 見せるまで端末に覚える（窓を待っているあいだに止められても、次に起こしたときに出す。`keptNotice.ts`）
  const kept = addKept(globalThis.localStorage, settled);
  void (async () => {
    if (kept.length === 0) return;
    while (document.querySelector('#msHost:not([aria-busy="true"])')) await new Promise((resolve) => window.addEventListener("hashchange", () => setTimeout(resolve, 500), { once: true }));
    await tell(keptText(`「${[...new Set(kept.map((one) => one.root))].join("」「")}」の追加のやり直しが、前回、途中で停止していました`, kept.map((one) => one.path)));
    keptShown(globalThis.localStorage, kept);
  })();
}
/** 退けたままの作品を元の名前へ戻し、残りを裏で片づける。起こすごとに1度（話や話の一覧へ直に戻ったときも走る。引継ぎ書 377章） */
function startAsides(store: FileStore): void {
  if (asidesRestored || !(store instanceof CapacitorFileStore)) return;
  asidesRestored = restoreAsides(new CapacitorGitFsBackend());
  asidesSettled = asidesRestored.then(settleLeftAsides).then(() => true, () => true);
}
function workListOf(store: FileStore, options: ScanOptions): WorkListCache {
  if (workListCache?.store !== store) {
    const cache = createWorkListCache({
      // 取り直しの途中で止まって退けたままの作品が在れば、先に元の名前へ戻す（起こすごとに1度。引継ぎ書 377章）
      findRoots: async () => {
        startAsides(store);
        await Promise.race([asidesRestored?.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 5_000))]);
        return findWorkRoots(store);
      },
      scan: (root) => scanWorkItem(store, root, options),
      onTouch: (path) => flagCounts?.shared.touch(path),
    });
    // 退避と話の控えは、一覧の中身を変えない（話の一覧を開くたびに、その作品を読み直さない）
    onStoreChange((path) => {
      if (!isRecoveryPath(path)) cache.touch(path);
    });
    workListCache = { store, cache };
  }
  return workListCache.cache;
}
/** 置き場の外の道（git の取り込み・送り）で作品が変わったとき */
function touchWorkList(path: string): void {
  workListCache?.cache.touch(path);
}

/**
 * ［作品］タブの時間の記録（2026-12-04。引継ぎ書 250章）：開いてから一覧を描くまでと、札を出し終えるまで。
 * 試しの記録と同じ置き場（`trial-log/works-log-<開いた日時>.txt`。iOS は Documents）。作品の中身は書かない
 */
let worksLog: ((line: string) => void) | undefined;
function worksTiming(line: string): void {
  if (!worksLog) {
    const file = createTrialLog(
      new Date(),
      {
        write: async (logPath, data) => {
          await Filesystem.writeFile({
            path: logPath,
            data,
            directory: Capacitor.getPlatform() === "ios" ? Directory.Documents : Directory.Data,
            encoding: Encoding.UTF8,
            recursive: true,
          });
        },
        setTimer: (fn, ms) => window.setTimeout(fn, ms),
        clearTimer: (handle) => window.clearTimeout(handle as number),
      },
      500,
      2000,
      "works-log"
    );
    worksLog = (text) => file.add(`${new Date().toLocaleTimeString("ja-JP", { hour12: false })} ${text}`);
  }
  worksLog(line);
}

/** 話の一覧。題と字数は読み終えてから上のバーへ入れる（読む間はフォルダーの名前） */
/**
 * 在る話を控え、見つからない話を返す（この端末だけの作品。`storyRoll.ts`）。GitHub と連携しているか分からないときは、何もしない
 * （連携した作品を「見つからない」と言わない）
 */
async function lostStoriesOf(store: FileStore, work: ScannedWork): Promise<LostStory[]> {
  try {
    const git = store instanceof CapacitorFileStore && Boolean(await new CapacitorGitFsBackend().stat(`/${work.root.split("/")[0]}/.git`));
    return await checkStories(store, work, git);
  } catch (error) {
    noteFailure("見つからない話の確認", error, { 作品: work.root });
    return [];
  }
}

/** 戻した話を足して、話の一覧を読み直した作品（1度だけ） */
const rescueShown = new Set<string>();
function mountEpisodeList(screen: HTMLElement, store: FileStore, root: string, options: ScanOptions, stillHere: () => boolean, afterShown?: (slot: HTMLElement) => void): void {
  screen.innerHTML = `${renderAppBar(root, { back: true, subId: "workSummary" })}<div id="episodeSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#episodeSlot")!;
  const show = (html: string) => {
    if (!stillHere()) return;
    slot.innerHTML = html;
    slot.removeAttribute("aria-busy");
  };
  // 無くなっていた話を戻したら、一覧を読み直す
  void rescueOnce(store, root).then((rescued) => {
    if (stillHere() && !rescueShown.has(root) && rescued.restored.some((path) => path.startsWith(`${root}/`))) {
      rescueShown.add(root);
      mountEpisodeList(screen, store, root, options, stillHere, afterShown);
    }
  }, () => undefined);
  scanWorkFolder(store, root, options).then(
    (work) => {
      if (!stillHere()) return;
      screen.querySelector<HTMLElement>(".appbar-title")!.firstChild!.textContent = work.title;
      screen.querySelector<HTMLElement>("#workSummary")!.textContent = workSummary(work);
      show(renderEpisodeList(work));
      afterShown?.(slot);
      void lostStoriesOf(store, work).then((lost) => {
        if (stillHere()) slot.insertAdjacentHTML("afterbegin", renderLostNotice(root, lost.length));
      });
      void fillEpisodeUnposted(slot, store, work, stillHere);
      // 別に残した内容は、話の下に並べる（話には数えない）
      void findKept(store, root).then((kept) => {
        if (stillHere()) slot.insertAdjacentHTML("beforeend", renderKeptList(root, kept));
      });
      void countFlag(store, options, root).then(([state, undecided]) => {
        const flag = flagButtonHtml(state, root, undecided);
        if (flag && stillHere()) slot.insertAdjacentHTML("afterbegin", flag);
      });
    },
    (error) => show(renderWorkError(error instanceof Error ? error.message : String(error)))
  );
}

/**
 * 原稿エディターの左の話の一覧（中・広い段。設計書 4.3）。狭い段では CSS で隠れるが、中身は同じに入れておく
 * （回転で段が変わっても、作り直さずに出せる）。開いている話に印。押すと、保存を済ませてその話へ移る
 */
function fillEpisodeSide(screen: HTMLElement, store: FileStore, root: string, path: string, options: ScanOptions, stillHere: () => boolean): void {
  const side = screen.querySelector<HTMLElement>("#msSide");
  if (!side) return;
  scanWorkFolder(store, root, options).then(
    (work) => {
      if (!stillHere()) return;
      side.innerHTML = `<div class="ms-side-head"><h2 class="ms-side-title">${escapeHtml(work.title)}</h2><button type="button" class="appbar-action ms-side-fold" aria-label="話の一覧をたたむ">たたむ</button></div>${renderEpisodeList(work)}`;
      for (const row of side.querySelectorAll<HTMLElement>("[data-episode]")) {
        if (row.dataset.episode === path) row.setAttribute("aria-current", "page");
      }
      void fillEpisodeUnposted(side, store, work, stillHere);
      // 新しく作った話は、一覧へ戻らなくても控える
      void lostStoriesOf(store, work);
      // 開いた話を一覧の見える所へ（2026-11-20 iPhone 17 シミュレーター 0.1.132：第20話を開くと一覧が頭へ戻り、開いた話が
      // 見えない所にあった）。送るのは一覧の中だけ（`scrollIntoView` はページも送るので使わない）
      const current = side.querySelector<HTMLElement>('[aria-current="page"]');
      if (current) requestAnimationFrame(() => revealInBox(side, current, side.querySelector<HTMLElement>(".ms-side-head")));
    },
    () => undefined
  );
}

/**
 * GitHub から取り寄せる（引継ぎ書 65章）。作者のリポジトリを並べ、押すと浅く取り寄せて、その作品の話の一覧を開く。
 * 取り寄せているあいだは、ほかの行を押せない
 */
function mountImportScreen(screen: HTMLElement, store: FileStore, stillHere: () => boolean): void {
  screen.innerHTML = `${renderAppBar("GitHub から追加", { back: true })}<div id="importSlot"></div>`;
  const slot = screen.querySelector<HTMLElement>("#importSlot")!;
  const backend = new CapacitorGitFsBackend();
  let repos: GithubRepo[] = [];
  let running = false;
  const show = (view: ImportView) => {
    if (stillHere()) slot.innerHTML = renderImportView(view);
  };
  // 止まった取り寄せの作りかけは「取り寄せ済み」にしない（押せば片づけて取り寄せ直す。引継ぎ書 327章）
  const existing = (): Promise<Set<string>> => importedRoots(backend);
  const load = async () => {
    show({ kind: "busy" });
    if (!(store instanceof CapacitorFileStore)) return show({ kind: "failed", reason: "unknown" });
    try {
      const token = await secretVault().get(GITHUB_TOKEN_SECRET);
      if (!token) return show({ kind: "signedOut" });
      const result = await listGithubRepos(token);
      if (result.kind === "failed") return show({ kind: "failed", reason: result.reason });
      repos = result.repos;
      show({ kind: "repos", repos, existing: await existing() });
    } catch (error) {
      // 鍵の置き場が読めない・思わぬ失敗：読み込み中のまま止めない（2026-12-13。引継ぎ書 323章）
      noteFailure("GitHub から追加（一覧）", error);
      show({ kind: "failed", reason: "unknown" });
    }
  };
  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-import],[data-import-retry]");
    if (!target || running) return;
    if (target.dataset.importRetry !== undefined) return void load();
    const repo = repos.find((candidate) => `${candidate.owner}/${candidate.name}` === target.dataset.import);
    if (!repo) return;
    running = true;
    target.setAttribute("aria-busy", "true");
    for (const button of slot.querySelectorAll<HTMLButtonElement>("[data-import]")) button.disabled = true;
    const line = slot.querySelector<HTMLElement>("#importResult");
    if (line) line.textContent = "";
    void (async () => {
      const token = await secretVault().get(GITHUB_TOKEN_SECRET).catch((error: unknown) => {
        noteFailure("GitHub から追加（合言葉の読み出し）", error);
        return undefined;
      });
      // 進み具合は押した行の右に（大きい作品は時間がかかる。止まっていないと分かるように）
      const progress = target.querySelector<HTMLElement>(".chars");
      let shownAt = 0;
      const onProgress = (phase: string, loaded: number, total?: number) => {
        const now = Date.now();
        if (!progress || now - shownAt < 200) return;
        shownAt = now;
        progress.textContent = progressLabel(phase, loaded, total);
      };
      if (progress) progress.textContent = progressLabel("", 0);
      const result = token
        ? await importWork({ backend, repo, token, onProgress }).catch((error: unknown): ImportResult => {
            noteFailure("GitHub から追加（取り寄せ）", error, { リポジトリ: `${repo.owner}/${repo.name}` });
            return { kind: "failed", reason: "unknown", detail: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160) };
          })
        : ({ kind: "failed", reason: "sign_in_again" } as const);
      running = false;
      // 残した物は、画面を離れていても知らせる（別の名前になっているので、言わないと気づけない）
      if ("kept" in result && result.kept) void tell(keptText(result.kind === "imported" ? "追加しました" : "前回、途中で停止した追加のやり直しを整理しました", result.kept));
      if (result.kind === "imported") touchWorkList(result.root);
      if (!stillHere()) return;
      if (result.kind === "imported") {
        location.hash = workHash(result.root);
        return;
      }
      show({ kind: "repos", repos, existing: await existing() });
      const text = importResultText(result) ?? "";
      const after = slot.querySelector<HTMLElement>("#importResult");
      if (after) after.textContent = text;
      // 一覧の頭の1行は、下の行を押したときに画面の外にあって見えなかった（2026-12-13 作者）。窓でも出す
      if (text) void tell(`${repo.name}：${text}`);
    })();
  });
  void load();
}

/* ---------- 新しく作る（引継ぎ書 75章） ---------- */

/**
 * 題 → 置き場（クラウド・この端末だけ。引継ぎ書 374章）→ リポジトリの名前 → 確かめ（「GitHub に非公開のリポジトリ〈名前〉を作ります」）→ 作って取り寄せ、形を置いて話の一覧を開く。
 * サインインしていなければ［GitHub と同期］へ
 */
async function startNewWork(store: FileStore, toast: (text: string) => void): Promise<void> {
  if (!(store instanceof CapacitorFileStore)) return toast(NOT_BUILT_MESSAGE);
  const title = await askText("作品の題", { okLabel: "次へ", validate: (value) => (value.trim() ? undefined : "題を入れてください") });
  if (title === undefined) return;
  const place = await choosePlace(title.trim(), CLOUDS);
  if (place === undefined) return;
  if (place === "local") {
    try {
      const made = await createLocalWork({ backend: new CapacitorGitFsBackend(), store, title });
      if (made.kind === "created") {
        forgetExport(made.root);
        location.hash = workHash(made.root);
      } else await tell("同じ名前の作品が、すでに端末にあります。別の題にしてください。");
    } catch (error) {
      noteFailure("この端末だけの作品を作る", error);
      await tell("作成を完了できませんでした。作品の一覧を見て、できていなければ別の題で作り直してください");
    }
    return;
  }
  const token = await secretVault().get(GITHUB_TOKEN_SECRET);
  if (!token) {
    goSignIn();
    return;
  }
  const repoName = await askText("GitHub のリポジトリの名前（英数字）", { okLabel: "次へ", validate: (value) => repoNameProblem(value) });
  if (repoName === undefined) return;
  const go = await askChoice(`GitHub に非公開のリポジトリ「${repoName.trim()}」を作ります`, "作る", "やめる");
  if (!go) return;
  toast("作っています…");
  let result: Awaited<ReturnType<typeof createNewWork>>;
  try {
    result = await createNewWork({ backend: new CapacitorGitFsBackend(), store, token, title, repoName, onKept: tellKept });
  } catch (error) {
    noteFailure("新しい作品を作る", error);
    await tell("作成を完了できませんでした。GitHub にリポジトリができていれば、［作品］の［＋］→［GitHub から追加］で追加できます");
    return;
  }
  if (result.kind === "created") {
    location.hash = workHash(result.root);
    return;
  }
  await tell(newWorkResultText(result));
}

/** いま使えるクラウド。Google ドライブは、できしだい足す（2026-12-24 作者の答え） */
const CLOUDS = [{ id: "github", label: "GitHub" }] as const;

const lastExportLabel = (root: string): string => {
  const at = readLastExport(root);
  return at ? dayLabel(at, new Date()) : "なし";
};

let exportingZip = false;
/** 作品をまるごと ZIP にして、端末の外から見える所へ置く（引継ぎ書 376章）。出す1行を返す */
async function exportWorkZip(store: FileStore, root: string, stillHere: () => boolean): Promise<string> {
  // 一度に1つだけ（2つ走ると、書きかけを互いに片づける）
  if (exportingZip) return "ほかの作品を書き出しています。完了後に、もう一度お試しください";
  exportingZip = true;
  try {
    return await buildWorkZip(store, root, stillHere);
  } finally {
    exportingZip = false;
  }
}

async function buildWorkZip(store: FileStore, root: string, stillHere: () => boolean): Promise<string> {
  const now = new Date();
  const title = await readWorkLayout(store, root).then((layout) => layout.title).catch(() => root);
  // 話の数と、保存していない書きかけ（ZIP に入らない）を調べる。設定が壊れていて調べられなくても、書き出しは続ける
  const episodes = await scanWorkFolder(store, root).then((work) => work.episodes, () => undefined);
  const stories = (episodes ?? []).flatMap((episode) => toStorePath(episode.filePath) ?? []);
  const unsaved = await countUnsaved(store, stories.flatMap((path) => journalPathsFor(path)));
  const { files, empty } = await listWorkFiles(store, root);
  const missing = missingStories(root, stories, files);
  if (missing.length > 0) throw new Error(`話の一覧にある${missing.length}話を開けないため、書き出していません。もう一度お試しください`);
  const backend = new CapacitorGitFsBackend();
  const chunks = zipWork((path) => backend.readFile(`/${root}/${path}`), zipFolderName(title), files, now);
  const placed = await placeZipFile(workZipName(title, now), chunks, stillHere);
  if (!placed.ok) return "書き出しを終えていません";
  // 話が1つも無い・話の数を調べられずに空のフォルダーがある：本文を開けなかったのかもしれないので、日付を付けない
  if (episodes ? episodes.length > 0 : empty.length === 0) rememberExport(root, now);
  const notes = [
    `書き出しました（${placed.where}）`,
    episodes === undefined ? `ファイルは${files.length}件。作品の設定を読み込めないため、話の数と、保存していない書きかけがあるかは確認できませんでした` : `話は${episodes.length}話、ファイルは${files.length}件`,
    ...(episodes?.length === 0 ? ["話が1つも入っていません。話の一覧に話があるなら、もう一度書き出してください"] : []),
    ...(empty.length > 0 ? [`空のフォルダーがありました（${empty.join("、")}）。空でないはずなら、もう一度書き出してください`] : []),
    ...(unsaved > 0 ? ["保存していない書きかけのある話は、保存済みの内容だけが入っています"] : []),
  ];
  return notes.join("。");
}

/** この端末だけの作品を、あとからクラウドに置く（同期の画面の［クラウドに置く］）。出す1行を返す。やめたら undefined */
async function linkToCloud(store: FileStore, root: string, onBusy: (busy: boolean) => void): Promise<string | undefined> {
  const token = await secretVault().get(GITHUB_TOKEN_SECRET);
  if (!token) {
    await tell("先に GitHub にサインインしてください");
    location.hash = "#/github";
    return undefined;
  }
  const title = await readWorkLayout(store, root).then((layout) => layout.title).catch(() => root);
  const repoName = await askText("GitHub のリポジトリの名前（英数字）", { okLabel: "次へ", validate: (value) => repoNameProblem(value) });
  if (repoName === undefined) return undefined;
  const go = await askChoice(
    `「${title}」を GitHub に保存します。非公開のリポジトリ「${repoName.trim()}」を作ります。\n\n本文は変わりません。送信するのは、［GitHub へ送信］か［全体同期］を押したときです。`,
    "連携する",
    "やめる"
  );
  if (!go) return undefined;
  onBusy(true);
  try {
    return linkResultText(await linkWorkToGithub({ backend: new CapacitorGitFsBackend(), store, root, title, token, repoName }));
  } finally {
    onBusy(false);
  }
}

/* ---------- 設定 → AI（クラウドの AI の鍵。引継ぎ書 71章） ---------- */

function mountAiScreen(screen: HTMLElement, stillHere: () => boolean, toast: (text: string) => void): void {
  screen.innerHTML = `${renderAppBar("AI", { back: true })}${renderAiScreen([])}${renderLocalSection([])}<div id="aiAssign"></div>`;
  const slot = screen.querySelector<HTMLElement>("#aiKeys")!;
  const assignSlot = screen.querySelector<HTMLElement>("#aiAssign")!;
  const results = new Map<CloudProviderId, { text: string; ok: boolean }>();
  // 機能ごとの割り当て（引継ぎ書 74章）。端末の設定に置く（同期しない）
  const loaded = DeviceSettings.load(capacitorPreferencesBackend).then(({ settings }) => settings);
  const models = new Map<AiProviderId, string[]>();
  const registeredSet = async (): Promise<Set<CloudProviderId>> => {
    const usable = new Set<CloudProviderId>();
    for (const provider of CLOUD_PROVIDERS) if ((await secretVault().get(provider.secret)) !== undefined) usable.add(provider.id);
    return usable;
  };
  const paint = async () => {
    const rows: KeyRow[] = [];
    const usable = await registeredSet();
    for (const provider of CLOUD_PROVIDERS) {
      const result = results.get(provider.id);
      rows.push({ provider, registered: usable.has(provider.id), ...(result ? { result } : {}) });
    }
    const settings = await loaded;
    const { assignments, defaultChoice } = readAiChoices(settings);
    const defaultText =
      defaultChoice.provider && defaultChoice.model ? describeChoice({ provider: defaultChoice.provider, model: defaultChoice.model }) : undefined;
    if (!stillHere()) return;
    slot.innerHTML = renderKeyRows(rows);
    assignSlot.innerHTML = renderAssignmentSections(defaultText, featureRows(assignments, defaultChoice, await loadUsableAis({ vault: secretVault(), machines: localMachinesOf(settings) })));
  };
  /** 使える AI を選び、そのモデルを選ぶ。`keepDefault` なら頭に「既定のまま」（"default" を返す）。使える AI は `platform/usableAi.ts`（引継ぎ書 219章） */
  const chooseAi = async (keepDefault: boolean): Promise<{ provider: AiProviderId; model: string } | "default" | undefined> => {
    const usable = await loadUsableAis({ vault: secretVault(), machines: localMachinesOf(await loaded) });
    if (usable.entries.length === 0) {
      toast("先に APIキーを登録してください");
      return undefined;
    }
    const picked = await chooseFrom([
      ...(keepDefault ? [{ id: "default", label: "既定のまま" }] : []),
      ...usable.entries.map((entry) => ({ id: entry.id, label: entry.displayName })),
    ]);
    if (!picked || picked === "default") return picked as "default" | undefined;
    const entry = usable.entry(picked);
    if (!entry) return undefined;
    let list = models.get(entry.id);
    if (!list) {
      const fetched = await usable.models(entry.id);
      if (!fetched.ok || fetched.models.length === 0) {
        toast(fetched.ok ? "選べるモデルがありません" : fetched.message);
        return undefined;
      }
      list = fetched.models;
      models.set(entry.id, list);
    }
    const model = await chooseFrom(list.map((name) => ({ id: name, label: name })));
    return model ? { provider: entry.id, model } : undefined;
  };
  assignSlot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-ai-default],[data-ai-feature]");
    if (!target) return;
    void (async () => {
      const settings = await loaded;
      if (target.dataset.aiDefault !== undefined) {
        const choice = await chooseAi(false);
        if (!choice || choice === "default") return;
        await saveDefaultChoice(settings, choice);
        toast(PAID_ASSIGN_NOTICE);
      } else {
        const feature = target.dataset.aiFeature as AssignableFeature;
        const choice = await chooseAi(true);
        if (!choice) return;
        const { assignments } = readAiChoices(settings);
        await saveFeatureChoice(settings, assignments, feature, choice === "default" ? undefined : choice);
        if (choice !== "default") toast(PAID_ASSIGN_NOTICE);
      }
      await paint();
    })();
  });
  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-ai-set],[data-ai-check],[data-ai-remove]");
    if (!target) return;
    const id = (target.dataset.aiSet ?? target.dataset.aiCheck ?? target.dataset.aiRemove) as CloudProviderId;
    const provider = CLOUD_PROVIDERS.find((candidate) => candidate.id === id);
    if (!provider) return;
    void (async () => {
      if (target.dataset.aiSet) {
        const prompt = keyPrompt(provider);
        const value = await askText(prompt.message, {
          password: true,
          placeholder: prompt.placeholder,
          note: prompt.note,
          okLabel: "登録",
          validate: (raw) => validateApiKeyFormat(raw),
        });
        if (value === undefined) return;
        await saveApiKey(secretVault(), provider, value);
        results.delete(provider.id);
      } else if (target.dataset.aiCheck) {
        const key = await secretVault().get(provider.secret);
        if (!key) return;
        target.setAttribute("aria-busy", "true");
        const check = await checkApiKey(provider.id, key);
        results.set(provider.id, { text: keyCheckText(check), ok: check.kind === "ok" });
      } else {
        if (!(await askChoice(removeQuestion(provider), "消す", "やめる"))) return;
        await secretVault().remove(provider.secret);
        results.delete(provider.id);
      }
      await paint();
    })();
  });
  // ローカルLLM（引継ぎ書 217章）：登録したパソコンは端末の設定に置く（同期しない）。宛先は Tailscale の https の住所だけ
  const localSlot = screen.querySelector<HTMLElement>("#aiLocal")!;
  const localResults = new Map<string, { text: string; ok: boolean }>();
  const paintLocal = async () => {
    const settings = await loaded;
    const rows: LocalRow[] = readLocalMachines(settings.get<unknown>(LOCAL_MACHINES_KEY, [])).map((machine) => {
      const result = localResults.get(machine.url);
      return { url: machine.url, label: localAiLabel(machine), ...(result ? { result } : {}) };
    });
    if (stillHere()) localSlot.innerHTML = renderLocalRows(rows);
  };
  localSlot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-local-add],[data-local-check],[data-local-remove]");
    if (!target) return;
    void (async () => {
      const settings = await loaded;
      const machines = readLocalMachines(settings.get<unknown>(LOCAL_MACHINES_KEY, []));
      if (target.dataset.localAdd !== undefined) {
        const address = await askText(LOCAL_ADDRESS_PROMPT.message, {
          placeholder: LOCAL_ADDRESS_PROMPT.placeholder,
          okLabel: "次へ",
          validate: (raw) => {
            const parsed = parseLocalAddress(raw);
            return parsed.ok ? undefined : parsed.reason;
          },
        });
        if (address === undefined) return;
        const parsed = parseLocalAddress(address);
        if (!parsed.ok) return;
        const kind = (await chooseFrom([
          { id: "ollama", label: LOCAL_AI_KIND_LABELS.ollama },
          { id: "lmstudio", label: LOCAL_AI_KIND_LABELS.lmstudio },
        ])) as LocalAiKind | undefined;
        if (!kind) return;
        const machine = { kind, url: parsed.url };
        const check = await checkLocalAi(machine);
        if (check.kind !== "ok") {
          toast(localAiCheckText(check));
          return;
        }
        // 種類ごとに1台（2026-11-30 作者の答え）：同じ種類が登録してあれば、入れ替わることを見せる
        const replaced = replacedBy(machines, machine);
        const lines = [localAiCheckText(check), localAiLabel(machine), ...(replaced ? [`登録してある ${localAiLabel(replaced)} と入れ替わります`] : [])];
        if (!(await askChoice(lines.join("\n"), "登録", "やめる"))) return;
        await settings.update(LOCAL_MACHINES_KEY, withLocalMachine(machines, machine));
        localResults.set(machine.url, { text: localAiCheckText(check), ok: true });
      } else if (target.dataset.localCheck) {
        const machine = machines.find((m) => m.url === target.dataset.localCheck);
        if (!machine) return;
        const check = await checkLocalAi(machine);
        localResults.set(machine.url, { text: localAiCheckText(check), ok: check.kind === "ok" });
      } else if (target.dataset.localRemove) {
        const machine = machines.find((m) => m.url === target.dataset.localRemove);
        if (!machine) return;
        if (!(await askChoice(`${localAiLabel(machine)} の登録を解除します`, "登録の解除", "やめる"))) return;
        await settings.update(LOCAL_MACHINES_KEY, withoutLocalMachine(machines, machine.url));
        localResults.delete(machine.url);
      }
      await paintLocal();
    })();
  });
  void paint();
  void paintLocal();
}

/* ---------- 表示（書体の取り寄せ。引継ぎ書 68章） ---------- */

const fontShelf = new DeviceFontShelf();
let installedFace: FontFace | undefined;

async function loadInstalledFont(): Promise<void> {
  if (installedFace) return;
  const bytes = await readVerifiedFont(fontShelf, MINCHO_FONT.file, MINCHO_FONT);
  if (!bytes) return;
  try {
    installedFace = await useFont(MINCHO_FONT.family, bytes);
  } catch {
    /* 読めない書体なら、端末の書体のまま */
  }
}

/** 表示の画面。明朝の大きさを示し、押したときだけ取り寄せる。照らして合ったものだけ書いて使う */
function mountDisplayScreen(screen: HTMLElement, stillHere: () => boolean): void {
  screen.innerHTML = `${renderAppBar("表示", { back: true })}<div id="lookSlot">${renderLookSection(readLook(globalThis.localStorage))}</div><div id="schemeSlot">${renderColorSchemeSection(readColorScheme(globalThis.localStorage))}</div><div id="bodyFontSlot">${renderBodyFontSection(readBodyFont(globalThis.localStorage))}</div><div id="bodySizeSlot">${renderBodySizeSection(readBodySize(globalThis.localStorage))}</div><div id="lineSlot">${renderLineSection(readCompositionLine(), readLeftLineTermColors())}</div>${renderDisplayScreen({ kind: "checking" })}`;
  const slot = screen.querySelector<HTMLElement>("#fontSlot")!;
  const lineSlot = screen.querySelector<HTMLElement>("#lineSlot")!;
  const bodyFontSlot = screen.querySelector<HTMLElement>("#bodyFontSlot")!;
  bodyFontSlot.addEventListener("click", (event) => {
    const chosen = (event.target as HTMLElement).closest<HTMLElement>("[data-body-font]")?.dataset.bodyFont;
    if (!chosen) return;
    const font = parseBodyFont(chosen);
    writeBodyFont(globalThis.localStorage, font);
    applyBodyFont(document.documentElement, font);
    bodyFontSlot.innerHTML = renderBodyFontSection(font);
  });
  const bodySizeSlot = screen.querySelector<HTMLElement>("#bodySizeSlot")!;
  bodySizeSlot.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!button || button.disabled) return;
    const current = readBodySize(globalThis.localStorage);
    const next = button.hasAttribute("data-body-size-reset")
      ? DEFAULT_BODY_SIZE
      : button.dataset.bodySizeStep
        ? steppedBodySize(current, button.dataset.bodySizeStep === "1" ? 1 : -1)
        : undefined;
    if (next === undefined) return;
    writeBodySize(globalThis.localStorage, next);
    applyBodySize(document.documentElement, next);
    // その場で書き替える（作り直すと、押している釦が消えて続けて押した分を取りこぼす）
    updateBodySizeSection(bodySizeSlot, next);
  });
  const lookSlot = screen.querySelector<HTMLElement>("#lookSlot")!;
  lookSlot.addEventListener("click", (event) => {
    const choice = (event.target as HTMLElement).closest<HTMLElement>("[data-look-choice]");
    if (!choice) return;
    const look = parseLook(choice.dataset.lookChoice);
    writeLook(globalThis.localStorage, look);
    applyLook(document.documentElement, look);
    lookSlot.innerHTML = renderLookSection(look);
  });
  const schemeSlot = screen.querySelector<HTMLElement>("#schemeSlot")!;
  schemeSlot.addEventListener("click", (event) => {
    const choice = (event.target as HTMLElement).closest<HTMLElement>("[data-scheme-choice]");
    if (!choice) return;
    const scheme = parseColorScheme(choice.dataset.schemeChoice);
    writeColorScheme(globalThis.localStorage, scheme);
    applyColorScheme(document, scheme);
    syncStatusBar(scheme);
    schemeSlot.innerHTML = renderColorSchemeSection(scheme);
  });
  lineSlot.addEventListener("click", (event) => {
    const colors = (event.target as HTMLElement).closest<HTMLElement>("[data-term-colors]");
    if (colors) writeLeftLineTermColors(colors.dataset.termColors === "on");
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-line]");
    if (target) writeCompositionLine(target.dataset.line === "right" ? "right" : "left");
    if (!colors && !target) return;
    lineSlot.innerHTML = renderLineSection(readCompositionLine(), readLeftLineTermColors());
  });
  let abort: AbortController | undefined;
  const show = (view: FontView) => {
    if (stillHere()) slot.innerHTML = renderFontRow(view);
  };
  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-font]");
    if (!target) return;
    switch (target.dataset.font) {
      case "get": {
        if (abort) return;
        abort = new AbortController();
        show({ kind: "downloading", percent: 0 });
        let shownAt = 0;
        void downloadFont(MINCHO_FONT, {
          signal: abort.signal,
          onProgress: (loaded, total) => {
            const now = Date.now();
            if (now - shownAt < 200) return;
            shownAt = now;
            const progress = slot.querySelector<HTMLElement>(".font-progress");
            if (progress) progress.textContent = `${Math.floor((loaded / total) * 100)}%`;
          },
        }).then(async (result) => {
          abort = undefined;
          if (result.kind === "stopped") return show({ kind: "absent" });
          if (result.kind !== "done") return show({ kind: "absent", failure: FONT_FAILURE[result.kind] });
          try {
            await fontShelf.write(MINCHO_FONT.file, result.bytes);
            installedFace = await useFont(MINCHO_FONT.family, result.bytes);
            show({ kind: "installed" });
          } catch {
            show({ kind: "absent", failure: FONT_FAILURE.failed });
          }
        });
        return;
      }
      case "stop":
        abort?.abort();
        return;
      case "remove":
        void fontShelf.remove(MINCHO_FONT.file).catch(() => undefined).then(() => {
          if (installedFace) document.fonts.delete(installedFace);
          installedFace = undefined;
          show({ kind: "absent" });
        });
        return;
    }
  });
  void (async () => {
    if (installedFace) return show({ kind: "installed" });
    await loadInstalledFont();
    show(installedFace ? { kind: "installed" } : { kind: "absent" });
  })();
}

/* ---------- 提案（D）：誤字脱字の指摘を採る・見送る（段2） ---------- */

/** 次の1件へ自動で移ったあと、ボタンを押せなくしておく長さ（2度押しの間はふつう 0.3 秒まで） */
const NEXT_NOTE_GUARD_MS = 400;

/** まとめて採る・戻すが走っているあいだ（自動の受信を始めない） */
let bulkRunning = false;

function wireProposals(screen: HTMLElement, store: FileStore, toast: (text: string) => void, busyRepos: () => string[]): void {
  // 聞き手は、この描画で作った入れ物に付ける（screen に付けると、タブを開くたびに重なり、［採る］が2回当たる）
  const host = screen.querySelector<HTMLElement>("#proposalsRoot");
  if (!host) return;
  const slot = host.querySelector<HTMLElement>("#proposalSlot");
  // iPad の横では、一覧と本文を上のバーと下のタブのあいだに収める（字の大きさや切り欠きで高さが変わるので測る。`style.css`）
  host.style.setProperty("--note-top", `${Math.round(host.getBoundingClientRect().top + window.scrollY)}px`);
  host.style.setProperty("--note-tabs", `${document.querySelector<HTMLElement>("#tabbar")?.offsetHeight ?? 64}px`);
  /** 編集部の作品の指摘は、本文に当てず提案として置く（3. 機械による検出。設計書 13.4）。その作品の根 */
  const editorRootsSeen = new Set<string>();
  const labelEditorAccepts = () => {
    if (!slot) return;
    for (const button of slot.querySelectorAll<HTMLElement>("[data-accept]")) {
      const item = readProposals(globalThis.localStorage).find((proposal) => proposal.id === button.dataset.accept);
      if (item && editorRootsSeen.has(item.root)) button.textContent = "提案に追加";
    }
  };
  void (async () => {
    for (const root of new Set(readProposals(globalThis.localStorage).map((item) => item.root))) if ((await isEditorWork(store, root)) === true) editorRootsSeen.add(root);
    labelEditorAccepts();
  })();
  /*
    ［校正・メモ］（2026-12-08 作者の答え「下のタブも［校正・メモ］に揃える」。`noteTab.ts`）：横の板と同じ並びを話ごとに。
    描くのは読み終えてから（付箋は本文、編集者の提案は作品の台帳を読む）。描き直しが重なったら、新しいほうだけを描く
  */
  let paintSeq = 0;
  /** いま描いている束（電話の幅で1件を選んだとき、全画面に出す行を引く） */
  let shownGroups: NoteGroup[] = [];
  /** いま出している、まとめて採る組 */
  let shownBulk: BulkGroup[] = [];
  const paint = async () => {
    if (!slot) return;
    const seq = ++paintSeq;
    const groups = await collectNoteGroups(store, readProposals(globalThis.localStorage), lastEpisodeInWorks(), readEditorMode(globalThis.localStorage)).catch(() => []);
    if (seq !== paintSeq || !slot.isConnected) return;
    shownGroups = groups;
    // まとめて採る組も控えも無ければ、作品の見分けは読まない（描き直しを長くしない）
    const bulkRoots = [...new Set([...readProposals(globalThis.localStorage).filter((item) => item.group !== undefined), ...readBulkRecords(globalThis.localStorage)].map((item) => item.root))];
    const kinds = bulkRoots.length > 0 ? await classifyWorks(store, bulkRoots) : { author: [] as string[] };
    if (seq !== paintSeq || !slot.isConnected) return;
    // まとめて採るのは作者の作品だけ（編集部の作品は本文に当てない）。編集者モードでは出さない
    const roots = new Set(readEditorMode(globalThis.localStorage) ? [] : kinds.author);
    shownBulk = bulkGroupsOf(readProposals(globalThis.localStorage), roots);
    slot.innerHTML = renderBulkRows(shownBulk, readBulkRecords(globalThis.localStorage), roots) + renderNoteGroups(groups);
    slot.removeAttribute("aria-busy");
    // 1件を出したまま一覧が替わったら、同じ1件を出し直す。その1件をここで決めたのなら次の1件へ（最後なら閉じる）。決めていないのに
    // 無くなった（iPad の横でまとめて採ったときなど）なら閉じる
    const current = opening ?? shownNote;
    if (current && host.querySelector(".note-focus")) {
      const { path, key } = current;
      const rows = groups.find((item) => item.path === path)?.rows ?? [];
      const next = decided?.key === key && !rows.some((row) => noteKey(row) === key) ? nextAfterDecision(rows, decided.before) : undefined;
      if (next) void openNote(path, noteKey(next), true);
      else void openNote(path, key, opening?.advanced);
    }
    // 編集部の作品：AI の指摘は［提案として置く］、編集者の提案（自分が置いたもの）に採否のボタンは出さない
    for (const group of slot.querySelectorAll<HTMLElement>("[data-editor-work]")) {
      editorRootsSeen.add(group.dataset.noteRoot!);
      for (const actions of group.querySelectorAll<HTMLElement>(".note-editor .proposal-actions")) actions.remove();
      // 伏線の台帳は作者の作品のもの。編集部の作品では登録しない
      for (const button of group.querySelectorAll<HTMLElement>("[data-foreshadow], [data-keep-word]")) button.remove();
    }
    labelEditorAccepts();
  };
  /** いま1件の画面に出している行（描き直しても・矢印で送っても、位置でなくこの印で引く） */
  let shownNote: { path: string; key: string } | undefined;
  /** 1件の画面で決めた行と、それより前の行の印。一覧から消えたら次の1件を出す（`nextAfterDecision`） */
  let decided: { key: string; before: ReadonlySet<string> } | undefined;
  const noteDecision = () => {
    const keys = (shownGroups.find((item) => item.path === shownNote?.path)?.rows ?? []).map(noteKey);
    if (shownNote) decided = { key: shownNote.key, before: new Set(keys.slice(0, Math.max(0, keys.indexOf(shownNote.key)))) };
  };
  let focusSeq = 0;
  /** 本文を読んでいて、これから出す行。描き直しは、出ている行よりこちらを出す（決めてすぐ別の行を押したとき、押したほうを消さない） */
  let opening: { path: string; key: string; advanced: boolean } | undefined;
  /** iPad の横では一覧が左に残るので、出している行に印を付ける */
  const markShown = () => {
    for (const on of slot?.querySelectorAll(".note-row.on") ?? []) on.classList.remove("on");
    if (!shownNote || !host.querySelector(".note-focus")) return;
    const index = shownGroups.find((item) => item.path === shownNote?.path)?.rows.findIndex((row) => noteKey(row) === shownNote?.key) ?? -1;
    const group = [...(slot?.querySelectorAll<HTMLElement>("[data-note-path]") ?? [])].find((el) => el.dataset.notePath === shownNote?.path);
    if (index >= 0) group?.querySelectorAll(".note-row")[index]?.classList.add("on");
  };
  const closeNote = () => {
    focusSeq++;
    opening = undefined;
    shownNote = undefined;
    host.querySelector(".note-focus")?.remove();
    markShown();
  };
  /**
   * 1件を出す（電話と iPad の縦は全画面、iPad の横は一覧の右。`noteTab.ts` の `renderNoteFocus`）。本文は毎回読み直す。
   * `advanced` は、前の1件を決めて自動で移ってきたとき：同じ所にボタンが並ぶので、2度押しで次の1件まで決めないように少しのあいだ押せなくする
   */
  const openNote = async (path: string, key: string, advanced = false) => {
    const seq = ++focusSeq;
    const shown = shownGroups.find((item) => item.path === path);
    const index = shown?.rows.findIndex((row) => noteKey(row) === key) ?? -1;
    const row = shown?.rows[index];
    if (!shown || !row) return closeNote();
    opening = { path, key, advanced };
    try {
      // 編集者の提案は、［採る］と同じメモの印で行を決めて光らせる
      const [content, markers] = await Promise.all([
        readTextFile(store, shown.path),
        row.kind === "editor" ? acceptMarkersFor(store, shown.root, row.proposal) : ("unreadable" as const),
      ]);
      if (seq !== focusSeq || !host.isConnected) return;
      host.querySelector(".note-focus")?.remove();
      host.insertAdjacentHTML("beforeend", renderNoteFocus(shown, content.text.replace(/\r\n?/g, "\n"), row, markers, { index, total: shown.rows.length }));
    } catch {
      if (seq === focusSeq) opening = undefined;
      return toast("本文を読み込めませんでした");
    }
    opening = undefined;
    const panel = host.querySelector<HTMLElement>(".note-focus")!;
    if (shown.editorWork) {
      for (const actions of panel.querySelectorAll<HTMLElement>(".note-editor .proposal-actions")) actions.remove();
      for (const button of panel.querySelectorAll<HTMLElement>("[data-accept]")) button.textContent = "提案に追加";
      for (const button of panel.querySelectorAll<HTMLElement>("[data-foreshadow], [data-keep-word], [data-memo-done]")) button.remove();
    }
    if (advanced) {
      const buttons = [...panel.querySelectorAll<HTMLButtonElement>(".note-focus-item button")];
      for (const button of buttons) button.disabled = true;
      setTimeout(() => {
        for (const button of buttons) button.disabled = false;
      }, NEXT_NOTE_GUARD_MS);
    }
    // 本文の欄の中だけを送る（scrollIntoView は、iPad の横で一覧ごとページを動かす）
    const text = panel.querySelector<HTMLElement>(".note-focus-text")!;
    const line = panel.querySelector<HTMLElement>("#noteFocusCurrent");
    if (line) text.scrollTop += line.getBoundingClientRect().top + line.offsetHeight / 2 - text.getBoundingClientRect().top - text.clientHeight / 2;
    shownNote = { path, key };
    markShown();
  };
  void paint();
  const repaint = (list: TypoProposal[]) => {
    writeProposals(globalThis.localStorage, list);
    void paint();
  };
  let busy = false;
  // ［AI で見る］の窓：AI が使えなければ灰色にし、押すと訳を出す（2026-11-30 作者の答え。`aiReach.ts`）
  let blocks = new Map<AiAction, AiBlock>();
  const markChecks = () => {
    for (const button of host.querySelectorAll<HTMLElement>("[data-check]")) markAiOff(button, blocks.has(button.dataset.check as CheckKind));
  };
  void aiBlocksNow([...CHECK_KINDS]).then((found) => {
    blocks = found;
    markChecks();
  });
  host.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    // 頭の［AI で見る］［作品を見る］：下から窓を出す。背景か［閉じる］で閉じる
    const entry = target.closest<HTMLElement>("[data-note-entry]")?.dataset.noteEntry;
    const last = entry ? lastEpisodeInWorks() : undefined;
    if (last) {
      host.querySelector(".note-sheet")?.remove();
      host.insertAdjacentHTML("beforeend", renderEntrySheet(entry === "work" ? "work" : "episode", last));
      markChecks();
      return;
    }
    if (target.classList.contains("note-sheet") || target.closest('.note-sheet [data-answer="no"]')) return void host.querySelector(".note-sheet")?.remove();
    const check = target.closest<HTMLElement>("[data-check]");
    if (check) {
      const kind = check.dataset.check as CheckKind;
      const go = () => {
        location.hash = checkHash(kind, check.dataset.checkRoot!, check.dataset.checkPath!);
      };
      // 灰色なら、その場でもう一度確かめ、使えればそのまま始める
      if (blocks.has(kind)) return void pressAiOff(kind, async () => (await aiBlocksNow([kind])).get(kind), go);
      return go();
    }
    // 見るだけなので、編集部の作品でも開ける
    const foreshadows = target.closest<HTMLElement>("[data-foreshadows-root]")?.dataset.foreshadowsRoot;
    if (foreshadows) return void (location.hash = foreshadowsHash(foreshadows));
    const keepWords = target.closest<HTMLElement>("[data-keep-words-root]")?.dataset.keepWordsRoot;
    if (keepWords) return void (location.hash = keepWordsHash(keepWords));
    // 位置関係の照合：AI を使わず、何も書かない。その場で照らして、指摘を一覧に並べる（編集部の作品でも使える）
    const locations = target.closest<HTMLButtonElement>("[data-locations-root]");
    if (locations) {
      const root = locations.dataset.locationsRoot!;
      locations.disabled = true;
      void (async () => {
        const check = await checkLocations(store, root, await undecidedConflictPaths(store, root));
        if (!host.isConnected) return;
        host.querySelector(".note-sheet")?.remove();
        writeProposals(
          globalThis.localStorage,
          replaceLocationProposals(readProposals(globalThis.localStorage), root, check.findings.map((finding) => ({ ...finding, byLocation: true as const })))
        );
        await paint();
        if (!host.isConnected) return;
        if (check.records.length === 0) return toast(locationCheckText(check));
        // 本文に根拠の無い食い違い（作者が書いた関係どうし）は、飛ぶ先の行が無いので、その場所の資料を開く
        const picked = await chooseFrom(
          check.records.map((record, index) => ({ id: String(index), label: record.summary })),
          "閉じる",
          `${locationCheckText(check)}\n本文に根拠の無いもの ${check.records.length}件`
        );
        if (picked !== undefined && host.isConnected) location.hash = materialsHash(root, "location", check.records[Number(picked)]!.locationId);
      })().catch((error: unknown) => {
        locations.disabled = false;
        noteFailure("位置関係の照合", error, { 作品: root });
        toast(`照合できませんでした（${error instanceof Error ? error.message : String(error)}）`);
      });
      return;
    }
    const notation = target.closest<HTMLElement>("[data-notation-root]")?.dataset.notationRoot;
    if (notation) {
      void isEditorWork(store, notation).then((kind) => {
        if (kind !== false) return toast(EDITOR_BLOCKED_TEXT);
        location.hash = notationHash(notation);
      });
      return;
    }
    // 組ごとにまとめて採る・元に戻す（`bulkAccept.ts`）
    const bulk = target.closest<HTMLElement>("[data-bulk-accept], [data-bulk-undo]");
    if (bulk) {
      const group = bulk.dataset.bulkAccept === undefined ? undefined : shownBulk[Number(bulk.dataset.bulkAccept)];
      const record = readBulkRecords(globalThis.localStorage).find((item) => item.id === bulk.dataset.bulkUndo);
      const workRoot = group?.root ?? record?.root;
      if (!workRoot || busy) return;
      if (busyRepos().includes(workRoot.split("/")[0]!)) return toast("この作品は同期中です。完了後に、もう一度お試しください");
      busy = true;
      bulkRunning = true;
      const beforeWrite = touchedRecorder(store);
      const deps = { store, storage: globalThis.localStorage, ...(beforeWrite ? { beforeWrite } : {}), undecidedConflicts: (work: string) => undecidedConflictPaths(store, work), toast };
      void isEditorWork(store, workRoot)
        .then(async (kind) => {
          if (kind !== false) return toast(EDITOR_BLOCKED_TEXT);
          if (group) await acceptBulk(deps, group);
          else if (record) await undoBulk(deps, record.id);
        })
        .catch((error: unknown) => {
          noteFailure("まとめて採る・元に戻す", error);
          toast("途中で止まりました。一覧を見直してください");
        })
        .finally(() => {
          busy = false;
          bulkRunning = false;
          void paint();
        });
      return;
    }
    // 1件の画面（`noteTab.ts` の `renderNoteFocus`）：［‹ 一覧］で閉じる。中のボタンで決めたら、一覧を描き直したあとで次の1件へ
    const focus = target.closest<HTMLElement>(".note-focus");
    if (target.closest("[data-note-focus-close]")) return closeNote();
    const step = target.closest<HTMLElement>("[data-note-step]")?.dataset.noteStep;
    if (step) {
      const rows = shownGroups.find((item) => item.path === shownNote?.path)?.rows ?? [];
      const next = rows[rows.findIndex((row) => noteKey(row) === shownNote?.key) + Number(step)];
      if (shownNote && next) void openNote(shownNote.path, noteKey(next));
      return;
    }
    // 付箋の［済み］：確かめてから、その行を本文から消す。照らすのは、いま画面に出している付箋の文（押したあとで読み直さない）
    if (focus && target.closest("[data-memo-done]")) {
      const shown = shownGroups.find((item) => item.path === shownNote?.path);
      const row = shown?.rows.find((item) => noteKey(item) === shownNote?.key);
      if (!shown || row?.kind !== "memo" || shown.editorWork || busy) return;
      busy = true;
      noteDecision();
      const beforeWrite = touchedRecorder(store);
      const deps = { store, storage: globalThis.localStorage, toast, busyRepos, undecidedConflicts: (work: string) => undecidedConflictPaths(store, work), ...(beforeWrite ? { beforeWrite } : {}) };
      void finishMemo(deps, shown.root, shown.path, row.memo)
        .then((removed) => {
          // ［やめる］などで消していなければ、描き直しを待たずにまた押せるようにする（待つあいだの［済み］が黙って無視された。
          // 2026-12-24 CI で1件）
          if (!removed) busy = false;
          return paint();
        })
        .finally(() => {
          busy = false;
        });
      return;
    }
    if (focus && target.closest("button[data-accept], button[data-dismiss], button[data-keep-word], button[data-foreshadow], button[data-editor-decide]")) noteDecision();
    const group = target.closest<HTMLElement>("[data-note-path]");
    /*
      行を押すと、その1件と本文を上下に並べる：電話と iPad の縦は全画面、iPad の横は一覧の右（2026-12-12 作者が選んだ絵・
      iPad の縦は 2026-12-23 の答え「電話と同じ形」）
    */
    const rowEl = target.closest<HTMLElement>(".note-row");
    if (!focus && group && rowEl && !target.closest("button")) {
      const row = shownGroups.find((item) => item.path === group.dataset.notePath)?.rows[[...group.querySelectorAll(".note-row")].indexOf(rowEl)];
      if (row) void openNote(group.dataset.notePath!, noteKey(row));
      return;
    }
    // 編集者の提案の採否（作者の作品だけ。設計書 13.5）：決定の行を足す。［採る］は原稿のファイルのその所を替えてから
    const decide = target.closest<HTMLElement>("[data-editor-decide]");
    if (decide && group && !group.dataset.editorWork) {
      if (busy) return;
      busy = true;
      const root = group.dataset.noteRoot!;
      const path = group.dataset.notePath!;
      const status = decide.dataset.editorDecide as "accepted" | "rejected" | "read";
      void (async () => {
        const proposal = (await readEditorProposals(store, root)).find((view) => view.id === decide.dataset.editorProposal);
        // 描き直す前の一覧で、もう決めた提案をもう一度押したときは何もしない（2度当てない）
        if (!proposal || proposal.status !== "pending") return;
        if (status === "accepted") {
          const applied = await acceptEditorProposalInFile(store, path, proposal, root);
          if (applied === "stale") return void tell("本文が変わっていて、提案の箇所が見つかりません。［見送る］か、本文を直してから決めてください");
          // 同じ行の別の直しと重なる：当てずに残す（決定の行も足さない）
          if (applied === "overlap") return void tell(SAME_LINE_OVERLAP_REASON);
          // 作品の設定が壊れていて、提案の行を確かめられない（本文が変わったとは言わない）
          if (applied === "config") return void tell(CONFIG_UNREADABLE_REASON);
          // どの語への提案か決められない（最初に出る同じ語を替えない）
          if (applied === "unsure") return void tell(UNSURE_TARGET_REASON);
          // 編集者が校閲中の話：書かず、決定の行も足さない（台帳に「採った」を残して編集部へ返さない）
          if (typeof applied === "object") return void tell(applied.locked);
          if (applied === "failed") return toast("本文を保存できませんでした");
        }
        await decideEditorProposal(store, root, proposal.id, status, readGithubUser(globalThis.localStorage)?.login);
        toast(status === "accepted" ? "採りました" : status === "rejected" ? "見送りました" : "読んだ印を付けました");
        // 描き直しは待たない。待つと、そのあいだに押した次の［採る］が黙って捨てられる（2026-12-11 の CI で1件。引継ぎ書 307章）
        void paint();
      })()
        .catch((error: unknown) => {
          noteFailure("編集者の提案の採否", error);
          void tell(decisionFailedText(root, decide.dataset.editorProposal!));
        })
        .finally(() => {
          busy = false;
        });
      return;
    }
    // 話の名前か、1件の画面の［開く］を押すと、その話を開く
    if (group && target.closest("[data-note-open]")) {
      location.hash = episodeHash(group.dataset.noteRoot!, group.dataset.notePath!);
      return;
    }
    const dismiss = target.closest<HTMLElement>("[data-dismiss]")?.dataset.dismiss;
    if (dismiss) {
      void dismissProposal({ store, storage: globalThis.localStorage, toast, busyRepos }, dismiss);
      return void paint();
    }
    // 直す字を指摘対象外に足す（本文は替えない）
    const keep = target.closest<HTMLButtonElement>("[data-keep-word]");
    if (keep) {
      keep.disabled = true;
      void keepProposalWord({ ...keepWordDeps(store, toast, busyRepos ?? (() => [])), storage: globalThis.localStorage }, keep.dataset.keepWord!).then(() => void paint());
      return;
    }
    // 伏線の候補：台帳へ1件書く（本文は替えない）。続けて押した分は、書く側で1件ずつ並ぶ
    const foreshadow = target.closest<HTMLButtonElement>("[data-foreshadow]");
    if (foreshadow) {
      foreshadow.disabled = true;
      void registerForeshadow(keepWordDeps(store, toast, busyRepos ?? (() => [])), foreshadow.dataset.foreshadow!).then(() => void paint());
      return;
    }
    const accept = target.closest<HTMLElement>("[data-accept]")?.dataset.accept;
    if (!accept || busy) return;
    const proposal = readProposals(globalThis.localStorage).find((item) => item.id === accept);
    // 修正案の無い指摘（推敲の語尾単調など）は当てない（当てると原文が消える）
    if (!proposal || !proposal.suggestion) return;
    busy = true;
    // 押したときに、その作品が編集部の作品かを見分ける（読み終える前に押されても、編集部の本文に当てない）
    void isEditorWork(store, proposal.root)
      .then(async (kind) => {
        if (kind !== false) {
          editorRootsSeen.add(proposal.root);
          if (kind === "unknown") return toast(EDITOR_BLOCKED_TEXT);
          const editor = readGithubUser(globalThis.localStorage)?.login;
          if (!editor) return toast("先に GitHub にサインインしてください（提案に付ける名前）");
          await placeDetectedProposal({ store, workRoot: proposal.root, path: proposal.path, finding: proposal, kind: proposal.kind ?? "typo", editor });
          toast("提案を追加しました。「6. 校閲終了・作者へ返却」で作者へ届きます");
          return repaint(withoutProposal(readProposals(globalThis.localStorage), accept));
        }
        const outcome = await applyProposal(store, proposal, touchedRecorder(store));
        // 同じ行の別の直しと重なるときの理由は長いので、窓で出す（指摘は残す）
        if (outcome.kind === "overlap" || outcome.kind === "unsureTarget" || (outcome.kind === "failed" && outcome.reason === "review_locked")) void tell(applyOutcomeText(outcome));
        else toast(applyOutcomeText(outcome));
        // 当てた・当てられなくなった指摘は外す。書けなかった（外で変わった など）・重なったときは残す
        if (outcome.kind === "applied" || outcome.kind === "stale") repaint(withoutProposal(readProposals(globalThis.localStorage), accept));
      })
      .catch((error: unknown) => {
        noteFailure("提案の［採る］", error);
        toast("保存できませんでした。もう一度お試しください");
      })
      .finally(() => {
        busy = false;
      });
  });
}

/* ---------- すべての機能 ---------- */

function mountAllActions(screen: HTMLElement): void {
  // ユーザー辞書は、アプリのキーボードを使う設定の端末だけ（端末のキーボードで打つ人が登録しても、候補に出ない）
  const list = allActions({ ownKeyboard: usesOwnKeyboard(globalThis.localStorage), editorMode: readEditorMode(globalThis.localStorage) });
  const hidden = hiddenActions();
  screen.innerHTML = `
    ${renderAppBar("すべての機能", { back: true })}
    <input class="menu-search" id="actionSearch" type="search" placeholder="探す" aria-label="機能を探す" />
    <p class="menu-how" id="actionCount"></p>
    <div id="actionRows"></div>
    <section class="menu-section trial-items"><h2>試し</h2><div class="menu-items">${TRIAL_ITEMS.map(itemButton).join("")}</div></section>
    <details class="menu-hidden">
      <summary>モバイル版では出さない機能（${hidden.length}件）</summary>
      <ul>${hidden.map((h) => `<li>${escapeHtml(h.label)}：${escapeHtml(h.reason)}</li>`).join("")}</ul>
    </details>`;
  const search = screen.querySelector<HTMLInputElement>("#actionSearch")!;
  const rows = screen.querySelector<HTMLElement>("#actionRows")!;
  const countEl = screen.querySelector<HTMLElement>("#actionCount")!;
  const update = () => {
    const found = searchActions(list, search.value);
    rows.innerHTML = renderActionRows(found);
    countEl.textContent = `${found.length}件`;
  };
  search.addEventListener("input", update);
  update();
}

/* ---------- 縦書き・横書きの試し（A：いまの形・B：右傍線・C：組んで書く） ---------- */

/** 形ごとの1行（2026-11-14 作者の答え「試しの画面の説明も縮める」。設計書 4.6） */
const MODE_NOTES = {
  A: "A：ブラウザの入力欄。変換中の線は左",
  B: "B：字と変換中の線をこの画面が描く（EditContext）。線は右",
  C: "C：ルビ・傍点を見たままで打つ。ルビ・傍点の付いた語はひとまとまり",
  composeFailed: "C：見たままで表示できなかったため、記法のまま出しています",
  sink: "B：見えない受け口で受け、字と線をこの画面が描く。線は右",
} as const;

/** 画面を離れる前に確かめること */
interface LeaveGuard {
  /** 保存していない書き換えがあるか */
  isDirty(): boolean;
  /** 離れる前に済ませること（原稿エディターの保存）。在れば isDirty の代わりにこちらで決める */
  beforeLeave?(): Promise<boolean>;
  /** 離れるときの後片付け */
  destroy(): void;
}

/** 選び方を端末の中から読む・書く（読めなくても書けなくても、試しは動く） */
function readTrialPrefs(editContextOk: boolean): TrialPrefs {
  try {
    return parseTrialPrefs(window.localStorage.getItem(TRIAL_PREFS_KEY), editContextOk);
  } catch {
    return parseTrialPrefs(null, editContextOk);
  }
}
function writeTrialPrefs(prefs: TrialPrefs): void {
  try {
    window.localStorage.setItem(TRIAL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* 覚えられなくても、試しは動く */
  }
}

/** 描いて、離れる前に確かめることを返す */
function mountTategaki(screen: HTMLElement, store: FileStore): LeaveGuard {
  const support = editContextSupport(window, Capacitor.getPlatform());
  screen.innerHTML = `
    ${renderAppBar("縦書き・横書きの試し", { back: true, subId: "draftCount" })}
    <div class="seg" role="group" aria-label="向き">
      <button data-orient="vertical" aria-pressed="true">縦書き</button>
      <button data-orient="horizontal" aria-pressed="false">横書き</button>
    </div>
    <div class="seg" role="group" aria-label="入力の形">
      <button data-mode="A" aria-pressed="true">A いまの形</button>
      <button data-mode="B" aria-pressed="false">B 右傍線</button>
      <button data-mode="C" aria-pressed="false">C 見たまま</button>
    </div>
    <div class="seg" role="group" aria-label="B の受け口" id="sinkSeg" hidden>
      <button data-sink="ec" aria-pressed="true"${support.ok ? "" : " disabled"}>EditContext</button>
      <button data-sink="sink" aria-pressed="false">見えない受け口</button>
    </div>
    <div class="seg" role="group" aria-label="受け口の試し" id="sinkTrialSeg" hidden>
      <button data-sink-trial="maptouch" aria-pressed="true">既定</button>
      <button data-sink-trial="hold" aria-pressed="false">元へ戻す形</button>
      <button data-sink-trial="map" aria-pressed="false">押しを素通しにする形</button>
      <button data-sink-trial="linesmap" aria-pressed="false">3行で写す形</button>
      <button data-sink-trial="lines" aria-pressed="false">3行の受け口</button>
      <button data-sink-trial="pad" aria-pressed="false">幅のある字</button>
      <button data-sink-trial="padbox" aria-pressed="false">幅のある字と広い箱</button>
    </div>
    ${support.ok ? "" : `<p class="menu-how" id="sinkWhy" hidden>${escapeHtml(support.reason)}</p>`}
    <p class="menu-lead" id="modeNote"></p>
    <div class="seg" role="group" aria-label="編集の操作" id="composedTools" hidden>
      <button id="composedUndo" disabled>取り消し</button>
      <button id="composedRedo" disabled>やり直し</button>
      <button id="composedRuby">ルビ</button>
      <button id="composedEm">傍点</button>
    </div>
    <p class="draft-result" id="composedNote" role="status" hidden></p>
    <div class="draft-input vertical" id="draftInput" lang="ja" aria-label="原稿"></div>
    <div class="draft-input vertical" id="draftPane" lang="ja" aria-label="原稿（右傍線の形）" hidden></div>
    <div class="draft-input composed vertical" id="draftComposed" lang="ja" aria-label="原稿（見たまま）" hidden></div>
    <div class="draft-actions">
      <button class="primary" id="draftSave">保存して読み戻す</button>
      <button id="draftReload">読み直す</button>
    </div>
    <p class="draft-result" id="draftResult" role="status"></p>
    <details class="menu-hidden term-box" open><summary>色を付ける語（人物・場所・能力・組織）</summary>
      ${TERM_KINDS.map((k) => `<label class="term-row"><span class="term-${k}">${TERM_KIND_LABELS[k]}</span><input class="term-input" data-term="${k}" type="text" lang="ja" autocomplete="off" placeholder="読点で区切る" /></label>`).join("")}
    </details>
    <h2 class="draft-h">ルビと傍点の表示</h2>
    <div class="tategaki-view draft-preview vertical" id="draftPreview"></div>
    <details class="menu-hidden"><summary>変換の知らせの記録</summary>
      <label class="sink-show"><input type="checkbox" id="showSink" /> 見えない受け口を薄い赤で見せる（位置が合っているかを見る）</label>
      <label class="sink-show"><input type="checkbox" id="nativeEnter" /> A の Enter をブラウザに任せる（iPhone でカーソルの印が出るかを比べる）</label>
      <p class="menu-how" id="imeLogFile"></p>
      <pre class="ime-log" id="imeLog"></pre></details>`;
  const input = screen.querySelector<HTMLElement>("#draftInput")!;
  const paneEl = screen.querySelector<HTMLElement>("#draftPane")!;
  const composedEl = screen.querySelector<HTMLElement>("#draftComposed")!;
  let composedPane: ComposedPane | undefined;
  const composedTools = screen.querySelector<HTMLElement>("#composedTools")!;
  const composedNote = screen.querySelector<HTMLElement>("#composedNote")!;
  const tellComposed = (message: string) => {
    composedNote.textContent = message;
  };
  // 押しても欄の焦点と選択を外さない（選んだ字に振るため）
  composedTools.querySelectorAll("button").forEach((b) => b.addEventListener("pointerdown", (e) => e.preventDefault()));
  screen.querySelector<HTMLButtonElement>("#composedRuby")!.addEventListener("click", () => {
    tellComposed("");
    void composedPane?.addRuby(tellComposed);
  });
  screen.querySelector<HTMLButtonElement>("#composedEm")!.addEventListener("click", () => {
    tellComposed("");
    composedPane?.toggleEmphasis(tellComposed);
  });
  const undoButton = screen.querySelector<HTMLButtonElement>("#composedUndo")!;
  const redoButton = screen.querySelector<HTMLButtonElement>("#composedRedo")!;
  undoButton.addEventListener("click", () => {
    tellComposed("");
    composedPane?.undo();
  });
  redoButton.addEventListener("click", () => {
    tellComposed("");
    composedPane?.redo();
  });
  const countEl = screen.querySelector<HTMLElement>("#draftCount")!;
  const preview = screen.querySelector<HTMLElement>("#draftPreview")!;
  const result = screen.querySelector<HTMLElement>("#draftResult")!;
  const noteEl = screen.querySelector<HTMLElement>("#modeNote")!;
  const logEl = screen.querySelector<HTMLElement>("#imeLog")!;
  let loaded: TextFileContent | undefined;
  let savedText: string | undefined;
  let text = "";
  // 前に選んでいた形で開く（2026-11-07 Mac：入り直すと A に戻っていた）
  const prefs = readTrialPrefs(support.ok);
  let orientation: Orientation = prefs.orientation;
  let mode: "A" | "B" | "C" = prefs.mode;
  let pane: (EditContextPane & { setShowSink?(show: boolean): void }) | undefined;
  /** B の受け口。EditContext が無ければ（iOS など）見えない受け口だけ */
  let sinkKind: "ec" | "sink" = prefs.sinkKind;
  const sinkSeg = screen.querySelector<HTMLElement>("#sinkSeg")!;
  /**
   * 受け口の形（右傍線の空白キーの長押しの作り直し。2026-12-01 作者の答え「作り直す」。引継ぎ書 238・239章）。
   * 試しの画面で切り替え、端末に覚える。原稿の画面も同じ鍵を読む（比べるため。既定は「動きを写す・押しは受け口」。引継ぎ書 242章）
   */
  const sinkTrialSeg = screen.querySelector<HTMLElement>("#sinkTrialSeg")!;
  let sinkTrial: SinkTrial = readSinkTrial();
  const sinkWhy = screen.querySelector<HTMLElement>("#sinkWhy");
  const showSink = screen.querySelector<HTMLInputElement>("#showSink")!;

  // 記録はファイルにも書く（iOS は Documents。Mac のセッションが devicectl で取り出す。trialLogFile.ts）
  const logDirectory = Capacitor.getPlatform() === "ios" ? Directory.Documents : Directory.Data;
  const logFile = createTrialLog(new Date(), {
    write: async (path, data) => {
      await Filesystem.writeFile({ path, data, directory: logDirectory, encoding: Encoding.UTF8, recursive: true });
    },
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
  });
  screen.querySelector<HTMLElement>("#imeLogFile")!.textContent =
    `記録はファイルにも書いています：${logDirectory === Directory.Documents ? "Documents" : "アプリの領域"}/${logFile.path}`;
  const log = (line: string) => {
    const time = new Date().toLocaleTimeString("ja-JP", { hour12: false });
    logFile.add(`${time} ${line}`);
    logEl.textContent = `${time} ${line}\n${logEl.textContent ?? ""}`.slice(0, 12000);
  };
  /** 書きかけの控え（設計書 5.3 の4。止められても次に開いたとき戻す） */
  const journal = createDraftJournal(store, DRAFT_PATH, { onError: (error) => log(`控えを書けなかった：${error instanceof Error ? error.message : String(error)}`) });
  /** 読み終わるまでは控えに触らない（読む前の空の本文で控えを消さない） */
  let journalReady = false;
  const onHidden = () => {
    if (document.visibilityState === "hidden") void journal.flush();
  };
  document.addEventListener("visibilitychange", onHidden);
  const update = () => {
    countEl.textContent = countLabel(text);
    preview.innerHTML = previewHtml(text);
    if (!journalReady) return;
    if (text !== (savedText ?? SAMPLE_TEXT)) journal.note(text);
    else void journal.clear();
  };
  const showText = () => {
    if (mode === "A") editable.setText(text);
    else if (mode === "B") pane?.setText(text);
    else composedPane?.setText(text);
    update();
    noteEl.textContent = modeNote();
  };
  const modeNote = () =>
    mode === "A" ? MODE_NOTES.A : mode === "C" ? (composedPane?.isComposed() === false ? MODE_NOTES.composeFailed : MODE_NOTES.C) : sinkKind === "ec" ? MODE_NOTES.B : MODE_NOTES.sink;
  const applyLayout = () => {
    writeTrialPrefs({ orientation, mode, sinkKind });
    for (const el of [input, paneEl, composedEl, preview]) {
      el.classList.toggle("vertical", orientation === "vertical");
      el.classList.toggle("horizontal", orientation === "horizontal");
    }
    pane?.setOrientation(orientation);
    input.hidden = mode !== "A";
    paneEl.hidden = mode !== "B";
    composedEl.hidden = mode !== "C";
    composedTools.hidden = mode !== "C";
    composedNote.hidden = mode !== "C";
    noteEl.textContent = modeNote();
    sinkSeg.hidden = mode !== "B";
    sinkTrialSeg.hidden = mode !== "B" || sinkKind !== "sink";
    screen
      .querySelectorAll<HTMLButtonElement>("[data-sink-trial]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sinkTrial === sinkTrial)));
    if (sinkWhy) sinkWhy.hidden = mode !== "B";
    screen
      .querySelectorAll<HTMLButtonElement>("[data-sink]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sink === sinkKind)));
    screen
      .querySelectorAll<HTMLButtonElement>("[data-orient]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.orient === orientation)));
    screen
      .querySelectorAll<HTMLButtonElement>("[data-mode]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  };

  const editable = mountEditablePane(
    input,
    text,
    (changed) => {
      text = changed;
      update();
    },
    log,
    // iOS の縦書きは、カーソルの印をいつもこちらで描く（2026-11-08 iPad mini：iOS の印が大きくずれた）
    { ownCaretWhenVertical: Capacitor.getPlatform() === "ios" }
  );

  /* 用語の色付け（作者の答え 2026-11-07「両方」）。語を打ち直したら、A・B の両方の探し方を替える */
  ensureTermColorStyle();
  const termInput: TermInput = { ...SAMPLE_TERM_INPUT };
  let findTerms = (_: string) => [] as ReturnType<typeof findTermSpans>;
  const applyTerms = () => {
    const index = buildTermIndex(termInput);
    findTerms = (body: string) => findTermSpans(index, body);
    editable.setTerms(findTerms);
    pane?.setTerms(findTerms);
  };
  screen.querySelectorAll<HTMLInputElement>("[data-term]").forEach((field) => {
    const kind = field.dataset.term as keyof TermInput;
    field.value = termInput[kind];
    field.addEventListener("input", () => {
      termInput[kind] = field.value;
      applyTerms();
    });
  });
  applyTerms();

  screen.querySelectorAll<HTMLButtonElement>("[data-orient]").forEach((button) =>
    button.addEventListener("click", () => {
      orientation = button.dataset.orient as Orientation;
      applyLayout();
    })
  );
  screen.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((button) =>
    button.addEventListener("click", () => {
      const next = button.dataset.mode as "A" | "B" | "C";
      if (next === mode) return;
      mode = next;
      if (mode === "B" && !pane) mountPane();
      if (mode === "C" && !composedPane) mountComposed();
      applyLayout();
      showText();
    })
  );
  screen.querySelectorAll<HTMLButtonElement>("[data-sink]").forEach((button) =>
    button.addEventListener("click", () => {
      const next = button.dataset.sink as "ec" | "sink";
      if (next === sinkKind || (next === "ec" && !support.ok)) return;
      sinkKind = next;
      pane?.destroy();
      pane = undefined;
      mountPane();
      applyLayout();
      showText();
    })
  );
  screen.querySelectorAll<HTMLButtonElement>("[data-sink-trial]").forEach((button) =>
    button.addEventListener("click", () => {
      const next = button.dataset.sinkTrial as SinkTrial;
      if (next === sinkTrial) return;
      sinkTrial = next;
      writeSinkTrial(next);
      pane?.destroy();
      pane = undefined;
      mountPane();
      applyLayout();
      showText();
    })
  );
  showSink.addEventListener("change", () => pane?.setShowSink?.(showSink.checked));
  const nativeEnterBox = screen.querySelector<HTMLInputElement>("#nativeEnter")!;
  nativeEnterBox.addEventListener("change", () => editable.setNativeEnter(nativeEnterBox.checked));

  /** 試しで、iPad と同じく C のカーソルをこちらで描く印（e2e・エミュレーター用） */
  function readDebugOwnCaret(): boolean {
    try {
      return window.localStorage.getItem("novelai.debug.ownCaret") === "on";
    } catch {
      return false;
    }
  }
  /** C の入力欄（組んで書く） */
  function mountComposed(): void {
    composedPane = mountComposedPane(
      composedEl,
      text,
      (changed) => {
        text = changed;
        update();
      },
      log,
      (state) => {
        undoButton.disabled = !state.canUndo;
        redoButton.disabled = !state.canRedo;
      },
      // iOS は、カーソルをこちらで描く（縦書き・横書きとも。2026-11-17 作者の iPad の写真）。試しでは印を立てて同じ形にする
      { ownCaret: Capacitor.getPlatform() === "ios" || readDebugOwnCaret() }
    );
    undoButton.disabled = true;
    redoButton.disabled = true;
  }

  /** B の入力欄を、選んでいる受け口で作る */
  function mountPane(): void {
    paneEl.className = `draft-input ${orientation}`;
    paneEl.innerHTML = "";
    const onPaneChange = (changed: string) => {
      text = changed;
      update();
    };
    pane =
      sinkKind === "ec"
        ? mountEditContextPane(paneEl, text, orientation, onPaneChange, log)
        : mountImeSinkPane(paneEl, text, orientation, onPaneChange, log, sinkTrial);
    pane.setShowSink?.(showSink.checked);
    pane.setTerms(findTerms);
  }

  const load = async () => {
    try {
      loaded = await loadDraft(store);
      text = loaded ? loaded.text.replace(/\n$/, "") : SAMPLE_TEXT;
      savedText = loaded ? text : undefined;
      result.textContent = loaded
        ? `前に保存した原稿を読みました（${loaded.encoding}・${loaded.eol === "\r\n" ? "CRLF" : "LF"}）`
        : "まだ保存していません。見本の文が入っています。";
      // 止められる前の書きかけが控えにあれば戻す
      const kept = await journal.read();
      if (shouldRestore(kept, text)) {
        text = kept;
        result.textContent += "\n保存していない書きかけを戻しました";
        log(`控えから書きかけを戻した（${kept.length}字）`);
      }
    } catch (error) {
      result.textContent = `❌ 読み込めませんでした：${error instanceof Error ? error.message : String(error)}`;
    }
    journalReady = true;
    showText();
  };

  screen.querySelector<HTMLButtonElement>("#draftSave")!.addEventListener("click", async () => {
    result.textContent = "保存しています…";
    try {
      const saved = await saveDraft(store, text, loaded);
      if (!saved.ok) {
        result.textContent = `❌ ${saveFailureMessage(saved.reason)}`;
        return;
      }
      loaded = saved.readBack;
      savedText = text;
      // 保存が済んだので控えは要らない
      void journal.clear();
      result.textContent = [
        saved.same ? "✅ 保存して読み戻しました。書いた本文と読み戻した本文は同じです" : "❌ 読み戻した本文が、書いた本文と違います",
        `形：${saved.readBack.encoding}・${saved.readBack.eol === "\r\n" ? "CRLF" : "LF"}${saved.created ? "（はじめての保存なので新しく作りました）" : "（前と同じ形で書き戻しました）"}`,
        saved.recoveryPath ? "前の中身の写しを残しました（試し/.novelai-recovery/ の中。本体と同じ決まり）" : "",
      ]
        .filter(Boolean)
        .join("\n");
    } catch (error) {
      result.textContent = `❌ 保存できませんでした：${error instanceof Error ? error.message : String(error)}`;
    }
  });
  screen.querySelector<HTMLButtonElement>("#draftReload")!.addEventListener("click", () => {
    void (async () => {
      if (text !== (savedText ?? SAMPLE_TEXT) && !(await askChoice("保存していない書き換えを捨てて、読み直しますか？", "捨てて読み直す", "やめる"))) return;
      // 捨てると選んだので、控えも捨てる（読み直しで戻さない）
      await journal.clear();
      await load();
    })();
  });

  if (mode === "B") mountPane();
  if (mode === "C") mountComposed();
  applyLayout();
  void load();
  return {
    isDirty: () => text !== (savedText ?? SAMPLE_TEXT),
    destroy() {
      // 離れるのは、保存したか「保存しないで戻る」を選んだとき。どちらも控えは要らない
      // （止められたときは destroy が呼ばれないので、控えが残って次に開いたとき戻る）
      document.removeEventListener("visibilitychange", onHidden);
      void journal.clear();
      pane?.destroy();
      composedPane?.destroy();
      editable.destroy();
    },
  };
}

/** 用語の色（本体の TERM_COLORS から作る CSS）を1回だけ頁に入れる */
function ensureTermColorStyle(): void {
  if (document.getElementById("termColors")) return;
  const style = document.createElement("style");
  style.id = "termColors";
  style.textContent = termColorCss();
  document.head.appendChild(style);
}
