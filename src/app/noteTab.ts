import { originalStartIn, parseMemos, targetOffsetIn, type ProposalView } from "../shared";
import { readEditorProposals } from "../platform/editorProposals";
import { classifyWorks } from "../platform/editorWorkspace";
import type { FileStore } from "../platform/fileStore";
import { lineNow, proposalPlaceShown, shownOriginal, type AcceptMarkers } from "../platform/sameLine";
import { readWorkMemoMarkers } from "../platform/memoMarkers";
import { readTextFile } from "../platform/textFile";
import { findWorkRoots } from "../platform/workScan";
import { ICON_BACK, escapeHtml } from "./menuScreen";
import { mergeNoteRows, noteIconOf, renderNoteBoard, type NoteRow } from "./noteBoard";
import { foreshadowButton, keepWordButton, renderCompared, type TypoProposal } from "./typoProposals";
import { withoutFixed } from "./fixedByHand";

/**
 * **下のタブ［校正・メモ］**（2026-12-08 作者の答え「下のタブも［校正・メモ］に揃える」。母艦経由。引継ぎ書 279章）。
 *
 * 原稿の横の板の［校正・メモ］（`noteBoard.ts`）と同じ並びを、話ごとに束ねて出す：付箋（本文の `//` などの行）・AI の指摘・
 * 編集者の提案を、本文の位置の順に1列（並べる部品は横の板と同じ `mergeNoteRows`・`renderNoteBoard`。片方だけ違う作りにしない）。
 * 電話の幅では横の板が出ないので、編集者の提案の［採る］［見送る］［読んだ］もここで付けられる。
 *
 * - 出す話：最後に開いた話（付箋が無くても見出しだけ先に）・AI の指摘がある話・まだ決めていない編集者の提案がある話
 * - 作品はいまのモードの作品だけ（作者モードは作者の作品、編集者モードは編集部の作品。2026-12-06 作者の答え）
 * - 編集部の作品では、編集者の提案は自分が置いたものなので採否のボタンを出さない（`data-editor-work`）
 */
export interface NoteGroup {
  root: string;
  path: string;
  name: string;
  rows: NoteRow[];
  editorWork: boolean;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.(txt|md)$/i, "");

export async function collectNoteGroups(
  store: FileStore,
  ai: readonly TypoProposal[],
  last: { root: string; path: string } | undefined,
  editorMode: boolean
): Promise<NoteGroup[]> {
  const kinds = await classifyWorks(store, await findWorkRoots(store).catch(() => [] as string[]));
  const roots = new Set(editorMode ? kinds.editor : kinds.author);
  const editorRoots = new Set(kinds.editor);
  const rootOf = (path: string) => [...roots].filter((root) => path.startsWith(`${root}/`)).sort((a, b) => b.length - a.length)[0];

  const editorByPath = new Map<string, ProposalView[]>();
  for (const root of roots) {
    for (const view of await readEditorProposals(store, root)) {
      if (view.status !== "pending") continue;
      const path = `${root}/${view.file}`;
      editorByPath.set(path, [...(editorByPath.get(path) ?? []), view]);
    }
  }
  const aiByPath = new Map<string, TypoProposal[]>();
  for (const item of ai) if (roots.has(item.root) || rootOf(item.path)) aiByPath.set(item.path, [...(aiByPath.get(item.path) ?? []), item]);

  const paths = [...new Set([...(last && rootOf(last.path) ? [last.path] : []), ...aiByPath.keys(), ...editorByPath.keys()])];
  const markersOf = new Map<string, Awaited<ReturnType<typeof readWorkMemoMarkers>> | undefined>();
  const groups: NoteGroup[] = [];
  for (const path of paths) {
    const root = rootOf(path);
    if (!root) continue;
    if (!markersOf.has(root)) markersOf.set(root, await readWorkMemoMarkers(store, root).catch(() => undefined));
    const markers = markersOf.get(root);
    const text = await readTextFile(store, path).then((file) => file.text.replace(/\r\n?/g, "\n"), () => undefined);
    let memos: ReturnType<typeof parseMemos> = [];
    if (markers && text !== undefined) {
      try {
        memos = parseMemos(text, path, markers).filter((memo) => !memo.unclosed);
      } catch {
        memos = [];
      }
    }
    const findings = aiByPath.get(path) ?? [];
    const rows = mergeNoteRows(memos, editorByPath.get(path) ?? [], text === undefined ? findings : withoutFixed(findings, text));
    if (rows.length === 0 && path !== last?.path) continue;
    groups.push({ root, path, name: nameOf(path), rows, editorWork: editorRoots.has(root) });
  }
  return groups;
}

