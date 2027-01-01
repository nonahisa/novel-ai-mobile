import { sha256Text } from "novel-ai-assistant/src/core/hash";
import {
  assembleDriveMerge,
  mergeDriveTexts,
  verifyDriveMerge,
  type DriveMergeCandidate,
  type DriveTextMerge,
} from "novel-ai-assistant/src/core/driveTextMerge";
import { escapeHtml } from "./menuScreen";

/**
 * **「外で変わりました」のときの合わせ方**（作者の答え 2026-11-16「重ならない部分は反映。それ以外は画面上に表示して
 * 選ばせてください」・パネルで形を確かめた。引継ぎ書 76章）。
 *
 * - 比べる3つ：最後に保存した本文（元）・いまの書きかけ（こちら）・入れ替わった本文（あちら）
 * - 合わせ方は本体の `core/driveTextMerge.ts`（Google ドライブの食い違いのために作られ、モバイル版へ持っていく前提で
 *   vscode に頼らない）をそのまま使う：段落（行）ごとに比べ、片方だけが変えた所は自動で当て、両方が違うように変えた所
 *   （重なる・接する所。git と同じ）だけを作者に選ばせる。**機械は新しい文を作らない**（当てるのはどちらかの行をそのまま写したもの）
 * - 書く前に本体の `verifyDriveMerge` で確かめる。合わせられない（競合の印・改行の形が混ざっている・違いが多すぎる）ときは
 *   今までどおり保存を止めたまま（書きかけは控えに残る）
 * - 選ぶ画面の字はこの部品が作る（DOM の無い試験で中身を確かめる）。書くのと開き直すのは `episodeScreen.ts`
 */

export interface ExternalMergeInput {
  /** 最後に保存した本文（開いたとき・保存が済んだときの字） */
  base: string;
  /** いまの書きかけ */
  ours: string;
  /** 入れ替わった本文（いまファイルにある字） */
  theirs: string;
}

export interface ExternalMergePlan {
  kind: "merge";
  merge: DriveTextMerge;
  candidates: DriveMergeCandidate[];
  oursId: string;
  theirsId: string;
}

export type ExternalMergeResult = ExternalMergePlan | { kind: "unmergeable"; reason: string };

const lf = (text: string) => text.replace(/\r\n?/g, "\n");

/** 合わせ方を組む。候補の印は中身のハッシュ（同じ字なら1つになる） */
export function planExternalMerge(input: ExternalMergeInput): ExternalMergeResult {
  const ours = { id: sha256Text(lf(input.ours)), text: lf(input.ours) };
  const theirs = { id: sha256Text(lf(input.theirs)), text: lf(input.theirs) };
  // 同じ字なら合わせるまでもない（2つ無いと本体の部品は合わせない）
  const candidates = ours.id === theirs.id ? [ours, { ...ours, id: `${ours.id}-same` }] : [ours, theirs];
  const merge = mergeDriveTexts({ base: lf(input.base), candidates });
  if (merge.kind !== "merge") return merge;
  return { kind: "merge", merge, candidates, oursId: ours.id, theirsId: theirs.id };
}

/** 重なった所ごとの「こちら」「あちら」の文（どちらかが無ければ undefined。消したのなら空の行の並び） */
export interface RegionChoice {
  ours?: { option: number; lines: string[] };
  theirs?: { option: number; lines: string[] };
}

export function regionChoices(plan: ExternalMergePlan): RegionChoice[] {
  return plan.merge.regions.map((region) => {
    const choice: RegionChoice = {};
    region.options.forEach((option, index) => {
      if (option.candidates.includes(plan.oursId)) choice.ours = { option: index, lines: option.lines };
      if (option.candidates.includes(plan.theirsId)) choice.theirs = { option: index, lines: option.lines };
    });
    return choice;
  });
}

/** 選んだ答え（重なった所ごとの options の番号）で文を組み、書く前に確かめる。だめなら理由 */
export function finishMerge(plan: ExternalMergePlan, picks: readonly number[], base: string): { ok: true; text: string } | { ok: false; reason: string } {
  const checked = verifyDriveMerge(plan.merge, picks, { base: lf(base), candidates: plan.candidates });
  if (checked !== true) return { ok: false, reason: checked };
  const text = assembleDriveMerge(plan.merge, picks);
  return text === undefined ? { ok: false, reason: "選択していない箇所があります" } : { ok: true, text };
}

