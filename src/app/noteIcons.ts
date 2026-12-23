import type { ProposalKind } from "./typoProposals";

/**
 * **［校正・メモ］の種類のアイコン**（2026-12-12 作者「種類ごとに分ける必要はありません。文章上の位置に合わせて、並べ、タップしたらその項目と
 * 本文が上下に並ぶ感じです。文類はアイコンとかで識別できるように。」。絵は `docs/試作/校正・メモの並びの案`。引継ぎ書 346章）。
 *
 * 札の字（「付箋」「推敲」など）の代わりに出すので、読み上げのための名前（`aria-label`）を必ず付ける。
 * 人が書いたもの（付箋・編集者の提案）は朱、AI の指摘は藍。表記ゆれと伏線の回収は絵に無かったので、同じ線の太さで足した
 */
export type NoteIcon = ProposalKind | "memo" | "editor" | "keepWord";

const svg = (path: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

const ICONS: Readonly<Record<NoteIcon, { name: string; mark: string }>> = {
  typo: { name: "誤字脱字", mark: svg('<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>') },
  proofread: { name: "推敲", mark: svg('<path d="M4 6h16M4 11h10"/><path d="M4 17c2-3 4-3 6 0s4 3 6 0 3-2 4-1"/>') },
  ijidokun: {
    name: "異字同訓",
    mark: svg('<rect x="3.5" y="3.5" width="11" height="11" rx="2"/><path d="M18 9.5h.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2V18"/>'),
  },
  notation: { name: "表記ゆれ", mark: svg('<path d="M4 9c2.7-3.5 5.3-3.5 8 0s5.3 3.5 8 0"/><path d="M4 16c2.7-3.5 5.3-3.5 8 0s5.3 3.5 8 0"/>') },
  deviation: { name: "プロット逸脱", mark: svg('<path d="M6 21V4M6 13c0-4 3-5 12-5"/><path d="M14 4l4 4-4 4"/>') },
  contradiction: { name: "矛盾", mark: svg('<path d="M3 8h13l-4-4M21 16H8l4 4"/>') },
  foreshadow: { name: "伏線", mark: svg('<path d="M6 21V4c4-2 7 2 12 0v9c-5 2-8-2-12 0"/>') },
  resolution: { name: "伏線の回収", mark: svg('<path d="M6 21V4c4-2 7 2 12 0v6"/><path d="M6 13c2-.8 3.5-.6 5-.2"/><path d="M12 17l3 3 6-6"/>') },
  keepWord: { name: "指摘対象外", mark: svg('<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>') },
  memo: { name: "付箋", mark: svg('<path d="M4 4h16v10l-6 6H4z"/><path d="M20 14h-6v6"/>') },
  editor: { name: "編集者の提案", mark: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.5-6 8-6s8 2 8 6"/>') },
};

/** 行の頭のアイコン（名前つき） */
export function noteIcon(kind: NoteIcon): string {
  const human = kind === "memo" || kind === "editor";
  return `<span class="note-icon${human ? " human" : ""}" role="img" aria-label="${ICONS[kind].name}">${ICONS[kind].mark}</span>`;
}

/** ボタンの字の上に置くアイコン（名前はボタンの字が持つ） */
export function noteMark(kind: NoteIcon): string {
  return `<span class="note-icon" aria-hidden="true">${ICONS[kind].mark}</span>`;
}
