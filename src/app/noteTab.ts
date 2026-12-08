import { parseMemos, type ProposalView } from "../shared";
import { readEditorProposals } from "../platform/editorProposals";
import { classifyWorks } from "../platform/editorWorkspace";
import type { FileStore } from "../platform/fileStore";
import { readWorkMemoMarkers } from "../platform/memoMarkers";
import { readTextFile } from "../platform/textFile";
import { findWorkRoots } from "../platform/workScan";
import { escapeHtml } from "./menuScreen";
import { mergeNoteRows, renderNoteBoard, type NoteRow } from "./noteBoard";
import type { TypoProposal } from "./typoProposals";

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
    let memos: ReturnType<typeof parseMemos> = [];
    if (markers) {
      try {
        memos = parseMemos((await readTextFile(store, path)).text.replace(/\r\n?/g, "\n"), path, markers).filter((memo) => !memo.unclosed);
      } catch {
        memos = [];
      }
    }
    const rows = mergeNoteRows(memos, editorByPath.get(path) ?? [], aiByPath.get(path) ?? []);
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
        renderNoteBoard(group.rows) +
        `</section>`
    )
    .join("");
}
