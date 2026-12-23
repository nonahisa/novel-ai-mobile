import { escapeHtml } from "./menuScreen";
import { noteIcon } from "./noteIcons";
import { kindOf, markTarget, renderProposalItem, type TypoProposal } from "./typoProposals";
import { describeTargetOrdinal, type ProposalView, type SceneMemo } from "../shared";

/**
 * **横の板の「校正・メモ」**（2026-11-20 夜 作者の答え「本体と同じく位置の順に1列」。本体の設計書 6.40・6.96 の校正・メモパネル、
 * 並べ方は本体の `core/sceneMemoRows.ts` の `mergeNoteRows`）。
 *
 * 開いている話の、作者の付箋（本文の `//` などの行）・編集者の提案（`.aiwriter/proposals/proposals.jsonl` のまだ決めていないもの）・
 * AI の指摘（誤字脱字・推敲。端末の提案）を、**種類で分けず本文の行の順に1列に並べる**。同じ行なら、作者の付箋 → 編集者の提案 →
 * AI の指摘の順（本体と同じ：人が書いたものを先に読ませる）。同じ行・同じ種類は届いた順のまま。
 *
 * - 行を押すとその行の頭へ（付箋・編集者の提案・AI の指摘のどれも）
 * - AI の指摘は［採る］［見送る］（これまでどおり）
 * - 編集者の提案は見て飛ぶだけ。採る・見送るの記録（台帳へ書く）はまだ作っていない
 * - 種類は行の頭のアイコンで分かる（`noteIcons.ts`。2026-12-12 作者の答え）。下のタブ（`noteTab.ts`）と横の板で同じ
 * - 下のタブ（`place` が "tab"）では、作者が選んだ絵のとおり、本文のその所と直す字だけを並べる（電話の幅と iPad の横。CSS で絞る）。
 *   横の板は絵に無いので、アイコンのほかは前のまま（［採る］［見送る］も行に置く）
 * - 置き場は分かれたまま（付箋は本文の中・指摘は端末・提案は台帳）。混ぜるのは画面の上だけ
 */
export type NoteRow =
  | { kind: "memo"; line: number; memo: SceneMemo }
  | { kind: "editor"; line: number; proposal: ProposalView }
  | { kind: "ai"; line: number; proposal: TypoProposal };

const RANK: Record<NoteRow["kind"], number> = { memo: 0, editor: 1, ai: 2 };

export function mergeNoteRows(memos: readonly SceneMemo[], editor: readonly ProposalView[], ai: readonly TypoProposal[]): NoteRow[] {
  const rows: NoteRow[] = [
    ...memos.map((memo): NoteRow => ({ kind: "memo", line: memo.line, memo })),
    ...editor.map((proposal): NoteRow => ({ kind: "editor", line: proposal.line, proposal })),
    ...ai.map((proposal): NoteRow => ({ kind: "ai", line: proposal.line, proposal })),
  ];
  // sort は同じ値の並びを保つ（届いた順が最後の決め手）
  return rows.sort((a, b) => a.line - b.line || RANK[a.kind] - RANK[b.kind]);
}

/** 編集者の提案の主文（本体の `proposalHeadline` と同じ形）：直す案があれば「直す所」→「案」、無ければ意見 */
export function editorHeadline(proposal: Pick<ProposalView, "target" | "suggestion" | "reason" | "original" | "targetOffset">): string {
  if (proposal.suggestion && proposal.target) return `「${proposal.target}」→「${proposal.suggestion}」${describeTargetOrdinal(proposal)}`;
  return proposal.reason || proposal.original;
}

/** 並べる所：原稿の横の板か、下のタブか */
export type NotePlace = "board" | "tab";

/** 行を引く印。位置（何番目）で引くと、上の1件を採ったあとに別の行を指す */
export function noteKey(row: NoteRow): string {
  return row.kind === "memo" ? `memo:${row.line}:${row.memo.text}` : `${row.kind}:${row.proposal.id}`;
}