/**
 * **外の本文が、書いている途中で切れた物かもしれないか**（引継ぎ書 378章。Windows版の設計書 5.4 をもとに、終わりで見る形にした）。
 * - `tail`：後ろだけ無い（減った量は問わない）。書いている途中の物は「新しい本文の頭」なので、前のほうを直してあると、頭は元と同じにならない。
 *   だから、外に在る元の行のうちいちばん後ろを探し、元にはその先の行が在るのに、外はそこ（か、書きかけの1行）で終わっているかを見る。
 *   日本語の字の途中で切れて、終わりに「�」が付いた物も
 * - `shrunk`：3割以上かつ500字以上減った
 */
export function suspiciousShrink(base: string, theirs: string): "tail" | "shrunk" | undefined {
  const before = lf(base).replace(/\n+$/, "");
  const after = lf(theirs).replace(/[\n\ufffd]+$/, "");
  if (/\ufffd\n*$/.test(lf(theirs)) && !before.endsWith("\ufffd")) return "tail";
  if (before === after) return undefined;
  // 元は改行で終わるのに、中身の違う外が行の途中で終わっている（後ろのほうを大きく直していると、下の見分けでは拾えない）
  if (lf(base).endsWith("\n") && !lf(theirs).endsWith("\n")) return "tail";
  if (before.startsWith(after) || endsEarly(before.split("\n"), after.split("\n"))) return "tail";
  const lost = before.length - after.length;
  return lost >= 500 && lost >= before.length * 0.3 ? "shrunk" : undefined;
}

function endsEarly(before: readonly string[], after: readonly string[]): boolean {
  const filled = (lines: readonly string[]) => lines.filter((line) => line.trim() !== "");
  const count = new Map<string, number>();
  for (const line of before) count.set(line, (count.get(line) ?? 0) + 1);
  const there = new Set(after);
  // 目印は、元に1度しか出ない行だけ（場面の区切りの「◇」などでは、どこまで在るかが分からない）
  let mark = -1;
  before.forEach((line, at) => {
    if (line.trim() !== "" && count.get(line) === 1 && there.has(line)) mark = at;
  });
  if (mark < 0) return false;
  const lost = filled(before.slice(mark + 1));
  const rest = filled(after.slice(after.lastIndexOf(before[mark]!) + 1));
  if (lost.length === 0) return false;
  return rest.length === 0 || (rest.length === 1 && (lost.length >= 2 || (lost[0] !== rest[0] && lost[0]!.startsWith(rest[0]!))));
}

/**
 * 前の本文の行（空の行は数えない）が、外に1行も欠けずに同じ順で在るか。在れば、書いている途中で切れた物だとしても、欠けたのは外で足した
 * 分だけなので、「減っています」と訊かずに合わせてよい（訊くと、［こちら］で足した行を捨てる。引継ぎ書 384章）。終わりの字が壊れて
 * いるなら、原稿へ「�」を入れないよう訊く。待つかどうか（`suspiciousShrink`）は、これとは別に決める
 */
function nothingLost(base: string, theirs: string): boolean {
  if (/\ufffd\n*$/.test(lf(theirs))) return false;
  const filled = (text: string) => lf(text).split("\n").filter((line) => line.trim() !== "");
  const there = filled(theirs);
  const lines = filled(base);
  let at = 0;
  for (const [index, line] of lines.entries()) {
    const found = there.indexOf(line, at);
    // 最後の行の続きを書き足した形：外の最後の行の頭に、そのまま在ればよい
    if (found < 0) return index === lines.length - 1 && at < there.length && there.at(-1)!.startsWith(line);
    at = found + 1;
  }
  return true;
}

/** 減った所を選ぶ画面の1つ：後ろだけ無いなら、書きかけのうち、あちらに無い後ろだけ。そう切り分けられなければ、両方の全文を並べる */
function shrinkChoice(kind: "tail" | "shrunk", { ours, theirs }: ExternalMergeInput): RegionChoice {
  const mine = lf(ours);
  const head = lf(theirs).replace(/[\n\ufffd]+$/, "");
  if (kind === "shrunk" || !mine.startsWith(head)) return { ours: { option: 0, lines: mine.split("\n") }, theirs: { option: 1, lines: lf(theirs).split("\n") } };
  const lost = mine.slice(head.length).replace(/^\n+|\n+$/g, "");
  return { ours: { option: 0, lines: lost.split("\n") }, theirs: { option: 1, lines: [] } };
}

const SHRINK_TITLE = "変更後のファイルの本文が、前より減っています。保存の途中で切れた可能性があります";

/**
 * 3つの本文を合わせる。減り方が怪しければ、重ならなくても訊く（書きかけと同じなら訊かない）。`keepOurs` は、減ったほうを捨てて書きかけのままに
 * したか。減り方を訊いてやめたら、`mergeAnyway` のときはふつうの合わせへ進む
 */
