import {
  DIGIT_WIDTH_FULL,
  DIGIT_WIDTH_HALF,
  applyFindingToText,
  buildUniqueContext,
  describeKoyobunReference,
  detectNotationVariants,
  dialogueOnlySurfaces,
  digitWidthReplacement,
  episodeBodySources,
  isDigitWidthTarget,
  isFullWidthDigit,
  isHalfWidthDigit,
  isKeptWord,
  parseAbility,
  parseCharacter,
  parseLocation,
  parseOrganization,
  type KeepWord,
  type NotationOccurrence,
  type NotationSource,
  type NotationVariantGroup,
  detectionLineOf,
  type CarriedAim,
} from "../shared";
import { isDismissed, readDismissed, type DismissTarget } from "./dismissedFindings";
import type { FileStore } from "./fileStore";
import { toStorePath } from "./paths";
import { readKeepWords } from "./proofreadCheck";
import { readTextFile } from "./textFile";
import type { TypoFinding } from "./typoCheck";
import { readWorkLayout, scanWorkFolder } from "./workScan";
import { readKind, readSeriesTerms, type WorkTerms } from "./workTerms";

/**
 * **表記ゆれ検知**（本体の `features/checkNotation.ts`。設計書6.8.9・P-13。2026-12-11 作者の答え「校正の残りから」。引継ぎ書 300章）。
 *
 * **AI は使わない**（料金も確認の窓も無い）。組の見つけ方・数え方は本体の `core/notationVariants.ts` のまま。本体の流れは
 * vscode に頼るので、同じ順に並べ直す：作品の全話を読む → 組を見つける → 「今後直さない」の組を外す → 作者が組ごとに
 * 揃える先を選ぶ → 選んだ組だけを指摘にする。**どちらへ揃えるかは作者が決める**（本体と同じ。既定では何も揃えない）。
 *
 * - 作品全体で数える（「良い」12回・「よい」3回と数えて初めて揃っていないと言える）。1話だけでは見ない
 * - 競合が残っている話は見ない（本体と同じ）。読めない話も外し、どちらも名前を返す（黙って減らさない）
 * - ［校正・メモ］で見送った指摘は、走らせ直しても出さない。控えの形と置き場は本体と同じ（`dismissedFindings.ts`）
 * - 本体と違うところ：選んだ揃える先を `設定/notation_choices.json`（IME へ渡す控え）に書かない
 * - 本文は書き換えない。［校正・メモ］で［採る］を押したときだけ替える
 */
export interface NotationScan {
  /** 揃っていない組（出てくる数の多い順） */
  groups: NotationVariantGroup[];
  /** 「今後直さない」（`設定/keep_words.json`）で外した組の数 */
  keptGroupCount: number;
  /** 見た話の数 */
  scanned: number;
  /** 競合が残っていて見なかった話（置き場の中の場所） */
  conflicted: string[];
  /** 読めなかった話（置き場の中の場所） */
  unreadable: string[];
  /** 見送った指摘の鍵（`dismissedFindings.ts`） */
  dismissed: ReadonlySet<string>;
}

/** 作品の全話から、揃っていない組を見つける。作品の設定が読めなければ投げる（既定へ戻さない） */
export async function scanNotation(store: FileStore, root: string, undecidedConflicts: ReadonlySet<string> = new Set()): Promise<NotationScan> {
  const [layout, work] = await Promise.all([readWorkLayout(store, root), scanWorkFolder(store, root)]);
  const sources: NotationSource[] = [];
  const conflicted: string[] = [];
  const unreadable: string[] = [];
  let scanned = 0;
  for (const episode of work.episodes) {
    const path = toStorePath(episode.filePath);
    if (!path) continue;
    let content;
    try {
      content = await readTextFile(store, path);
    } catch {
      unreadable.push(path);
      continue;
    }
    if (content.hasConflictMarkers || undecidedConflicts.has(path)) {
      conflicted.push(path);
      continue;
    }
    scanned++;
    sources.push(...notationSourcesOf(path, content.text.replace(/\r\n?/g, "\n"), episode));
  }
  const [properNouns, keepWords, dismissed] = await Promise.all([readNotationNames(store, root, layout.settings), readKeepWords(store, layout.settings), readDismissed(store, root)]);
  const { groups, keptGroupCount } = dropKeptGroups(detectNotationVariants(sources, { properNouns }), keepWords);
  return { groups, keptGroupCount, scanned, conflicted, unreadable, dismissed };
}

/** 1話の本文（改行は LF）を、数える材料にする。行番号は元のファイルの行（投稿サイトの頭書きの行数を足す。本体と同じ） */
export function notationSourcesOf(path: string, text: string, episode: { chapterStart: number | null; chapterEnd: number | null }): NotationSource[] {
  return episodeBodySources(path, text, episode).map((source) => ({ filePath: path, body: source.body, startLine: source.lineOffset + 1 }));
}

