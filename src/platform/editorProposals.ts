import { decodeLedger } from "./ledgerText";
import {
  arrivalLineOf,
  buildHandProposal,
  decisionLinesOf,
  editHistoryEntry,
  handProposalCategory,
  handProposalHistory,
  handProposalTarget,
  handSelectionOf,
  locateProposal,
  matchesSavedText,
  parseProposalLines,
  proposalId as bodyProposalId,
  proposalLinesOf,
  resolveProposals,
  type HandProposalKind,
  type ProposalDecisionStatus,
  type ProposalView,
  withFreeId,
  type Proposal,
} from "../shared";
import { appendLedger } from "./editorLedger";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { readWorkMemoMarkers } from "./memoMarkers";
import { acceptProposalCarrying, recordLineChange, type AcceptMarkers, type PlacedProposal } from "./sameLine";
import { readTextFile, writeTextFilePreservingFormat } from "./textFile";

/**
 * **編集者の提案の台帳（`.aiwriter/proposals/proposals.jsonl`）**（設計書 13.4・13.5。段 4-4）。
 *
 * - 行の読み方・足す行の形は本体の部品（本体 1.14.7 で core へ移った `parseProposalLines`・`proposalLinesOf`・`decisionLinesOf`。
 *   0.7.3 まではモバイル版に読み方の写しがあった）。提案と決定の突き合わせは本体の `resolveProposals`（後から来た決定が勝つ）
 * - 編集部が置く提案（4. 修正提案・メモ）の決まりは本体の `core/handProposalRules.ts`：選んだ所の整え方・置く直前の本文との照らし・
 *   意見だけの見分け・編集履歴の文
 * - 作者の採否（採る・見送る・読んだ）は、提案を書き換えず決定の行を足す（本体の設計書 5.6.1.1）
 * - 台帳は足すだけ
 */
// 本体の `core/proposalLines.ts`（`.aiwriter/proposals/` の `proposals.jsonl`）と同じ置き場。0.1.142〜0.3.0 は `.aiwriter/proposals.jsonl` を
// 読んでいて、パソコンの編集部の提案が出ていなかった（2026-12-06。`test/editorProposalsPath.test.ts`）
export const EDITOR_PROPOSALS_PATH = ".aiwriter/proposals/proposals.jsonl";
/** 編集履歴（本体の `core/editHistoryFormat.ts` の置き場） */
export const EDIT_HISTORY_PATH = ".aiwriter/history/edits.jsonl";

/** 台帳の中身から、`file`（作品フォルダーからの相対パス）のまだ決めていない提案を */
export function pendingEditorProposals(source: string, file: string): ProposalView[] {
  return resolveProposals(parseProposalLines(source)).filter((view) => view.status === "pending" && view.file === file);
}

/** 作品の台帳の提案を全部（決定と突き合わせたもの）。無ければ・読めなければ空 */
export async function readEditorProposals(store: FileStore, workRoot: string): Promise<ProposalView[]> {
  try {
    const bytes = await store.readFile(joinStorePath(workRoot, EDITOR_PROPOSALS_PATH));
    return resolveProposals(parseProposalLines(decodeLedger(bytes)));
  } catch (error) {
    if (error instanceof FileNotFoundError) return [];
    return [];
  }
}

/** 作品の台帳を読む。無ければ・読めなければ空（板に出ないだけ） */
export async function readPendingEditorProposals(store: FileStore, workRoot: string, file: string): Promise<ProposalView[]> {
  return (await readEditorProposals(store, workRoot)).filter((view) => view.status === "pending" && view.file === file);
}