/**
 * 1件を決めたあとに出す、次の1件（2026-12-23 作者の答え「決めたら次の1件を出す」）。決める前には無かった印を飛ばして探すのは、付箋の
 * 印に行の番号が入っているため（上の付箋を消すと、下の付箋の印が替わる）。`before` は決めた行より前にあった行の印。無ければ undefined
 */
export function nextAfterDecision(rows: readonly NoteRow[], before: ReadonlySet<string>): NoteRow | undefined {
  return rows.find((row) => !before.has(noteKey(row)));
}

/** 行の種類（アイコン） */
export function noteIconOf(row: NoteRow): string {
  return noteIcon(row.kind === "ai" ? kindOf(row.proposal) : row.kind);
}

const attrs = (row: NoteRow) => ` data-note-kind="${row.kind}" data-note-line="${row.line}"`;

function renderRow(row: NoteRow, place: NotePlace): string {
  const icon = noteIconOf(row);
  switch (row.kind) {
    case "ai": {
      // 並べて見せる2行（「プロットでは」「この話では」）を持つ指摘は、一覧では本文の所と、照らした相手の1行だけにする
      const [other] = row.proposal.compare ?? [];
      const short =
        place === "tab" && other
          ? `<p class="proposal-line note-short">${markTarget(row.proposal)}</p><p class="note-short note-short-why">${escapeHtml(`${other.label}「${other.text}」`)}</p>`
          : "";
      return renderProposalItem(row.proposal, attrs(row), "note-row proposal", icon + short);
    }
    case "memo": {
      const body = [row.memo.tag, row.memo.text].filter(Boolean).join("　");
      return `<li class="note-row note-memo"${attrs(row)}>${icon}<p class="note-head">${escapeHtml(body)}</p><p class="proposal-why"><span class="note-where">${row.line}行</span></p></li>`;
    }
    case "editor": {
      const headline = editorHeadline(row.proposal);
      const note = row.proposal.suggestion ? row.proposal.reason : "";
      // 作者の採否（設計書 13.5。本体の 5.6.1.1）：直す案があれば［採る］［見送る］、意見だけなら［読んだ］。決定の行を台帳に足す
      const id = escapeHtml(row.proposal.id);
      const actions = row.proposal.suggestion
        ? `<button type="button" class="ghost" data-editor-decide="rejected" data-editor-proposal="${id}">見送る</button><button type="button" data-editor-decide="accepted" data-editor-proposal="${id}">採る</button>`
        : `<button type="button" data-editor-decide="read" data-editor-proposal="${id}">読んだ</button>`;
      const { target, suggestion, original, reason } = row.proposal;
      const head =
        place === "tab"
          ? `<p class="proposal-line">${target ? markTarget({ ...row.proposal, target }) : escapeHtml(original)}</p>` +
            (suggestion && target ? `<p class="proposal-fix"><span class="proposal-from">${escapeHtml(target)}</span> → <span class="proposal-to">${escapeHtml(suggestion)}</span></p>` : "")
          : `<p class="note-head">${escapeHtml(headline)}</p>`;
      const why = place === "tab" ? reason : note !== headline ? note : "";
      return (
        `<li class="note-row note-editor"${attrs(row)}>${icon}${head}` +
        `<p class="proposal-why"><span class="note-where">${row.line}行${why ? "・" : ""}</span>${escapeHtml(why ?? "")}</p>` +
        `<div class="proposal-actions">${actions}</div></li>`
      );
    }
  }
}

export function renderNoteBoard(rows: readonly NoteRow[], place: NotePlace = "board"): string {
  if (rows.length === 0) return `<div class="proposal-list"><div class="work-empty" aria-hidden="true"></div></div>`;
  return `<ol class="proposal-list note-list">${rows.map((row) => renderRow(row, place)).join("")}</ol>`;
}