/**
 * 登録済みの固有名詞（本体の `loadProperNouns` と同じ）：名前と別名を**広げずにそのまま**・モブも入れる。
 * 用語の色の語（`readWorkTerms`）は姓名を割って広げ、モブを除くので、使うとパソコンと違う組が出る
 */
export async function readNotationNames(store: FileStore, root: string, settingsDir: string): Promise<string[]> {
  const ignored: WorkTerms["errors"] = [];
  const [characters, abilities, locations, organizations, series] = await Promise.all([
    readKind(store, settingsDir, "characters", parseCharacter, ignored),
    readKind(store, settingsDir, "abilities", parseAbility, ignored),
    readKind(store, settingsDir, "locations", parseLocation, ignored),
    readKind(store, settingsDir, "organizations", parseOrganization, ignored),
    readSeriesTerms(store, root).catch(() => []),
  ]);
  return [...[...characters, ...abilities, ...locations, ...organizations].flatMap((record) => [record.name, ...record.aliases]), ...series.map((term) => term.text)]
    .map((name) => name.trim())
    .filter(Boolean);
}

/** 「今後直さない」の語を含む組は、組ごと外す（本体の `dropKeptGroups` と同じ） */
export function dropKeptGroups(groups: readonly NotationVariantGroup[], keepWords: readonly KeepWord[]): { groups: NotationVariantGroup[]; keptGroupCount: number } {
  const words = [...keepWords];
  const rest = words.length === 0 ? [...groups] : groups.filter((group) => !group.forms.some((form) => isKeptWord(form.surface, words)));
  return { groups: rest, keptGroupCount: groups.length - rest.length };
}

/** 揃える先の1つ。作者が組ごとに1つ選ぶ（選ばなければ、その組は直さない） */
export interface NotationOption {
  /** 選んだ印（`notationFindings` へ渡す）。ふつうは表記そのもの。数字の組は幅の印 */
  keep: string;
  /** 画面に出す字 */
  label: string;
  /** その書き方で出てくる数 */
  count: number;
  /** 台詞の中にだけ出てくる（わざとの書き分けかもしれない。本体の J11） */
  dialogueOnly: boolean;
  /** 公用文での書き方（参考。既定は変えない。本体の 6.8.9） */
  official: boolean;
}

/** 組の選べる先（多い順。数字の組は全角・半角の2つ） */
export function notationOptions(group: NotationVariantGroup): NotationOption[] {
  const counted = (pick: (surface: string) => boolean) => group.forms.filter((form) => pick(form.surface)).reduce((sum, form) => sum + form.occurrences.length, 0);
  if (group.kind === "digit_width") {
    return [
      { keep: DIGIT_WIDTH_FULL, label: "全角", count: counted(isFullWidthDigit), dialogueOnly: false, official: false },
      { keep: DIGIT_WIDTH_HALF, label: "半角", count: counted(isHalfWidthDigit), dialogueOnly: false, official: false },
    ];
  }
  const inDialogue = new Set(dialogueOnlySurfaces(group));
  return group.forms.map((form) => ({
    keep: form.surface,
    label: form.display ?? form.surface,
    count: form.occurrences.length,
    dialogueOnly: inDialogue.has(form.surface),
    official: group.reference?.officialSurface === form.surface,
  }));
}

/** 多いほう。数字の組は全角（数字ごとに替える先が違い、全角へ促すための組。本体の `majorityForm` と同じ） */
export function majorityKeep(group: NotationVariantGroup): string | undefined {
  return group.kind === "digit_width" ? DIGIT_WIDTH_FULL : group.forms[0]?.surface;
}

/** その書き方を、選んだ先へ直した形。直すものが無ければ undefined */
function replacementFor(group: NotationVariantGroup, surface: string, keep: string): string | undefined {
  if (group.kind === "digit_width") return isDigitWidthTarget(keep) ? digitWidthReplacement(surface, keep) : undefined;
  return surface === keep ? undefined : keep;
}

const dismissTargetOf = (occurrence: NotationOccurrence, target: string, suggestion: string): DismissTarget => ({ path: occurrence.filePath, line: occurrence.line, target, suggestion });
const NONE: ReadonlySet<string> = new Set();

/** 選んだ先へ揃えると、直す所がいくつになるか（画面の数）。見送った所は数えない */
export function notationFixCount(group: NotationVariantGroup, keep: string, dismissed: ReadonlySet<string> = NONE): number {
  return group.forms.reduce((sum, form) => {
    const suggestion = replacementFor(group, form.surface, keep);
    return suggestion === undefined ? sum : sum + form.occurrences.filter((occurrence) => !isDismissed(dismissed, dismissTargetOf(occurrence, form.surface, suggestion))).length;
  }, 0);
}

