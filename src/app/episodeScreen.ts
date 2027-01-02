import { hasIncoming } from "../platform/syncConflict";
import { workRepo } from "../platform/workSync";
import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { GIT_WAIT_MS, findDraftBase, wasSavedBefore } from "../platform/draftBase";
import type { createGitFs } from "../platform/gitFs";
import { decodeBytes, type DictionaryEntry } from "../shared";
import { stillComposing, trackCommitting, waitCommitted, whenSettled } from "./compositionSettle";
import { PHONE_SHORT_SIDE, watchLandscapeKeyboard } from "./landscapeKeyboard";
import { materialsHash } from "./materialsScreen";
import { lockScrollChain } from "./scrollChainLock";
import { fitToVisible, revealInBox } from "./fitToVisible";
import { exportCopy, exportTargets } from "./exportCopy";
import { readWorkMemoMarkers } from "../platform/memoMarkers";
import { readKeptParens } from "../platform/keptParens";
import { readingSpansForEpisode } from "../platform/readingDictionary";
import { nameReadingSpansForWork } from "../platform/nameReadings";
import { markPosted, markRevised, readPostingMark, readRevisionNeeds, type RevisionNeedsRead } from "../platform/postingMark";
import { mountSeeingPane, wantsSeeingPane } from "./seeingPane";
import type { LearningFlow } from "./learningFlow";
import { readPostingPage, readPostingSites, revisionPageLabel, type RevisionPage } from "../platform/postingSites";
import { rememberLineChecked } from "../platform/postingLine";
import { readAloudPrefs } from "./aloudSettings";
import { aloudStartIndex, readingMemoEdit, readingPlanFor, resumeIndexAt, runAloud, type AloudPlan, type AloudRun } from "./readAloud";
import { deviceSpeaker } from "../platform/speech";
import { App } from "@capacitor/app";
import type { FileStore } from "../platform/fileStore";
import type { AutoSaveStatus } from "./autoSave";
import { failureMessage } from "./autoSave";
import { askChoice, askText, chooseFrom, tell, tellWithLink } from "./dialog";
import { openEpisode, openedFormat, rebaseDraft, takeOver, type BackgroundSource, type EpisodeSession, type OpenEpisodeOptions } from "./episodeSession";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { mountEpisodePlotStrip, renderEpisodePlotBody } from "./episodePlotStrip";
import { manuscriptEpisodePlotChapter, readEpisodePlotView, type EpisodePlotView } from "../platform/episodePlotView";
import type { EpisodeFile } from "../shared";
import { TOOL_STRIP, toolIcon, applyRuby, insertText, rubyPlan, toggleEmphasis, wrapBrackets, type TextEdit, type ToolId } from "./manuscriptTools";
import { UndoHistory, keepHistory, nextWord, takeHistory } from "./undoHistory";
import { Capacitor } from "@capacitor/core";
import { editContextSupport } from "./editContextModel";
import { mountEditContextPane } from "./editContextPane";
import { redactSinkLog } from "./sinkLogRedact";
import { mountImeSinkPane, readSinkTrial } from "./imeSinkPane";
import { finishMerge, mergeRestoredDraft, planExternalMerge, regionChoices, resolveExternal } from "./externalMerge";
import { noteFailure } from "../platform/failureLog";
import { isCutUtf8, readTextFile, writeTextFilePreservingFormat } from "../platform/textFile";
import { readWorkLayout, scanWorkFolder } from "../platform/workScan";
import { episodeNameOf, toStorePath } from "../platform/paths";
import { findTermOccurrences } from "./termOccurrences";
import { readWorkDictionary } from "../platform/workDictionary";
import { readSeriesTerms, readWorkTerms } from "../platform/workTerms";
import { termAtFrom, termFinderFrom, termOnCharFrom, termTagLabel } from "./termHighlight";
import { charFromPoint, readCharBoxes } from "./tapCaret";
import { readProposals, withoutProposal, writeProposals } from "./typoProposals";
import { withoutFixed } from "./fixedByHand";
import { mergeNoteRows, renderNoteBoard } from "./noteBoard";
import { AMBIGUOUS_AI_REASON, CONFIG_UNREADABLE_REASON, SAME_LINE_OVERLAP_REASON, UNSURE_TARGET_REASON, acceptProposalCarrying, applyFindingCarrying, lineNow, recordLineChange } from "../platform/sameLine";
import { reviewLockNoticeFor } from "../platform/reviewLockGate";
import { DEVICE_KEYBOARD_KEY, usesOwnKeyboard, wantsOwnKeyboard } from "./kanaKeys";
import { keyboardConversion, workUidOf } from "./keyboardConversion";
import { mountNotePane } from "./notePane";
import { addNoteTools, emptyPairAt, markNoteTools, noteFormatsAt, openHeadingMenu, type NoteToolId } from "./noteTools";
import { noteRules } from "./noteShape";
import { linkTarget, visibleSelection, wrapVisible } from "./noteWrap";
import { applyNoteFormat, memoLineMask, noteFormatRefusal, type NoteFormatRequest } from "../shared";
import { isNoteArticle } from "../platform/noteArticle";
import { mountOwnKeyboard, type UserDictionaryRow } from "./ownKeyboard";
import { mountOwnKeyboardPane } from "./ownKeyboardPane";
import { acceptMarkersFor, decideEditorProposal, decisionFailedText, handPlaceOf, isAppliedUnrecorded, placeDetectedProposal, placeHandProposal, readPendingEditorProposals } from "../platform/editorProposals";
import { isOpinionOnlyAnswer, quoteHandTarget, type HandProposalKind } from "../shared";
import { readGithubUser } from "./githubScreen";
import { DEFAULT_MEMO_MARKERS, mergeReadingSpans, notationModeFor, parseMemos, postingSiteInfo, type MemoMarkers, type PostingSiteId, type ProposalView } from "../shared";
import { watchPinchSize } from "./pinchSize";
import { mountRangeGestures } from "./rangeGestures";
import { dismissProposal } from "./dismissProposal";
import { createTrialLog } from "./trialLogFile";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { ReadingSentence, ReadingSpan, TermEntry } from "../shared";
import type { TermFinder } from "./editContextPane";
import { traceTouch, wantsIosTextareaFixes, watchTextareaLongPress } from "./textareaLongPress";
import { watchOwnCaret } from "./textareaCaret";
import { rememberedBroken, VERTICAL_INPUT_REMINDER, watchVerticalInput } from "./verticalInputCheck";
import { hasPaneMeasure, caretSide, holdView, keepMeasureOf, paneMeasure, readingMeasureOf, readReadingAnchor, showKeepAnchor, switchKeeping, textareaMeasure, type KeepAnchor } from "./orientKeep";
import { watchCaretTrace } from "./caretTrace";
import { createCaretFollow } from "./caretFollow";
import { createBackdropPainter } from "./leftTcy";
import { readEpisodeCaret, rememberEpisodeCaret, restoreOffset } from "./episodeCaret";
import { caretAcross } from "../platform/caretAcross";
import { markAiOff, pressAiOff, type AiAction, type AiBlock } from "./aiReach";
import { mountConsultPanel, type ConsultServices } from "./consultPanel";
import { openSuiteSheet, type SuiteCheckId } from "./proofreadSuite";

/** 「もう出していますか」と訊く訳（統合 1.37.3 と同じ文） */
const ASK_REASON = {
  unsure: "投稿の記録からは分かりませんでした",
  oldLine: "まとめて付けた「投稿済み」が正しいかを確認します",
  readerStats: "読者の反応の話数では、すでに公開されているようです",
} as const;

/**
 * **原稿エディター（C）の土台**：話の一覧から押した話を開いて書く画面（設計書 5.1〜5.4）。
 *
 * - 書く欄は、いまは「書く」面（`<textarea>`。記法をそのまま見せる。設計書 5.1）だけ。組んで書く面と
 *   縦書きの入力の形（A・B・C）は、作者の試し（縦書きの試し）の結果で決める。欄を替える所は {@link mountWritingPane} 1つ
 * - 上のバーの題の下に保存の状態（「保存済み」「保存待ち」「外で変わりました」。5.4）、右に［横で書く］［縦で書く］（5.3 の1）
 * - 保存できなかったとき・外で変わって保存を止めたときは、真ん中の窓で1回だけ知らせる（5.4）
 * - 離れる前に保存を済ませる。済まなければ訊く（書きかけは端末の控えに残っている）
 * - 欄の下（キーボードのすぐ上）に道具帯（設計書 5.6 の案の並び。`manuscriptTools.ts`）。取り消しはアプリが持つ（5.5。
 *   `undoHistory.ts`。ブラウザの取り消しは使わない）
 * - 止められる前の書きかけは、控えたあとで本文が変わっていたときだけ戻すかを訊く（{@link RESTORE_QUESTION}）。
 *   焦点・背景・端末の［戻る］キーは［書きかけを戻す］の側（字を失わない側）
 */

/** 控えたあとで本文がほかで変わっていて、合わせられないとき（2026-11-16 作者の答え「本文が変わったときだけ訊く」。合わせる道は {@link mergeRestoredDraft}） */
export const RESTORE_QUESTION =
  "書きかけを残したあとで、この話がほかのアプリや端末で変更されています。両方を合わせられないため、どちらかを選んでください。\n\n" +
  "［書きかけを戻す］：ほかで変更された内容は、この話から消えます\n［戻さない］：書きかけは消えます";

export type WritingOrientation = "vertical" | "horizontal";

/**
 * 端末のアプリの状態（Capacitor の `appStateChange`）。裏に回ったら知らせる。
 * 聞き手を付ける前に外されても、付いたあとで外す
 */
const appBackground: BackgroundSource = (onBackground) => {
  let detached = false;
  let handle: { remove(): Promise<void> } | undefined;
  App.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) onBackground();
  }).then(
    (h) => {
      if (detached) void h.remove();
      else handle = h;
    },
    () => undefined
  );
  return () => {
    detached = true;
    void handle?.remove();
  };
};

const ORIENTATION_KEY = "novelai.episodeOrientation";

/** 向きは端末ごとに覚える（既定は縦） */
export function parseOrientation(value: string | null): WritingOrientation {
  return value === "horizontal" ? "horizontal" : "vertical";
}
function readOrientation(): WritingOrientation {
  try {
    return parseOrientation(window.localStorage.getItem(ORIENTATION_KEY));
  } catch {
    return "vertical";
  }
}
function writeOrientation(value: WritingOrientation): void {
  try {
    window.localStorage.setItem(ORIENTATION_KEY, value);
  } catch {
    /* 覚えられなくても書ける */
  }
}

/** 上のバーの向きの押し口の字（押すと移る先） */
/** iOS の切り替えの枝（e2e からは隠しの仕切りで入る。会員に見える設定は置かない） */
const IOS_ORIENT_SWITCH_KEY = "novelai.debug.iosOrientSwitch";
function iosOrientSwitch(): boolean {
  if (Capacitor.getPlatform() === "ios") return true;
  try {
    return window.localStorage.getItem(IOS_ORIENT_SWITCH_KEY) === "1";
  } catch {
    return false;
  }
}

/** 縦書きの描き直し（隠しの仕切り。会員に見える設定は置かない。引継ぎ書 233・234章） */
const VERTICAL_REPAINT_KEY = "novelai.debug.verticalRepaint";
function readVerticalRepaint(ios: boolean): "value" | "style" | undefined {
  let value: string | null = null;
  try {
    value = window.localStorage.getItem(VERTICAL_REPAINT_KEY);
  } catch {
    /* 読めなければ既定 */
  }
  if (value === "value" || value === "style") return value;
  if (value === "off") return undefined;
  return ios ? "style" : undefined;
}

export function orientationButtonLabel(current: WritingOrientation): string {
  return current === "vertical" ? "横書き" : "縦書き";
}

/** 話のファイルの名前から題（`.txt`・`.md` を除く） */
/** 空いた所の押しとみなす、押してから離すまでに動いてよい幅（これより動いたら一覧を送っている） */
const BLANK_TAP_MOVE_PX = 10;
/** 押しても欄の焦点を外さない所（ボタン・入力の欄・引き出し） */
const KEEPS_EDITOR_FOCUS =
  "button, a, input, textarea, select, label, summary, [contenteditable], [role='button'], [role='tab'], [role='dialog'], [role='menu'], .ms-tools, .term-sheet";

export function episodeScreenTitle(path: string): string {
  return episodeNameOf(path);
}

/** 道具帯（話を開くまで隠す） */
function renderToolStrip(): string {
  const buttons = TOOL_STRIP.map((tool) => {
    const name = escapeHtml(tool.label);
    const icon = toolIcon(tool.id);
    return `<button type="button" data-tool="${tool.id}"${icon ? ` aria-label="${name}" title="${name}"` : ""}${tool.id === "consult" ? " hidden" : ""}>${icon ?? name}</button>`;
  }).join("");
  return `<div class="ms-tools" id="msTools" role="toolbar" aria-label="編集の操作" hidden><button type="button" data-own-keyboard hidden>アプリの⌨</button>${buttons}</div>`;
}

/** 前に崩れた端末の知らせは、アプリを開いているあいだに一度だけ */
let remindedVerticalBroken = false;

export const EXTERNAL_CHANGE_MESSAGE = "ほかのアプリや端末で変更されたため、保存を中止しました\n書きかけは残っています";

/** 書く欄（いまは textarea。替えるときはここだけ） */
interface WritingPane {
  setText(text: string): void;
  value(): string;
  selection(): { start: number; end: number };
  /** 道具帯・取り消しで本文を替える（打ったのと同じく onChange へ渡す） */
  apply(edit: TextEdit): void;
  setOrientation(orientation: WritingOrientation): void;
  /** 変換中か（変換中に向きを替えるときは、先に確定する） */
  composing?(): boolean;
  /**
   * 少し待ってから本文へ入れる字（右の線の受け口の空白1字）があれば、いま入れる。話を離れる前・道具帯で本文を替える前に呼ぶ
   * （保存が済んだあとに入ると、閉じた話へ渡って消える。引継ぎ書 308章）
   */
  settleHeld?(): void;
  /** 話を離れる前に、打たないまま残した中身の無い記号（note の［太字］の `****`）を片づける */
  tidyBeforeLeave?(): void;
  /** ファイルと控えへ渡す本文（note の面は、打つ前の中身の無い記号を除く）。無い面は本文のまま */
  stored?(text: string): string;
  /** note の面：ボタンで入れた、中身の無い記号の真ん中（在るときだけ） */
  emptyPair?(): number | undefined;
  /** 道具帯を押し始めた・押し終えた（note の面。iOS で変換中に押したら、変換を終わらせてから道具へ進む） */
  pressStart?(): void;
  pressEnd?(): void;
  /** 変換中の字を、確定の合図を待たずに本文へ移す（話を離れるとき、合図が来ない端末で使う） */
  takeComposition?(): void;
  /** 変換中の字も挟んだ本文（`value()` に変換中の字が無い面だけ） */
  draftText?(): string;
  /**
   * 変換中の字をその場で確定する（欄から焦点を外すと、端末の日本語入力が確定する）。確定した字はカーソルの所に入り、
   * カーソルはそのうしろ。焦点は `refocus` で戻す（2026-11-30 作者の答え「その場で確定して切り替える」）
   */
  finishComposition?(): void;
  /**
   * 欄に焦点を当て直し、カーソル・範囲をそのままにする（向きを替えたあと。iOS は押し口を押すとキーボードが閉じた。
   * 押した操作のうちに同期で呼ぶ。iOS は人の操作のうちでないとキーボードを出さない）
   */
  refocus?(): void;
  /** 用語の色（右の線の欄と、色を付ける左の線の欄〈テスト中〉。色を付けない textarea は中の字に色を付けられない） */
  setTerms?(find: TermFinder): void;
  /** 自前のキーボードのときだけ：設定資料の語を変換の候補に出す */
  setDictionary?(entries: readonly DictionaryEntry[]): void;
  /** カーソルを置いて欄に焦点を当てる（名前が出る行へ飛んだとき）。本文は替えず、手も積まない */
  placeCaret(offset: number): void;
  /**
   * 開き直したとき、前のカーソルの所へ置く（焦点は当てず、キーボードを出さない）。その字が見えなければ欄の真ん中へ送る
   * （`orientKeep.ts` の `showKeepAnchor`。引継ぎ書 331章）。持たない欄（見たまま）は本文の頭から
   */
  restoreCaret?(offset: number): void;
  /**
   * いちばん新しい押しで、指の下にあった字（右の線の欄だけ。字をこの画面が描くので字の四隅が読める）。
   * 字の無い所を押したら `null`。持たない欄（textarea）は、カーソルの位置で札を決める
   */
  pressedChar?(): number | null;
  /**
   * 読み上げで読んでいる文を塗る（本体の設計書 6.42「追従」）。`null` で消す。選択とカーソルには触らない。
   * 持たない欄（右の線の欄〈テスト中〉）は塗らない（本体もテスト中の欄では塗らない）
   */
  markReading?(range: { start: number; end: number } | null): void;
  /** 焦点が外れているあいだ、選んだ所に色を残す（相談を右に並べているとき）。`null` で消す。右の線の欄は、選びをこの画面が描くので要らない */
  markChosen?(range: { start: number; end: number } | null): void;
  destroy(): void;
}

