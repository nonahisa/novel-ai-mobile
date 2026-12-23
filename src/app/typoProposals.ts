import { escapeHtml } from "./menuScreen";
import type { ComparedLine } from "../platform/deviationCheck";
import type { ForeshadowDraft } from "../platform/foreshadowCheck";
import type { ResolutionDraft } from "../platform/foreshadowResolve";
import type { TypoFinding } from "../platform/typoCheck";
import { targetOffsetIn } from "../shared";
import { shownOriginal } from "../platform/sameLine";
import { noteMark } from "./noteIcons";

/**
 * **提案（画面 D）の誤字脱字**（段2。設計書 7章「結果はすべて提案へ。作者が採ったものだけを当てる」）。
 *
 * 置き場は端末（`localStorage`）。作品フォルダー（`.aiwriter/`）には書かない：本体が読む形の取り決めがまだ無く、
 * 本体の提案の一覧と取り違えないため。
 * 採ると本文へ当てて一覧から消える。見送ると消える（表記ゆれだけ、走らせ直しても出ないように本体と同じ控えへ覚える。`dismissProposal.ts`）。同じ所を同じ形に直す指摘は重ねない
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
export type ProposalFinding = TypoFinding & { explanation?: string; group?: string; lineText?: string; compare?: ComparedLine[]; foreshadow?: ForeshadowDraft; resolution?: ResolutionDraft; /** 位置関係の照合の指摘（AI の矛盾検知と同じ種類で並べるが、走らせ直しは互いに消さない） */ byLocation?: true };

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

/**
 * ［対象外］を出せる指摘か。直す字の部分一致で誤字脱字・推敲・表記ゆれに効くので、その3つだけ（異字同訓は字を1つ通すだけの判断なので、
 * 効きすぎる。本体と同じ）。2〜20字で、原文に本当に在る字のときだけ（どの語か決められない指摘の字は、断りの文のことがある）
 */
export function canKeepWord(item: Pick<TypoProposal, "kind" | "target" | "original">): boolean {
  const word = item.target.trim();
  return ["typo", "proofread", "notation"].includes(kindOf(item)) && word.length >= 2 && word.length <= 20 && !/[\r\n]/u.test(word) && item.original.includes(item.target);
}