/** この組で見送ってある所（どの先へ揃えるときに隠れるものも全部）。取り消すときに外す */
export function dismissedInGroup(group: NotationVariantGroup, dismissed: ReadonlySet<string>): DismissTarget[] {
  return notationOptions(group).flatMap((option) =>
    group.forms.flatMap((form) => {
      const suggestion = replacementFor(group, form.surface, option.keep);
      return suggestion === undefined ? [] : form.occurrences.map((occurrence) => dismissTargetOf(occurrence, form.surface, suggestion)).filter((item) => isDismissed(dismissed, item));
    })
  );
}

export interface NotationFindings {
  findings: (TypoFinding & { explanation?: string; group: string; lineText: string })[];
  /** 同じ行に同じ語が続いていて、その1か所だけを指せなかった数（ほかを直してから、もう一度走らせれば出る） */
  unplaced: number;
}

/**
 * 作者が選んだ揃える先（組の `key` → `keep`）から、直す所を指摘にする。選んでいない組と、見送った所は何も出さない。
 * 並びは組の順・話の順・行の順
 */
export function notationFindings(groups: readonly NotationVariantGroup[], choices: ReadonlyMap<string, string>, dismissed: ReadonlySet<string> = NONE): NotationFindings {
  const result: NotationFindings = { findings: [], unplaced: 0 };
  for (const group of groups) {
    const keep = choices.get(group.key);
    const chosen = keep === undefined ? undefined : notationOptions(group).find((option) => option.keep === keep);
    if (keep === undefined || !chosen) continue;
    const explanation = group.reference ? describeKoyobunReference(group.reference) : undefined;
    const label = groupLabel(group, chosen);
    for (const form of group.forms) {
      const suggestion = replacementFor(group, form.surface, keep);
      if (suggestion === undefined) continue;
      for (const occurrence of form.occurrences) {
        if (isDismissed(dismissed, dismissTargetOf(occurrence, form.surface, suggestion))) continue;
        const place = placeOf(occurrence, form.surface, suggestion);
        if (place === undefined) {
          result.unplaced++;
          continue;
        }
        result.findings.push({ path: occurrence.filePath, line: occurrence.line, ...place, target: form.surface, suggestion, reason: "表記ゆれ", ...(explanation ? { explanation } : {}), confidence: "medium", group: label, lineText: occurrence.lineText });
      }
    }
  }
  return result;
}

/** 組の名前（［校正・メモ］の頭でまとめて採る行）。「よい → 良い」 */
function groupLabel(group: NotationVariantGroup, chosen: NotationOption): string {
  const others = notationOptions(group).filter((option) => option.keep !== chosen.keep).map((option) => option.label);
  return group.kind === "digit_width" ? `${others.join("・")}の数字 → ${chosen.label}` : `${others.join("・")} → ${chosen.label}`;
}

/** 前後に足す字の数の上限（本体の `buildUniqueContext` と同じ） */
const MAX_PAD = 16;

/**
 * その1か所だけを指せる原文。当てる計算（本体の `applyFindingToText`）は、行の中で最初に見つかる原文の、最初に見つかる語を
 * 替える。本体の `buildUniqueContext` は原文が1つに決まる所まで広げるが、広げた原文の前のほうに同じ語が入ると、**別の所の語が
 * 替わる**（「よい。よい。よい。」の3つめ）。そこで、当ててみて本当にその位置が替わるかまで確かめ、だめなら前後の広げ方を
 * 変えて探す。どう広げても決まらなければ、原文を行ぜんたいにして、語の位置を数で持つ（本体 1.17.2 の `targetOffset`。行が一字でも
 * 違えば当たらない）。それでもその位置に語が無ければ undefined（別の所を替えるより、出さない）
 */
function placeOf(occurrence: NotationOccurrence, target: string, suggestion: string): CarriedAim | undefined {
  const { lineText, column } = occurrence;
  // 窓だけで指す指摘には、同じ語（か、直したあとの形）が行にほかにもあるときだけ、見つけたときの行を添える（本体と同じ）
  const seen = detectionLineOf(lineText, column, target, suggestion);
  const hits = (original: string, targetOffset?: number): boolean => {
    const applied = applyFindingToText(lineText, { line: 1, original, target, suggestion, ...(targetOffset === undefined ? {} : { targetOffset }) });
    return applied.kind === "applied" && applied.at === column;
  };
  const shared = buildUniqueContext(lineText, column, target.length);
  if (hits(shared)) return { original: shared, ...seen };
  for (let pad = 1; pad <= MAX_PAD * 2; pad++) {
    for (let left = Math.min(pad, MAX_PAD); left >= 0; left--) {
      const right = pad - left;
      if (right > MAX_PAD) break;
      const original = lineText.slice(Math.max(0, column - left), column + target.length + right);
      if (hits(original)) return { original, ...seen };
    }
  }
  return hits(lineText, column) ? { original: lineText, targetOffset: column } : undefined;
}