function mountWritingPane(
  host: HTMLElement,
  orientation: WritingOrientation,
  /** `word`：変換のあいだの変わり目なら、その変換の番号（`undoHistory.ts` の `nextWord`） */
  onChange: (text: string, kind: "type" | "other", word?: number) => void,
  colors = false,
  /** 縦書きで打った字が本文へ届かなかったときに知らせる（設計書 5.3 の2。`verticalInputCheck.ts`） */
  onVerticalBroken?: (message: string) => void
): WritingPane {
  const area = document.createElement("textarea");
  area.className = `ms-editor ${orientation}`;
  area.id = "msEditor";
  area.lang = "ja";
  area.setAttribute("aria-label", "原稿");
  area.spellcheck = false;
  area.setAttribute("autocapitalize", "off");
  area.setAttribute("autocomplete", "off");
  /**
   * iOS は確定のときに、変換中の字を1度消してから（`deleteCompositionText`）、確定した字を入れる（`insertFromComposition`）。
   * そのまま渡すと［取り消し］の手が「入る・消える・入る」に分かれ、消した語が次の［取り消し］で戻る（受付 T0118）。
   * 消えた知らせは持っておき、字が入ればまとめて1回で渡す。入らずに変換が終われば（消しきったとき）、そこで渡す
   */
  let heldDelete = false;
  /** いまの変換の番号（変換の外なら無い） */
  let word: number | undefined;
  let heldTimer = 0;
  const dropHeldDelete = () => {
    heldDelete = false;
    window.clearTimeout(heldTimer);
  };
  const giveHeldDelete = () => {
    if (!heldDelete) return;
    dropHeldDelete();
    onChange(area.value, "type", word);
  };
  // 打った字・⌫ の1字消し・変換中の字はまとめてよい手。改行・貼り付けなどはいつも1手
  const onInput = (event: Event) => {
    const type = (event as InputEvent).inputType ?? "";
    if (type === "deleteCompositionText") {
      heldDelete = true;
      heldTimer = window.setTimeout(giveHeldDelete, 0);
    } else {
      dropHeldDelete();
      const kind = /^(insertText|insertCompositionText|insertFromComposition|deleteContentBackward|deleteContentForward)$/.test(type) ? "type" : "other";
      onChange(area.value, kind, word);
    }
    if (type.startsWith("delete") && !(event as InputEvent).isComposing) repaintVertical();
  };
  /**
   * **縦書きで ⌫ で消したとき、iOS が画面だけ描き直さない件の、直しの候補**（2026-11-30 Mac の iPad mini シミュレーター。
   * 0.2.31 から前から。ファイルは元に戻るのに、消した字が画面に残る。横書きでは起きない）。
   * - "style"：字の間をごく少し替えて、次の描きで戻す。**iOS の既定**（2026-11-30 Mac の 0.2.36：どちらの候補でも残らず、
   *   差は見えなかった。本文に触らないほうを選んだ。引継ぎ書 234章）
   * - "value"：欄の中身を書き直す（カーソル・範囲・送りは戻す）。隠しの仕切りで選べる（"style" が効かなくなったときに比べるため）
   * 隠しの仕切り `novelai.debug.verticalRepaint`（"style"・"value"・"off"）は残す。無ければ iOS は "style"、ほかは何もしない
   * 変換中は何もしない（中身や選択を書き換えると、iOS は変換中の字を確定してしまう。`imeSinkPane.ts`）
   */
  const repaintMode = readVerticalRepaint(wantsIosTextareaFixes(Capacitor.getPlatform(), window.localStorage));
  if (repaintMode) area.dataset.repaintMode = repaintMode;
  const repaintVertical = () => {
    if (!repaintMode || !area.classList.contains("vertical") || composing) return;
    area.dataset.repaints = String(Number(area.dataset.repaints ?? 0) + 1);
    if (repaintMode === "value") {
      const { selectionStart, selectionEnd, selectionDirection, scrollLeft, scrollTop, value } = area;
      area.value = "";
      area.value = value;
      area.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      area.scrollLeft = scrollLeft;
      area.scrollTop = scrollTop;
      return;
    }
    area.style.letterSpacing = "0.01px";
    requestAnimationFrame(() => (area.style.letterSpacing = ""));
  };
  // ブラウザの取り消しは使わない（アプリの手と食い違う。設計書 5.5）
  const onBeforeInput = (event: Event) => {
    const type = (event as InputEvent).inputType;
    if (type === "historyUndo" || type === "historyRedo") event.preventDefault();
  };
  area.addEventListener("input", onInput);
  area.addEventListener("beforeinput", onBeforeInput);
  const backdrop = colors ? mountTermBackdrop(host, area, orientation) : undefined;
  if (!backdrop) host.appendChild(area);
  // iOS は縦書きの textarea の長押しで何もしない（範囲もカーソルも動かず、⌫ で文の末の字が消えた。2026-11-19 Mac）。
  // 長押しだけ、押した字を含む語をこちらで選ぶ（`textareaLongPress.ts`）
  // iPad は縦書きの textarea のカーソルの印をずれた所に描く（実機だけ）。印をこちらで描く（`textareaCaret.ts`）
  const iosFixes = wantsIosTextareaFixes(Capacitor.getPlatform(), window.localStorage);
  const stopLongPress = iosFixes ? watchTextareaLongPress(area) : undefined;
  const stopOwnCaret = iosFixes ? watchOwnCaret(area, (offset) => backdrop?.caretShift(offset) ?? 0) : undefined;
  const stopInputCheck = onVerticalBroken
    ? watchVerticalInput(area, { vertical: () => area.classList.contains("vertical"), warn: onVerticalBroken, storage: window.localStorage })
    : undefined;
  const marks = mountAloudMarks(area);
  const chosen = mountAloudMarks(area, "chosenMarks", "ms-chosen-marks");
  let composing = false;
  const onCompositionStart = () => {
    composing = true;
    word = nextWord();
  };
  const onCompositionEnd = (event: CompositionEvent) => {
    composing = false;
    giveHeldDelete();
    word = undefined;
    // 変換中の字を ⌫ で消しきって変換が終わったとき
    if ((event.data ?? "") === "") repaintVertical();
  };
  area.addEventListener("compositionstart", onCompositionStart);
  area.addEventListener("compositionend", onCompositionEnd);
  return {
    composing: () => composing,
    settleHeld: giveHeldDelete,
    finishComposition() {
      if (document.activeElement === area) area.blur();
    },
    refocus() {
      const { selectionStart, selectionEnd, selectionDirection } = area;
      // 焦点が残っていても、iOS はキーボードを閉じていることがあるので、いったん外して当て直す
      if (document.activeElement === area) area.blur();
      area.focus({ preventScroll: true });
      area.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    },
    markReading: (range) => marks.mark(range),
    markChosen: (range) => chosen.mark(range),
    setText(text) {
      area.value = text;
      backdrop?.refresh();
    },
    value: () => area.value,
    selection: () => ({ start: area.selectionStart, end: area.selectionEnd }),
    apply(edit) {
      area.value = edit.text;
      area.setSelectionRange(edit.selStart, edit.selEnd);
      backdrop?.refresh();
      onChange(edit.text, "other");
    },
    // 切り替えても、カーソル（見えていなければ見えている頭の字）の所を見せる（`orientKeep.ts`）
    setOrientation(next) {
      switchKeeping(area, textareaMeasure(area), () => {
        area.classList.toggle("vertical", next === "vertical");
        area.classList.toggle("horizontal", next === "horizontal");
        backdrop?.setOrientation(next);
      });
    },
    ...(backdrop ? { setTerms: (find: TermFinder) => backdrop.setTerms(find) } : {}),
    placeCaret(offset) {
      area.focus();
      area.setSelectionRange(offset, offset);
    },
    restoreCaret(offset) {
      area.setSelectionRange(offset, offset);
      showKeepAnchor(area, textareaMeasure(area), { offset, place: "caret" });
    },
    destroy() {
      dropHeldDelete();
      area.removeEventListener("input", onInput);
      area.removeEventListener("beforeinput", onBeforeInput);
      area.removeEventListener("compositionstart", onCompositionStart);
      area.removeEventListener("compositionend", onCompositionEnd);
      stopLongPress?.();
      stopOwnCaret?.();
      stopInputCheck?.();
      marks.destroy();
      chosen.destroy();
      backdrop?.destroy();
      area.remove();
    },
  };
}

/**
 * **読み上げの塗りの層**（本体の設計書 6.42「追従」。本体の `#aloudmarks`）。
 *
 * textarea の選択は次に打った字で置き換わる範囲なので使わない（読み上げ中に打つと一文が消えて原稿を壊す）。
 * 代わりに、textarea の真上に同じ字の大きさ・折り返しで本文を並べた層を重ね、字は透明のまま、読んでいる文の地だけを塗る。
 * - 層は読んでいるあいだだけ置く。指は通す（押す・打つは下の textarea へ）
 * - 送りは textarea に合わせる。読んでいる文が欄の外なら、textarea の送りを動かして寄せる（選択とカーソルは変えない）
 */
/** 塗りの層の置き方：読み上げの文（既定）か、相談を開いているあいだの選んだ所（焦点が外れると textarea は選びの色を出さない） */
function mountAloudMarks(area: HTMLTextAreaElement, id = "aloudMarks", extraClass = "") {
  let layer: HTMLElement | undefined;
  let range: { start: number; end: number } | null = null;
  let frame = 0;
  const place = () => {
    if (!layer) return;
    layer.style.left = `${area.offsetLeft}px`;
    layer.style.top = `${area.offsetTop}px`;
    layer.style.width = `${area.offsetWidth}px`;
    layer.style.height = `${area.offsetHeight}px`;
  };
  const syncScroll = () => {
    if (!layer) return;
    layer.scrollTop = area.scrollTop;
    layer.scrollLeft = area.scrollLeft;
  };
  /** 塗った文が欄の外なら、欄の3分の1ほどの所へ寄せる */
  const reveal = (mark: HTMLElement, box: HTMLElement) => {
    const outer = box.getBoundingClientRect();
    const inner = mark.getBoundingClientRect();
    if (inner.top < outer.top || inner.bottom > outer.bottom) area.scrollTop += inner.top - outer.top - outer.height / 3;
    if (inner.left < outer.left || inner.right > outer.right) area.scrollLeft += (inner.left + inner.right) / 2 - (outer.left + outer.right) / 2;
  };
  const paint = (revealing: boolean) => {
    frame = 0;
    if (!layer || !range) return;
    const text = area.value;
    const start = Math.min(range.start, text.length);
    const end = Math.min(Math.max(range.end, start), text.length);
    const tail = text.endsWith("\n") || text === "" ? "​" : "";
    layer.innerHTML = `${escapeHtml(text.slice(0, start))}<mark>${escapeHtml(text.slice(start, end))}</mark>${escapeHtml(text.slice(end))}${tail}`;
    layer.className = `ms-editor ms-aloud-marks ${extraClass} ${area.classList.contains("vertical") ? "vertical" : "horizontal"}`;
    place();
    syncScroll();
    const mark = layer.querySelector<HTMLElement>("mark");
    if (revealing && mark) {
      reveal(mark, layer);
      syncScroll();
    }
  };
  const refresh = () => {
    if (layer && !frame) frame = requestAnimationFrame(() => paint(false));
  };
  const resize = new ResizeObserver(refresh);
  const remove = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    resize.disconnect();
    area.removeEventListener("scroll", syncScroll);
    area.removeEventListener("input", refresh);
    layer?.remove();
    layer = undefined;
  };
  return {
    mark(next: { start: number; end: number } | null) {
      range = next;
      if (!next) return remove();
      if (!layer) {
        layer = document.createElement("div");
        layer.id = id;
        layer.setAttribute("aria-hidden", "true");
        area.insertAdjacentElement("afterend", layer);
        area.addEventListener("scroll", syncScroll);
        area.addEventListener("input", refresh);
        resize.observe(area);
      }
      cancelAnimationFrame(frame);
      paint(true);
    },
    destroy: remove,
  };
}

/**
 * **左の線の欄に用語の色を付ける層**（2026-11-17 作者の答え「左の欄も作り替える」。設定 → 表示 → 用語の色、テスト中。
 * 引継ぎ書 87章）。
 *
 * 日本語入力はいまと同じ textarea が受ける（変換中の線・カーソル・選び・貼り付けは端末のまま）。textarea の字だけを
 * 透明にし、その裏に同じ字の大きさ・行の折り返しで本文を並べた層を置いて、用語に色を付ける。
 * - 変換中は textarea の字を見せ、裏の層は隠す（変換中の線は字の色で描く端末があるので、透明だと線が消える）
 * - 裏の層は textarea と同じ送り（scrollTop・scrollLeft）に合わせる。送り棒も同じに出して、折り返しの幅をそろえる
 * - 語の探しは本体の索引（`TermFinder`）。本文が替わるたび、次の描きの前に1回だけ並べ直す
 */
function mountTermBackdrop(host: HTMLElement, area: HTMLTextAreaElement, orientation: WritingOrientation) {
  const wrap = document.createElement("div");
  wrap.className = "ms-editor-wrap";
  const back = document.createElement("div");
  back.className = `ms-editor ms-backdrop ${orientation}`;
  back.setAttribute("aria-hidden", "true");
  area.classList.add("ms-editor-over");
  wrap.append(back, area);
  host.appendChild(wrap);
  let find: TermFinder | undefined;
  let frame = 0;
  const painter = createBackdropPainter(back, area);
  const paint = () => {
    frame = 0;
    const text = area.value;
    const spans = find ? find(text) : [];
    // 縦書きでは半角の1〜2字を立てる。並びと折り返しは textarea の寝た字と同じに保つ（`leftTcy.ts`）
    painter.paint(text, spans);
    syncScroll();
  };
  const refresh = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };
  const syncScroll = () => {
    back.scrollTop = area.scrollTop;
    back.scrollLeft = area.scrollLeft;
    showComposing();
  };
  /**
   * 変換中は textarea の字（寝たまま）を見せるので、立てた字が画面中でいっせいに寝て、打つたびにちらつく。立てた字があるときは、
   * 打っている段落だけ textarea を見せ、ほかは裏の層のまま残す。段落は縦書きでは横にひと続きなので、textarea をその幅だけに
   * マスクで絞る（`clip-path` は押した所まで切るので使わない）
   */
  const showComposing = () => {
    const part = wrap.classList.contains("composing") && back.classList.contains("vertical") && back.querySelector(".tcy") !== null;
    const box = part ? back.children[area.value.slice(0, area.selectionStart).split("\n").length - 1] : undefined;
    for (const was of back.querySelectorAll(":scope > .here")) if (was !== box) was.classList.remove("here");
    wrap.classList.toggle("composing-part", box !== undefined);
    box?.classList.add("here");
    let mask = "";
    if (box) {
      const at = box.getBoundingClientRect();
      const base = area.getBoundingClientRect();
      const left = `${Math.floor(at.left - base.left)}px`;
      const right = `${Math.ceil(at.right - base.left)}px`;
      mask = `linear-gradient(to right, transparent ${left}, #000 ${left}, #000 ${right}, transparent ${right})`;
    }
    area.style.setProperty("-webkit-mask-image", mask);
    area.style.setProperty("mask-image", mask);
  };
  const onCompStart = () => {
    wrap.classList.add("composing");
    showComposing();
  };
  const onCompEnd = () => {
    wrap.classList.remove("composing");
    showComposing();
    refresh();
  };
  area.addEventListener("input", refresh);
  area.addEventListener("scroll", syncScroll);
  area.addEventListener("compositionstart", onCompStart);
  area.addEventListener("compositionend", onCompEnd);
  // 大きさが変わったら、その場で（同じこまのうちに）描き直す。次のこまへ回すと、古い折り返しのまま1こま見える
  const resize = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    paint();
  });
  resize.observe(area);
  // 書体を読み込み終えると字の幅が変わる。立てた字の余白を測り直す
  const onFonts = () => {
    painter.forget();
    refresh();
  };
  document.fonts?.addEventListener?.("loadingdone", onFonts);
  refresh();
  return {
    refresh,
    /** カーソルを、よけさせた字と字の間に描くためのずらし。変換中は寝た字を見せているので、ずらさない */
    caretShift: (offset: number) => (wrap.classList.contains("composing") ? 0 : painter.caretShift(area.value, offset)),
    setTerms(next: TermFinder) {
      find = next;
      refresh();
    },
    setOrientation(next: WritingOrientation) {
      back.classList.toggle("vertical", next === "vertical");
      back.classList.toggle("horizontal", next === "horizontal");
      refresh();
    },
    destroy() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      area.removeEventListener("input", refresh);
      area.removeEventListener("scroll", syncScroll);
      area.removeEventListener("compositionstart", onCompStart);
      area.removeEventListener("compositionend", onCompEnd);
      document.fonts?.removeEventListener?.("loadingdone", onFonts);
      area.classList.remove("ms-editor-over");
      wrap.remove();
    },
  };
}

/**
 * **変換中の線**（作者の指示 2026-11-16「傍線は左の方が安定してそうなのでメインにして、右傍線は設定管理でテスト中と断った上で
 * 変更できるように」。設定 → 表示。引継ぎ書 76章）。名前と値は拡張機能（統合）とそろえる：`novelai.compositionLine`＝`left`／`right`、既定 `left`
 *
 * - left：ブラウザの入力欄（textarea）。変換中の線はブラウザが描く（縦書きでは行の左）
 * - right：字と変換中の線をこの画面が描く（13章の B。EditContext、無い端末〈iOS〉は見えない受け口）。線は行の右。
 *   **テスト中**：コピー・切り取り・貼り付けが無い。範囲は長押しとつまみで選ぶ（0.1.89〜0.1.90。`rangeGestures.ts`）
 */
export const COMPOSITION_LINE_KEY = "novelai.compositionLine";
export type CompositionLine = "left" | "right";
export function parseCompositionLine(value: string | null): CompositionLine {
  return value === "right" ? "right" : "left";
}
export function readCompositionLine(): CompositionLine {
  try {
    return parseCompositionLine(window.localStorage.getItem(COMPOSITION_LINE_KEY));
  } catch {
    return "left";
  }
}
/**
 * 左の線の欄にも用語の色を付けるか（2026-11-17 作者の答え。引継ぎ書 87章）。**既定は付ける**（2026-12-08 作者の答え「付けるのを既定にする
 * （テスト中を外す）」。引継ぎ書 278章）。覚えは「on」「off」。何も覚えていない人だけが新しい既定になり、［付ける］を選んでいた人（on）はそのまま。
 * 0.8.0 までは［付けない］を選ぶと覚えを消していたので、その人は既定と見分けられず「付ける」になる（選び直せる）
 */
export const LEFT_LINE_TERM_COLORS_KEY = "novelai.leftLineTermColors";
export function readLeftLineTermColors(): boolean {
  try {
    return window.localStorage.getItem(LEFT_LINE_TERM_COLORS_KEY) !== "off";
  } catch {
    return true;
  }
}
export function writeLeftLineTermColors(on: boolean): void {
  try {
    window.localStorage.setItem(LEFT_LINE_TERM_COLORS_KEY, on ? "on" : "off");
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}
export function writeCompositionLine(value: CompositionLine): void {
  try {
    window.localStorage.setItem(COMPOSITION_LINE_KEY, value);
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}

/** 右の線：字と変換中の線をこの画面が描く欄（13章の B）を、原稿エディターの欄の形にする */
/** 範囲の近くの帯の押し口 */
const BAND_IDS = ["ruby", "emphasis", "term", "copy", "paste", "consult"] as const;
type BandId = (typeof BAND_IDS)[number];

function mountRightLinePane(
  host: HTMLElement,
  orientation: WritingOrientation,
  onChange: (text: string, kind: "type" | "other") => void,
  /** 範囲の近くの帯の押し口（［ルビ］［傍点］［資料を見る］。設計書 4.4.1） */
  onBand?: (id: BandId) => void,
  /** 端末のキーボードを使わず、自前のキーボードで打つ（試し。設計書 5.8。`ownKeyboard.ts`） */
  own = false,
  toast: (text: string) => void = () => {},
  /** ［端末の⌨］：端末のキーボードで打つ欄へ替える */
  toDevice?: () => void,
  learning?: { label(): Promise<string | undefined>; open(): Promise<void> },
  dictionary?: UserDictionaryRow
): WritingPane {
  const element = document.createElement("div");
  element.className = `ms-editor ms-editor-right ${orientation}`;
  element.id = "msEditor";
  element.lang = "ja";
  element.setAttribute("aria-label", "原稿");
  element.dataset.line = "right";
  host.appendChild(element);
  const support = editContextSupport(window, Capacitor.getPlatform());
  /** 押し始めの指の下の字（キーボードが出始めると欄が動くので、押し始めで読む。`imeSinkPane.ts` と同じ考え） */
  let pressed: number | null = null;
  const onPressStart = (e: PointerEvent) => {
    pressed = charFromPoint(readCharBoxes(element), e.clientX, e.clientY) ?? null;
  };
  element.addEventListener("pointerdown", onPressStart, true);
  /*
    長押しとつまみで範囲を選ぶ（2026-11-18 作者の答え D）。記録はファイルにも書く（試しの画面と同じ置き場
    `trial-log/`。iOS は Documents。Mac のセッションが取り出す。原稿には書かない）
  */
  const logFile = createTrialLog(new Date(), {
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
  });
  const log = (line: string) => logFile.add(`${new Date().toLocaleTimeString("ja-JP", { hour12: false })} ${line}`);
  log(`原稿エディター 右の線（${support.ok ? "EditContext" : "受け口"}の作り）`);
  // 受け口の行（キー・変換・選び）も同じ記録へ書く。打った字は伏せる（2026-12-04。0.2.49 の Mac の記録で、
  // 原稿の画面の行が「範囲」しか出ず、字が消えた順を追えなかった。引継ぎ書 248章。`sinkLogRedact.ts`）
  const ownPane = own ? mountOwnKeyboardPane(element, "", orientation, (text) => onChange(text, "type")) : undefined;
  const keyboard = ownPane ? mountOwnKeyboard(host.parentElement!, ownPane, globalThis.localStorage, keyboardConversion(), toast, toDevice, learning, dictionary) : undefined;
  const pane = ownPane ?? (support.ok
    ? mountEditContextPane(element, "", orientation, (text) => onChange(text, "type"))
    : mountImeSinkPane(element, "", orientation, (text) => onChange(text, "type"), (line) => log(redactSinkLog(line)), readSinkTrial()));
  const stopGestures = mountRangeGestures({
    element,
    host,
    text: () => pane.getText(),
    selection: () => pane.getSelection(),
    select: (anchor, focus) => pane.setSelection(anchor, focus),
    composing: () => pane.isComposing(),
    focus: () => pane.focus(),
    log,
    ...(onBand
      ? {
          band: [
            { id: "ruby", label: "ルビ" },
            { id: "emphasis", label: "傍点" },
            { id: "term", label: "資料" },
            { id: "copy", label: "コピー", row: 1 },
            { id: "paste", label: "貼り付け", row: 1 },
            { id: "consult", label: "AIに相談", row: 1 },
          ],
          onBand: (id: string) => {
            log(`範囲：帯の［${id}］`);
            if ((BAND_IDS as readonly string[]).includes(id)) onBand(id as BandId);
          },
        }
      : {}),
  });
  return {
    composing: () => pane.isComposing(),
    settleHeld: () => pane.settleHeld?.(),
    takeComposition: () => pane.takeComposition?.(),
    draftText: () => pane.draftText?.() ?? pane.getText(),
    finishComposition() {
      if (element.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    },
    refocus() {
      // 焦点が残っていても、iOS はキーボードを閉じていることがあるので、いったん外して当て直す（カーソル・範囲は欄が持つ）
      if (element.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      // EditContext の欄は欄そのものに焦点を当てる。送りは変えない（ふつうに当てると、送った欄が送り直された）
      if (support.ok) element.focus({ preventScroll: true });
      else pane.focus();
    },
    pressedChar: () => pressed,
    setText: (text) => pane.setText(text),
    value: () => pane.getText(),
    selection: () => pane.getSelection(),
    apply(edit) {
      pane.setTextAt(edit.text, edit.selEnd);
      onChange(edit.text, "other");
    },
    placeCaret(offset) {
      // この欄はブラウザが送ってくれないので、行き先の行をこちらで見せる（付箋・指摘を押しても、その行が出なかった）
      showKeepAnchor(element, paneMeasure(element), { offset, place: "caret" });
      pane.setTextAt(pane.getText(), offset);
      pane.focus();
    },
    restoreCaret(offset) {
      // 欄の中を送ってから置く（先に描き直すと、欄の外のカーソルへページごと送られる。`setOrientation` と同じ順）
      showKeepAnchor(element, paneMeasure(element), { offset, place: "caret" });
      pane.setTextAt(pane.getText(), offset);
    },
    // 切り替えても、カーソル（見えていなければ見えている頭の字）の所を見せる（`orientKeep.ts`）
    setOrientation(next) {
      // 描き直し（pane.setOrientation）は、欄の中を送ってから（先に描き直すと、ページが欄の外のカーソルへ送られる）
      switchKeeping(
        element,
        paneMeasure(element),
        () => {
          element.classList.toggle("vertical", next === "vertical");
          element.classList.toggle("horizontal", next === "horizontal");
        },
        () => pane.setOrientation(next)
      );
    },
    setTerms: (find) => pane.setTerms(find),
    ...(keyboard ? { setDictionary: (entries: readonly DictionaryEntry[]) => keyboard.setDictionary(entries) } : {}),
    destroy() {
      element.removeEventListener("pointerdown", onPressStart, true);
      stopGestures();
      void logFile.flush();
      keyboard?.destroy();
      pane.destroy();
      element.remove();
    },
  };
}

/**
 * 原稿の欄の送りの記録（2026-12-18。引継ぎ書 331章・329章）：アプリを開いてから最初に話を開いたときに1つ作る
 * （`trial-log/episode-log-<日時>.txt`。iOS は Documents。Mac のセッションが取り出す）。ファイルの日時でアプリが
 * 作り直されたかが分かる。書くのは、開いた・裏に回った・前に戻った・縦書きの欄が縦に送られた（329章の画面ずれ）ときの、
 * 欄の送りの量とカーソルの位置だけ（原稿の字・話の名前は書かない）
 */
let episodeLogLine: ((line: string) => void) | undefined;
function episodeLog(line: string): void {
  if (!episodeLogLine) {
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
      "episode-log"
    );
    episodeLogLine = (text) => {
      const at = new Date();
      file.add(`${at.toLocaleTimeString("ja-JP", { hour12: false })}.${String(at.getMilliseconds()).padStart(3, "0")} ${text}`);
    };
  }
  episodeLogLine(line);
}

/** 欄の送りの量とカーソル（記録の1行。字は書かない） */
function paneScrollLine(el: HTMLElement | null, caret: number | undefined, length: number | undefined): string {
  if (!el) return "欄なし";
  const vertical = el.classList.contains("vertical") ? "縦" : "横";
  const vv = window.visualViewport;
  const page = `頁${Math.round(window.scrollY)} 見える${vv ? `${Math.round(vv.offsetTop)}/${Math.round(vv.height)}` : "?"} 窓${window.innerHeight}`;
  return `${page} ${vertical} 送り 上${Math.round(el.scrollTop)} 左${Math.round(el.scrollLeft)} 高さ${el.scrollHeight}/${el.clientHeight} 幅${el.scrollWidth}/${el.clientWidth} カーソル${caret ?? "?"}/${length ?? "?"}`;
}

/** 画面を離れる前に済ませること（`shell.ts` の LeaveGuard の形） */
export interface EpisodeLeaveGuard {
  isDirty(): boolean;
  /** 保存を済ませ、離れてよいかを返す */
  beforeLeave(): Promise<boolean>;
  destroy(): void;
}

/** 中・広い段の左の話の一覧を開いておくか（端末に覚える。既定は開く） */
export const SIDE_KEY = "novelai.episodeSide";
/** 右の板（提案）を開いているか（中・広い段。設計書 4.3）。はじめは畳んである */
export const BOARD_KEY = "novelai.episodeBoard";
function readBoardOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(BOARD_KEY) === "open";
  } catch {
    return false;
  }
}
function writeBoardOpen(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(BOARD_KEY, open ? "open" : "closed");
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}
function readSideOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(SIDE_KEY) !== "closed";
  } catch {
    return true;
  }
}
function writeSideOpen(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(SIDE_KEY, open ? "open" : "closed");
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}

