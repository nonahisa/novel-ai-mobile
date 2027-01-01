import {
  AMBIGUOUS_AI_REASON,
  LineEditJournal,
  SAME_LINE_OVERLAP_REASON,
  applyFindingToText,
  carriedAimOf,
  carryAroundDetection,
  locateProposal,
  locateProposalLine,
  originalStartIn,
  proposalLineNeedsLookup,
  targetOffsetIn,
  type CarriedAim,
  type LineEdit,
  type MemoMarkers,
} from "../shared";

/**
 * **同じ行に指摘・提案が2件あるとき、片方を採っても、もう片方が当たるようにする**（2026-12-08 AQUOS の実機で見つかった。
 * 作者の答え「本体と合わせて直す」。引継ぎ書 281章・285章。本体の設計書 6.96.5・`core/lineEditJournal.ts`）。
 *
 * 指摘も提案も、検知した日の原文（その行の文）を覚えている。同じ行の片方を採ると行が変わり、もう片方の原文は
 * 本文から消える。そこで、当てた1行の書き換えを**アプリを起こしているあいだだけ**控え、原文が見つからないときに、
 * 控えた書き換えの位置から計算して原文を付け替える（本体の部品。**探し直さない**）。
 *
 * - 付け替えるのは、控えの鎖が一続きで、最後の控えのあと誰もその行に手を入れていないときだけ（作者が手で直した行には当てない）
 * - **原文の中で直す語が始まる位置（`targetOffset`。本体 1.17.2）は、原文と必ず一緒に運ぶ**。同じ語が1行に並ぶ行の指摘だけが持つ。
 *   落とすと、最初に出る同じ語を替えてしまう（「よい、よい、よい」の3つめを採って1つめが替わる。引継ぎ書 315章）
 * - **見つけたときの行の文（`lineAtDetection`。本体 1.17.3）も、原文・位置と一緒に運ぶ**。同じ語が行に2つ以上ある指摘と、直したあとの形が
 *   もう行にある指摘だけが持ち、行が一字でも違えば当てない。落とすと、作者が手で直したあとの行で、次の同じ語を替えてしまう（343章）
 * - 2つの直しが重なる（直す字が書き換わった・前に同じ句ができた）ときは、当てずに残して理由を出す（`overlap`）
 * - 時刻の無い AI の指摘（0.9.2 までに覚えたもの）は付け替えない（どの控えからたどってよいか決められない）。今までどおり外れる
 * - 台帳（proposals.jsonl）と端末の覚えの原文は書き換えない。付け替えるのは当てる計算だけ
 * - アプリを落として開き直すと控えは空になり、2件目は今までどおり外れる
 *
 * **上に行が足されて指摘の行がずれたとき**は、見つけたときの行（`onlyLine`。その話に1つだけだった行だけが持つ）と一字違わず同じ行が、
 * いまも1つだけ在れば、その行へ当てる（{@link lineNow}。引継ぎ書 415章。共通設計書 2.7「当てるときは引用で探し直す」）。
 *
 * 入口は4つ（原稿の板の AI の指摘・編集者の提案、下のタブと電話の全画面の AI の指摘・編集者の提案）。控えは1つを分け合う
 */
export const lineEdits = new LineEditJournal();

export { SAME_LINE_OVERLAP_REASON };

/** 控えの鍵。iOS の置き場の名前は NFD のことがあり、台帳や覚えの道は NFC なので、そろえてから渡す（引継ぎ書 263章） */
const keyOf = (path: string): string => path.normalize("NFC");

/** 当てた1行の書き換え（書き込みが通ったあとに控える） */
export interface LineChange {
  /** 1始まりの行 */
  line: number;
  /** 書き換える前のその行 */
  lineBefore: string;
  edit: LineEdit;
  /** 書き換える前、その行は本文に1つだけだった（番号のずれた指摘が、同じ行を指すと言える） */
  alone?: true;
}

export type SameLineOutcome =
  /** 当てた。`offset` は全文の中で修正案を入れた位置 */
  | { kind: "applied"; text: string; offset: number; change: LineChange }
  /** 同じ行の別の直しと重なる。当てずに残す */
  | { kind: "overlap" }
  /** 本文が変わっていて、直す所が見つからない */
  | { kind: "stale" }
  /** 同じ語が並んでいて、どの語への指摘か決められない。当てずに残す */
  | { kind: "unsureTarget" };