/** 選んだ所（欄の本文の中の位置）を、提案にできる1行の中の範囲へ。できなければ訳 */
export function handPlaceOf(
  text: string,
  selection: { start: number; end: number },
  kind: HandProposalKind
): { ok: true; line: number; start: number; end: number; empty: boolean; original: string; target: string } | { ok: false; reason: string } {
  const lines = text.split("\n");
  const position = (offset: number) => {
    const before = text.slice(0, offset).split("\n");
    return { line: before.length - 1, character: before[before.length - 1]!.length };
  };
  const from = position(Math.min(selection.start, selection.end));
  const to = position(Math.max(selection.start, selection.end));
  const selected = handSelectionOf(
    { startLine: from.line, startCharacter: from.character, endLine: to.line, endCharacter: to.character },
    (line) => (lines[line] ?? "").length,
    kind
  );
  if (!selected.ok) {
    return {
      ok: false,
      reason: selected.problem === "multiLine" ? "提案は1行の中で選んでください（行をまたいだ選択は追加できません）" : "直したい箇所を本文で選んでから、もう一度お試しください",
    };
  }
  const picked = handProposalTarget(lines[selected.line] ?? "", selected.start, selected.end);
  if (!picked.ok) return { ok: false, reason: picked.reason };
  return { ok: true, line: selected.line + 1, start: selected.start, end: selected.end, empty: selected.empty, original: picked.original, target: picked.target };
}

/**
 * 提案を置く（4. 修正提案・メモ）。置く直前に保存されている本文と照らし、合わなければ置かない（本体と同じ。作者へ届くのはファイル）。
 * 置いたら編集履歴にも1行足す（本体の `handProposalHistory`・`editHistoryEntry`）
 */