/** 編集部の作品で、本文を書き換える操作を押したときの訳（設計書 13.1） */
export const EDITOR_BLOCKED_TEXT = "編集部として受信した作品のため、本文を書き換える操作は使えません（直したい箇所は、編集者メニューの「4. 修正提案・メモ（意見）」で作者へ送ります）";

export function mountEpisodeScreen(
  screen: HTMLElement,
  store: FileStore,
  path: string,
  options: {
    toast(text: string): void;
    stillHere(): boolean;
    /** 原稿を書く直前（アプリが書いた話の控え。`src/platform/touchedPaths.ts`） */
    beforeWrite?: (path: string) => Promise<void>;
    /** 作品のフォルダー（用語の色の語を、作品の設定資料から作る。設計書 5.7） */
    workRoot?: string;
    /** 学習した文字変換の同期（`learningFlow.ts`。自前のキーボードで漢字に変換できるときだけ出番がある） */
    learning?: LearningFlow;
    /** ユーザー辞書（自前のキーボードの［形］の行と、変換の候補） */
    userDictionary?: UserDictionaryRow;
    /** 同じ作品のほかの話を開き、`offset` にカーソルを置く（名前が出る行へ飛ぶ。保存は離れるときに済ませる） */
    openEpisodeAt?: (path: string, offset: number) => void;
    /** 開いたらカーソルを置く所（`openEpisodeAt` で来たとき） */
    initialCaret?: number;
    /** この話で AI を走らせる画面へ（上のバーの［…］。設計書 4.4「上のバーの［…］：… AI を走らせる」） */
    runAi?: (kind: "typo" | "proofread" | "ijidokun" | "deviation" | "contradiction" | "foreshadow" | "resolution" | "synopsis") => void;
    /** 上のバーの［校正］：窓で選んだ校正を、まとめ実行の画面で走らせる（2026-12-14 作者の答え「案の2」。引継ぎ書 332章） */
    runSuite?: () => void;
    /** 横の板の指摘の［対象外］（その番号の指摘の、直す字を指摘対象外に足す。`keepWordScreen.ts`） */
    keepWord?: (id: string) => Promise<void>;
    /** 横の板の伏線の候補の［登録］［回収済み］（`foreshadowAccept.ts`） */
    registerForeshadow?: (id: string) => Promise<void>;
    /** 端末の git（書きかけの控えの、もとの本文を探すのに使う。省けば退避だけを見る。`draftBase.ts`） */
    gitFs?: () => ReturnType<typeof createGitFs>;
    /** 話のファイルを読めなかったとき：前の保存の途中で無くなった物なら戻す（戻せたら true。`rescueLost.ts`） */
    rescue?: () => Promise<boolean>;
    /** AI が使えない訳（使えない機能だけ）。［…］の AI の3つを灰色にし、押すと訳を出す（`aiReach.ts`） */
    aiBlocks?: (actions: readonly AiAction[]) => Promise<Map<AiAction, AiBlock>>;
    /** AIに相談（字を選んだときの帯と、上のバーの［…］から。`consultPanel.ts`） */
    consult?: ConsultServices;
    /** この作品に新しい話を作って開く（上のバーの［…］→ 新しい話。設計書 4.4） */
    newEpisode?: () => void;
    /** この話から始まる章を立てる（上のバーの［…］→ 章を立てる。設計書 4.4） */
    newChapter?: () => void;
    /** 話を開いたとき（この端末の字数の記録の起点。`writingStatsRecord.ts`） */
    onOpened?: () => void;
    /** 保存が済んだとき（この端末の字数の記録。`writingStatsRecord.ts`） */
    onSaved?: () => void;
    /**
     * 編集部の作品か（設計書 13.1。編集部は本文を書き換えない）。true なら、原稿の欄は読むだけで開き、道具帯・［⚑］を出さず、
     * ［…］の本文を書き換える項目は灰色にして押すと訳を出す。見分けられないとき（印の組がありえない）も読むだけで開く
     */
    editorWork?: Promise<boolean>;
  }
): EpisodeLeaveGuard {
  /** 読むだけで開いたか（編集部の作品） */
  let readOnly = false;
  /**
   * 編集者が校閲中の話（作者の作品）。開いたときに1回読む。あれば帯を出し、欄を読むだけにし、欄へ入れる前に断る（`reviewLockGate.ts`。
   * 本体の原稿エディターと同じ。引継ぎ書 286章）。`readOnly`（編集部の作品）とは別の印：あちらは［採る］を［提案として置く］に替える
   */
  let reviewLock: { banner: string; refusal: string } | undefined;
  let orientation = readOrientation();
  /** 押し口を押した時点で、欄で書いていたか（iOS は指を離すと欄から焦点が外れる） */
  let editorFocusedAtPress = false;
  /** 横向きの電話でキーボードが出ているあいだの、自動の横書き（作者の選びは書き換えない。`landscapeKeyboard.ts`） */
  let autoHorizontal = false;
  /** note の記事（`noteArticle.ts`）。いつも横書きで、向きの押し口を出さない。作者の選びは書き換えない */
  let noteArticle = false;
  let noteMarkers: Awaited<ReturnType<typeof readWorkMemoMarkers>> | undefined;
  const shownOrientation = (): WritingOrientation => (autoHorizontal || noteArticle ? "horizontal" : orientation);
  // 幅が 600dp 以上（中・広い段）なら、左に話の一覧（`#msSide`。中身は呼ぶ側が入れる）。段は CSS だけで切り替え、
  // 原稿の欄は作り直さない（回転や分割画面で、書きかけ・カーソル・変換中の字を保つ。設計書 4.3・4.5）
  const sideOpen = readSideOpen();
  const boardOpen = readBoardOpen();
  screen.innerHTML = `${renderAppBar(episodeScreenTitle(path), { back: true, subId: "saveState" })}<div class="ms-layout" id="msLayout" data-side="${sideOpen ? "open" : "closed"}" data-board="${boardOpen ? "open" : "closed"}"><aside class="ms-side" id="msSide" aria-label="話の一覧"></aside><aside class="ms-board" id="msBoard" aria-label="横の板"><div class="seg board-tabs" role="tablist"><button type="button" data-board-tab="proposals" aria-pressed="true">校正・メモ</button><button type="button" data-board-tab="term" aria-pressed="false">資料</button><button type="button" data-board-tab="plot" aria-pressed="false">単話プロット</button></div><div id="msBoardBody"></div><div id="msBoardTerm" hidden></div><div class="plot-body" id="msBoardPlot" hidden></div></aside><section class="consult" id="consult" aria-label="AIに相談" hidden></section><div class="ms-main"><p class="flag warn long review-lock" id="reviewLockBanner" role="status" hidden></p><div class="ms-host" id="msHost" aria-busy="true"></div><button type="button" class="term-tag" id="termTag" hidden></button>${renderToolStrip()}<div class="aloud-bar" id="aloudBar" role="status" hidden><p class="aloud-now" id="aloudNow"></p><button type="button" id="aloudFlag">⚑ 気になる箇所</button><button type="button" id="aloudResume" hidden>続ける</button><button type="button" class="primary" id="aloudStop">止める</button></div></div></div><div class="term-sheet" id="termSheet" role="dialog" aria-labelledby="termSheetTitle" hidden><div class="term-sheet-head"><h2 id="termSheetTitle"></h2><button type="button" class="appbar-action" id="termSheetClose">閉じる</button></div><p id="termSheetSummary"></p><a class="term-sheet-open" id="termSheetOpen" hidden>資料を開く</a><ol class="term-hits" id="termSheetHits"></ol></div>`;
  // 上のバーの［校正］（2026-12-14 作者の頼み「エディターの上部に校正ボタンが欲しいです。まとめて実行系です」・答え「案の2」）。
  // 窓で「この話／作品全体」と校正の印を選び、まとめ実行の画面へ。AI が使えない校正は灰色（印は残す。`proofreadSuite.ts`）
  if (options.runSuite) {
    const runSuite = options.runSuite;
    const suite = document.createElement("button");
    suite.className = "appbar-action";
    suite.id = "episodeProofread";
    suite.textContent = "校正";
    suite.addEventListener("click", async () => {
      const ids = ["typo", "proofread", "ijidokun", "deviation", "contradiction"] as const;
      const blocks = options.aiBlocks ? await options.aiBlocks(ids).catch(() => new Map<AiAction, AiBlock>()) : new Map<AiAction, AiBlock>();
      if (destroyed) return;
      const answer = await openSuiteSheet(new Set<SuiteCheckId>(ids.filter((id) => blocks.has(id))));
      if (destroyed || !answer) return;
      if (answer.kind === "run") return runSuite();
      // 灰色の校正を押した：その場でもう一度確かめ、使えれば窓を開き直す。使えなければ訳と［AIの設定］（［…］と同じ）
      const check = options.aiBlocks;
      if (check) void pressAiOff(answer.check, async () => (await check([answer.check])).get(answer.check), () => suite.click());
    });
    screen.querySelector<HTMLElement>(".appbar")!.appendChild(suite);
  }
  // 上のバーの右に押し口を入れる。［一覧］は中・広い段だけ（CSS で出す）
  const sideToggle = document.createElement("button");
  sideToggle.className = "appbar-action ms-side-toggle";
  sideToggle.id = "sideToggle";
  sideToggle.textContent = "一覧";
  /*
    中の段（600〜839）では、［提案］を開いているあいだ一覧を引っこめ、本文と右の面を半分ずつ並べる（2026-12-26 作者の答え
    「案1：本文と右の欄を半分ずつ」D0061。重ねると本文がほとんど見えなかった）。引っこめるのは CSS で、一覧を開いているかの
    覚えは変えない（右の面を閉じるか、広い段へ回せば戻る）。［一覧］の印は、いま見えているかに合わせる
  */
  const layout = screen.querySelector<HTMLElement>("#msLayout")!;
  const midTier = globalThis.matchMedia?.("(min-width: 600px) and (max-width: 839.98px)");
  const boardHidesSide = () => midTier?.matches === true && layout.dataset.board === "open";
  const paintSideToggle = () => {
    const shown = layout.dataset.side === "open" && !boardHidesSide();
    if (sideToggle.getAttribute("aria-pressed") === String(shown)) return;
    sideToggle.setAttribute("aria-pressed", String(shown));
    // 隠れているあいだは一覧を送れない（送った所も頭へ戻る）ので、出したときに、開いている話を見える所へ
    const side = screen.querySelector<HTMLElement>("#msSide")!;
    const current = shown ? side.querySelector<HTMLElement>('[aria-current="page"]') : null;
    if (current) revealInBox(side, current, side.querySelector<HTMLElement>(".ms-side-head"));
  };
  const setBoardOpen = (open: boolean) => {
    boardToggle.setAttribute("aria-pressed", String(open));
    layout.dataset.board = open ? "open" : "closed";
    writeBoardOpen(open);
    if (open) paintBoard();
    paintSideToggle();
  };
  midTier?.addEventListener("change", paintSideToggle);
  sideToggle.addEventListener("click", () => {
    const open = sideToggle.getAttribute("aria-pressed") !== "true";
    layout.dataset.side = open ? "open" : "closed";
    writeSideOpen(open);
    // 中の段で右の面が一覧の場所を使っていれば、右の面を閉じて入れ替える
    if (open && boardHidesSide()) setBoardOpen(false);
    else paintSideToggle();
  });
  screen.querySelector<HTMLElement>(".appbar")!.appendChild(sideToggle);
  // 一覧の頭の［たたむ］（2026-11-19 夜 作者の頼み「話の一覧をたためるように」。上のバーの［一覧］だけでは、たためると
  // 気づきにくかった）。開き直すのは上のバーの［一覧］。中身は `shell.ts` が後から入れるので、押されたのを一覧の枠で拾う
  screen.querySelector<HTMLElement>("#msSide")!.addEventListener("click", (e) => {
    if (!(e.target as Element).closest(".ms-side-fold")) return;
    if (sideToggle.getAttribute("aria-pressed") === "true") sideToggle.click();
  });
  // ［提案］：右の板。設計書 4.3。広い段では左の一覧とは別々に畳む。中の段では一覧と入れ替わる
  const boardToggle = document.createElement("button");
  boardToggle.className = "appbar-action ms-side-toggle";
  boardToggle.id = "boardToggle";
  boardToggle.textContent = "提案";
  boardToggle.setAttribute("aria-pressed", String(boardOpen));
  boardToggle.addEventListener("click", () => setBoardOpen(boardToggle.getAttribute("aria-pressed") !== "true"));
  paintSideToggle();
  screen.querySelector<HTMLElement>(".appbar")!.appendChild(boardToggle);
  const toggle = document.createElement("button");
  toggle.className = "appbar-action";
  toggle.id = "orientToggle";
  toggle.textContent = orientationButtonLabel(orientation);
  // 押しても欄の焦点とカーソルを外さない（道具帯と同じ）。崩れたときに横へ移って、そのまま続けて打てるように
  // （2026-11-19 AQUOS：変換中に押すと、字と位置は残ったが焦点が押し口へ移り、キーボードが閉じた）
  toggle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    // iOS は、このあと（指を離したとき）欄から焦点を外す。押した時点で書いていたかを覚えておく
    editorFocusedAtPress = document.getElementById("msEditor")?.contains(document.activeElement) ?? false;
  });
  screen.querySelector<HTMLElement>(".appbar")!.appendChild(toggle);
  // ［…］：この話の操作（設計書 4.4・4.4.2「走らせる入口は話の長押しと［…］」）。作ってあるものだけ並べる（いまは AI の3つ）
  // 書き出し（投稿サイト向けの本文を写す）はいつも出す（2026-11-19 夜 作者の決定）
  {
    const { runAi, newEpisode, newChapter } = options;
    const more = document.createElement("button");
    more.className = "appbar-action";
    more.id = "episodeMore";
    more.setAttribute("aria-label", "この話の操作");
    more.textContent = "…";
    more.addEventListener("click", async () => {
      // ［投稿の印］は投稿先を登録した作品でだけ出す（2026-11-29 作者の答え「投稿先の登録が無い作品では出さない」）。
      // 台帳が読めない・壊れているときは出す（押すと訳を知らせる）
      const posting = options.workRoot ? await readPostingMark(store, options.workRoot, path, caretLine()).catch(() => ({ kind: "blocked" as const })) : { kind: "none" as const };
      const blocks = runAi && options.aiBlocks ? await options.aiBlocks(["typo", "proofread", "ijidokun", "deviation", "contradiction", "foreshadow", "resolution", "synopsis", "consult"]).catch(() => new Map<AiAction, AiBlock>()) : new Map<AiAction, AiBlock>();
      if (destroyed) return;
      // 編集部の作品では、本文や作品のファイルを書き換える項目を灰色にし、押すと訳を出す（消さない。設計書 13.1。本体の EDITOR_ALLOWED の考え）
      const writes = readOnly;
      void chooseFrom([
        ...(newEpisode ? [{ id: "newEpisode", label: "新しい話", off: writes }] : []),
        ...(newChapter ? [{ id: "newChapter", label: "章の追加", off: writes }] : []),
        { id: "export", label: "書き出し" },
        ...(posting.kind !== "none" ? [{ id: "posted", label: "投稿の印", off: writes }] : []),
        { id: "aloud", label: "読み上げ" },
        // 本文も設定も書き換えないので、編集部の作品でも使える
        ...(consultPanel ? [{ id: "consult", label: "AIに相談", off: blocks.has("consult") }] : []),
        // 編集部の作品では、本文に書かずに作者への提案として置く（4. 修正提案・メモ。設計書 13.4。本体の 5.6.1.1）
        ...(writes ? [{ id: "handEdit", label: "修正提案" }, { id: "handMemo", label: "メモ" }] : []),
        ...(runAi
          ? [
              // 編集部の作品でも走らせられる（3. 機械による検出。指摘は本文に当てず、提案として置く。設計書 13.4）
              { id: "typo", label: "誤字脱字", off: blocks.has("typo") },
              { id: "proofread", label: "推敲", off: blocks.has("proofread") },
              { id: "ijidokun", label: "異字同訓", off: blocks.has("ijidokun") },
              { id: "deviation", label: "プロット逸脱", off: blocks.has("deviation") },
              { id: "contradiction", label: "矛盾検知", off: blocks.has("contradiction") },
              { id: "foreshadow", label: "伏線検知", off: blocks.has("foreshadow") },
              { id: "resolution", label: "伏線回収確認", off: blocks.has("resolution") },
              { id: "synopsis", label: "あらすじ", off: writes || blocks.has("synopsis") },
            ]
          : []),
      ]).then((picked) => {
        if (picked === "handEdit" || picked === "handMemo") return void placeHandFlow(picked === "handMemo" ? "memo" : "edit");
        const detection = picked === "typo" || picked === "proofread" || picked === "ijidokun" || picked === "deviation" || picked === "contradiction" || picked === "foreshadow" || picked === "resolution";
        if (writes && picked !== undefined && picked !== "export" && picked !== "aloud" && picked !== "consult" && !detection) return options.toast(EDITOR_BLOCKED_TEXT);
        if (picked === "newEpisode") newEpisode?.();
        if (picked === "newChapter") newChapter?.();
        if (picked === "export") void exportForPosting();
        if (picked === "posted") void markPostedFlow();
        if (picked === "aloud") void startAloud();
        if (picked === "consult") startConsult(blocks.has("consult"));
        if (picked === "typo" || picked === "proofread" || picked === "ijidokun" || picked === "deviation" || picked === "contradiction" || picked === "foreshadow" || picked === "resolution" || picked === "synopsis") {
          // 灰色なら、その場でもう一度確かめ、使えればそのまま始める（`aiReach.ts`）
          if (blocks.has(picked) && options.aiBlocks) {
            const check = options.aiBlocks;
            void pressAiOff(picked, async () => (await check([picked])).get(picked), () => runAi?.(picked));
          } else runAi?.(picked);
        }
      });
    });
    screen.querySelector<HTMLElement>(".appbar")!.appendChild(more);
  }
  // 単話プロットを書きながら見る（2026-12-12 作者の答え「案A と C の複合」。`episodePlotStrip.ts`・引継ぎ書 318章）。読むだけ
  const plotStrip = mountEpisodePlotStrip(screen, {
    editorFocused: () => document.getElementById("msEditor")?.contains(document.activeElement) ?? false,
    refocus: () => pane?.refocus?.(),
  });
  const stateEl = screen.querySelector<HTMLElement>("#saveState")!;
  const host = screen.querySelector<HTMLElement>("#msHost")!;
  // 2本指で広げる・つまむと、本文の字の大きさが変わる（設計書 5.2。端末ごとに覚える）
  const stopPinch = watchPinchSize(host);
  // 横向きの電話でキーボードが出たら自動で横書き、閉じると作者の選びへ戻す（2026-11-19 夜 作者の決定、案2）
  const stopLandscapeKeyboard = watchLandscapeKeyboard({
    host,
    apply(horizontal) {
      autoHorizontal = horizontal;
      pane?.setOrientation(shownOrientation());
    },
    // 見える所がとても低いあいだは、上のバーも道具帯も隠す（2026-11-20 夜 作者の答え。CSS の `:root[data-kb-bare]`）
    bare(on) {
      if (on) document.documentElement.dataset.kbBare = "on";
      else delete document.documentElement.dataset.kbBare;
    },
  });
  // 空いた所（一覧の側・上のバーの余白など）を押したら、欄の焦点を外してキーボードを閉じる（2026-11-20 iPhone 17
  // シミュレーターの T7：横向きの iPhone のキーボードには閉じるキーが無く、空いた所を押しても閉じなかった。iOS は焦点の
  // 取れない所を押しても焦点を外さない）。欄の中・ボタンや入力の欄・引き出しの中は外さない。
  // 電話だけ（iPad のキーボードには閉じるキーがある。横の板の提案の字を押して焦点が外れないように）。
  // click では見ない：iOS は押せる物に見えない所では click を送らないことがあり、0.1.128 のシミュレーターで閉じなかった。
  // 押した（pointerdown）所で決め、その場で離した（pointerup。送ったのではない）ときに外す。押した字は離すまでに
  // 欄が描き直して外れることがある（受け口の作り）ので、押した所は押したときに読む
  let blankPress: { x: number; y: number; id: number } | undefined;
  /**
   * 押した所が空いた所か。画面の中で欄・ボタンなどでない所、または画面の外の body・html（0.1.129 のシミュレーターの T7：
   * キーボードが出ていると、一覧の下の空きが画面の要素の外〈body〉になることがあり、画面で拾う作りでは閉じなかった見込み）。
   * 画面の外のほかの物（引き出し・問いの窓・知らせ）は空いた所にしない
   */
  const isBlank = (target: Element): boolean => {
    if (target === document.body || target === document.documentElement) return true;
    if (!screen.contains(target)) return false;
    return !host.contains(target) && target.closest(KEEPS_EDITOR_FOCUS) === null;
  };
  const onBlankDown = (e: PointerEvent) => {
    blankPress = undefined;
    if (Math.min(window.screen.width, window.screen.height) >= PHONE_SHORT_SIDE) return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !host.contains(active)) return;
    const target = e.target instanceof Element ? e.target : document.body;
    const blank = isBlank(target);
    traceTouch(`blank-down ${target.tagName.toLowerCase()}${target.id ? `#${target.id}` : ""} blank=${blank} at=${Math.round(e.clientX)},${Math.round(e.clientY)}`);
    if (blank) blankPress = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onBlankUp = (e: PointerEvent) => {
    const press = blankPress;
    blankPress = undefined;
    if (!press || press.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y) > BLANK_TAP_MOVE_PX;
    const active = document.activeElement;
    traceTouch(`blank-up moved=${moved} focus=${active instanceof HTMLElement && host.contains(active)}`);
    if (moved || !(active instanceof HTMLElement) || !host.contains(active)) return;
    active.blur();
  };
  const onBlankCancel = () => {
    if (blankPress) traceTouch("blank-cancel");
    blankPress = undefined;
  };
  // キーボードが出ていて見える所が低いあいだ（`data-compact`）、一覧・横の板を指で送っても画面全体がずれないように
  // （2026-11-20 iPhone 17 シミュレーター 0.1.130。`scrollChainLock.ts`）
  const stopScrollChainLock = lockScrollChain(
    [screen.querySelector<HTMLElement>("#msSide")!, screen.querySelector<HTMLElement>("#msBoard")!],
    () => document.documentElement.dataset.compact === "on"
  );
  // キーボードが出ているとき、一覧と横の板の下の端を見える所の下の端に（2026-11-20 iPhone 17 シミュレーター 0.1.131：末の話が
  // キーボードの下に隠れた。`fitToVisible.ts`）
  const stopFits = ["#msSide", "#msBoard"].map((id) =>
    fitToVisible(screen.querySelector<HTMLElement>(id)!, () => document.documentElement.dataset.compact === "on")
  );
  const stopSideFit = () => {
    for (const stop of stopFits) stop();
  };
  document.addEventListener("pointerdown", onBlankDown, true);
  document.addEventListener("pointerup", onBlankUp, true);
  document.addEventListener("pointercancel", onBlankCancel, true);
  const stopBlankTap = () => {
    document.removeEventListener("pointerdown", onBlankDown, true);
    document.removeEventListener("pointerup", onBlankUp, true);
    document.removeEventListener("pointercancel", onBlankCancel, true);
  };
  let session: EpisodeSession | undefined;
  let pane: WritingPane | undefined;
  /**
   * 用語の色（設計書 5.7）：作品の設定資料から語を作り、欄が出てから色を付ける。読むのは画面を開いて1回。
   * 設定が読めなくても色が無いだけで、書くのは止めない（本体の TermHighlighter と同じ）。`設定/` へは書かない
   */
  let termFinder:
    | Promise<
        | {
            find: TermFinder;
            at: (text: string, offset: number) => TermEntry | undefined;
            onChar: (text: string, charIndex: number) => TermEntry | undefined;
            entries: TermEntry[];
          }
        | undefined
      >
    | undefined;
  let termEntries: TermEntry[] = [];
  let dictionary: Promise<DictionaryEntry[]> | undefined;
  const applyWorkTerms = () => {
    if (!options.workRoot || !pane?.setTerms) return;
    const root = options.workRoot;
    termFinder ??= (async () => {
      try {
        const layout = await readWorkLayout(store, root);
        // シリーズでつないだ作品の語は自分の語の後ろに積む（同じ所では先に入った自分の資料が勝つ。本体と同じ）
        const own = (await readWorkTerms(store, layout.settings)).entries;
        const entries = [...own, ...(await readSeriesTerms(store, root))];
        return { find: termFinderFrom(entries), at: termAtFrom(entries), onChar: termOnCharFrom(entries), entries };
      } catch {
        return undefined;
      }
    })();
    const target = pane;
    void termFinder.then((terms) => {
      if (terms && pane === target && options.stillHere()) {
        target.setTerms?.(terms.find);
        termAt = terms.at;
        termOnChar = terms.onChar;
        termEntries = terms.entries;
      }
    });
    if (!target.setDictionary) return;
    dictionary ??= readWorkLayout(store, root).then((layout) => readWorkDictionary(store, layout.settings)).catch(() => []);
    void dictionary.then((entries) => {
      if (pane !== target || !options.stillHere()) return;
      target.setDictionary?.(entries);
      void workUidOf(store, root).then(async (work) => {
        // 番号を調べるあいだに別の作品へ移っていたら渡さない（前の作品の語で変換し、学習も前の作品へ入る。引継ぎ書 450章）
        if (pane !== target || !options.stillHere()) return;
        await keyboardConversion().setWork(work, entries);
        if (!options.learning || (await keyboardConversion().open()) !== "ready") return;
        const text = target.value();
        await options.learning.opened(root, () => pane === target && options.stillHere() && target.value() === text && !document.querySelector(".dialog-backdrop"));
      });
    });
  };
  /**
   * **色の付いた名前を押したときの札**（設計書 5.7【決定】2026-11-15 作者「下に小さい札だけ出す」）。
   * 名前を押すと原稿の下に細い札（「灯（人物）›」）だけを出し、資料はすぐには開かない（カーソルを置くつもりで押しても
   * 原稿が隠れない）。札を押すと資料の紹介を出す（狭い段は下から半分の高さ、中・広い段は右から半分の幅。CSS で切り替え）。
   * 追いかけるのは押したときだけ（打鍵・矢印キーでは追いかけない）。変換中は動かさない。欄の DOM は書き換えない
   */
  let termAt: ((text: string, offset: number) => TermEntry | undefined) | undefined;
  let termOnChar: ((text: string, charIndex: number) => TermEntry | undefined) | undefined;
  let tagged: TermEntry | undefined;
  let composing = false;
  const tag = screen.querySelector<HTMLButtonElement>("#termTag")!;
  const sheet = screen.querySelector<HTMLElement>("#termSheet")!;
  const hideTag = () => {
    tagged = undefined;
    tag.hidden = true;
  };
  const closeSheet = () => {
    sheet.hidden = true;
  };
  // 変換が始まったら札は閉じる（2026-11-18 iPad mini シミュレーター 0.1.86 の試し6：変換中も札が残った）
  host.addEventListener("compositionstart", () => {
    composing = true;
    hideTag();
  });
  host.addEventListener("compositionend", () => (composing = false));
  /*
    押したあとのカーソルで札を出す。pointerup と click の両方で見る：
    - 右の線の欄は押したときに字を描き直すので、押した字が入れ替わり click が欄に届かない（pointerup で見る）
    - 左の線の欄（textarea）は、まだ焦点が無いときの1回目の押しで、pointerup のあとに焦点が来てカーソルが動く
      （2026-11-17 AQUOS：pointerup 97ms・焦点とカーソル 101ms・click 106ms。pointerup だけでは前のカーソルで見て、
      札が出なかった）。click はカーソルが動いたあとに来る
  */
  const checkTag = () => {
    if (composing || !termAt || !pane) return;
    const target = pane;
    const before = target.value();
    setTimeout(() => {
      // 待つあいだに打った字があれば出さない（打つと札は消す）
      if (pane !== target || composing || !termAt || target.value() !== before) return;
      const { start, end } = target.selection();
      // 右の線の欄は、指の下の字で決める（名前の直後＝字と字の境を押しても、名前を押したことにしない）
      const pressed = target.pressedChar?.();
      const entry =
        start !== end ? undefined : pressed === undefined ? termAt(target.value(), start) : pressed === null ? undefined : termOnChar?.(target.value(), pressed);
      if (!entry) return hideTag();
      tagged = entry;
      tag.textContent = `${termTagLabel(entry)} ›`;
      tag.dataset.kind = entry.kind;
      tag.hidden = false;
    }, 0);
  };
  host.addEventListener("pointerup", checkTag);
  host.addEventListener("click", checkTag);
  tag.addEventListener("click", () => {
    if (!tagged) return;
    // 広い段で横の板を開いていれば、板の［資料］に出す（設計書 4.3・5.7「広い段：横の板の［資料］がその項目に切り替わる」）。
    // ほかは右からの引き出し（いままでどおり）。紹介と行の並べ方・飛び方は同じ部品
    placeSheet(boardIsWide());
    if (boardIsWide()) showBoardTab("term");
    sheet.querySelector("#termSheetTitle")!.textContent = termTagLabel(tagged);
    const summary = sheet.querySelector<HTMLElement>("#termSheetSummary")!;
    summary.textContent = tagged.summary ?? "";
    summary.hidden = !tagged.summary;
    // 設定資料（E）の1件へ（読むだけ）。シリーズでつないだ作品の語（id が series: で始まる）は自分の資料ではないので出さない
    const open = sheet.querySelector<HTMLAnchorElement>("#termSheetOpen")!;
    const own = options.workRoot !== undefined && !tagged.id.startsWith("series:");
    open.hidden = !own;
    if (own) open.href = materialsHash(options.workRoot, tagged.kind, tagged.id);
    else open.removeAttribute("href");
    sheet.hidden = false;
    void listOccurrences(tagged);
  });
  /**
   * 名前が出る話と行（設計書 5.7「資料の側からは、その名前が出る話と行を並べ、押すとその場所へ飛ぶ」）。
   * 開いている話は欄の字（保存前の書きかけも）で、ほかの話は置き場の字で探す。読めない話は飛ばす
   */
  const hitsEl = sheet.querySelector<HTMLOListElement>("#termSheetHits")!;
  let occurrenceRun = 0;
  const listOccurrences = async (entry: TermEntry) => {
    const run = ++occurrenceRun;
    hitsEl.innerHTML = "";
    hitsEl.setAttribute("aria-busy", "true");
    const root = options.workRoot;
    const docs: { path: string; text: string; label: string }[] = [];
    if (root) {
      try {
        for (const episode of (await scanWorkFolder(store, root)).episodes) {
          const episodePath = toStorePath(episode.filePath);
          if (!episodePath) continue;
          const label = episodeScreenTitle(episodePath);
          if (episodePath === path && pane) docs.push({ path: episodePath, text: pane.value(), label });
          else {
            try {
              docs.push({ path: episodePath, text: (await readTextFile(store, episodePath)).text, label });
            } catch {
              /* 読めない話は飛ばす */
            }
          }
        }
      } catch {
        /* 作品が読めなければ、並べないだけ */
      }
    }
    if (run !== occurrenceRun || sheet.hidden) return;
    const labels = new Map(docs.map((doc) => [doc.path, doc.label]));
    const { hits, more } = findTermOccurrences(termEntries, entry.id, docs);
    hitsEl.innerHTML =
      hits
        .map(
          (hit) =>
            `<li><button type="button" data-hit-path="${escapeHtml(hit.path)}" data-hit-offset="${hit.offset}"><span class="term-hit-where">${escapeHtml(labels.get(hit.path) ?? "")}・${hit.line}行</span><span class="term-hit-line">${escapeHtml(hit.excerpt)}</span></button></li>`
        )
        .join("") + (more ? `<li class="term-hits-more">…</li>` : "");
    hitsEl.removeAttribute("aria-busy");
  };
  hitsEl.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-hit-path]");
    if (!button) return;
    const target = button.dataset.hitPath!;
    const offset = Number(button.dataset.hitOffset);
    closeSheet();
    hideTag();
    if (target === path) pane?.placeCaret(offset);
    else options.openEpisodeAt?.(target, offset);
  });
  sheet.querySelector("#termSheetClose")!.addEventListener("click", closeSheet);
  let destroyed = false;
  /*
    AIに相談（2026-12-23 作者の答え。`consultPanel.ts`）。入口は、字を選んだときの帯（右傍線の欄だけにある）と［…］。
    どちらから開いても、欄で選んでいる所があればそこについて聞く
  */
  const consultPanel =
    options.consult && options.workRoot
      ? mountConsultPanel(screen.querySelector<HTMLElement>("#consult")!, {
          ...options.consult,
          store,
          root: options.workRoot,
          path,
          placeLabel: episodeScreenTitle(path),
          source: () => {
            if (!pane) return undefined;
            return { text: pane.value(), ...pane.selection() };
          },
          settle: () => pane?.settleHeld?.(),
          toast: options.toast,
          onToggle: (open) => {
            screen.querySelector<HTMLElement>("#msLayout")!.dataset.consult = open ? "open" : "closed";
            showChosen();
          },
        })
      : undefined;
  /** 相談を開いているあいだ、本文の欄から焦点が外れても、選んだ所が見えるようにする */
  function showChosen(): void {
    const range = pane?.selection();
    const show = !destroyed && screen.querySelector<HTMLElement>("#msLayout")!.dataset.consult === "open" && !host.contains(document.activeElement);
    pane?.markChosen?.(show && range && range.start !== range.end ? range : null);
  }
  host.addEventListener("focusin", showChosen);
  // 焦点の行き先が決まってから見る
  host.addEventListener("focusout", () => setTimeout(showChosen, 0));
  const openConsult = () => {
    if (destroyed || !pane || !consultPanel) return;
    closeSheet();
    hideTag();
    // 変換中の字を確定し、キーボードを閉じる（相談の画面が隠れないように）
    if (document.activeElement instanceof HTMLElement && host.contains(document.activeElement)) document.activeElement.blur();
    consultPanel.open();
  };
  /** 灰色なら、その場でもう一度確かめ、使えればそのまま開く（`aiReach.ts`） */
  const startConsult = (off: boolean) => {
    const check = options.aiBlocks;
    if (off && check) void pressAiOff("consult", async () => (await check(["consult"])).get("consult"), openConsult);
    else openConsult();
  };
  /** 押し口のうち、いま使うほう：選んだ所の近くの帯（右傍線の欄）が在ればそれ、無ければ道具帯 */
  const consultButton = () => host.querySelector<HTMLElement>('[data-band="consult"]') ?? screen.querySelector<HTMLElement>('#msTools [data-tool="consult"]');
  /** ［AIに相談］の押し口を出し、AI が使えなければ灰色にする（開いたとき・つながりが替わったとき） */
  const markConsultBand = () => {
    const button = consultButton();
    if (!button) return;
    if (consultPanel) button.hidden = false;
    if (!options.aiBlocks) return;
    void options.aiBlocks(["consult"]).then(
      (blocks) => markAiOff(button, blocks.has("consult")),
      () => undefined
    );
  };
  window.addEventListener("online", markConsultBand);
  window.addEventListener("offline", markConsultBand);
  let history = new UndoHistory();
  /** 取り消しの手を積むための、ひとつ前の本文 */
  let shown = "";
  /** `shown` に在る、中身の無い記号の真ん中（取り消しの手に添える） */
  let shownPair: number | undefined;
  const strip = screen.querySelector<HTMLElement>("#msTools")!;
  const button = (id: ToolId) => strip.querySelector<HTMLButtonElement>(`[data-tool="${id}"]`)!;
  /** note の記事：付いている書式のボタンを青くする（打つたび・カーソルが動くたびに呼ばれるので、次の描画で1回だけ） */
  let noteFrame = 0;
  const formatsNow = () => (pane ? noteFormatsAt(pane.value(), pane.selection(), notationModeFor(path), noteMarkers, pane.emptyPair?.()) : new Set<NoteFormatRequest>());
  const markNoteSoon = () => {
    if (!noteArticle || strip.hidden) return;
    cancelAnimationFrame(noteFrame);
    noteFrame = requestAnimationFrame(() => {
      if (pane && !pane.composing?.()) markNoteTools(strip, formatsNow());
    });
  };
  document.addEventListener("selectionchange", markNoteSoon);
  let closeHeadingMenu: (() => void) | undefined;
  const refreshTools = () => {
    button("undo").disabled = !history.canUndo();
    button("redo").disabled = !history.canRedo();
    strip.querySelector<HTMLElement>("[data-own-keyboard]")!.hidden = !wantsOwnKeyboard(globalThis.localStorage) || usesOwnKeyboard(globalThis.localStorage) || wantsSeeingPane(globalThis.localStorage);
    markNoteSoon();
  };
  const onEdit = (text: string, kind: "type" | "other", word?: number) => {
    hideTag();
    const pair = pane?.emptyPair?.();
    history.record(shown, text, kind, Date.now(), shownPair, pair, word);
    shownPair = pair;
    shown = text;
    session?.edit(pane?.stored?.(text) ?? text);
    refreshTools();
    repaintBoardSoon();
    // プロットを原稿に重ねているあいだに本文が変わったら、原稿へ戻す（見えない所へ字が入り続けないように）
    plotStrip.textChanged();
  };
  // 押しても欄の焦点と選んだ範囲を外さない（選んだ字に振るため）
  // iOS は、止めても指を離したときに焦点を外し、キーボードが閉じる（2026-12-25 Mac の iPad mini シミュレーター。引継ぎ書 387章）。
  // 押した時点で書いていたかを覚えておき、道具が済んだら戻す（板の札と同じ）。
  // **変換中だったら戻さない**：押した操作のうちに戻すと、iOS の変換が前の読みを持ったまま続き、次に打った字が画面にもファイルにも
  // 出なかった（2026-12-26 Mac のシミュレーター）。キーボードは閉じるが、字は1度だけ残る
  let writingAtToolPress = false;
  strip.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    writingAtToolPress = host.contains(document.activeElement) && !(pane?.composing?.() ?? false);
    pane?.pressStart?.();
  });
  /*
    右の板の［提案］（設計書 4.3「横の板は［提案］［資料］［メモ］のタブで切り替える。指摘の場所へ、横の板から飛べる」）。
    いまは［提案］だけ（資料は札と紹介、メモはまだ無い）。この話の指摘だけを並べる。
    **［採る］は欄の本文を書き換える**（ファイルへ直に書かない。直に書くと、開いている書きかけと食い違い、
    自動保存が「外で変わった」で止まる）。欄の書き換えは取り消しに積まれ、自動保存が書く。
    行を押すとその行の頭へカーソルを置く
  */
  const boardBody = screen.querySelector<HTMLElement>("#msBoardBody")!;
  const boardTerm = screen.querySelector<HTMLElement>("#msBoardTerm")!;
  const sheetHome = sheet.parentElement!;
  /** 広い段（840dp 以上）で横の板を開いているか */
  const boardIsWide = () =>
    // 相談を並べているあいだは板を引っこめている（板へ入れると、紹介がどこにも見えない）
    screen.querySelector<HTMLElement>("#msLayout")!.dataset.consult !== "open" &&
    screen.querySelector<HTMLElement>("#msLayout")!.dataset.board === "open" && globalThis.matchMedia?.("(min-width: 840px)").matches === true;
  /** 紹介を板の［資料］へ入れるか、もとの引き出しへ戻す */
  const placeSheet = (inBoard: boolean) => {
    const parent = inBoard ? boardTerm : sheetHome;
    if (sheet.parentElement !== parent) parent.appendChild(sheet);
    sheet.classList.toggle("in-board", inBoard);
  };
  const boardPlot = screen.querySelector<HTMLElement>("#msBoardPlot")!;
  const showBoardTab = (tab: "proposals" | "term" | "plot") => {
    for (const button of screen.querySelectorAll<HTMLElement>("[data-board-tab]")) button.setAttribute("aria-pressed", String(button.dataset.boardTab === tab));
    boardBody.hidden = tab !== "proposals";
    boardTerm.hidden = tab !== "term";
    boardPlot.hidden = tab !== "plot";
    if (tab === "proposals") paintBoard();
    if (tab === "plot") paintPlotTab();
  };
  // 札を押しても欄の焦点を外さない（キーボードが下がり、欄の大きさが変わった。2026-12-19 Mac の iPad mini シミュレーター・336章）。
  // iOS は指を離すと焦点を外すことがあるので、押す前に書いていて外れたときだけ戻す（`episodePlotStrip.ts` と同じ）
  const boardTabs = screen.querySelector<HTMLElement>(".board-tabs")!;
  let writingAtBoardPress = false;
  boardTabs.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    writingAtBoardPress = host.contains(document.activeElement);
  });
  boardTabs.addEventListener("click", (event) => {
    const tab = (event.target as HTMLElement).closest<HTMLElement>("[data-board-tab]")?.dataset.boardTab;
    if (tab === "proposals" || tab === "term" || tab === "plot") showBoardTab(tab);
    if (writingAtBoardPress && !host.contains(document.activeElement)) pane?.refocus?.();
    writingAtBoardPress = false;
  });
  /*
    単話プロット（2026-12-12。`episodePlotView.ts`・引継ぎ書 318章）：開いたときに1回読み、合本ならカーソルの話が替わったときに読み直す。
    電話の縦は帯と［プロット］（`plotStrip`）、中・広い段は板の［単話プロット］。読むだけ
  */
  let plotView: EpisodePlotView | undefined;
  let plotChapter: number | null | undefined;
  let plotGround: Promise<{ settings: string; scanned: EpisodeFile | undefined } | undefined> | undefined;
  const paintPlotTab = () => {
    if (plotView) boardPlot.innerHTML = renderEpisodePlotBody(plotView);
  };
  const loadPlot = async (): Promise<void> => {
    if (!options.workRoot || !pane) return;
    const root = options.workRoot;
    plotGround ??= (async () => {
      try {
        const layout = await readWorkLayout(store, root);
        const scanned = (await scanWorkFolder(store, root)).episodes.find((episode) => toStorePath(episode.filePath) === path);
        return { settings: layout.settings, scanned };
      } catch {
        return undefined;
      }
    })();
    const ground = await plotGround;
    if (!ground || destroyed || !pane) return;
    const chapter = manuscriptEpisodePlotChapter(path.slice(path.lastIndexOf("/") + 1), pane.value(), caretLine() ?? 1, ground.scanned);
    if (plotView !== undefined && chapter === plotChapter) return;
    plotChapter = chapter;
    const view = await readEpisodePlotView(store, ground.settings, chapter);
    if (destroyed || chapter !== plotChapter) return;
    plotView = view;
    plotStrip.show(view);
    paintPlotTab();
  };
  /** 合本はカーソルの話のプロットを出す。カーソルが止まってから見直す（打つたびに読まない） */
  let plotCaretTimer: ReturnType<typeof setTimeout> | undefined;
  const onPlotCaret = () => {
    if (plotView === undefined) return;
    clearTimeout(plotCaretTimer);
    plotCaretTimer = setTimeout(() => void loadPlot(), 500);
  };
  document.addEventListener("selectionchange", onPlotCaret);
  /*
    話ごとの最後のカーソルの位置（2026-12-18 作者の答え「最後の話をカーソル位置で」。`episodeCaret.ts`。引継ぎ書 331章）：
    カーソルが止まってから覚え、裏に回ったとき・離れるときはすぐ覚える。右傍線の欄は字をこの画面が描き、
    文書の selectionchange が来ないことがあるので、押し終わり・キーを離したとき・打ったときにも見る
  */
  let caretTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * 作者が欄で押す・打つ（か、前の所・飛んだ先へ置いた）までは覚えない。textarea は本文を入れるとカーソルが終わりへ行くので、
   * 開いて触らずに閉じただけで「終わり」を覚えてしまう（次に開くと終わりへ飛ぶ）
   */
  let caretTouched = false;
  const noteCaretNow = () => {
    clearTimeout(caretTimer);
    caretTimer = undefined;
    if (!caretTouched || !pane || !session || !options.workRoot) return;
    const { start } = pane.selection();
    rememberEpisodeCaret(globalThis.localStorage, options.workRoot, path, start, pane.value().length, Date.now());
  };
  const noteCaret = () => {
    if (!caretTouched) return;
    clearTimeout(caretTimer);
    caretTimer = setTimeout(noteCaretNow, 800);
  };
  /** 最後に欄を押した・打った時刻（記録のため。`caretTrace.ts`） */
  let caretTouchedAt = 0;
  const touchCaret = () => {
    caretTouched = true;
    caretTouchedAt = Date.now();
    noteCaret();
  };
  /*
    行を押してキーボードが出ると欄が縮み、縦書きの列が組み直されて、押した列が画面の外へ出ることがあった（2026-12-19 Mac の
    シミュレーターで左右とも。引継ぎ書 336章）。欄の大きさが変わったとき（キーボードの出入り・画面の回転）、焦点があって、
    作者がカーソルの所を離れて読んでいるのでなければ（`caretFollow.ts`）、カーソルの所を見せる。見えていれば送らない。
    離れて読んでいるなら、読んでいた所（見えていた頭の字）を見せる（横へ回すと、32〜40段目を読んでいたのが 10〜13段目に
    なった。2026-12-20 Mac のシミュレーター）
  */
  /** 押した所へこちらが置く前の位置（iOS。`textareaLongPress.ts`）。無ければ undefined */
  const pendingCaret = (el: HTMLElement) => (el.dataset.tapPending === undefined ? undefined : Number(el.dataset.tapPending));
  /** いまの並びで見ている欄の大きさ（違えば組み直しの途中。大きさが変わったための送りを、作者の送りと取り違えない） */
  let keptSize = "";
  const sizeOf = (el: HTMLElement) => `${el.clientWidth}x${el.clientHeight}`;
  /** こちらが送ったあとの送りの量 */
  let keptScroll = "";
  const scrollOf = (el: HTMLElement) => `${Math.round(el.scrollLeft)},${Math.round(el.scrollTop)}`;
  /** カーソルを離れて読んでいる所の頭の字（送りが止まったときに覚える） */
  let readingAt: KeepAnchor | undefined;
  /** 大きさが変わって、カーソルの所を見せ直すのを待っている（受付 T0126） */
  let reshowing = false;
  const follow = createCaretFollow({
    reading: (byHand) => {
      const el = host.querySelector<HTMLElement>("#msEditor");
      const measure = el && sizeOf(el) === keptSize ? readingMeasureOf(el) : undefined;
      readingAt = el && measure ? readReadingAnchor(el, measure, byHand ? undefined : readingAt) : undefined;
    },
    shown: () => {
      const el = host.querySelector<HTMLElement>("#msEditor");
      // 見せ直す前の1コマだけ外に在るのを、作者が離れて読んでいると取り違えない（取り違えると、次に大きさが変わったとき見失う）
      if (!el || reshowing || pendingCaret(el) !== undefined || sizeOf(el) !== keptSize) return undefined;
      const measure = keepMeasureOf(el);
      return measure ? caretSide(el, measure) === 0 : undefined;
    },
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (id) => window.clearTimeout(id),
  });
  const onFollowScroll = (event: Event) => {
    const el = event.target as HTMLElement | null;
    if (!el || el.id !== "msEditor" || sizeOf(el) !== keptSize || scrollOf(el) === keptScroll) return;
    keptScroll = "";
    follow.scrolled();
  };
  const onFollowRange = () => {
    if (!pane || !host.contains(document.activeElement)) return;
    const { start, end } = pane.selection();
    if (start !== end) follow.ranged();
  };
  const followEvents: [string, () => void][] = [
    [
      "pointerdown",
      () => {
        // 見張り（#msHost の大きさ）に出ずに欄だけが変わっていても、押す時の並びに合わせ直す
        const el = host.querySelector<HTMLElement>("#msEditor");
        if (el) keptSize = sizeOf(el);
        follow.down();
      },
    ],
    ["pointerup", follow.up],
    ["pointercancel", follow.moved],
    ["touchmove", follow.moved],
    ["wheel", follow.moved],
    ["keyup", follow.typed],
    ["input", follow.typed],
  ];
  for (const [type, fn] of followEvents) host.addEventListener(type, fn, { capture: true, passive: true });
  host.addEventListener("scroll", onFollowScroll, true);
  document.addEventListener("selectionchange", onFollowRange);
  let resizeFrame = 0;
  // 送り直した・しなかった訳と、そのあと誰が送ったかの記録（iOS だけ。336章）
  const trace = wantsIosTextareaFixes(Capacitor.getPlatform(), window.localStorage) ? watchCaretTrace(host, episodeLog) : undefined;
  const keepCaretOnResize = new ResizeObserver(() => {
    trace?.resized(caretTouchedAt ? Date.now() - caretTouchedAt : undefined);
    const now = host.querySelector<HTMLElement>("#msEditor");
    if (now) keptSize = sizeOf(now);
    cancelAnimationFrame(resizeFrame);
    reshowing = follow.on;
    if (!follow.on) {
      trace?.skipped(caretTouchedAt ? "カーソルの所を離れて読んでいる" : "まだ触っていない");
      if (!readingAt) return;
      resizeFrame = requestAnimationFrame(() => {
        const el = host.querySelector<HTMLElement>("#msEditor");
        const measure = el ? readingMeasureOf(el) : undefined;
        if (!el || !measure || follow.on) return;
        const sent = showKeepAnchor(el, measure, readingAt);
        if (sent.dx || sent.dy) keptScroll = scrollOf(el);
        trace?.kept(sent);
      });
      return;
    }
    resizeFrame = requestAnimationFrame(() => {
      reshowing = false;
      const el = host.querySelector<HTMLElement>("#msEditor");
      if (!el) return trace?.skipped("欄なし");
      // 焦点が無くても見せる：板を開け閉めするボタンを押すと焦点が外れ、そのあと欄の幅と高さが変わって、カーソルの所を
      // 見失った（2026-12-20 Mac の 0.9.43。［提案］を押すと表示が終わりまで飛んだ）。右の欄は、カーソルの印があるときだけ測れる
      if (!(el instanceof HTMLTextAreaElement) && !hasPaneMeasure(el) && !el.querySelector(".caret")) return trace?.skipped("カーソルの印なし");
      const measure = keepMeasureOf(el);
      if (!measure) return trace?.skipped("測れない");
      trace?.keeping();
      // 送り直しは記録の呼び出しの中に書かない（記録が無い端末では `?.` が中身ごと飛ばし、送り直さなくなる。E2E で見つけた）
      const sent = showKeepAnchor(el, measure, { offset: pendingCaret(el) ?? measure.caret(), place: "caret" });
      if (sent.dx || sent.dy) keptScroll = scrollOf(el);
      trace?.kept(sent);
    });
  });
  keepCaretOnResize.observe(host);
  const onCaretHidden = () => {
    if (document.visibilityState === "hidden") noteCaretNow();
  };
  document.addEventListener("selectionchange", noteCaret);
  document.addEventListener("visibilitychange", onCaretHidden);
  for (const type of ["pointerup", "keyup", "input"] as const) host.addEventListener(type, touchCaret, true);
  const stopCaretBackground = appBackground(noteCaretNow);
  // 変換中のまま裏に回った：右傍線の面の変換中の字は本文に無いので、控えにだけ書く（引継ぎ書 375章）
  const keepComposing = () => {
    const text = pane?.composing?.() ? pane.draftText?.() : undefined;
    if (text !== undefined && text !== pane?.value()) void session?.keepDraft(text);
  };
  const onComposingHidden = () => (document.visibilityState === "hidden" ? keepComposing() : session?.resumeDraft());
  document.addEventListener("visibilitychange", onComposingHidden);
  const stopComposingBackground = appBackground(keepComposing);
  const editorEl = () => host.querySelector<HTMLElement>("#msEditor");
  const logPane = (what: string) => {
    if (!pane) return;
    episodeLog(`${what} ${paneScrollLine(editorEl(), pane.selection().start, pane.value().length)}`);
  };
  const onLogVisibility = () => logPane(document.visibilityState === "hidden" ? "裏へ" : "前へ");
  document.addEventListener("visibilitychange", onLogVisibility);
  /** 縦書きの欄が縦に送られたら（ふつうは 0 のまま。329章の列の頭が切れる形）、0.5秒に1行まで */
  let lastVerticalTop = 0;
  let verticalLogAt = 0;
  const onPaneScroll = (event: Event) => {
    const el = event.target as HTMLElement | null;
    if (!el || el.id !== "msEditor" || !el.classList.contains("vertical")) return;
    const top = Math.round(el.scrollTop);
    if (top === lastVerticalTop) return;
    lastVerticalTop = top;
    const now = Date.now();
    if (now - verticalLogAt < 500) return;
    verticalLogAt = now;
    logPane("縦の送り");
  };
  host.addEventListener("scroll", onPaneScroll, true);
  /** ページごと送られたら（列の頭が上のバーの下に隠れる形。336章）、0.5秒に1行まで */
  let lastPageTop = 0;
  let pageLogAt = 0;
  const onPageScroll = () => {
    const top = Math.round(window.scrollY + (window.visualViewport?.offsetTop ?? 0));
    if (top === lastPageTop || Date.now() - pageLogAt < 500) return;
    lastPageTop = top;
    pageLogAt = Date.now();
    logPane("頁の送り");
  };
  window.addEventListener("scroll", onPageScroll, { passive: true });
  window.visualViewport?.addEventListener("scroll", onPageScroll);
  /*
    「校正・メモ」（2026-11-20 夜 作者の答え「本体と同じく位置の順に1列」。`noteBoard.ts`）：付箋は欄の本文から、編集者の提案は
    作品の台帳から（開いたときに1回読む）、AI の指摘は端末から。メモの印が読めない作品は付箋を出さない（本体と同じく、
    作者の選んだ印でない行を付箋と取り違えない）
  */
  let boardMarkers: MemoMarkers | undefined = DEFAULT_MEMO_MARKERS;
  let editorProposals: ProposalView[] = [];
  const relPath = options.workRoot && path.startsWith(`${options.workRoot}/`) ? path.slice(options.workRoot.length + 1) : path;
  const paintBoard = () => {
    const memos = boardMarkers && pane ? parseMemos(pane.value(), path, boardMarkers).filter((memo) => !memo.unclosed) : [];
    const mine = readProposals(globalThis.localStorage).filter((item) => item.path === path);
    // 手で直した指摘は出さない（`fixedByHand.ts`）。上に行を足したあとも、いまの行で並べる（押すとその行へ動く）
    const shownLines = pane ? pane.value().split("\n") : [];
    const ai = pane ? withoutFixed(mine, pane.value()).map((item) => ({ ...item, line: lineNow(item, shownLines) })) : mine;
    boardBody.innerHTML = renderNoteBoard(mergeNoteRows(memos, editorProposals, ai));
    // 編集部の作品では、AI の指摘は本文に当てず提案として置く（ボタンの名前もそう言う）
    if (readOnly) for (const button of boardBody.querySelectorAll<HTMLElement>("[data-accept]")) button.textContent = "提案に追加";
    // 編集者の提案の採否は作者の手（編集部の作品では出さない）
    if (readOnly) for (const actions of boardBody.querySelectorAll<HTMLElement>(".note-editor .proposal-actions")) actions.remove();
    // 伏線の台帳は作者の作品のもの。編集部の作品では登録しない
    if (readOnly) for (const button of boardBody.querySelectorAll<HTMLElement>("[data-foreshadow]")) button.remove();
    if (readOnly || !options.keepWord) for (const button of boardBody.querySelectorAll<HTMLElement>("[data-keep-word]")) button.remove();
  };
  paintBoard();
  if (options.workRoot) {
    const root = options.workRoot;
    void Promise.all([
      readWorkMemoMarkers(store, root).catch(() => undefined),
      readPendingEditorProposals(store, root, relPath),
    ]).then(([markers, editor]) => {
      boardMarkers = markers;
      editorProposals = editor;
      paintBoard();
    });
  }
  /** 打っているあいだの付箋の描き直し（少し待ってまとめて。板が見えていなければ描かない） */
  let boardRepaint: number | undefined;
  const repaintBoardSoon = () => {
    if (boardBody.hidden || boardBody.offsetParent === null) return;
    window.clearTimeout(boardRepaint);
    boardRepaint = window.setTimeout(paintBoard, 300);
  };
  /** 編集者の提案の採否を書いているあいだ（続けて押しても、2度当てない） */
  let deciding = false;
  let pressedAgain = false;
  boardBody.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    // 変換中なら、本文へ入りきってから押し直す（板が描き直されて押した所が無くなっていたら、何もしない）
    if (pane && !pressedAgain && typingOutsideText(pane)) {
      event.preventDefault();
      void settleTyping(pane).then(() => {
        if (!target.isConnected) return;
        // 押し直しは1度だけ
        pressedAgain = true;
        try {
          target.click();
        } finally {
          pressedAgain = false;
        }
      });
      return;
    }
    const all = readProposals(globalThis.localStorage);
    const dismiss = target.closest<HTMLElement>("[data-dismiss]")?.dataset.dismiss;
    if (dismiss) {
      void dismissProposal({ store, storage: globalThis.localStorage, toast: options.toast }, dismiss);
      return paintBoard();
    }
    // 直す字を指摘対象外に足す（本文と欄には触れない）
    const keep = target.closest<HTMLButtonElement>("[data-keep-word]");
    if (keep) {
      if (!options.keepWord) return;
      keep.disabled = true;
      void options.keepWord(keep.dataset.keepWord!).then(() => {
        if (!destroyed) paintBoard();
      });
      return;
    }
    // 編集者の提案の採否（設計書 13.5）：決定の行を台帳に足す。［採る］は本文のその所を替えてから（本文が変わっていて見つからなければ替えずに訳）
    const decide = target.closest<HTMLElement>("[data-editor-decide]");
    if (decide && pane && options.workRoot && !readOnly) {
      const status = decide.dataset.editorDecide as "accepted" | "rejected" | "read";
      // 校閲中の話：本文を替える［採る］は欄へ入れる前に断る（決定の行も足さない）。［見送る］［読んだ］は本文に触れない
      if (status === "accepted" && reviewLock) return void tell(reviewLock.refusal);
      const proposal = editorProposals.find((item) => item.id === decide.dataset.editorProposal);
      if (!proposal || deciding) return;
      const workRoot = options.workRoot;
      deciding = true;
      void (async () => {
        if (status === "accepted") {
          // 作品のメモの印を読み終えてから、そのときの本文で計算する（読むあいだに打った字を失わない）
          const markers = await acceptMarkersFor(store, workRoot, proposal);
          if (destroyed || !pane) return;
          if (reviewLock) return void tell(reviewLock.refusal);
          // 届いたときの行を探して当てる。同じ行の片方を先に採っていたら、控えから原文を付け替える（`sameLine.ts`。重なれば当てずに残す）
          pane.tidyBeforeLeave?.();
          const next = acceptProposalCarrying(path, proposal, proposal.time, pane.value(), markers);
          // 前の［採る］で直し終えていて、記録だけが残っているなら、当てずに下で記録する
          if (next.kind !== "applied" && !isAppliedUnrecorded(workRoot, proposal.id)) {
            if (next.kind === "overlap") return void tell(SAME_LINE_OVERLAP_REASON);
            if (next.kind === "configUnreadable") return void tell(CONFIG_UNREADABLE_REASON);
            if (next.kind === "unsureTarget") return void tell(UNSURE_TARGET_REASON);
            return void tell("本文が変わっていて、提案の箇所が見つかりません。［見送る］か、本文を直してから決めてください");
          }
          if (next.kind === "applied") {
            const caret = next.offset + proposal.suggestion.length;
            pane.apply({ text: next.text, selStart: caret, selEnd: caret });
            // 控えるのは、欄へ入ったのを確かめてから
            if (pane.value() === next.text) recordLineChange(path, next.change);
          }
        }
        const author = readGithubUser(globalThis.localStorage)?.login;
        await decideEditorProposal(store, workRoot, proposal.id, status, author);
        editorProposals = editorProposals.filter((item) => item.id !== proposal.id);
        paintBoard();
        options.toast(status === "accepted" ? "採りました" : status === "rejected" ? "見送りました" : "読んだ印を付けました");
      })()
        .catch(() => tell(decisionFailedText(workRoot, proposal.id)))
        .finally(() => {
          deciding = false;
        });
      return;
    }
    // 伏線の候補：台帳へ1件書く（本文と欄には触れない）
    const foreshadow = target.closest<HTMLButtonElement>("[data-foreshadow]");
    if (foreshadow) {
      foreshadow.disabled = true;
      void Promise.resolve(options.registerForeshadow?.(foreshadow.dataset.foreshadow!)).then(() => {
        if (!destroyed) paintBoard();
      });
      return;
    }
    const accept = target.closest<HTMLElement>("[data-accept]")?.dataset.accept;
    if (!pane) return;
    // 本文を替える前に、［太字］を押しただけの中身の無い記号を片づける（片づける場所が分からなくなり、原稿に残る）
    pane.tidyBeforeLeave?.();
    const text = pane.value();
    if (!accept) {
      // 行を押したら、その行の頭へ（付箋・編集者の提案・AI の指摘のどれも。行が無ければ何もしない）
      const line = Number(target.closest<HTMLElement>("[data-note-line]")?.dataset.noteLine);
      const lines = text.split("\n");
      if (!Number.isInteger(line) || line < 1 || line > lines.length) return;
      const offset = lines.slice(0, line - 1).reduce((sum, row) => sum + row.length + 1, 0);
      pane.placeCaret(offset);
      return;
    }
    const proposal = all.find((item) => item.id === accept);
    if (!proposal) return;
    if (!proposal.suggestion) return;
    // 校閲中の話：欄へ入れる前に断る（指摘は残す）
    if (reviewLock && !readOnly) return void tell(reviewLock.refusal);
    // 編集部の作品では、本文に当てずに作者への提案として置く（3. 機械による検出。設計書 13.4）
    if (readOnly && options.workRoot) {
      const editor = readGithubUser(globalThis.localStorage)?.login;
      if (!editor) return void tell("提案に付ける名前が分かりません。［ほか］→［GitHub］でサインインしてから、もう一度お試しください");
      void placeDetectedProposal({ store, workRoot: options.workRoot, path, finding: proposal, kind: proposal.kind ?? "typo", editor })
        .then(() => {
          writeProposals(globalThis.localStorage, withoutProposal(readProposals(globalThis.localStorage), proposal.id));
          paintBoard();
          options.toast("提案を追加しました。「6. 校閲終了・作者へ返却」で作者へ届きます");
        })
        .catch(() => options.toast("提案を追加できませんでした"));
      return;
    }
    // 同じ行の片方を先に採っていたら、控えから原文を付け替えて当てる（`sameLine.ts`）
    const applied = applyFindingCarrying(path, proposal, proposal.at, text);
    // 同じ行の別の直しと重なる：当てずに残し、理由を出す（外さない）
    if (applied.kind === "overlap") return void tell(SAME_LINE_OVERLAP_REASON);
    if (applied.kind === "unsureTarget") return void tell(AMBIGUOUS_AI_REASON);
    writeProposals(globalThis.localStorage, withoutProposal(all, proposal.id));
    if (applied.kind !== "applied") {
      options.toast("本文が変わっていて、直す箇所が見つかりません。この指摘は除外しました");
      return paintBoard();
    }
    // 位置は全文の中の位置（前は行の中の位置をそのまま使っていて、2行目より下ではカーソルがずれていた）
    const caret = applied.offset + proposal.suggestion.length;
    pane.apply({ text: applied.text, selStart: caret, selEnd: caret });
    // 控えるのは、欄へ入ったのを確かめてから
    if (pane.value() === applied.text) recordLineChange(path, applied.change);
    paintBoard();
  });
  strip.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("[data-own-keyboard]")) return switchKeyboard(true);
    const id = (event.target as HTMLElement).closest<HTMLElement>("[data-tool]")?.dataset.tool as ToolId | undefined;
    const writing = writingAtToolPress;
    writingAtToolPress = false;
    const note = (event.target as HTMLElement).closest<HTMLElement>("[data-note]")?.dataset.note as NoteToolId | undefined;
    const headingOpen = document.querySelector(".note-heading-menu") !== null;
    closeHeadingMenu?.();
    if ((id && id !== "consult") || note) pane?.pressEnd?.();
    // 戻すのは、押した操作のうちに（あとからではキーボードが出ない）。右傍線の面の変換中は、確定を待ってから `settleTyping` が戻す。ルビの読みを訊く窓が焦点を持っているなら触らない
    const keepWriting = (target: WritingPane) => {
      const active = document.activeElement;
      if (writing && (active === null || active === document.body || strip.contains(active))) target.refocus?.();
    };
    if (id === "consult") startConsult(consultButton()?.classList.contains("off") ?? false);
    else if (note === "heading" && pane) {
      const target = pane;
      // もう一度押したら閉じるだけ
      if (headingOpen) return keepWriting(target);
      closeHeadingMenu = openHeadingMenu(strip.querySelector<HTMLElement>('[data-note="heading"]')!, formatsNow(), (action) => {
        void runNoteFormat(action, target);
        if (writing && !host.contains(document.activeElement)) target.refocus?.();
      });
      // iOS はボタンを押しただけで欄の焦点が外れる。選ぶのを待つあいだも、キーボードを出したままにする
      keepWriting(target);
    } else if ((id || note) && pane) {
      if (id) void runTool(id, pane);
      else if (note && note !== "heading") void runNoteFormat(note, pane);
      keepWriting(pane);
    } else if (pane) keepWriting(pane); // 押せないボタン（灰色の［取り消し］）・ボタンの隙間でも、キーボードを閉じない
  });
  /*
    範囲の近くの帯（右の線の欄。設計書 4.4.1）。［ルビ］［傍点］は道具帯と同じ。［資料を見る］は、選んだ範囲の頭の字を含む
    名前の紹介を出す（名前の札を押したのと同じ。名前でなければ知らせる）
  */
  /**
   * 縦書きで打った字が本文へ届かなかった（設計書 5.3 の2）：その場で知らせ、［横で書く］へ案内する（押し口を光らせる）。
   * **自動では横へ移さない**（打っている最中に面が変わると、変換中の字を失う）
   */
  const onVerticalBroken = (message: string) => {
    options.toast(message);
    toggle.classList.add("orient-hint");
  };
  const onSelectionBand = (id: BandId) => {
    if (!pane) return;
    if (id === "ruby" || id === "emphasis") return void runTool(id, pane);
    if (id === "copy" || id === "paste") return void copyOrPaste(id, pane);
    if (id === "consult") return startConsult(consultButton()?.classList.contains("off") ?? false);
    const { start } = pane.selection();
    const entry = termOnChar?.(pane.value(), start);
    if (!entry) return options.toast("選んだ字は、資料の名前ではありません");
    tagged = entry;
    tag.click();
  };
  /**
   * 帯の［コピー］［貼り付け］（設計書 4.4.1「Android の［コピー］［貼り付け］」）。字はこの画面が描くので、端末の文字選択の帯が
   * 出ない。写しは端末の写し（`navigator.clipboard`）。読めない・書けない端末（許しが無いなど）は知らせて止める。
   * 貼り付けは選んだ範囲と置き換え、道具帯と同じく1手として取り消せる
   */
  /**
   * ［…］→ 読み上げ（本体の設計書 6.42 音読推敲。`readAloud.ts`）：カーソルのある文から、端末の声で1文ずつ読む。
   * 読んでいるあいだは下の帯に今の文と［⚑ 引っかかった］［止める］。本文・選択・カーソルには触らない（本体と同じ。読み上げ中に
   * 打った字が選んだ範囲を置き換えて原稿を壊さないように）。画面を離れたら止める。
   * 本文に触るのは［⚑ 引っかかった］の1行だけ：読んでいる文の上に付箋の行を挿し（取り消しに1手として積む）、一時停止する
   * （本体と同じ。引っかかったから印を打つので、そのまま読み進めても頭に入らない）。［続ける］で同じ文から読む
   */
  let aloud: AloudRun | undefined;
  /** 塗りを置いた欄（話を移ったあとでも、その欄の塗りを消す） */
  let aloudPane: WritingPane | undefined;
  /** いま読んでいる文と、その計画を作った本文（打って本文が変わったら、文の行は当てにならない） */
  let aloudSentence: ReadingSentence | undefined;
  let aloudText = "";
  let aloudMarkers: MemoMarkers | undefined;
  /** 一時停止した文の頭（本文の位置）。止まっていなければ undefined */
  let aloudPausedAt: number | undefined;
  const aloudBar = screen.querySelector<HTMLElement>("#aloudBar")!;
  const aloudNow = screen.querySelector<HTMLElement>("#aloudNow")!;
  const aloudFlag = screen.querySelector<HTMLButtonElement>("#aloudFlag")!;
  const aloudResume = screen.querySelector<HTMLButtonElement>("#aloudResume")!;
  const showAloudBar = (paused: boolean) => {
    aloudBar.hidden = false;
    aloudFlag.hidden = paused || readOnly;
    aloudResume.hidden = !paused;
  };
  const stopAloud = () => {
    aloud?.stop();
    aloud = undefined;
    aloudSentence = undefined;
    aloudPausedAt = undefined;
    aloudBar.hidden = true;
    aloudPane?.markReading?.(null);
    aloudPane = undefined;
  };
  screen.querySelector<HTMLButtonElement>("#aloudStop")!.addEventListener("click", stopAloud);
  /**
   * 声へ渡す写しに当てる読み（本体の読み上げと同じ順）：読みの辞書（文脈つき）が先、設定資料の名前の読みが後で、重なれば辞書が勝つ
   * （本体の `mergeReadingSpans`）。作者のルビはどちらにも勝つ。読めなくても空で続ける（読み上げは止めない）
   */
  const aloudReadings = async (text: string): Promise<ReadingSpan[]> => {
    const root = options.workRoot;
    if (!root) return [];
    const dictionary = await readingSpansForEpisode(store, root, path, text);
    let names: ReadingSpan[] = [];
    try {
      names = await nameReadingSpansForWork(store, (await readWorkLayout(store, root)).settings, text);
    } catch {
      names = [];
    }
    return mergeReadingSpans(dictionary, names);
  };
  const readAloudFrom = async (target: WritingPane, plan: AloudPlan, from: number): Promise<void> => {
    // 速さと声は［ほか］→［設定］→［読み上げ］で選んだもの（読み始め・［続ける］のたびに読む）
    const prefs = readAloudPrefs(globalThis.localStorage);
    const run = runAloud(deviceSpeaker(), plan, from, {
      rate: prefs.rate,
      voice: prefs.voice,
      onSentence: (_, sentence) => {
        aloudSentence = sentence;
        aloudNow.textContent = sentence.speech;
        target.markReading?.({ start: sentence.start, end: sentence.end });
      },
    });
    aloud = run;
    aloudPane = target;
    aloudPausedAt = undefined;
    showAloudBar(false);
    const end = await run.finished;
    if (aloud !== run) return;
    aloud = undefined;
    aloudSentence = undefined;
    aloudBar.hidden = true;
    target.markReading?.(null);
    aloudPane = undefined;
    if (end === "done" && !destroyed) options.toast("読み上げが終わりました");
  };
  const startAloud = async (): Promise<void> => {
    const target = pane;
    if (!target) return;
    const wasReading = aloud !== undefined;
    stopAloud();
    // 止めた直後の読みは捨てられることがある（本体と同じく 60ms 空ける）
    if (wasReading) await new Promise((resolve) => setTimeout(resolve, 60));
    const reason = await deviceSpeaker().unavailable();
    if (destroyed || pane !== target) return;
    if (reason) return options.toast(reason);
    let markers;
    try {
      markers = options.workRoot ? await readWorkMemoMarkers(store, options.workRoot) : undefined;
    } catch {
      markers = undefined;
    }
    if (destroyed || pane !== target) return;
    aloudMarkers = markers;
    aloudText = target.value();
    const readings = await aloudReadings(aloudText);
    if (destroyed || pane !== target || target.value() !== aloudText) return;
    const plan = readingPlanFor(aloudText, path, markers, readings);
    if (plan.sentences.length === 0) return options.toast("読み上げる文章がありません");
    await readAloudFrom(target, plan, aloudStartIndex(plan, target.selection().start));
  };
  aloudFlag.addEventListener("click", () => {
    const target = aloudPane;
    const sentence = aloudSentence;
    if (!aloud || !target || !sentence) return;
    const text = target.value();
    // 読み始めてから打った字があると、文の行がずれている（違う行の上に挿さない）
    if (text !== aloudText) {
      stopAloud();
      return options.toast("読み上げ中に本文が変わったため、印を付けませんでした。もう一度［読み上げ］から始めてください");
    }
    const run = aloud;
    aloud = undefined;
    run.stop();
    const edit = readingMemoEdit(text, sentence.line, aloudMarkers);
    if (edit.kind === "already") {
      options.toast("この文の上には、すでに印があります");
      aloudPausedAt = sentence.start;
      return showAloudBar(true);
    }
    const { start, end } = target.selection();
    const size = edit.insert.length;
    const moved = (offset: number) => (offset >= edit.at ? offset + size : offset);
    target.apply({ text: text.slice(0, edit.at) + edit.insert + text.slice(edit.at), selStart: moved(start), selEnd: moved(end) });
    aloudText = target.value();
    aloudPausedAt = moved(sentence.start);
    target.markReading?.({ start: moved(sentence.start), end: moved(sentence.end) });
    showAloudBar(true);
  });
  aloudResume.addEventListener("click", async () => {
    const target = aloudPane;
    const at = aloudPausedAt;
    if (!target || at === undefined || destroyed) return;
    // 止めているあいだに打っていてもよい（計画は今の本文で作り直す。辞書の句の位置も今の本文で求める）
    aloudResume.disabled = true;
    const text = target.value();
    const readings = await aloudReadings(text);
    aloudResume.disabled = false;
    if (destroyed || aloudPane !== target || aloudPausedAt !== at || target.value() !== text) return;
    aloudText = text;
    const plan = readingPlanFor(aloudText, path, aloudMarkers, readings);
    if (plan.sentences.length === 0) {
      stopAloud();
      return options.toast("読み上げる文章がありません");
    }
    void readAloudFrom(target, plan, resumeIndexAt(plan, at));
  });
  /**
   * ［…］→ 書き出し：貼り付け先を選んで、その書き方に直した本文を写しへ（`exportCopy.ts`）。投稿の台帳に登録した投稿先を
   * 先に並べ、写したあとそのサイトの投稿ページが分かれば［◯◯の投稿ページを開く］を添える（本体の設計書 6.68.6。台帳は読むだけ）
   */
  const exportForPosting = async (): Promise<void> => {
    const target = pane;
    if (!target) return;
    const posting = options.workRoot ? await readPostingSites(store, options.workRoot) : undefined;
    if (pane !== target) return;
    /*
      出したあとで直した話なら、出し直しが要るサイトを先に並べ、「（出し直し）」と添える（2026-12-06 作者の答え「出し直しの記録：大」。
      本体の投稿キットの流れ。設計書 6.68.7）。見分けは置き場の本文で取るので、先に保存を済ませる。範囲を選んで写すときは見ない
    */
    const line = caretLine();
    let revision: RevisionNeedsRead | undefined;
    const selection = target.selection();
    if (options.workRoot && (posting?.registered.length ?? 0) > 0 && selection.end <= selection.start) {
      if (!session || (await session.flush()) === "保存済み") revision = await readRevisionNeeds(store, options.workRoot, path, line).catch(() => undefined);
      if (pane !== target) return;
    }
    const changed = revision?.kind === "ready" ? revision.changed : [];
    const plain = exportTargets(posting?.registered);
    const targets = [
      ...plain.filter((t) => t.site && changed.includes(t.site)).map((t) => ({ ...t, revise: true, label: `${t.label}（出し直し）` })),
      ...plain.filter((t) => !(t.site && changed.includes(t.site))).map((t) => ({ ...t, revise: false })),
    ];
    const picked = await chooseFrom(targets.map((t, i) => ({ id: String(i), label: t.label })));
    if (picked === undefined || pane !== target) return;
    let markers;
    try {
      markers = options.workRoot ? await readWorkMemoMarkers(store, options.workRoot) : undefined;
    } catch {
      // 作品のメモの印が壊れていたら、付箋の行が本文に混ざらないよう写さない（本体と同じく止める）
      return options.toast("作品の設定（メモの印）を読み込めないため、コピーできません");
    }
    const chosen = targets[Number(picked)]!;
    const parens = options.workRoot ? await readKeptParens(store, options.workRoot, chosen.site) : undefined;
    if (pane !== target) return;
    const result = exportCopy(target.value(), target.selection(), chosen, markers, parens?.kept);
    if (parens?.failed) result.message += "。「そのまま」と決めた丸括弧の記録を読み込めないため、ルビになる所があります";
    try {
      await navigator.clipboard.writeText(result.text);
    } catch {
      return options.toast("コピーできませんでした");
    }
    if (chosen.revise && chosen.site && options.workRoot && revision?.kind === "ready") {
      // 出し直し：話の編集ページ（無ければ作品の管理画面）を開く口を出し、閉じたら出し直しの印へ誘う
      const site = chosen.site;
      const label = postingSiteInfo(site).label;
      const page = revision.pages?.[site];
      if (page) await tellWithLink(result.message, { label: `${label}の編集ページを開く`, url: page });
      else await tell(result.message);
      if (destroyed) return;
      const done = await askChoice(`${label}へ出し直したら、出し直しの印を付けます（次に直すまで「直した」に出なくなります）。付けますか？`, "付ける", "まだ");
      if (!done || destroyed) return;
      const marked = await markRevised({ store, workRoot: options.workRoot, episodePath: path, site, ...(line !== undefined ? { caretLine: line } : {}), ...(options.beforeWrite ? { beforeWrite: options.beforeWrite } : {}) });
      return options.toast(marked.message);
    }
    const site = chosen.site;
    // 取ってきて、まだ取り込んでいない版（競合を選ぶ前など）があれば、手元の記録だけで決めない
    const { gitFs, workRoot } = options;
    const incoming = gitFs && workRoot ? () => hasIncoming(gitFs(), workRepo(workRoot).dir) : undefined;
    const page = site && options.workRoot ? await readPostingPage(store, options.workRoot, path, site, target.value(), line, incoming) : undefined;
    if (destroyed) return;
    /** 「もう出している」と答えた */
    let already = false;
    if (!page || !site) {
      // 開ける投稿ページが無いときは、これまでどおり知らせだけ（本体も釦を出さないだけで、文言は変えない）
      options.toast(result.message);
    } else {
      const label = postingSiteInfo(site).label;
      const openPosted = async (message: string, revision: RevisionPage | undefined) =>
        revision
          ? tellWithLink(message, { label: revisionPageLabel(label, revision), url: revision.url })
          : tell(`${message}\n${label}の、この話の編集画面を開いて貼り替えてください（このアプリからは開けません）`);
      const openNew = (message: string) => tellWithLink(message, { label: `${label}の投稿ページを開く`, url: page.kind === "posted" ? "" : page.url });
      if (page.kind === "posted") await openPosted(result.message, page.page);
      else if (page.kind === "new") await openNew(result.message);
      else {
        // 公開済みの話を新しい話のページへ貼ると、同じ話が2本公開される。記録から言えないときは、開く前に訊く
        const answer = await chooseFrom(
          [
            { id: "posted", label: "投稿済み" },
            { id: "new", label: "未投稿" },
          ],
          "閉じる",
          `${result.message}\nコピーした話を、${label}へ投稿済みですか（${ASK_REASON[page.why ?? "unsure"]}）`
        );
        if (answer === undefined || destroyed) return;
        already = answer === "posted";
        // まとめて付けた印のすぐ先の話に「まだ」と答えたら、その印は正しい。次からは訊かない
        if (!already && page.why === "oldLine") rememberLineChecked(globalThis.localStorage, options.workRoot!, site);
        if (already) await openPosted("この話を直す画面を開きます", page.revision);
        else await openNew("新しい話の投稿ページを開きます");
      }
    }
    // 続けて投稿の印を訊く（2026-12-23 作者の答え）。登録したサイトへ話ぜんたいを写し、まだ印が無いときだけ
    if (destroyed || !site || !options.workRoot || !posting?.registered.includes(site) || selection.end > selection.start) return;
    if (!session || (await session.flush()) !== "保存済み") return;
    const root = options.workRoot;
    const mark = await readPostingMark(store, root, path, line).catch(() => undefined);
    if (destroyed || mark?.kind !== "ready" || !mark.sites.some((entry) => entry.site === site && !entry.posted)) return;
    const label = postingSiteInfo(site).label;
    const done = await askChoice(
      `${label}へ${already ? "投稿済みなら" : "投稿したら"}、「${episodeScreenTitle(path)}」${mark.episodeLabel ? `の${mark.episodeLabel}` : ""}に投稿の印を付けます。付けた印は、アプリでは取り消せません。付けますか？`,
      "付ける",
      "まだ"
    );
    if (!done || destroyed) return;
    const marked = await markPosted({ store, workRoot: root, episodePath: path, site, ...(already ? { already } : {}), ...(line !== undefined ? { caretLine: line } : {}), ...(options.beforeWrite ? { beforeWrite: options.beforeWrite } : {}) });
    options.toast(marked.message);
  };
  /** 原稿のカーソルの行（1始まり）。原稿の欄がまだ無ければ undefined。合本のどの話かを決める（書き出しと同じ見方） */
  /**
   * 4. 修正提案・メモ（編集部の作品。本体の `features/handProposal.ts` と同じ順）：選んだ所を1行の中の範囲に整え →
   * 直した案と理由（メモは意見）を訊き → 置く直前に保存されている本文と照らして → 台帳と編集履歴に1行ずつ足す。本文は書き換えない
   */
  const placeHandFlow = async (kind: HandProposalKind): Promise<void> => {
    if (!pane || !options.workRoot || !path.startsWith(`${options.workRoot}/`)) return;
    const place = handPlaceOf(pane.value(), pane.selection(), kind);
    if (!place.ok) return void tell(place.reason);
    const quoted = quoteHandTarget(place.target);
    let suggestion = "";
    let reason: string | undefined;
    if (kind === "memo") {
      reason = await askText(`「${quoted}」の行への意見・気づいたこと（本文には書かず、作者への提案に追加します）`, {
        okLabel: "追加",
        validate: (value) => (value.trim() === "" ? "作者へ伝えることを書いてください" : undefined),
      });
      if (reason === undefined) return;
    } else {
      const answer = await askText(`修正提案（1/2）：「${quoted}」をどう直すか。空にすると、意見だけを送ります`, { initial: place.target, okLabel: "次へ" });
      if (answer === undefined) return;
      suggestion = answer;
      const opinionOnly = isOpinionOnlyAnswer(suggestion, place.target);
      reason = await askText(
        opinionOnly ? "修正提案（2/2）：作者へ伝える意見をひと言（修正案が無いため、必ず書いてください）" : "修正提案（2/2）：直す理由をひと言（空でも送れます）",
        { okLabel: "追加", validate: (value) => (opinionOnly && value.trim() === "" ? "修正案が無いときは、意見を書いてください" : undefined) }
      );
      if (reason === undefined) return;
    }
    const editor = readGithubUser(globalThis.localStorage)?.login;
    if (!editor) return void tell("提案に付ける名前が分かりません。［ほか］→［GitHub］でサインインしてから、もう一度お試しください");
    let saved: string;
    try {
      saved = (await readTextFile(store, path)).text.replace(/\r\n?/g, "\n");
    } catch {
      return void tell("本文を読み込めませんでした");
    }
    const result = await placeHandProposal({
      store,
      workRoot: options.workRoot,
      file: path.slice(options.workRoot.length + 1),
      savedText: saved,
      place,
      kind,
      suggestion,
      reason,
      editor,
    }).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) }));
    if (!result.ok) return void tell(result.reason);
    options.toast(`${place.line}行目に提案を追加しました。「6. 校閲終了・作者へ返却」で作者へ届きます`);
  };
  const caretLine = (): number | undefined => (pane ? pane.value().slice(0, pane.selection().start).split("\n").length : undefined);
  /**
   * ［…］→［投稿の印］（2026-11-29 作者「メニューを文章にしないで下さい」で［投稿しました］から改名）：投稿の台帳へ「投稿しました」の印を付ける（2026-11-28 作者の答え「付ける（ぶつかったら両方の印を残す）」。
   * `platform/postingMark.ts`）。先に保存を済ませ（印は置き場の本文から取る）、登録した投稿先のうち、まだ出した印の無いサイトを選ぶ。
   * 合本はカーソルのある話に付ける（2026-12-06）。出したあとで直したサイトには［〇〇（出し直し）］で出し直しの印（2026-12-06）。付けた印を外す口は無い（本体の投稿キットにも無い。外すには台帳を手で直す）
   */
  const markPostedFlow = async (): Promise<void> => {
    if (!options.workRoot) return options.toast("作品の中の話でないため、投稿の印は付けられません");
    const root = options.workRoot;
    if (session) {
      const status = await session.flush();
      if (status !== "保存済み") return options.toast("保存できていないため、投稿の印は付けません");
    }
    // 合本はカーソルのある話に付ける（保存を済ませたので、原稿の行は置き場の本文の行と同じ）
    const line = caretLine();
    const read = await readPostingMark(store, root, path, line);
    if (destroyed) return;
    if (read.kind === "none") return options.toast("この作品には投稿先が登録されていません（パソコンの投稿キットで登録します）");
    if (read.kind === "blocked") return options.toast(read.message);
    const unposted = read.sites.filter((entry) => !entry.posted);
    // 出したあとで直したサイトには「出し直しの印」も付けられる（2026-12-06 作者の答え「出し直しの記録：大」。本体の withRevision）
    const revision = await readRevisionNeeds(store, root, path, line).catch(() => undefined);
    if (destroyed) return;
    const changed = revision?.kind === "ready" ? revision.changed : [];
    if (unposted.length === 0 && changed.length === 0) return options.toast("登録したサイトには、どれも出した印があります");
    const picked = await chooseFrom([
      ...unposted.map((entry) => ({ id: entry.site, label: postingSiteInfo(entry.site).label })),
      ...changed.map((site) => ({ id: `revise:${site}`, label: `${postingSiteInfo(site).label}（出し直し）` })),
    ]);
    if (picked === undefined || destroyed) return;
    if (picked.startsWith("revise:")) {
      const site = picked.slice("revise:".length) as PostingSiteId;
      const sure = await askChoice(
        `「${episodeScreenTitle(path)}」${read.episodeLabel ? `の${read.episodeLabel}` : ""}を、${postingSiteInfo(site).label}へ出し直した印を付けます。付けた印は、アプリでは取り消せません。付けますか？`,
        "付ける",
        "やめる"
      );
      if (!sure || destroyed) return;
      const result = await markRevised({ store, workRoot: root, episodePath: path, site, ...(line !== undefined ? { caretLine: line } : {}), ...(options.beforeWrite ? { beforeWrite: options.beforeWrite } : {}) });
      return options.toast(result.message);
    }
    const site = picked as PostingSiteId;
    const posted = read.sites.filter((entry) => entry.posted).map((entry) => postingSiteInfo(entry.site).label);
    const sure = await askChoice(
      `「${episodeScreenTitle(path)}」${read.episodeLabel ? `の${read.episodeLabel}` : ""}に、${postingSiteInfo(site).label}へ投稿した印を付けます。${posted.length > 0 ? `（投稿の印があるのは ${posted.join("・")}）` : ""}付けた印は、アプリでは取り消せません（パソコンの投稿キットでも取り消せません）。付けますか？`,
      "付ける",
      "やめる"
    );
    if (!sure || destroyed) return;
    const result = await markPosted({ store, workRoot: root, episodePath: path, site, ...(line !== undefined ? { caretLine: line } : {}), ...(options.beforeWrite ? { beforeWrite: options.beforeWrite } : {}) });
    options.toast(result.message);
  };
  /**
   * 道具・板を押したとき：変換中なら、その場で確定して本文へ入りきるのを待ち、焦点を戻す（引継ぎ書 375章）。右傍線の面の変換中の字は
   * 本文に無いので、待たずに本文を書き換えると消えていた。変換中の字も本文に在る面（左傍線など）では、焦点に触らずに今までどおり動く
   */
  const typingOutsideText = (target: WritingPane): boolean => (target.composing?.() ?? false) && target.draftText !== undefined && target.draftText() !== target.value();
  const settleTyping = async (target: WritingPane): Promise<void> => {
    target.finishComposition?.();
    if (!(await waitCommitted(() => target.composing?.() ?? false, committing))) target.takeComposition?.();
    if (!destroyed) target.refocus?.();
  };
  const copyOrPaste = async (id: "copy" | "paste", target: WritingPane): Promise<void> => {
    if (typingOutsideText(target)) await settleTyping(target);
    if (destroyed || pane !== target) return;
    const text = target.value();
    const { start, end } = target.selection();
    try {
      if (id === "copy") {
        await navigator.clipboard.writeText(text.slice(start, end));
        options.toast("コピーしました");
        return;
      }
      const clip = await navigator.clipboard.readText();
      if (destroyed || pane !== target) return;
      if (!clip) return options.toast("貼り付ける文字がありません");
      // 写しを待つあいだ（許可の窓・遅い端末）に打った字・合わせた本文を、待つ前の本文で上書きしない。替わっていたら、いまのカーソルへ貼る
      if (typingOutsideText(target)) await settleTyping(target);
      if (destroyed || pane !== target) return;
      const now = target.value();
      const at = now === text ? { start, end } : target.selection();
      const caret = at.start + clip.length;
      target.apply({ text: now.slice(0, at.start) + clip + now.slice(at.end), selStart: caret, selEnd: caret });
    } catch {
      options.toast(id === "copy" ? "コピーできませんでした" : "貼り付けられませんでした（クリップボードを読み込めません）");
    }
  };
  /** note の記事の書式のボタン（統合の `applyNoteFormat`） */
  const runNoteFormat = async (action: NoteFormatRequest, target: WritingPane): Promise<void> => {
    if (typingOutsideText(target)) await settleTyping(target);
    if (destroyed || pane !== target) return;
    target.settleHeld?.();
    // 中身の無い［太字］のまま［取り消し線］を押した（逆も）：前の記号を片づけてから付け替える（入れ子にすると、外側の記号が原稿に残る）
    const waiting = target.emptyPair?.();
    if (waiting !== undefined && (action === "bold" || action === "strike") && emptyPairAt(target.value(), waiting) !== action) target.tidyBeforeLeave?.();
    const text = target.value();
    let { start, end } = target.selection();
    const mode = notationModeFor(path);
    if (start !== end) {
      // 2度押しは行の終わりの改行や、次の行の頭の記号まで選ぶ：見えている字だけを相手にする（`noteWrap.ts`）
      if (action === "bold" || action === "strike" || action === "link") {
        const seen = visibleSelection(text, { start, end }, mode, noteMarkers);
        // 改行だけ・記号だけが選ばれていた（2度押しの場所で起きる）：黙って終わらず、何が足りないかを知らせる
        const nothing = action === "link" ? "リンクにできる文字が選ばれていません" : `${action === "bold" ? "太字" : "取り消し線"}を付けられる文字が選ばれていません`;
        if (!seen) return options.toast(noteFormatRefusal(text, start, end, action) ?? nothing);
        const refusal = noteFormatRefusal(text, seen.start, seen.end, action);
        if (refusal) return options.toast(refusal);
        if (action !== "link") {
          const wrapped = wrapVisible(text, { start, end }, action, mode, noteMarkers);
          if (!wrapped) return options.toast(nothing);
          if ("refused" in wrapped) return options.toast(`この範囲には${action === "bold" ? "太字" : "取り消し線"}を付けられません`);
          target.apply(wrapped.edit);
          return markNoteSoon();
        }
        const at = linkTarget(text, { start, end }, mode, noteMarkers);
        if (!at) return options.toast(nothing);
        if ("refused" in at) return options.toast(at.refused === "lines" ? "リンクは、1行の中の文字を選んでください" : "太字や取り消し線の途中からは、リンクにできません");
        ({ start, end } = at);
      } else {
        // 行の書式：次の行の頭の、隠した記号だけが選びに入っていたら、その行は相手にしない
        const head = text.lastIndexOf("\n", end - 1) + 1;
        if (head > start && head < end && text.slice(head, end).trim() !== "" && !visibleSelection(text, { start: head, end }, mode, noteMarkers)) end = head;
      }
    }
    const reason = noteFormatRefusal(text, start, end, action);
    if (reason) return options.toast(reason);
    const pairs = start === end ? noteRules.notePairsAt(text, start, memoLineMask(text.split("\n"), noteMarkers), mode) : [];
    const edit = applyNoteFormat(text, start, end, action, pairs);
    // 何も選ばずに押して、カーソルの所に記号だけが入ったか
    const mark = action === "bold" ? "****" : action === "strike" ? "~~~~" : "";
    const added = mark !== "" && start === end && edit.start === start + 2 && edit.end === edit.start && edit.text === text.slice(0, start) + mark + text.slice(start);
    // 作者の書いた「*」の間や隣では、付けも外しもしない（作者の記号を消したり、記号だけが増えて残ったりする）
    if (mark !== "" && start === end && target.emptyPair?.() !== start && (emptyPairAt(text, start) === action || (added && !emptyPairAt(edit.text, edit.start)))) {
      return options.toast(`「${mark[0]}」の隣には${action === "bold" ? "太字" : "取り消し線"}を付けられません`);
    }
    target.apply({ text: edit.text, selStart: edit.start, selEnd: edit.end, ...(edit.leftFrom === undefined ? {} : { leftFrom: edit.leftFrom }), emptyPair: added });
    markNoteSoon();
  };
  const runTool = async (id: Exclude<ToolId, "consult">, target: WritingPane): Promise<void> => {
    if (typingOutsideText(target)) await settleTyping(target);
    if (destroyed || pane !== target) return;
    target.settleHeld?.();
    const text = target.value();
    const { start, end } = target.selection();
    switch (id) {
      case "undo":
      case "redo": {
        const step = id === "undo" ? history.undo(text) : history.redo(text);
        if (step) {
          shown = step.text;
          target.apply({ text: step.text, selStart: step.caret, selEnd: step.caret, ...(step.emptyPair ? { emptyPair: true } : {}) });
          // 離れた所を読んでいるときに押しても、変わった所を見せる（見えていれば動かない。統合の 1.36.0 と同じ直し）
          const element = host.querySelector<HTMLElement>("#msEditor");
          const measure = element ? keepMeasureOf(element) : undefined;
          if (element && measure) showKeepAnchor(element, measure, { offset: step.caret, place: "caret" });
        }
        // apply は手を積まない（shown を先に合わせた）
        refreshTools();
        return;
      }
      case "brackets":
        return target.apply(wrapBrackets(text, start, end));
      case "dash":
        return target.apply(insertText(text, start, end, "――"));
      case "ellipsis":
        return target.apply(insertText(text, start, end, "……"));
      case "emphasis": {
        const result = toggleEmphasis(text, start, end, notationModeFor(path));
        if (result.ok) target.apply(result.edit);
        else options.toast(result.reason);
        return;
      }
      case "ruby": {
        // 記法は話のファイルの名前で決める（.txt は ｜漢字《かんじ》・《《語》》、.md は {漢字|かんじ}・{{語}}。本体の notationModeFor）
        const plan = rubyPlan(text, start, end, notationModeFor(path));
        if (plan.kind === "none") return options.toast(plan.reason);
        const base = plan.kind === "new" ? plan.base : plan.chunk.base;
        const reading = await askText(`「${base}」の読み`, {
          initial: plan.kind === "edit" ? plan.chunk.reading : "",
          ...(plan.kind === "edit" ? { note: "空にするとルビを外します" } : {}),
          validate: (value) => (plan.kind === "new" && value === "" ? "読みを入れてください" : undefined),
        });
        // 訊いているあいだに本文が替わっていたら振らない（同期・取り消し）
        if (reading === undefined || target.value() !== text) return;
        const result = applyRuby(text, plan, reading, notationModeFor(path));
        if (result.ok) target.apply(result.edit);
        else options.toast(result.reason);
        return;
      }
    }
  };
  const showState = (status: AutoSaveStatus) => {
    stateEl.textContent = status;
    stateEl.dataset.state = status;
  };

  toggle.addEventListener("click", () => {
    const editor = document.getElementById("msEditor");
    const refocus = editorFocusedAtPress || (editor?.contains(document.activeElement) ?? false);
    // 変換中なら、その場で確定してから替える（2026-11-30 作者の答え「その場で確定して切り替える」）。
    // iOS は、変換中に書く向きを替えると自分で確定する（0.2.32）。こちらが焦点を外して当て直すと、かえって確定しなくなり、
    // 右傍線では欄が跳んだ（0.2.34。Mac の iPad mini シミュレーター）。iOS で変換中は、焦点に触らずに向きだけを替える。
    // ほか（Android・パソコン）は向きを替えても確定しないので、焦点を外して確定させ、当て直す
    const composingNow = pane?.composing?.() ?? false;
    const iosComposing = composingNow && iosOrientSwitch();
    if (composingNow && !iosComposing) pane?.finishComposition?.();
    editorFocusedAtPress = false;
    toggle.classList.remove("orient-hint");
    orientation = orientation === "vertical" ? "horizontal" : "vertical";
    writeOrientation(orientation);
    toggle.textContent = orientationButtonLabel(orientation);
    pane?.setOrientation(shownOrientation());
    // 欄で書いていたなら、焦点を戻してキーボードを出したままにする（iOS は押すとキーボードが閉じた）
    if (refocus && !iosComposing) pane?.refocus?.();
  });

  // 捨てる側（［戻さない］）を「はい」に置く。askChoice の焦点・背景は「いいえ」の側
  const confirmRestore = async () => !(await askChoice(RESTORE_QUESTION, "戻さない", "書きかけを戻す"));
  /** 話を開く（はじめと、外の変更と合わせて保存したあとの開き直し） */
  let journalWarned = false;
  /**
   * 合わせる計算をしてから開き直すまでに打った字を、合わせた本文へもう一度合わせる（2026-12-23。前は、書き終えるまでに打った字が画面からも
   * 控えからも消えていた）。重なる所は、いま打っているほうを残す（合わせた本文は、もうファイルにある）
   */
  const keepLive = (live: string): string => {
    void tell("入力した文字を残しました。ほかのアプリや端末で変更された本文は、この話の退避（.novelai-recovery）にあります");
    return live;
  };
  /** `from` から `live` までに打ち足した分を、`merged` に合わせる。合わせられなければ undefined */
  const carryText = (from: string, live: string, merged: string): string | undefined => {
    if (live === from) return merged;
    const planned = planExternalMerge({ base: from, ours: live, theirs: merged });
    // 外でも変わった段落へ打ち足した：黙ってどちらかを落とさない（控えなら次に訊く・画面なら打ったほうを残して知らせる）
    if (planned.kind !== "merge" || regionChoices(planned).length > 0) return undefined;
    const done = finishMerge(planned, [], from);
    return done.ok ? done.text : undefined;
  };
  const carryTyped = (from: string, merged: string): string => {
    pane?.settleHeld?.();
    // 裏に回った・焦点が外れたままで変換中の字が残っていたら、入れ替える前に本文へ移す
    pane?.takeComposition?.();
    const now = pane?.value() ?? from;
    const live = pane?.stored?.(now) ?? now;
    return carryText(from, live, merged) ?? keepLive(live);
  };
  /** 変換が終わるまで待つ（変換していなければすぐ） */
  const composingNow = () => pane?.composing?.() ?? false;
  const committing = trackCommitting(host);
  const settled = () => whenSettled(host, composingNow, () => destroyed, committing);
  /** 書きかけを合わせて戻したときの知らせ（ふつうに戻したときと分ける） */
  let restoredNotice: string | undefined;
  let rescueTried = false;
  const showUnreadable = (result: { reason: string; detail?: string }): void => {
    if (destroyed) return;
    host.removeAttribute("aria-busy");
    pane?.destroy();
    pane = undefined;
    host.innerHTML = `<p class="flag shu long work-warn">${escapeHtml(
      result.reason === "conflict_markers" ? "⚠ 競合が残っているため開けません" : `⚠ 読み込めませんでした：${result.detail ?? ""}`
    )}</p>`;
  };
  const startSession = async (): Promise<void> => {
    readOnly = (await options.editorWork?.catch(() => true)) ?? false;
    reviewLock = !readOnly && options.workRoot ? await reviewLockNoticeFor(store, options.workRoot, relPath) : undefined;
    if (destroyed || !options.stillHere()) return;
    const lockBanner = screen.querySelector<HTMLElement>("#reviewLockBanner")!;
    lockBanner.textContent = reviewLock?.banner ?? "";
    lockBanner.hidden = reviewLock === undefined;
    const [result, note] = await Promise.all([openEpisode(store, path, sessionOptions()), options.workRoot ? isNoteArticle(store, options.workRoot, path) : false]);
    noteArticle = note;
    if (note && options.workRoot) noteMarkers = await readWorkMemoMarkers(store, options.workRoot).catch(() => undefined);
    toggle.hidden = note;
    if (destroyed || !options.stillHere()) {
      if (result.ok) result.session.dispose();
      return;
    }
    if (!result.ok && result.reason === "unreadable" && options.rescue && !rescueTried) {
      rescueTried = true;
      return options.rescue().then((restored) => (restored ? startSession() : showUnreadable(result)));
    }
    host.removeAttribute("aria-busy");
    if (!result.ok) return showUnreadable(result);
    adopt(result.session);
  };
  const draftGit = options.gitFs ? { fs: options.gitFs() } : {};
  /** 話を開くときの頼み方（はじめと、合わせたあとの開き直しで同じ） */
  const sessionOptions = (): OpenEpisodeOptions => {
    const until = Date.now() + GIT_WAIT_MS;
    return {
      confirmRestore,
      stillWanted: () => !destroyed && options.stillHere(),
      findBase: (hash, blob) => findDraftBase({ store, ...draftGit, path, until, hash, ...(blob ? { blob } : {}) }),
      alreadySaved: (draft) => wasSavedBefore({ store, ...draftGit, path, until }, draft),
      mergeRestore: async (input) => {
        const merged = await mergeRestoredDraft(input);
        if (merged !== undefined) restoredNotice = "書きかけと、ほかで変更された内容を合わせました";
        return merged;
      },
      // 校閲中は書きかけの控えに触れない（戻さず・消さず・訊かない。外れてから開いたときに今までどおり）
      ...(reviewLock ? { holdDraft: true } : {}),
      background: appBackground,
      onJournalError: (kind, error) => {
        noteFailure(`書きかけの控え（${{ read: "読む", write: "書く", clear: "消す" }[kind]}）`, error);
        // 消せなくても字は失わない（次に開いたとき、同じなら消える・違えば訊く）
        if (kind === "clear") return;
        // 書けない知らせは、話を開いているあいだに1度だけ（打つたびに出さない）
        if (kind === "write" && journalWarned) return;
        if (kind === "write") journalWarned = true;
        void tell(
          kind === "read"
            ? "この話の前の書きかけを読み込めませんでした。消さずに残してあります。\n話の一覧へ戻って開き直すと、前の書きかけが戻ることがあります"
            : "書きかけの文章を保存できません（端末の空き容量が不足している可能性があります）。\n入力した文字は、保存されるまで残らないことがあります"
        );
      },
      ...(options.beforeWrite ? { beforeWrite: options.beforeWrite } : {}),
    };
  };
  const { learning, workRoot: learningRoot } = options;
  /** キーボードの［形］の窓に出す、学習した文字変換の同期の行 */
  const learningRow =
    learning && learningRoot
      ? { label: () => learning.label(), open: async () => learning.open(learningRoot, (await workUidOf(store, learningRoot)).title) }
      : undefined;
  /** 打つ欄を作る（見たまま・自前のキーボード・右の線・ふつうの欄） */
  const mountPane = (): WritingPane =>
    // note の記事は、見出しや太字の見た目のまま書く（T0104。［左］［右］の傍線の設定は使わない）。試しの自前のキーボードだけは、いままでの欄で受ける
    noteArticle && !usesOwnKeyboard(globalThis.localStorage)
      ? mountNotePane(host, {
          onChange: onEdit,
          onHistoryKey: (which) => void runTool(which, pane!),
          onNotice: (message) => options.toast(message),
          mode: notationModeFor(path),
          ...(noteMarkers ? { markers: noteMarkers } : {}),
          keepBlurred: iosOrientSwitch(),
        })
      :
    wantsSeeingPane(globalThis.localStorage)
      ? mountSeeingPane(host, shownOrientation(), {
          onChange: onEdit,
          onHistoryKey: (which) => void runTool(which, pane!),
          onGuard: (message) => options.toast(message),
          mode: notationModeFor(path),
          // iPad は縦書き・横書きともカーソルの印をずれた所に描くので、こちらで描く（試しの画面と同じ。試しは novelai.debug.ownCaret）
          ownCaret: Capacitor.getPlatform() === "ios" || globalThis.localStorage?.getItem("novelai.debug.ownCaret") === "on",
        })
      : usesOwnKeyboard(globalThis.localStorage) || readCompositionLine() === "right"
        ? mountRightLinePane(host, shownOrientation(), onEdit, (id) => onSelectionBand(id), usesOwnKeyboard(globalThis.localStorage), options.toast, () => switchKeyboard(false), learningRow, options.userDictionary)
        : mountWritingPane(host, shownOrientation(), onEdit, readLeftLineTermColors(), onVerticalBroken);
  /**
   * 自前のキーボードと端末のキーボードを替える。欄ごと作り直し、本文・カーソル・取り消しの手はそのまま持つ。
   * 押した操作のうちに焦点を当てる（あとからでは、端末のキーボードが出ない）
   */
  const switchKeyboard = (own: boolean): void => {
    if (!pane || !session || destroyed || readOnly || reviewLock) return;
    pane.settleHeld?.();
    pane.takeComposition?.();
    pane.tidyBeforeLeave?.();
    const text = pane.value();
    const caret = pane.selection().end;
    try {
      if (own) globalThis.localStorage.removeItem(DEVICE_KEYBOARD_KEY);
      else globalThis.localStorage.setItem(DEVICE_KEYBOARD_KEY, "on");
    } catch (error) {
      noteFailure("キーボードの切り替え", error);
      return options.toast("キーボードを切り替えられませんでした");
    }
    pane.destroy();
    pane = mountPane();
    pane.setText(text);
    pane.placeCaret(caret);
    pane.restoreCaret?.(caret);
    applyWorkTerms();
    markConsultBand();
    refreshTools();
  };
  /**
   * 開いた係を画面につなぐ。`from` は、外の変更と合わせて書いたあとの開き直しのとき、合わせる元にした書きかけ（そのあとに打ち足した字を、
   * 合わせた本文へもう一度合わせる）
   */
  const adopt = (opened: EpisodeSession, from?: string): void => {
    session = opened;
    // 編集部の作品は、いままでの欄を読むだけで開く（打つ・貼る・取り消しができない。設計書 13.1）
    if ((readOnly || reviewLock) && !pane) {
      pane = mountWritingPane(host, shownOrientation(), onEdit, readLeftLineTermColors(), onVerticalBroken);
      host.querySelector("textarea")?.setAttribute("readonly", "");
    }
    // 見たまま（段2の後半。隠しの仕切り `novelai.debug.seeing` が on のときだけ。会員に見える設定は置かない。引継ぎ書 212章）
    pane ??= mountPane();
    // 前に縦書きの入力が崩れた端末なら、開いたときに一度だけ知らせる（勝手に横へは開かない。設計書 5.3）
    if (!remindedVerticalBroken && readCompositionLine() !== "right" && shownOrientation() === "vertical" && rememberedBroken(window.localStorage, navigator.userAgent)) {
      remindedVerticalBroken = true;
      options.toast(VERTICAL_INPUT_REMINDER);
    }
    shown = from === undefined ? session.text() : carryTyped(from, session.text());
    if (shown !== session.text()) session.edit(shown);
    // 合わせた本文は、もうファイルにある（待っていた字・変換中の字を移して保存待ちになっていたら、控えは残す）
    else if (from !== undefined && session.status() === "保存済み") void session.discardDraft();
    // 合わせた本文の中の、いま書いていた所。字の番号のまま戻すと、上に行が足された分だけ別の行へずれ、続けて打った字がそこへ入る
    const writingAt = from !== undefined && caretTouched ? caretAcross(pane.value(), shown, pane.selection().start) : undefined;
    // 合わせて開き直すだけなら、見ている所は動かさない（カーソルを離れて読んでいると、カーソルの所へ飛んだ。T0098）
    const before = pane.value();
    const held = from === undefined ? undefined : host.querySelector<HTMLElement>("#msEditor");
    const showAgain = held ? holdView(held) : undefined;
    pane.setText(shown);
    shownPair = undefined;
    // 板を開いたまま話を開くと、本文より先に板を描いて付箋が0件のまま残る（2026-12-09 iPad 0.9.1）。本文を入れたあとに描き直す
    paintBoard();
    if (writingAt !== undefined) {
      // 次の1字が入る前に置く（待つと、そのあいだに打った字が本文の終わりへ入る）
      if (pane.restoreCaret) pane.restoreCaret(writingAt);
      else if (host.contains(document.activeElement)) pane.placeCaret(writingAt);
      if (held && showAgain) {
        showAgain((offset) => caretAcross(before, shown, offset));
        keptScroll = scrollOf(held);
      }
      noteCaret();
    } else if (options.initialCaret !== undefined && options.initialCaret <= shown.length) {
      pane.placeCaret(options.initialCaret);
      caretTouched = true;
    } else if (options.workRoot && pane.restoreCaret) {
      // 前に開いたときのカーソルの所へ（焦点は当てない。キーボードは出さず、見える所まで送るだけ。引継ぎ書 331章）
      const offset = restoreOffset(readEpisodeCaret(globalThis.localStorage, options.workRoot, path), shown.length);
      const restoring = pane;
      if (offset !== undefined && offset > 0)
        requestAnimationFrame(() => {
          if (pane !== restoring || destroyed) return;
          restoring.restoreCaret?.(offset);
          caretTouched = true;
          logPane(`開いた 前の所${offset}`);
        });
      else requestAnimationFrame(() => logPane("開いた"));
    } else requestAnimationFrame(() => logPane("開いた"));
    applyWorkTerms();
    markConsultBand();
    void loadPlot();
    // ほかの画面へ行って戻っただけなら、前の手を引き継ぐ。外の変更と合わせて開き直したとき（`from`）は引き継がない
    history = (from === undefined && !readOnly && reviewLock === undefined && takeHistory(path, shown)) || new UndoHistory();
    strip.hidden = readOnly || reviewLock !== undefined;
    if (noteArticle) addNoteTools(strip);
    if (readOnly) aloudFlag.hidden = true;
    refreshTools();
    showState(session.status());
    session.onStatusChange((status) => {
      showState(status);
      if (status === "ほかのアプリや端末で変更されました") void mergeExternal();
      if (status === "保存済み") options.onSaved?.();
    });
    options.onOpened?.();
    session.onFailure((failure) => void tell(failureMessage(failure)));
    if (session.restored) options.toast(restoredNotice ?? "保存していない書きかけを戻しました");
    restoredNotice = undefined;
  };

  /**
   * 外で変わったとき（引継ぎ書 76章）：最後に保存した本文・書きかけ・入れ替わった本文を段落ごとに比べ、
   * 重ならない所は自動で、重なる所は作者が選んで合わせ、保存して開き直す。合わせられなければ今までどおり止めたまま
   */
  let merging = false;
  /** 合わせられない訳を、もう知らせた係 */
  let externalTold: EpisodeSession | undefined;
  /** 書けずに止まったあと：書きかけが変わっても、もう一度始める */
  let retryOnEdit = false;
  /** 合わせを止めたあと、外の本文が `stopped` から変わるのを待って、もう一度始める */
  const watchExternal = (current: EpisodeSession, stopped: string | undefined, draft = current.text()): void => {
    window.setTimeout(async () => {
      if (destroyed || session !== current || current.status() !== "ほかのアプリや端末で変更されました") return;
      const now = await store.readFile(path).then(hashBytes, () => undefined);
      if (stopped !== undefined && (now === undefined || now === stopped) && !(retryOnEdit && current.text() !== draft)) return watchExternal(current, stopped, draft);
      void mergeExternal();
    }, 10_000);
  };
  const mergeExternal = async () => {
    const current = session;
    if (merging || !current) return;
    merging = true;
    try {
      await settled();
      if (destroyed || session !== current) return;
      const done = await resolveExternal({
        base: current.baseText(),
        // 変換中の字を混ぜない。待つあいだに打った字は、開き直すときに `carryTyped` が合わせる
        ours: async () => {
          await settled();
          return current.text();
        },
        read: async () => {
          const bytes = await store.readFile(path);
          const content = decodeBytes(bytes);
          return { ...content, cut: isCutUtf8(bytes, content.encoding) };
        },
        // 入れ替わった本文を退避に残して書く（ハッシュを照らし、文字コード・改行の形を保つ）
        write: async (text, external, keepOurs) => {
          await settled();
          // 待つあいだに話を離れていたら書かない
          if (destroyed || session !== current) return { ok: false as const, reason: "modified_externally" as const };
          const own = keepOurs ? openedFormat(current) : undefined;
          // 文字コードが違うときは、いまのファイルのバイトを使い回さない（先頭の印〈BOM〉が違うと、頭の字が崩れる）
          return writeTextFilePreservingFormat(store, path, text, own ?? external, external.hash, own && own.encoding !== external.encoding ? { whole: true } : {});
        },
        changedAgain: (result) => !result.ok && result.reason === "modified_externally",
        gone: () => destroyed || session !== current,
      }).catch(() => undefined);
      if (done?.kind === "gone") return;
      if (!done || done.kind === "unmergeable" || done.kind === "unreadable" || done.kind === "cancelled" || done.kind === "busy") {
        // 止めたままにしない：外の本文がまた変わったら（書き続けられている・読めなかったなら、少しおいて）もう一度始める
        const stopped = done && "hash" in done ? done.hash : undefined;
        retryOnEdit = false;
        watchExternal(current, stopped);
        // 同じ訳を、回るたびに出さない
        const told = done?.kind === "busy" || done?.kind === "cancelled" || externalTold === current;
        if (told) return;
        externalTold = current;
        return void tell(EXTERNAL_CHANGE_MESSAGE);
      }
      if (done.kind === "failed") {
        const { result } = done;
        // 空き不足などの一時の失敗でも、合わせを止めたままにしない。窓で訊いて選んだあとなら、外の本文か書きかけが変わるまで始めない
        // （書けない字があると、同じ窓が何度も出る）
        retryOnEdit = true;
        watchExternal(current, done.asked ? done.hash : undefined);
        if (externalTold === current) return;
        externalTold = current;
        return void (result.ok ? undefined : tell(failureMessage({ reason: result.reason, ...(result.detail !== undefined ? { detail: result.detail } : {}) })));
      }
      if (done.kind !== "written" || !done.result.ok) return;
      const { result: written, ours } = done;
      // 書けたらすぐ、控えも合わせた本文を元にした物へ（ここで止まっても、次に開いたとき、古い書きかけで外の変更を消さない）
      const file = decodeBytes(written.bytes).text;
      await rebaseDraft(current, written.bytes, (live) => carryText(ours, live, file));
      if (destroyed) return;
      /*
        開き直す。**入れ替えるまで、前の係（保存は止まったまま）が控えを書き続ける**ので、この間に打った字は、いつ止まっても控えに残る。
        開いたときに変換が始まっていたら、その係は使わずに、終わるのを待って開き直す（変換中の欄を書き換えない）
      */
      for (;;) {
        await settled();
        if (destroyed) return;
        const next = await openEpisode(store, path, { ...sessionOptions(), continueFrom: current });
        if (destroyed || !options.stillHere()) {
          if (next.ok) next.session.dispose();
          return;
        }
        if (!next.ok) return void tell("ほかで変更された内容と合わせて保存しましたが、開き直せませんでした。話の一覧へ戻って、もう一度開いてください");
        if (stillComposing(host, composingNow, committing)) {
          next.session.dispose();
          continue;
        }
        takeOver(next.session, current);
        adopt(next.session, ours);
        break;
      }
      options.toast(done.asked ? "選んだとおりに合わせて保存しました" : "外の変更と合わせて保存しました");
    } finally {
      merging = false;
    }
  };
  void startSession();

  return {
    isDirty: () => session !== undefined && session.status() !== "保存済み",
    async beforeLeave() {
      if (!session) return true;
      // 変換中なら、その場で確定してから保存する。右傍線の面の変換中の字は、確定するまで本文に無い
      if (composingNow()) pane?.finishComposition?.();
      if (!(await waitCommitted(composingNow, committing))) pane?.takeComposition?.();
      pane?.settleHeld?.();
      pane?.tidyBeforeLeave?.();
      const status = await session.flush();
      if (status === "保存済み") return true;
      return askChoice(
        status === "ほかのアプリや端末で変更されました"
          ? "ほかのアプリや端末で変更されたため、保存していません。未保存の内容は端末に残っています。前の画面に戻りますか？"
          : "保存できていません。未保存の内容は端末に残っています。前の画面に戻りますか？",
        "戻る",
        "編集を続ける"
      );
    },
    destroy() {
      destroyed = true;
      midTier?.removeEventListener("change", paintSideToggle);
      consultPanel?.destroy();
      window.removeEventListener("online", markConsultBand);
      window.removeEventListener("offline", markConsultBand);
      document.removeEventListener("selectionchange", onPlotCaret);
      clearTimeout(plotCaretTimer);
      // 離れる前のカーソルを覚える（待っている字を入れる前の位置。入れても字の番号は同じか後ろへ1つ）
      noteCaretNow();
      keepCaretOnResize.disconnect();
      follow.stop();
      for (const [type, fn] of followEvents) host.removeEventListener(type, fn, true);
      host.removeEventListener("scroll", onFollowScroll, true);
      document.removeEventListener("selectionchange", onFollowRange);
      trace?.stop();
      cancelAnimationFrame(resizeFrame);
      document.removeEventListener("selectionchange", noteCaret);
      document.removeEventListener("selectionchange", markNoteSoon);
      cancelAnimationFrame(noteFrame);
      closeHeadingMenu?.();
      document.removeEventListener("visibilitychange", onCaretHidden);
      for (const type of ["pointerup", "keyup", "input"] as const) host.removeEventListener(type, touchCaret, true);
      stopCaretBackground();
      stopComposingBackground();
      document.removeEventListener("visibilitychange", onComposingHidden);
      document.removeEventListener("visibilitychange", onLogVisibility);
      host.removeEventListener("scroll", onPaneScroll, true);
      window.removeEventListener("scroll", onPageScroll);
      window.visualViewport?.removeEventListener("scroll", onPageScroll);
      stopAloud();
      stopPinch();
      stopLandscapeKeyboard();
      stopBlankTap();
      stopScrollChainLock();
      stopSideFit();
      // 待っている字は、保存の係を閉じる前に渡す（閉じるときに、書きかけの控えへ残る）
      pane?.settleHeld?.();
      // 本文を出す前に離れたときは、覚えるものが無い
      if (pane && session) keepHistory(path, shown, history);
      session?.dispose();
      pane?.destroy();
    },
  };
}