async function mergeThree(
  input: ExternalMergeInput,
  choose: typeof chooseMergeRegions,
  mergeAnyway = false
): Promise<{ kind: "text"; text: string; asked: boolean; keepOurs?: boolean } | { kind: "cancelled" | "unmergeable" }> {
  const bare = (text: string) => lf(text).replace(/\n+$/, "");
  const shrink = bare(input.ours) === bare(input.theirs) || nothingLost(input.base, input.theirs) ? undefined : suspiciousShrink(input.base, input.theirs);
  let asked = false;
  if (shrink) {
    const answer = await choose([shrinkChoice(shrink, input)], SHRINK_TITLE);
    if (!answer && !mergeAnyway) return { kind: "cancelled" };
    if (answer?.[0] === "ours") return { kind: "text", text: lf(input.ours), asked: true, keepOurs: true };
    asked = true;
  }
  const planned = planExternalMerge(input);
  if (planned.kind !== "merge") return { kind: "unmergeable" };
  const choices = regionChoices(planned);
  let picks: number[] = [];
  if (choices.length > 0) {
    const chosen = await choose(choices);
    // やめたら止めたまま（書きかけは控えに残る）
    if (!chosen) return { kind: "cancelled" };
    asked = true;
    picks = chosen.map((which, index) => (which === "ours" ? choices[index]!.ours!.option : choices[index]!.theirs!.option));
  }
  const done = finishMerge(planned, picks, input.base);
  return done.ok ? { kind: "text", text: done.text, asked } : { kind: "unmergeable" };
}

interface ExternalText {
  text: string;
  hash: string;
  hasConflictMarkers: boolean;
  /** 字の途中で切れていて、文字コードを取り違えている（`isCutUtf8`） */
  cut?: boolean;
}

export interface ResolveExternalDeps<E extends ExternalText, W extends { ok: boolean }> {
  /** 最後に保存した本文 */
  base: string;
  /** いまの書きかけ（変換が終わるのを待ってから読む） */
  ours: () => Promise<string>;
  /** いまファイルにある字（読めなければ投げる。消してから作る道具もあるので、少しおいて読み直す） */
  read: () => Promise<E>;
  /** `keepOurs`：減ったほうを捨てて書きかけのままにする（切れたファイルの形でなく、開いたときの形で書く） */
  write: (text: string, external: E, keepOurs: boolean) => Promise<W>;
  /** 書けなかったのは、また外で変わったためか */
  changedAgain: (result: W) => boolean;
  /** 話を離れた・別の話になった */
  gone: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  choose?: typeof chooseMergeRegions;
}

/** 2度読む間（相手が書いている途中の半分の本文を「消された」と読まない） */
const REREAD_MS = 200;
/** 減り方が怪しいとき、読み直して待つ長さと間 */
const SHRINK_WAIT_MS = 10_000;
const SHRINK_STEP_MS = 1_000;
const ROUNDS = 4;

/**
 * 外で変わった本文と合わせて書く。**書く直前にまた外で変わったら、読むところからやり直す**（前は知らせたきり、合わせが二度と始まらなかった。
 * 引継ぎ書 378章）。何度やっても変わり続けるなら `busy`（呼ぶ側が、少しおいてからもう一度呼ぶ）
 */
export async function resolveExternal<E extends ExternalText, W extends { ok: boolean }>(
  deps: ResolveExternalDeps<E, W>
): Promise<{ kind: "written"; result: W; ours: string; asked: boolean } | { kind: "failed"; result: W; asked: boolean; hash: string } | { kind: "gone" | "busy" } | { kind: "cancelled" | "unmergeable"; hash: string } | { kind: "unreadable" }> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const choose = deps.choose ?? chooseMergeRegions;
  for (let round = 0; round < ROUNDS; round++) {
    const read = () => deps.read().catch(() => undefined);
    const doubtful = (now: E | undefined) => !now || now.cut === true || suspiciousShrink(deps.base, now.text) !== undefined;
    let external = await read();
    let same = false;
    for (let waited = 0; waited < SHRINK_WAIT_MS && (!same || doubtful(external)); ) {
      const step = doubtful(external) ? SHRINK_STEP_MS : REREAD_MS;
      await sleep(step);
      if (deps.gone()) return { kind: "gone" };
      waited += step;
      const again = await read();
      same = again !== undefined && again.hash === external?.hash;
      external = again;
    }
    if (!external) return { kind: "unreadable" };
    // 書き続けられている：半分の本文は使わない
    if (!same) return { kind: "busy" };
    if (external.hasConflictMarkers || external.cut) return { kind: "unmergeable", hash: external.hash };
    const ours = await deps.ours();
    if (deps.gone()) return { kind: "gone" };
    const merged = await mergeThree({ base: deps.base, ours, theirs: external.text }, choose);
    if (deps.gone()) return { kind: "gone" };
    if (merged.kind !== "text") return { kind: merged.kind, hash: external.hash };
    const result = await deps.write(merged.text, external, merged.keepOurs === true);
    if (deps.gone() && !result.ok) return { kind: "gone" };
    if (result.ok) return { kind: "written", result, ours, asked: merged.asked };
    if (!deps.changedAgain(result)) return { kind: "failed", result, asked: merged.asked, hash: external.hash };
  }
  return { kind: "busy" };
}