export async function placeHandProposal(input: {
  store: FileStore;
  workRoot: string;
  /** 作品フォルダーからの道 */
  file: string;
  /** いま保存されている本文 */
  savedText: string;
  place: Extract<ReturnType<typeof handPlaceOf>, { ok: true }>;
  kind: HandProposalKind;
  suggestion: string;
  reason: string;
  /** 編集者の名前（GitHub のログイン名） */
  editor: string;
  now?: Date;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const now = input.now ?? new Date();
  // 届いたときの行の文と、その上のメモでない行の数（本体 1.15.8。印が読めなければ数は持たせない）
  const markers = await readWorkMemoMarkers(input.store, input.workRoot).catch(() => undefined);
  const built = buildHandProposal({
    ...arrivalLineOf(input.savedText, input.place.line, markers),
    file: input.file,
    line: input.place.line,
    original: input.place.original,
    target: input.place.target,
    suggestion: input.suggestion,
    reason: input.reason,
    proposer: input.editor,
    time: now.toISOString(),
    category: handProposalCategory(input.kind),
  });
  if (!built.ok) return { ok: false, reason: built.reason };
  if (!matchesSavedText(input.savedText, built.proposal, input.place)) {
    return { ok: false, reason: "選択箇所が、保存されている本文と一致しません。「1. 最新原稿の受け取り」で受信し直してから、もう一度選んでください" };
  }
  await appendLedger(input.store, input.workRoot, EDITOR_PROPOSALS_PATH, proposalLinesOf([built.proposal]));
  const history = handProposalHistory(input.kind, input.place.line, built.proposal);
  await appendLedger(input.store, input.workRoot, EDIT_HISTORY_PATH, [
    editHistoryEntry({ time: now.toISOString(), actor: "editor", actorName: input.editor, action: history.action, file: input.file, detail: history.detail, editorLogin: input.editor }),
  ]);
  return { ok: true };
}

/** 作者の採否を足す（提案は書き換えない。後から来た決定が勝つ） */
export async function decideEditorProposal(
  store: FileStore,
  workRoot: string,
  proposalId: string,
  status: ProposalDecisionStatus,
  /** 作者の GitHub のログイン名（分からなければ省く。本体と同じく、無い行は名前なしで出る） */
  author: string | undefined,
  now = new Date()
): Promise<void> {
  const key = unrecordedKey(workRoot, proposalId);
  try {
    await appendLedger(store, workRoot, EDITOR_PROPOSALS_PATH, decisionLinesOf([{ proposalId, time: now.toISOString(), decidedBy: author ?? "", ...(author ? { decidedByLogin: author } : {}), status, note: "" }]));
  } catch (error) {
    // ［採る］は、本文を直し終えてから呼ばれる
    if (status === "accepted") unrecorded.add(key);
    throw error;
  }
  unrecorded.delete(key);
}

/**
 * 本文は直したのに、採った決定の行をまだ書けていない提案（アプリを閉じるまで）。もう一度［採る］を押したとき、直す所が見つからなくても、
 * 決定の行だけを書く。覚えないと「本文が変わった」と断り、直した提案を［見送る］しか残らない（引継ぎ書 393章）
 */
const unrecorded = new Set<string>();
const unrecordedKey = (workRoot: string, proposalId: string) => `${workRoot}\u0000${proposalId}`;
export const isAppliedUnrecorded = (workRoot: string, proposalId: string): boolean => unrecorded.has(unrecordedKey(workRoot, proposalId));
/** 採否を書けなかったときの1行 */
export const decisionFailedText = (workRoot: string, proposalId: string): string =>
  isAppliedUnrecorded(workRoot, proposalId) ? "本文は直しましたが、採ったことを記録できませんでした。もう一度［採る］を押すと、記録だけをします" : "採否を保存できませんでした";

/** 作者が［採る］を押したときの本文（その行の中の直す所だけを替える）。本文が変わっていて見つからなければ undefined */
export function acceptedText(text: string, proposal: Pick<ProposalView, "line" | "original" | "target" | "suggestion" | "targetOffset">): { text: string; caret: number } | undefined {
  const located = locateProposal(text, proposal);
  if (located.kind !== "found") return undefined;
  const lines = text.split("\n");
  const lineStart = lines.slice(0, proposal.line - 1).reduce((sum, row) => sum + row.length + 1, 0);
  const at = lineStart + located.at;
  return { text: text.slice(0, at) + proposal.suggestion + text.slice(at + proposal.target.length), caret: at + proposal.suggestion.length };
}

/** ［採る］のときの、作品のメモの印。行の文の無い古い提案では設定を読まない（印は使われない。設定が壊れていても採れる） */
export async function acceptMarkersFor(store: FileStore, workRoot: string, proposal: Pick<PlacedProposal, "lineText">): Promise<AcceptMarkers> {
  if (proposal.lineText === undefined) return "unreadable";
  return readWorkMemoMarkers(store, workRoot).catch(() => "unreadable" as const);
}

/**
 * 検出の指摘を提案として置くときの、届いたときの行の手がかり（本体の提案パネルの `savedLineOf` と同じ）。保存してある本文が
 * 読めない・その行に原文が無い（検出のあとで本文が変わった）ときは持たせない（違う文を持たせると、採る側がその文の行を探しに行く）
 */
async function savedLineOf(store: FileStore, workRoot: string, path: string, line: number, original: string, lineAtDetection?: string): Promise<ReturnType<typeof arrivalLineOf>> {
  let text: string;
  try {
    text = (await readTextFile(store, path)).text.replace(/\r\n?/g, "\n");
  } catch {
    return {};
  }
  const lineText = text.split("\n")[line - 1];
  if (lineText === undefined || original === "" || !lineText.includes(original)) return {};
  if (lineAtDetection !== undefined && lineText !== lineAtDetection) return {};
  return arrivalLineOf(text, line, await readWorkMemoMarkers(store, workRoot).catch(() => undefined));
}

/** 検出（誤字脱字・推敲・異字同訓）の分類名（本体の提案パネルの分類と同じ字） */
export const DETECTION_CATEGORY = { typo: "誤字脱字", proofread: "推敲", ijidokun: "異字同訓", notation: "表記ゆれ", deviation: "プロット逸脱", contradiction: "矛盾検知", foreshadow: "伏線", resolution: "伏線の回収" } as const;

/**
 * 3. 機械による検出の指摘を、本文に当てずに提案として置く（編集部の作品。本体の提案パネルの `proposeIssue` と同じ形：
 * 番号は本体の `proposalId`、編集履歴は「〇〇の修正を提案した」）。採るかは作者が決める
 */
export async function placeDetectedProposal(input: {
  store: FileStore;
  workRoot: string;
  /** 置き場の根からの道 */
  path: string;
  finding: { line: number; original: string; target: string; suggestion: string; reason: string; targetOffset?: number; lineAtDetection?: string };
  kind: keyof typeof DETECTION_CATEGORY;
  editor: string;
  now?: Date;
}): Promise<void> {
  const now = (input.now ?? new Date()).toISOString();
  const file = input.path.startsWith(`${input.workRoot}/`) ? input.path.slice(input.workRoot.length + 1) : input.path;
  const category = DETECTION_CATEGORY[input.kind];
  const { line, original, target, suggestion, reason, targetOffset, lineAtDetection } = input.finding;
  const arrival = await savedLineOf(input.store, input.workRoot, input.path, line, original, lineAtDetection);
  const proposal: Proposal = { id: bodyProposalId(file, line, target, suggestion, targetOffset), time: now, proposer: input.editor, file, line, original, target, suggestion, reason, category, ...(targetOffset === undefined ? {} : { targetOffset }), ...arrival };
  // 番号は行・直す語・直し方から作るので、「よい。よい。」の1つめと2つめが同じになる。台帳にほかの所への提案があれば、別の番号にする（本体の決まり）
  const placed = withFreeId(await readEditorProposals(input.store, input.workRoot), proposal);
  await appendLedger(input.store, input.workRoot, EDITOR_PROPOSALS_PATH, proposalLinesOf([placed]));
  await appendLedger(input.store, input.workRoot, EDIT_HISTORY_PATH, [
    editHistoryEntry({ time: now, actor: "editor", actorName: input.editor, action: `${category}の修正を提案した`, file, detail: `${line}行 「${target}」→「${suggestion}」`, editorLogin: input.editor }),
  ]);
}

/**
 * 作者が［校正・メモ］のタブで編集者の提案を［採る］とき、原稿のファイルのその所だけを替える（開いていない話。AI の指摘の
 * `applyProposal` と同じく、元の文字コード・改行で書き戻す）。本文が変わっていて見つからなければ書かない
 */
export async function acceptEditorProposalInFile(
  store: FileStore,
  path: string,
  proposal: PlacedProposal & { id?: string; time?: string },
  workRoot: string
): Promise<"applied" | "stale" | "overlap" | "config" | "unsure" | "failed" | { locked: string }> {
  let content;
  try {
    content = await readTextFile(store, path);
  } catch {
    return "failed";
  }
  if (content.hasConflictMarkers) return "failed";
  // 同じ行の片方を先に採っていたら、控えから原文を付け替えて当てる（`sameLine.ts`。重なれば当てずに残す）
  // 届いたときの行の文があれば、その行を探して当てる。決まらなければ当てない
  const markers = await acceptMarkersFor(store, workRoot, proposal);
  const next = acceptProposalCarrying(path, proposal, proposal.time, content.text.replace(/\r\n?/g, "\n"), markers);
  if (next.kind === "configUnreadable") return "config";
  if (next.kind === "unsureTarget") return "unsure";
  // 前の［採る］で直し終えていて、記録だけが残っている
  if (next.kind !== "applied" && proposal.id !== undefined && isAppliedUnrecorded(workRoot, proposal.id)) return "applied";
  if (next.kind !== "applied") return next.kind;
  const written = await writeTextFilePreservingFormat(store, path, next.text, content, content.hash);
  // 編集者が校閲中の話（書き込み口の関所が断った）。決定の行は呼ぶ側が足さない
  if (!written.ok) return written.reason === "review_locked" && written.detail !== undefined ? { locked: written.detail } : "failed";
  // 控えるのは、書き込みが通ったあと
  recordLineChange(path, next.change);
  return "applied";
}