/** 見つけたときの行の文。**そのとき、その話に1つだけだった行だけ**（同じ行が2つあると、片方を消したあとに残りへ当たる） */
export interface MovableLine {
  line: number;
  onlyLine?: string;
}

/** 指摘に、見つけたときの行を添える（1つに決まる行だけ）。`text` は指摘を出したときの本文 */
export function withOnlyLine<T extends MovableLine & CarriedAim>(findings: readonly T[], text: string): (T & MovableLine)[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return findings.map((finding) => {
    const line = lines[finding.line - 1];
    if (line === undefined || line.trim() === "" || originalStartIn(line, finding) === -1 || lines.indexOf(line) !== lines.lastIndexOf(line)) return finding;
    return { ...finding, onlyLine: line };
  });
}

/** いまの本文での行。見つけたときの行がほかの所に1つだけ在れば、その行。決まらなければ、元の行のまま */
export function lineNow(item: MovableLine, lines: readonly string[]): number {
  if (item.onlyLine === undefined || lines[item.line - 1] === item.onlyLine) return item.line;
  const at = lines.indexOf(item.onlyLine);
  return at === -1 || lines.lastIndexOf(item.onlyLine) !== at ? item.line : at + 1;
}

interface Replacement {
  line: number;
  original: string;
  target: string;
  suggestion: string;
  /** 原文の中で直す語が始まる位置。無ければ最初に出る語 */
  targetOffset?: number;
  /** 見つけたときの行の文。あれば、行がこれと同じときだけ当てる */
  lineAtDetection?: string;
  onlyLine?: string;
}

/** 原文・その中の語の位置・見つけたときの行を、いつも組で扱う（どれかだけ移さない。本体の `CarriedAim`） */
const aimOf = (item: CarriedAim): CarriedAim => ({
  original: item.original,
  ...(item.targetOffset === undefined ? {} : { targetOffset: item.targetOffset }),
  ...(item.lineAtDetection === undefined ? {} : { lineAtDetection: item.lineAtDetection }),
});
const movedTo = <T extends CarriedAim>(item: T, carried: CarriedAim): T => ({ ...item, ...carriedAimOf(carried) });

function outcomeAt(text: string, item: Replacement, atInLine: number, appliedText: string): SameLineOutcome {
  const lines = text.split("\n");
  const lineBefore = lines[item.line - 1];
  if (lineBefore === undefined) return { kind: "stale" };
  const lineStart = lines.slice(0, item.line - 1).reduce((sum, row) => sum + row.length + 1, 0);
  return {
    kind: "applied",
    text: appliedText,
    offset: lineStart + atInLine,
    change: {
      line: item.line,
      lineBefore,
      edit: { at: atInLine, removed: item.target, inserted: item.suggestion },
      ...(lines.indexOf(lineBefore) === lines.lastIndexOf(lineBefore) ? { alone: true as const } : {}),
    },
  };
}

/**
 * AI の指摘を本文（LF の全文）へ当てる計算。当て方は本体の `applyFindingToText`、付け替えは本体の `carryAroundDetection`
 * （本体の提案パネルの［適用］と同じ順）。
 *
 * @param time 指摘を覚えた時刻（ISO 8601）。無ければ付け替えない
 */
export function applyFindingCarrying(path: string, found: Replacement, time: string | undefined, text: string, journal: LineEditJournal = lineEdits): SameLineOutcome {
  const finding = { ...found, line: lineNow(found, text.split("\n")) };
  if (finding.targetOffset !== undefined && targetOffsetIn(finding) === -1) return { kind: "unsureTarget" };
  let applied = applyFindingToText(text, finding);
  const query = { ...aimOf(finding), target: finding.target, line: finding.line };
  if (applied.kind === "originalMissing") {
    if (time === undefined) return { kind: "stale" };
    const carried = carryAroundDetection(journal, keyOf(path), query, time, text, false);
    if (carried.kind === "broken") return { kind: "overlap" };
    if (carried.kind !== "carried") return { kind: "stale" };
    applied = applyFindingToText(text, movedTo(finding, carried));
  } else if (applied.kind === "applied" && time !== undefined) {
    // 原文はまだ在る：覚えたあとに同じ行を書き換えていて、前に同じ句ができ、当たる所がずれたなら止める
    if (carryAroundDetection(journal, keyOf(path), query, time, text, true).kind === "broken") return { kind: "overlap" };
  }
  if (applied.kind !== "applied") return { kind: "stale" };
  return outcomeAt(text, finding, applied.at, applied.text);
}