/** 話ごとの束。見出しは話の名前と件数。押せば話を開く（`data-note-open`） */
export function renderNoteGroups(groups: readonly NoteGroup[]): string {
  if (groups.length === 0) return `<div class="proposal-list"><div class="work-empty" aria-hidden="true"></div></div>`;
  return groups
    .map(
      (group) =>
        `<section class="menu-section proposal-group note-group" data-note-root="${escapeHtml(group.root)}" data-note-path="${escapeHtml(group.path)}"${group.editorWork ? ' data-editor-work="1"' : ""}>` +
        `<h2><button type="button" class="note-open" data-note-open>${escapeHtml(`${group.name}・${group.rows.length}件`)}</button></h2>` +
        renderNoteBoard(group.rows, "tab") +
        `</section>`
    )
    .join("");
}

/**
 * **電話と iPad の縦の［校正・メモ］：選んだ1件を全画面で**（2026-12-08 作者「モバイル版でチェックする時は、全画面パネルにして、項目を選ぶと
 * 上半分に本文蛍光ペン状態、下に選択した指摘と選択肢ボタンを表示してください」「表示は絞ってください。なおスマホ版だけです」。母艦経由）。
 *
 * - 上半分：その話の本文。選んだ所（直す字。付箋は行ぜんたい）に蛍光ペン（`<mark class="note-focus-mark">`）。その行が見える所へ送る
 * - 下半分：選んだ1件（横の板の行と同じ描き方。`renderNoteBoard` の1行）と、その種類のボタン（AI：［見送る］［採る］、編集者の提案：
 *   ［見送る］［採る］か［読んだ］、付箋：［済み］［開く］）。ボタンは一覧と同じ印（`data-accept` など）なので、押した後の動きは一覧と同じ
 * - 絞る：見出しは［‹ 一覧］・話の名前・「5／9」と上下の矢印だけ（2026-12-12 作者「案の1だが、選択しなくても一覧に戻れるようにして欲しい」。
 *   一覧へ戻る道は、いつも左上に字で出す。矢印は、その話の前の・次の1件へ）
 * - iPad の縦（600〜839px）も電話と同じ形（2026-12-23 作者の答え「電話と同じ形」）
 * - 1件を決めたら、その話の次の1件を出す。最後まで来たら一覧へ（同じ日の作者の答え。12-08 の「いまのまま一覧に戻る」から変わった）
 * - iPad の横（840px 以上）では、同じものを一覧の右に並べる（同じ日に選ばれた絵。`.note-focus` の CSS）
 * - 本文は書き換えない（書き換えるのは［採る］と、付箋の行を消す［済み］を押したときだけ。［済み］は `memoDone.ts`）
 */
/**
 * `path` を渡すと、同じ行の片方を先に採って原文が変わっていても、付け替えた原文で直す字を指す（`sameLine.ts`）。
 * 編集者の提案は、［採る］で替わる所を指す。行が見つからなければ undefined（どこも光らせない）
 *
 * @param markers その作品のメモの印（［採る］と同じもの。`acceptMarkersFor`）
 */
export function noteFocusRange(text: string, row: NoteRow, path: string, markers: AcceptMarkers): { line: number; start: number; end: number } | undefined {
  if (row.kind === "editor") return proposalPlaceShown(path, row.proposal, row.proposal.time, text, markers);
  const lines = text.split("\n");
  if (row.kind === "memo") return { line: row.line, start: 0, end: (lines[row.line - 1] ?? "").length };
  const { target } = row.proposal;
  const line = lineNow(row.proposal, lines);
  const lineText = lines[line - 1] ?? "";
  const shown = shownOriginal(path, { ...row.proposal, line }, row.proposal.at, text);
  const from = originalStartIn(lineText, shown);
  const inside = targetOffsetIn({ ...shown, target });
  if (from < 0 || inside < 0) return { line, start: 0, end: lineText.length };
  return { line, start: from + inside, end: from + inside + target.length };
}

