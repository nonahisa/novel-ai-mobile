import { escapeHtml } from "./menuScreen";
import type { ComparedLine } from "../platform/deviationCheck";
import type { ForeshadowDraft } from "../platform/foreshadowCheck";
import type { ResolutionDraft } from "../platform/foreshadowResolve";
import type { TypoFinding } from "../platform/typoCheck";
import { targetOffsetIn } from "../shared";

/**
 * **提案（画面 D）の誤字脱字**（段2。設計書 7章「結果はすべて提案へ。作者が採ったものだけを当てる」）。
 *
 * 置き場は端末（`localStorage`）。作品フォルダー（`.aiwriter/`）には書かない：本体が読む形の取り決めがまだ無く、
 * 本体の提案の一覧と取り違えないため（本体の「見送った指摘」の控えは vscode に頼る所にあり、借りられない）。
 * 採ると本文へ当てて一覧から消える。見送ると消える。同じ所を同じ形に直す指摘は重ねない
 */

export const PROPOSALS_KEY = "novelai.proposals.typo";

/** 提案の種類。無ければ誤字脱字（0.1.95 までに覚えた提案は誤字脱字だけ） */
export type ProposalKind = "typo" | "proofread" | "ijidokun" | "notation" | "deviation" | "contradiction" | "foreshadow" | "resolution";

/**
 * 提案に並べる1件（誤字脱字・推敲。推敲は説明が付き、修正案が空のこともある）。
 * 直す字の無い指摘（プロット逸脱）は、並べて見せる2行 `compare` を持つ（「プロットでは」「この話では」）。
 * 伏線の候補は、台帳へ書く中身 `foreshadow` を持つ（［採る］の代わりに［登録］。`foreshadowAccept.ts`）。
 * 伏線の回収の候補は `resolution` を持つ（［回収済み］。在る伏線1件の状態を替える）
 * 表記ゆれは、まとめて採るための `group`（「よい → 良い」）と、見つけたときの行の文 `lineText` を持つ（`platform/applyBulk.ts`）。
 * 同じ語が並ぶ行の指摘は、原文が行ぜんたいで語の位置 `targetOffset` を持つか、見つけたときの行 `lineAtDetection` を持つ
 * （本体 1.17.2・1.17.3。`platform/sameLine.ts`）
 */
export type ProposalFinding = TypoFinding & { explanation?: string; group?: string; lineText?: string; compare?: ComparedLine[]; foreshadow?: ForeshadowDraft; resolution?: ResolutionDraft };

export interface TypoProposal extends ProposalFinding {
  /** 作品（置き場の根から） */
  root: string;
  id: string;
  kind?: Exclude<ProposalKind, "typo">;
  /**
   * 指摘を覚えた時刻（ISO 8601。0.9.3 から）。同じ行の別の直しを先に採ったとき、これより後の控えだけをたどって原文を
   * 付け替える（`platform/sameLine.ts`）。無い指摘（前に覚えたもの）は付け替えない
   */
  at?: string;
}

export function kindOf(item: Pick<TypoProposal, "kind">): ProposalKind {
  return item.kind ?? "typo";
}

/**
 * 表記ゆれは、同じ行に同じ語が何度も出る（「よい。よい。」）のがふつうなので、原文（その1か所だけを指す前後の字）も番号に入れる。
 * 入れないと、同じ番号の2件目が重なりとして落ち、直し漏れになる
 */
export function proposalId(finding: Pick<TypoFinding, "path" | "line" | "target" | "suggestion"> & { original?: string; reason?: string; targetOffset?: number; resolution?: Pick<ResolutionDraft, "id"> }, kind: ProposalKind = "typo"): string {
  // 同じ語が並ぶ行の指摘は、原文が行ぜんたいで同じになる。語の位置も入れないと、片方が落ちる（引継ぎ書 315章）
  // `-1`（どの語か決められない）は位置ではないので入れない（本体の `proposalId` と同じ）
  const at = finding.targetOffset === undefined || finding.targetOffset < 0 ? "" : `@${finding.targetOffset}`;
  // 矛盾検知は、同じ文に別の観点の食い違いが重なることがある（呼び方と場所など）。観点も番号に入れ、片方が落ちないようにする
  if (kind === "contradiction") return `矛盾検知:${finding.path}#${finding.line}#${finding.reason ?? ""}#${finding.target}`;
  // 1つの文が、2つの伏線を回収していることがある。伏線の番号も入れる
  if (kind === "resolution") return `伏線の回収:${finding.path}#${finding.line}#${finding.resolution?.id ?? ""}#${finding.target}`;
  if (kind === "notation") return `表記ゆれ:${finding.path}#${finding.line}#${finding.original ?? ""}#${finding.target}→${finding.suggestion}${at}`;
  return `${kind === "proofread" ? "推敲:" : kind === "ijidokun" ? "異字同訓:" : kind === "deviation" ? "プロット逸脱:" : kind === "foreshadow" ? "伏線:" : ""}${finding.path}#${finding.line}#${finding.target}→${finding.suggestion}${at}`;
}