/** 台帳の提案。届いたときの行の手がかり（本体 1.15.8〜。古い提案には無い） */
export interface PlacedProposal extends Replacement {
  lineText?: string;
  bodyLine?: number;
  bodyLineAt?: number;
}

/** 作品のメモの印。読めなかった（作品の設定が壊れている）ときは "unreadable" */
export type AcceptMarkers = MemoMarkers | "unreadable";

/** AI の指摘で、どの語への指摘か決められずに断ったときの知らせ（本体の文。見つけ直しても同じなので、そうは言わない） */
export { AMBIGUOUS_AI_REASON };

/** 設定ファイルが読めないので当てられない（作者の決定 2026-12-10「設定が読めないときは断る」） */
export type AcceptOutcome = SameLineOutcome | { kind: "configUnreadable" };

/** 直す語の位置が読めない・その位置に語が無い提案を断ったときの知らせ（本体の `reviewProposals.ts` と同じ考え：最初に出る語へ倒さない） */
export const UNSURE_TARGET_REASON =
  "同じ語が並ぶ行などで、どの語への提案か決められないため、採れませんでした。本文を見て手で直すか、編集者にもう一度検知してもらってください。";

/** 設定ファイルが読めずに断ったときの知らせ（本体の `reviewProposals.ts` と同じ文） */
export const CONFIG_UNREADABLE_REASON =
  "作品の設定ファイル（.aiwriter/config.json）を読み込めないため、この提案を採れませんでした。設定ファイルを直してから、もう一度［採る］を押してください。";

/**
 * 提案をどの行で照らすか（本体の `reviewProposals.ts` の `lookupProposalLine` と同じ決まり。探し方は本体の `locateProposalLine`）。
 * メモの印が読めないときの決まりは core に無いので、ここに同じものを置く：数を持つ提案は断り、数を持たない提案は、提案の行が
 * 行の文と一字違わず同じときだけ台帳の行で照らす
 */
function lineToCheck(path: string, proposal: PlacedProposal, time: string | undefined, text: string, markers: AcceptMarkers, journal: LineEditJournal): number | "refuse" | "configUnreadable" {
  if (!proposalLineNeedsLookup(text, proposal)) return proposal.line;
  if (markers === "unreadable") {
    if (proposal.bodyLineAt !== undefined || proposal.bodyLine !== undefined) return "configUnreadable";
    return text.split("\n")[proposal.line - 1] === proposal.lineText ? proposal.line : "configUnreadable";
  }
  const found = locateProposalLine(text, { ...proposal, ...(time !== undefined ? { time } : {}) }, markers, journal, keyOf(path));
  return found.kind === "refuse" ? "refuse" : found.kind === "moved" ? found.line : proposal.line;
}

/**
 * 編集者の提案を本文（LF の全文）へ当てる計算。照らし方は置く側と同じ本体の `locateProposal`（本体の `acceptProposal` と同じ順）。
 * 届いたときの行の文があれば、先にその行を探す。移した先の行で照らし、当て、控える。決まらなければ当てない（別の行を書き換えない）
 *
 * @param time 提案を出した時刻（台帳の `time`）
 * @param markers その作品のメモの印（置く側と同じ印で数える）
 */