const chevron = (path: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const ICON_UP = chevron("M6 15l6-6 6 6");
const ICON_DOWN = chevron("M6 9l6 6 6-6");

export function renderNoteFocus(group: Pick<NoteGroup, "name" | "root" | "path" | "editorWork">, text: string, row: NoteRow, markers: AcceptMarkers, at: { index: number; total: number }): string {
  const range = noteFocusRange(text, row, group.path, markers);
  const lines = text.split("\n");
  const body = lines
    .map((line, index) => {
      const no = index + 1;
      if (no !== range?.line) return `<p class="note-focus-line">${escapeHtml(line) || "&nbsp;"}</p>`;
      return (
        `<p class="note-focus-line current" id="noteFocusCurrent">${escapeHtml(line.slice(0, range.start))}` +
        `<mark class="note-focus-mark">${escapeHtml(line.slice(range.start, range.end))}</mark>${escapeHtml(line.slice(range.end))}</p>`
      );
    })
    .join("");
  const item = renderFocusItem(row);
  return (
    `<div class="note-focus" role="dialog" aria-modal="true" data-note-root="${escapeHtml(group.root)}" data-note-path="${escapeHtml(group.path)}"${group.editorWork ? ' data-editor-work="1"' : ""}>` +
    `<header class="appbar note-focus-bar"><button type="button" class="appbar-back note-focus-back" data-note-focus-close aria-label="一覧へ戻る">${ICON_BACK}一覧</button><h1 class="appbar-title">${escapeHtml(group.name)}</h1>` +
    `<span class="note-steps"><span class="note-count">${at.index + 1} / ${at.total}</span>` +
    `<button type="button" data-note-step="-1" aria-label="前の1件"${at.index <= 0 ? " disabled" : ""}>${ICON_UP}</button>` +
    `<button type="button" data-note-step="1" aria-label="次の1件"${at.index >= at.total - 1 ? " disabled" : ""}>${ICON_DOWN}</button></span></header>` +
    `<div class="note-focus-text">${body}</div>` +
    `<div class="note-focus-item">${noteIconOf(row)}${item}</div>` +
    `</div>`
  );
}

/**
 * 全画面の下の1件（2026-12-08 作者の答え「種類の札と行を消し、直す前と後と理由だけ」）。場所は上半分の蛍光ペンで分かるので、
 * 行の番号と種類の札（付箋・編集者の提案）は出さない。ボタンの印は一覧と同じ（押したあとの動きも同じ）
 */
function renderFocusItem(row: NoteRow): string {
  const fix = (target: string, suggestion: string) =>
    suggestion ? `<p class="proposal-fix"><span class="proposal-from">${escapeHtml(target)}</span> → <span class="proposal-to">${escapeHtml(suggestion)}</span></p>` : "";
  const why = (text: string) => (text ? `<p class="proposal-why">${escapeHtml(text)}</p>` : "");
  switch (row.kind) {
    case "ai": {
      const item = row.proposal;
      const id = escapeHtml(item.id);
      return (
        `<ol class="proposal-list"><li class="note-row proposal" data-proposal="${id}" data-note-kind="ai">` +
        (item.compare ? renderCompared(item.compare) : "") +
        fix(item.target, item.suggestion) +
        why(`${item.reason}${item.explanation ? `：${item.explanation}` : ""}`) +
        `<div class="proposal-actions">${keepWordButton(item)}<button class="ghost" data-dismiss="${id}">見送る</button>${item.suggestion ? `<button data-accept="${id}">採る</button>` : foreshadowButton(item) || (item.compare || item.foreshadow ? `<button type="button" data-note-open>開く</button>` : "")}</div></li></ol>`
      );
    }
    case "editor": {
      const item = row.proposal;
      const id = escapeHtml(item.id);
      const actions = item.suggestion
        ? `<button type="button" class="ghost" data-editor-decide="rejected" data-editor-proposal="${id}">見送る</button><button type="button" data-editor-decide="accepted" data-editor-proposal="${id}">採る</button>`
        : `<button type="button" data-editor-decide="read" data-editor-proposal="${id}">読んだ</button>`;
      return (
        `<ol class="proposal-list"><li class="note-row note-editor" data-note-kind="editor">` +
        (item.suggestion ? fix(item.target, item.suggestion) : "") +
        why(item.reason) +
        `<div class="proposal-actions">${actions}</div></li></ol>`
      );
    }
    case "memo":
      return (
        `<ol class="proposal-list"><li class="note-row note-memo" data-note-kind="memo">` +
        why([row.memo.tag, row.memo.text].filter(Boolean).join("　")) +
        `<div class="proposal-actions"><button type="button" class="ghost" data-memo-done>済み</button><button type="button" data-note-open>開く</button></div></li></ol>`
      );
  }
}