function toProposal(finding: ProposalFinding, root: string, kind: ProposalKind, now: Date): TypoProposal {
  return { ...finding, root, id: proposalId(finding, kind), ...(kind === "typo" ? {} : { kind }), at: now.toISOString() };
}

/** 並べて見せる2行の形（無くてもよい） */
function isCompared(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every((row) => typeof row === "object" && row !== null && typeof (row as ComparedLine).label === "string" && typeof (row as ComparedLine).text === "string"));
}

/** 台帳へ書く中身の形（無くてもよい）。伏線の候補は［登録］、回収の候補は［回収済み］で書く */
function isLedgerDraft(value: unknown, texts: readonly string[]): boolean {
  if (value === undefined) return true;
  if (typeof value !== "object" || value === null) return false;
  const draft = value as Record<string, unknown>;
  return texts.every((key) => typeof draft[key] === "string") && (draft.chapter === null || typeof draft.chapter === "number");
}

/**
 * **伏線の［登録］と［回収済み］を出すか。いまは閉じている**（既定は出さない。隠しの仕切り `novelai.debug.foreshadowRegister` が "on" のときだけ）。
 * 2台の端末で同期しないまま足すと、同じ番号の伏線が2つでき、片方が読めなくなる。番号の決め方を統合で決めるまで、
 * 配る APK と iPad に入れる版では書かない（2026-12-12 母艦。引継ぎ書 310章）。決まったら、この仕切りごと外す
 */
export const FORESHADOW_REGISTER_KEY = "novelai.debug.foreshadowRegister";
export function canRegisterForeshadow(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): boolean {
  try {
    return storage?.getItem(FORESHADOW_REGISTER_KEY) === "on";
  } catch {
    return false;
  }
}

/**
 * 伏線の候補の［登録］と、回収の候補の［回収済み］（無い・閉じているなら空）。一覧の札と、電話の全画面の下で同じ。
 * どちらも作品の伏線の台帳へ書くので、同じ印（`data-foreshadow`）で受ける（編集部の作品では、まとめて外す）
 */
export function foreshadowButton(item: Pick<TypoProposal, "id" | "foreshadow" | "resolution">, enabled = canRegisterForeshadow()): string {
  return enabled && (item.foreshadow || item.resolution) ? `<button data-foreshadow="${escapeHtml(item.id)}">${item.resolution ? "回収済み" : "登録"}</button>` : "";
}

/** 並べて見せる2行。一覧の札と、電話の全画面の下で同じ形 */
export function renderCompared(rows: readonly ComparedLine[]): string {
  return `<dl class="proposal-compare">${rows.map((row) => `<dt>${escapeHtml(row.label)}</dt><dd>${escapeHtml(row.text)}</dd>`).join("")}</dl>`;
}

export function parseProposals(raw: string | null | undefined): TypoProposal[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is TypoProposal =>
        typeof item === "object" &&
        item !== null &&
        ["root", "id", "path", "original", "target", "suggestion", "reason", "confidence"].every((key) => typeof (item as Record<string, unknown>)[key] === "string") &&
        Number.isInteger((item as Record<string, unknown>).line) &&
        isCompared((item as Record<string, unknown>).compare) &&
        isLedgerDraft((item as Record<string, unknown>).foreshadow, ["label", "note", "quote"]) &&
        isLedgerDraft((item as Record<string, unknown>).resolution, ["id", "label", "quote"]) &&
        // 語の位置・見つけたときの行の壊れた指摘は読まない（それだけ捨てると、最初に出る同じ語や、次の同じ語へ当たる）
        ((item as Record<string, unknown>).targetOffset === undefined || Number.isInteger((item as Record<string, unknown>).targetOffset)) &&
        ["undefined", "string"].includes(typeof (item as Record<string, unknown>).explanation) &&
        ["at", "group", "lineText", "lineAtDetection"].every((key) => ["undefined", "string"].includes(typeof (item as Record<string, unknown>)[key])) &&
        [undefined, "proofread", "ijidokun", "notation", "deviation", "contradiction", "foreshadow", "resolution"].includes((item as Record<string, unknown>).kind as string | undefined)
    );
  } catch {
    return [];
  }
}

/**
 * 一話を走らせ直したら、その話の前の指摘は入れ替える（古い指摘は本文と合わなくなっていることがある）。
 * 入れ替えるのは同じ種類だけ（推敲を走らせても、その話の誤字脱字の指摘は残す）
 */