/** ［対象外］（出せなければ空）。取り消しにくいので、［見送る］から離して置く（`.keep-word`） */
export function keepWordButton(item: Pick<TypoProposal, "id" | "kind" | "target" | "original">): string {
  return canKeepWord(item) ? `<button type="button" class="ghost keep-word" data-keep-word="${escapeHtml(item.id)}">対象外</button>` : "";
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
  const kept = list.filter((item) => item.path !== path || kindOf(item) !== kind || item.byLocation === true);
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

/** 位置関係の照合を走らせ直したら、その作品の前の照合の指摘だけを入れ替える（AI の矛盾検知の指摘は残す。本体と同じ） */
export function replaceLocationProposals(list: readonly TypoProposal[], root: string, findings: readonly ProposalFinding[], now: Date = new Date()): TypoProposal[] {
  return addProposals(
    list.filter((item) => item.root !== root || item.byLocation !== true),
    root,
    findings,
    "contradiction",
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

/** 本文から消した行：消す前の本文（LF）・消した頭の行（1始まり）・行の数 */
export interface RemovedLines {
  text: string;
  line: number;
  count: number;
}

/**
 * 付箋の行を消して本文が短くなったら、その下の行の指摘の番号を詰める。指摘は行の番号で当てるので、詰めないと下の指摘が全部
 * 「本文が変わっていて」外れる。同じ行の別の直しを先に採っていた指摘は、控え（`sameLine.ts`。行の番号で引く）が当たらなく
 * なるので、いまの原文に付け替えてから詰める。消した行そのものへの指摘は外す
 */
export function followRemovedLines(list: readonly TypoProposal[], path: string, gone: RemovedLines, now: Date = new Date()): TypoProposal[] {
  const key = path.normalize("NFC");
  return list.flatMap((item) => {
    if (item.path.normalize("NFC") !== key || item.line < gone.line) return [item];
    if (item.line < gone.line + gone.count) return [];
    const aim = shownOriginal(path, item, item.at, gone.text);
    const carried = aim.original !== item.original || aim.lineAtDetection !== item.lineAtDetection;
    const moved: TypoProposal = { ...item, ...aim, line: item.line - gone.count, ...(carried ? { at: now.toISOString() } : {}) };
    return [{ ...moved, id: proposalId(moved, kindOf(moved)) }];
  });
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
export function markTarget(item: Pick<TypoProposal, "original" | "target" | "targetOffset">): string {
  const { original, target } = item;
  const at = targetOffsetIn(item);
  if (at < 0) return escapeHtml(original);
  return `${escapeHtml(original.slice(0, at))}<mark>${escapeHtml(target)}</mark>${escapeHtml(original.slice(at + target.length))}`;
}

/** 理由の頭に付ける種類（誤字脱字などは付けない） */
const WHY_KIND: Partial<Record<ProposalKind, string>> = { proofread: "推敲・", foreshadow: "伏線・", resolution: "伏線の回収・" };

/** 理由（あれば説明も）。表記ゆれの説明は組の画面で見せたので付けない */
function proposalWhy(item: TypoProposal): string {
  return `${item.reason}${item.explanation && kindOf(item) !== "notation" ? `：${item.explanation}` : ""}`;
}

/**
 * 指摘1件の行（［採る］［見送る］つき）。`rowAttrs` は「校正・メモ」が付ける印、`lead` は行の頭に置くもの（種類のアイコン。`noteBoard.ts`）
 */
export function renderProposalItem(item: TypoProposal, rowAttrs = "", rowClass = "proposal", lead = ""): string {
  return (
    `<li class="${rowClass}" data-proposal="${escapeHtml(item.id)}" data-kind="${kindOf(item)}"${rowAttrs}>${lead}` +
    (item.compare ? renderCompared(item.compare) : `<p class="proposal-line">${renderLine(item)}</p>`) +
    // 推敲の語尾単調・視点・長文などは修正案が空（直し方は作者に任せる）。そのときは［採る］を出さない
    (item.suggestion
      ? `<p class="proposal-fix"><span class="proposal-from">${escapeHtml(item.target)}</span> → <span class="proposal-to">${escapeHtml(item.suggestion)}</span></p>`
      : "") +
    // 「2行・推敲・」は、種類のアイコンと本文の所が見える［校正・メモ］の一覧では隠す（`.note-where`）
    `<p class="proposal-why"><span class="note-where">${item.line}行・${WHY_KIND[kindOf(item)] ?? ""}</span>${escapeHtml(proposalWhy(item))}</p>` +
    `<div class="proposal-actions">${keepWordButton(item)}<button class="ghost" data-dismiss="${escapeHtml(item.id)}">見送る</button>${item.suggestion ? `<button data-accept="${escapeHtml(item.id)}">採る</button>` : foreshadowButton(item)}</div>` +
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

/** ［AI で見る］に並べる校正（作ってあるものだけ） */
const EPISODE_CHECKS = [
  ["typo", "誤字脱字"],
  ["proofread", "推敲"],
  ["ijidokun", "異字同訓"],
  ["deviation", "プロット逸脱"],
  ["contradiction", "矛盾検知"],
  ["foreshadow", "伏線検知"],
  ["resolution", "伏線回収確認"],
] as const;

/**
 * ［校正・メモ］の頭：［AI で見る］［作品を見る］（2026-12-12 作者が選んだ絵。`docs/試作/校正・メモの並びの案`）。
 * 押すと下から窓が出る（{@link renderEntrySheet}）。見るのは最後に開いた話・その話の作品。話が無ければ出さない
 */
export function renderTypoEntry(last: { root: string; path: string } | undefined): string {
  if (!last) return "";
  return (
    `<div class="note-entry"><button type="button" class="ghost" data-note-entry="episode">AI で見る</button>` +
    `<button type="button" class="ghost" data-note-entry="work">作品を見る</button></div>`
  );
}

/** 頭のボタンで下から出る窓。背景・［閉じる］・端末の［戻る］（`data-answer="no"`。`hardwareBack.ts`）で閉じる */
export function renderEntrySheet(which: "episode" | "work", last: { root: string; path: string }): string {
  const root = escapeHtml(last.root);
  const workName = last.root.slice(last.root.lastIndexOf("/") + 1);
  const [title, buttons] =
    which === "episode"
      ? [
          `AI で見る・${episodeName(last.path)}`,
          EPISODE_CHECKS.map(
            ([kind, label]) => `<button type="button" class="ghost" data-check="${kind}" data-check-root="${root}" data-check-path="${escapeHtml(last.path)}">${noteMark(kind)}${label}</button>`
          ).join(""),
        ]
      : // 作品の全話と、伏線の台帳を見るもの（AI は使わない。2026-12-11 作者の答え「両方に置く」）
        [`作品を見る・${workName}`, `<button type="button" class="ghost" data-notation-root="${root}">${noteMark("notation")}表記ゆれ</button><button type="button" class="ghost" data-foreshadows-root="${root}">${noteMark("foreshadow")}伏線一覧</button><button type="button" class="ghost" data-locations-root="${root}">${noteMark("contradiction")}位置関係</button><button type="button" class="ghost" data-keep-words-root="${root}">${noteMark("keepWord")}指摘対象外</button>`];
  return (
    `<div class="dialog-backdrop note-sheet"><div class="note-sheet-body" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">` +
    `<div class="note-sheet-head"><h2>${escapeHtml(title)}</h2><button type="button" class="ghost" data-answer="no">閉じる</button></div>` +
    `<div class="note-sheet-grid${which === "work" ? " two" : ""}">${buttons}</div></div></div>`
  );
}