/** 重なった所を選ぶ画面の中身。`picked` は重なった所ごとに選んだもの */
export function renderMergeChoices(
  choices: readonly RegionChoice[],
  picked: readonly ("ours" | "theirs" | undefined)[],
  title = `変更後のファイルと、書きかけが重なった箇所：${choices.length}`
): string {
  const side = (index: number, which: "ours" | "theirs", label: string, lines: string[] | undefined) => {
    if (!lines) return "";
    const body = lines.length === 0 ? `<span class="flag warn">消した</span>` : lines.map((line) => `<span class="cf-line">${escapeHtml(line) || "&#8203;"}</span>`).join("");
    return `<button class="merge-side" data-merge-region="${index}" data-merge-pick="${which}" aria-pressed="${picked[index] === which}"><span class="merge-label">${label}</span><span class="merge-text">${body}</span></button>`;
  };
  const rows = choices
    .map(
      (choice, index) =>
        `<section class="merge-region"><h2 class="chap">${index + 1}</h2>${side(index, "ours", "書きかけ", choice.ours?.lines)}${side(index, "theirs", "変更後のファイル", choice.theirs?.lines)}</section>`
    )
    .join("");
  const ready = choices.length > 0 && picked.length === choices.length && picked.every((pick) => pick !== undefined);
  return (
    `<p class="merge-title">${escapeHtml(title)}</p>${rows}` +
    `<div class="dialog-actions merge-actions"><button type="button" data-merge-cancel>やめる</button><button type="button" class="primary" data-merge-save${ready ? "" : " disabled"}>合わせて保存</button></div>`
  );
}

/**
 * 重なった所を選ぶ画面（原稿の上に全面で重ねる）。選び終えて［合わせて保存］なら選んだものを、［やめる］・端末の［戻る］
 * （`data-answer="no"`）なら undefined を返す
 */
export function chooseMergeRegions(choices: readonly RegionChoice[], title?: string): Promise<("ours" | "theirs")[] | undefined> {
  return new Promise((resolve) => {
    const picked: ("ours" | "theirs" | undefined)[] = choices.map(() => undefined);
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop merge-backdrop";
    const sheet = document.createElement("div");
    sheet.className = "dialog merge-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    backdrop.appendChild(sheet);
    const paint = () => {
      sheet.innerHTML = renderMergeChoices(choices, picked, title);
      sheet.querySelector<HTMLElement>("[data-merge-cancel]")!.dataset.answer = "no";
    };
    const close = (value: ("ours" | "theirs")[] | undefined) => {
      backdrop.remove();
      resolve(value);
    };
    sheet.addEventListener("click", (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>("[data-merge-pick],[data-merge-cancel],[data-merge-save]");
      if (!target) return;
      if (target.dataset.mergePick) {
        picked[Number(target.dataset.mergeRegion)] = target.dataset.mergePick === "ours" ? "ours" : "theirs";
        const scroll = sheet.scrollTop;
        paint();
        sheet.scrollTop = scroll;
        return;
      }
      if (target.hasAttribute("data-merge-cancel")) return close(undefined);
      if (picked.every((pick) => pick !== undefined)) close(picked as ("ours" | "theirs")[]);
    });
    paint();
    document.body.appendChild(backdrop);
    sheet.querySelector<HTMLElement>("[data-merge-cancel]")?.focus({ preventScroll: true });
  });
}

/**
 * 落ちたあとに控えから戻す書きかけを、ほかで変わった本文と合わせる（引継ぎ書 370章）。重ならなければ訊かずに両方を残し、重なる所だけ選んで
 * もらう。合わせられない・選ばずに閉じたなら undefined（呼ぶ側が、戻すかを訊く）
 */
export async function mergeRestoredDraft(
  { base, draft, file }: { base: string; draft: string; file: string },
  choose: typeof chooseMergeRegions = chooseMergeRegions
): Promise<string | undefined> {
  // 減り方を訊いてやめたら、前と同じくふつうに合わせる（両方が残る。「合わせられない」と言って、片方を捨てる窓へ進めない）
  const merged = await mergeThree({ base, ours: draft, theirs: file }, choose, true);
  return merged.kind === "text" ? merged.text : undefined;
}