export function replaceEpisodeProposals(
  list: readonly TypoProposal[],
  root: string,
  path: string,
  findings: readonly ProposalFinding[],
  kind: ProposalKind = "typo",
  now: Date = new Date()
): TypoProposal[] {
  const kept = list.filter((item) => item.path !== path || kindOf(item) !== kind);
  const seen = new Set<string>();
  const fresh: TypoProposal[] = [];
  for (const finding of findings) {
    const proposal = toProposal(finding, root, kind, now);
    if (seen.has(proposal.id)) continue;
    seen.add(proposal.id);
    fresh.push(proposal);
  }
  return [...kept, ...fresh];
}

/**
 * 作品全体を見る検知（表記ゆれ）を走らせ直したら、その作品の同じ種類の指摘を丸ごと入れ替える。話ごとに入れ替えると、
 * もう揃った話に前の指摘が残る。ほかの作品と、ほかの種類の指摘は残す
 */
export function replaceWorkProposals(list: readonly TypoProposal[], root: string, findings: readonly ProposalFinding[], kind: ProposalKind, now: Date = new Date()): TypoProposal[] {
  return addProposals(
    list.filter((item) => item.root !== root || kindOf(item) !== kind),
    root,
    findings,
    kind,
    now
  );
}

/** 前の指摘を消さずに足す（同じ指摘は重ねない） */
export function addProposals(list: readonly TypoProposal[], root: string, findings: readonly ProposalFinding[], kind: ProposalKind = "typo", now: Date = new Date()): TypoProposal[] {
  const seen = new Set(list.map((item) => item.id));
  const out = [...list];
  for (const finding of findings) {
    const proposal = toProposal(finding, root, kind, now);
    if (seen.has(proposal.id)) continue;
    seen.add(proposal.id);
    out.push(proposal);
  }
  return out;
}

/**
 * アプリの中で1行を替えたら、同じ行に残った指摘の `lineText` も替えたあとの文にする（`sameLine.ts` の `setLineChangeFollower`）。
 * 直さないと、まとめて採るときに「行が変わっている」として残る。作者が手で直した行は追わない（残すのが正しい）
 */
export function followLineText(list: readonly TypoProposal[], path: string, line: number, before: string, after: string): TypoProposal[] {
  const key = path.normalize("NFC");
  return list.map((item) => (item.lineText === before && item.line === line && item.path.normalize("NFC") === key ? { ...item, lineText: after } : item));
}

export function withoutProposal(list: readonly TypoProposal[], id: string): TypoProposal[] {
  return list.filter((item) => item.id !== id);
}

export function readProposals(storage: Pick<Storage, "getItem"> | undefined): TypoProposal[] {
  try {
    return parseProposals(storage?.getItem(PROPOSALS_KEY));
  } catch {
    return [];
  }
}

/** 提案が替わったときに知らせる名前（下のタブの件数を描き直す） */
export const PROPOSALS_CHANGED = "novelai-proposals-changed";

export function writeProposals(storage: Pick<Storage, "setItem"> | undefined, list: readonly TypoProposal[]): void {
  try {
    storage?.setItem(PROPOSALS_KEY, JSON.stringify(list));
  } catch {
    /* 覚えられなくても、いまの画面には出る */
  }
  // 画面のあるときだけ知らせる（試験の DOM の無い所では何もしない）
  if (typeof globalThis.dispatchEvent === "function" && typeof Event === "function") globalThis.dispatchEvent(new Event(PROPOSALS_CHANGED));
}

function episodeName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.txt$/i, "");
}

/** 語の前後に出す字の数（`excerptAround`） */
const EXCERPT_AROUND = 14;

/** 行の中の語に印を付け、前後を少しだけ添える（長い行は「…」で切る）。表記ゆれの例の文と、一覧の札で同じ形 */
export function excerptAround(lineText: string, column: number, length: number): string {
  const before = lineText.slice(0, column).trimStart();
  const after = lineText.slice(column + length).trimEnd();
  return (
    escapeHtml(before.length > EXCERPT_AROUND ? `…${before.slice(-EXCERPT_AROUND)}` : before) +
    `<mark>${escapeHtml(lineText.slice(column, column + length))}</mark>` +
    escapeHtml(after.length > EXCERPT_AROUND ? `${after.slice(0, EXCERPT_AROUND)}…` : after)
  );
}

/** 札の1行目。表記ゆれの原文はその1か所を指すだけの短い字（「事」）なので、見つけたときの行の文で見せる */
function renderLine(item: TypoProposal): string {
  const from = item.lineText?.indexOf(item.original) ?? -1;
  const inside = targetOffsetIn(item);
  return item.lineText !== undefined && from >= 0 && inside >= 0 ? excerptAround(item.lineText, from + inside, item.target.length) : markTarget(item);
}