export function acceptProposalCarrying(path: string, placed: PlacedProposal, time: string | undefined, text: string, markers: AcceptMarkers, journal: LineEditJournal = lineEdits): AcceptOutcome {
  if (placed.targetOffset !== undefined && targetOffsetIn(placed) === -1) return { kind: "unsureTarget" };
  const line = lineToCheck(path, placed, time, text, markers, journal);
  if (line === "configUnreadable") return { kind: "configUnreadable" };
  if (line === "refuse") return { kind: "stale" };
  const proposal = { ...placed, line };
  let located = locateProposal(text, proposal);
  const query = { ...aimOf(proposal), target: proposal.target, line: proposal.line };
  if (located.kind === "originalMissing" && time !== undefined) {
    const carried = carryAroundDetection(journal, keyOf(path), query, time, text, false);
    if (carried.kind === "broken") return { kind: "overlap" };
    if (carried.kind === "carried") located = locateProposal(text, movedTo(proposal, carried));
  } else if (located.kind === "found") {
    // 時刻の無い提案も、絞らずに引く（偽の重なりが出ても断る側なので、原稿は壊れない。本体と同じ）
    if (carryAroundDetection(journal, keyOf(path), query, time, text, true).kind === "broken") return { kind: "overlap" };
  }
  if (located.kind !== "found") return { kind: "stale" };
  const lines = text.split("\n");
  const lineBefore = lines[proposal.line - 1];
  if (lineBefore === undefined) return { kind: "stale" };
  const lineAfter = lineBefore.slice(0, located.at) + proposal.suggestion + lineBefore.slice(located.at + proposal.target.length);
  const appliedText = [...lines.slice(0, proposal.line - 1), lineAfter, ...lines.slice(proposal.line)].join("\n");
  return outcomeAt(text, proposal, located.at, appliedText);
}

/**
 * 編集者の提案を、画面のどこに示すか（電話の全画面の蛍光ペン。2026-12-11 作者の答え「替わる行を光らせる」。引継ぎ書 299章）。
 * ［採る］と同じ計算の答えを使う（別に探すと、光る所と替わる所がずれる）。
 * - 採れば替わる：その行の、替わる字
 * - 意見だけの提案：その行の、選ばれた字（その行に無ければ行ぜんたい）
 * - 同じ行の別の直しと重なる：行ぜんたい
 * - 行が見つからない・作品の設定が読めない：undefined（どこも光らせない）
 */
export function proposalPlaceShown(path: string, proposal: PlacedProposal, time: string | undefined, text: string, markers: AcceptMarkers, journal: LineEditJournal = lineEdits): { line: number; start: number; end: number } | undefined {
  const outcome = proposal.suggestion === "" ? undefined : acceptProposalCarrying(path, proposal, time, text, markers, journal);
  if (outcome?.kind === "applied") return { line: outcome.change.line, start: outcome.change.edit.at, end: outcome.change.edit.at + proposal.target.length };
  if (outcome !== undefined && outcome.kind !== "overlap") return undefined;
  const line = lineToCheck(path, proposal, time, text, markers, journal);
  if (typeof line !== "number") return undefined;
  const lineText = text.split("\n")[line - 1];
  if (lineText === undefined) return undefined;
  // 意見だけの提案は替える字が無いので、選ばれた字がその行に在ればそこを示す
  const from = originalStartIn(lineText, proposal);
  const inside = targetOffsetIn(proposal);
  if (outcome === undefined && proposal.target !== "" && from >= 0 && inside >= 0) return { line, start: from + inside, end: from + inside + proposal.target.length };
  return { line, start: 0, end: lineText.length };
}

/**
 * 画面に出すときの原文（電話の全画面の蛍光ペン）。原文がその行にまだ在ればそのまま。消えていて、控えから付け替えられるなら
 * 付け替えた原文（直す語の位置・見つけたときの行も一緒に）。どちらでもなければ元の原文（呼ぶ側は、見つからなければ行ぜんたいに印を付ける）
 */
export function shownOriginal(path: string, item: CarriedAim & { line: number; target: string }, time: string | undefined, text: string, journal: LineEditJournal = lineEdits): CarriedAim {
  const lineText = text.split("\n")[item.line - 1] ?? "";
  const own = aimOf(item);
  if (originalStartIn(lineText, item) !== -1 || time === undefined) return own;
  const carried = carryAroundDetection(journal, keyOf(path), { ...own, target: item.target, line: item.line }, time, text, false);
  return carried.kind === "carried" ? aimOf(carried) : own;
}

let follower: ((path: string, change: LineChange) => void) | undefined;
/** アプリの中で1行を替えるたびに知らせる先（端末に覚えた指摘の「見つけたときの行の文」を追って直す。`typoProposals.ts`） */
export function setLineChangeFollower(next: ((path: string, change: LineChange) => void) | undefined): void {
  follower = next;
}

/** 当てた書き換えを控える。**書き込み（欄へ入れる・ファイルへ書く）が通った直後に**呼ぶ */
export function recordLineChange(path: string, change: LineChange, journal: LineEditJournal = lineEdits): void {
  journal.record(keyOf(path), change.line, change.lineBefore, change.edit);
  follower?.(path, change);
}