/** 直す所を元の行の中で示す（直す字だけ印を付ける） */
function markTarget(item: Pick<TypoProposal, "original" | "target" | "targetOffset">): string {
  const { original, target } = item;
  const at = targetOffsetIn(item);
  if (at < 0) return escapeHtml(original);
  return `${escapeHtml(original.slice(0, at))}<mark>${escapeHtml(target)}</mark>${escapeHtml(original.slice(at + target.length))}`;
}

/**
 * 指摘1件の行（［採る］［見送る］つき）。`rowAttrs` は横の板の「校正・メモ」が付ける印（`noteBoard.ts`）
 */
export function renderProposalItem(item: TypoProposal, rowAttrs = "", rowClass = "proposal"): string {
  return (
    `<li class="${rowClass}" data-proposal="${escapeHtml(item.id)}" data-kind="${kindOf(item)}"${rowAttrs}>` +
    (item.compare ? renderCompared(item.compare) : `<p class="proposal-line">${renderLine(item)}</p>`) +
    // 推敲の語尾単調・視点・長文などは修正案が空（直し方は作者に任せる）。そのときは［採る］を出さない
    (item.suggestion
      ? `<p class="proposal-fix"><span class="proposal-from">${escapeHtml(item.target)}</span> → <span class="proposal-to">${escapeHtml(item.suggestion)}</span></p>`
      : "") +
    `<p class="proposal-why">${escapeHtml(`${item.line}行・${kindOf(item) === "proofread" ? "推敲・" : kindOf(item) === "foreshadow" ? "伏線・" : kindOf(item) === "resolution" ? "伏線の回収・" : ""}${item.reason}${item.explanation && kindOf(item) !== "notation" ? `：${item.explanation}` : ""}`)}</p>` +
    `<div class="proposal-actions"><button class="ghost" data-dismiss="${escapeHtml(item.id)}">見送る</button>${item.suggestion ? `<button data-accept="${escapeHtml(item.id)}">採る</button>` : foreshadowButton(item)}</div>` +
    `</li>`
  );
}

/** ［提案］のタブの誤字脱字。話ごとに束ね、1件ごとに［採る］［見送る］ */
export function renderProposals(list: readonly TypoProposal[]): string {
  if (list.length === 0) return `<div class="proposal-list"><div class="work-empty" aria-hidden="true"></div></div>`;
  const byEpisode = new Map<string, TypoProposal[]>();
  for (const item of list) byEpisode.set(item.path, [...(byEpisode.get(item.path) ?? []), item]);
  const groups = [...byEpisode.entries()].map(([path, items]) => {
    const rows = items
      .sort((a, b) => a.line - b.line)
      .map((item) => renderProposalItem(item))
      .join("");
    return `<section class="menu-section proposal-group"><h2>${escapeHtml(`${episodeName(path)}・${items.length}件`)}</h2><ol class="proposal-list">${rows}</ol></section>`;
  });
  return groups.join("");
}

/** ［提案］の頭：最後に開いた話で誤字脱字を走らせる入口（入口は仮。並べ方の案と一緒に作者に見てもらう） */
export function renderTypoEntry(last: { root: string; path: string } | undefined): string {
  if (!last) return "";
  return (
    `<section class="menu-section typo-entry"><h2>AI で見る</h2><div class="menu-items">` +
    `<button class="menu-item built" data-typo-path="${escapeHtml(last.path)}" data-typo-root="${escapeHtml(last.root)}">` +
    `誤字脱字<span class="menu-note">${escapeHtml(episodeName(last.path))}</span></button>` +
    `<button class="menu-item built" data-proofread-path="${escapeHtml(last.path)}" data-proofread-root="${escapeHtml(last.root)}">` +
    `推敲<span class="menu-note">${escapeHtml(episodeName(last.path))}</span></button>` +
    `<button class="menu-item built" data-ijidokun-path="${escapeHtml(last.path)}" data-ijidokun-root="${escapeHtml(last.root)}">` +
    `異字同訓<span class="menu-note">${escapeHtml(episodeName(last.path))}</span></button>` +
    `<button class="menu-item built" data-deviation-path="${escapeHtml(last.path)}" data-deviation-root="${escapeHtml(last.root)}">` +
    `プロット逸脱<span class="menu-note">${escapeHtml(episodeName(last.path))}</span></button></div></section>` +
    // 作品の全話を見るもの（AI は使わない）。最後に開いた話の作品で走らせる（2026-12-11 作者の答え「両方に置く」）
    `<section class="menu-section"><h2>作品を見る</h2><div class="menu-items">` +
    `<button class="menu-item built" data-notation-root="${escapeHtml(last.root)}">表記ゆれ<span class="menu-note">${escapeHtml(last.root.slice(last.root.lastIndexOf("/") + 1))}</span></button></div></section>`
  );
}
