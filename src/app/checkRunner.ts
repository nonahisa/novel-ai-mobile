import { undecidedSet } from "./undecidedSet";
import { containsConflictMarkers, formatChapterLabel, type EpisodeFile, type KeepWord } from "../shared";
import type { FileStore } from "../platform/fileStore";
import { readTextFile } from "../platform/textFile";
import { checkEpisodeTypos, typoCheckChunks, type ModelCall, type TypoCheckInput, type TypoCheckResult } from "../platform/typoCheck";
import { checkEpisodeProofread, readKeepWords } from "../platform/proofreadCheck";
import { checkEpisodeIjiDokun, ijiDokunCallsOf, ijiDokunNarrowOf, readIjiDokunChoices, type IjiDokunNarrow } from "../platform/ijiDokunCheck";
import { checkEpisodeDeviation, deviationSourcesOf, deviationTypesFor, readDeviationGround, type DeviationGround, type DeviationInput } from "../platform/deviationCheck";
import {
  checkEpisodeContradictions,
  contradictionCapabilityFor,
  contradictionSendsOf,
  readContradictionGround,
  type ContradictionGround,
  type ContradictionInput,
  type ContradictionResult,
} from "../platform/contradictionCheck";
import { checkEpisodeForeshadows, type ForeshadowResult } from "../platform/foreshadowCheck";
import { checkEpisodeResolutions, openForeshadows, resolutionSendsOf, type ResolutionFinding } from "../platform/foreshadowResolve";
import { knownForeshadows, readForeshadowLedger, type ForeshadowLedger } from "../platform/foreshadowStore";
import { readWorkLayout, scanWorkFolder } from "../platform/workScan";
import { toStorePath } from "../platform/paths";
import { readSeriesTerms, readWorkTerms } from "../platform/workTerms";
import { withOnlyLine } from "../platform/sameLine";
import { addProposals, readProposals, replaceEpisodeProposals, writeProposals, type ProposalFinding } from "./typoProposals";

/**
 * **校正1つぶんの「数える」と「走らせる」**（画面に頼らない部品）。
 *
 * 1つずつの校正の画面（`typoScreen.ts` の `mountTypoRun`）と、上のバーの［校正］のまとめ実行（引継ぎ書 332章・設計書 4.4）が
 * 同じものを使う。作品で1度だけ読むもの（`loadCheckWork`）と、校正ごとに読むもの・数え方・走らせ方（`planCheck`）に分ける。
 * 2026-12-17 に `mountTypoRun` から取り出した（動きは変えていない）
 */

export type CheckKind = "typo" | "proofread" | "ijidokun" | "deviation" | "contradiction" | "foreshadow" | "resolution";

export const CHECK_LABELS: Readonly<Record<CheckKind, string>> = {
  typo: "誤字脱字",
  proofread: "推敲",
  ijidokun: "異字同訓",
  deviation: "プロット逸脱",
  contradiction: "矛盾検知",
  foreshadow: "伏線検知",
  resolution: "伏線回収確認",
};

/** 使う AI の割り当て（異字同訓は推敲の AI を借りる。伏線回収確認は伏線検知と同じ。本体と同じ） */
export function checkAiFeature(check: CheckKind): Exclude<CheckKind, "ijidokun" | "resolution"> {
  return check === "ijidokun" ? "proofread" : check === "resolution" ? "foreshadow" : check;
}

export function episodeName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.txt$/i, "");
}

/** 選ぶ画面の1行（話の名前と、選べるか） */
export interface PickRow {
  path: string;
  name: string;
  /** 競合が残っている話は選べない */
  conflicted: boolean;
}

export interface LoadedInput {
  input: TypoCheckInput;
  conflicted: boolean;
}

/** 作品で1度だけ読むもの（作品の作法・用語・直さない語・話の一覧）と、話ごとの本文（読んだら覚える） */
export interface CheckWork {
  store: FileStore;
  root: string;
  settingsDir: string;
  memoMarkers: TypoCheckInput["memoMarkers"];
  keepWords: KeepWord[];
  format: DeviationInput["format"];
  /** 話の一覧の並び。開いている話が一覧に無ければ頭に足す */
  rows: PickRow[];
  inputOf(path: string): Promise<LoadedInput>;
  deviationInput(input: TypoCheckInput): DeviationInput;
  contradictionInput(input: TypoCheckInput): ContradictionInput;
  /** 話の一覧の話数を添える（台帳に書く話数と、伏線を張った話との前後に使う） */
  withChapter(input: TypoCheckInput): TypoCheckInput;
}

export async function loadCheckWork(deps: { store: FileStore; root: string; path: string; undecidedConflicts?: () => Promise<readonly string[]> }): Promise<CheckWork> {
  const [layout, work] = await Promise.all([readWorkLayout(deps.store, deps.root), scanWorkFolder(deps.store, deps.root)]);
  const memoMarkers = layout.memoMarkers;
  const own = (await readWorkTerms(deps.store, layout.settings)).entries;
  const series = await readSeriesTerms(deps.store, deps.root).catch(() => []);
  const properNouns = [...own, ...series].map((entry) => entry.text);
  const keepWords = await readKeepWords(deps.store, layout.settings);
  const format = work.format;
  const undecided = await undecidedSet(deps.undecidedConflicts);
  const episodeOf = new Map<string, EpisodeFile>();
  const rows: PickRow[] = work.episodes.flatMap((episode) => {
    const path = toStorePath(episode.filePath);
    if (path) episodeOf.set(path, episode);
    return path ? [{ path, name: episodeName(path), conflicted: episode.hasConflictMarkers === true || undecided.has(path) }] : [];
  });
  if (!rows.some((row) => row.path === deps.path)) rows.unshift({ path: deps.path, name: episodeName(deps.path), conflicted: undecided.has(deps.path) });
  const inputs = new Map<string, LoadedInput>();
  const deviationInput = (input: TypoCheckInput): DeviationInput => ({
    path: input.path,
    text: input.text,
    memoMarkers: input.memoMarkers,
    // 一覧に無い話（走らせる間に名前が変わった など）は、名前だけで見せる
    episode: episodeOf.get(input.path) ?? ({ fileName: input.path.slice(input.path.lastIndexOf("/") + 1), chapterStart: null, chapterEnd: null, kind: "不明" } as EpisodeFile),
    format,
  });
  return {
    store: deps.store,
    root: deps.root,
    settingsDir: layout.settings,
    memoMarkers,
    keepWords,
    format,
    rows,
    async inputOf(path) {
      const known = inputs.get(path);
      if (known) return known;
      const content = await readTextFile(deps.store, path);
      const loaded = {
        input: { path, text: content.text.replace(/\r\n?/g, "\n"), memoMarkers, properNouns, keepWords },
        conflicted: containsConflictMarkers(content.text) || undecided.has(path),
      };
      inputs.set(path, loaded);
      return loaded;
    },
    deviationInput,
    contradictionInput(input) {
      const { path, text, memoMarkers: markers, episode } = deviationInput(input);
      return { path, text, memoMarkers: markers, episode, label: formatChapterLabel(episode, format) || episode.fileName };
    },
    withChapter: (input) => ({ ...input, chapter: deviationInput(input).episode }),
  };
}

/** 走らせたあとに言うことの数（矛盾検知・伏線検知） */
export interface CheckNotes {
  withdrawn: number;
  unverified: number;
  unmatched: number;
  badSettings: number;
  skippedEpisodes: number;
  duplicates: number;
}

/** 話を順に走らせた結果 */
export interface CheckRunOutcome {
  total: TypoCheckResult;
  notes: CheckNotes;
  /** 止めた話の番号（`list` の中の位置）。最後まで走ったら `list.length` */
  interrupted: number;
  /** 伏線回収確認：回収の候補が出た伏線（裏に回って止めた続きで、同じ伏線に二度出さない） */
  resolved: string[];
}

export interface CheckRunRequest {
  list: readonly TypoCheckInput[];
  /** 数えて進みを出す口（呼ぶ側が包む）。頼んでいる1回は止めない */
  call: ModelCall;
  providerId: string;
  model: string;
  /** 手元の AI の文脈の長さ（矛盾検知の材料の量を決める。訊くのは矛盾検知のときだけ） */
  contextWindow: () => Promise<number | undefined>;
  /** 区切りの合間で止める印（画面を離れた・iOS で裏に回った） */
  signal: AbortSignal;
  /** 矛盾検知で、指摘の確かめの回が増えた */
  onMoreCalls?: (more: number) => void;
  /** 裏に回って止める前の話に、回収の候補が出た伏線 */
  resolvedBefore?: readonly string[];
}

/** 校正1つぶんの数え方と走らせ方 */
export interface CheckPlan {
  check: CheckKind;
  label: string;
  /** 呼ぶ回数（誤字脱字・推敲は区切りの数。異字同訓は訊く文 20件ごとに1回） */
  callsFor(input: TypoCheckInput): number;
  /** 走らせない訳（材料が無い・呼ぶ回数が 0）。AI の有無と競合は呼ぶ側で見る */
  problem(loaded: readonly LoadedInput[], calls: number): string | undefined;
  /** 確認の窓の「送る物」 */
  sends(list: readonly TypoCheckInput[], chars: number): string;
  /** 見積もりの料金の行に足すこと */
  priceNote(calls: number): string;
  run(request: CheckRunRequest): Promise<CheckRunOutcome>;
  /** 走らせたあとの1行（指摘の数・外した数・見てもらえなかった訳・言い添え） */
  resultLine(outcome: CheckRunOutcome): string;
}

/**
 * 走らせたあとの1行。**「指摘が無い」と「読めなかった」を混ぜない**（どちらも0件に見える。2026-12-11 作者の答えの案）。
 * `noun` は見つけた物の呼び名（伏線検知は「候補」）。`against` は、指摘を何と照らして外したか（プロット逸脱は「本文やプロット」）
 */
export function typoResultText(result: TypoCheckResult, against = "本文", noun = "指摘"): string {
  const reasons = [...new Set(result.failures.map((f) => f.reason))].join("／");
  const dropped = result.rejected > 0 ? `（${against}と合わない ${result.rejected}件は外しました）` : "";
  // 1回も見てもらえなかった：指摘の数は言わない（「ありません」と読ませない）
  if (result.failures.length > 0 && result.failures.length >= result.calls) return `AI に見てもらえませんでした：${reasons}`;
  const head = (result.findings.length > 0 ? `${noun} ${result.findings.length}件` : `${noun}はありませんでした`) + dropped;
  if (result.failures.length === 0) return head;
  return `${head}。${result.calls}回のうち${result.failures.length}回は AI に見てもらえませんでした：${reasons}`;
}

/** 矛盾検知で、指摘のほかに言うこと（取り下げ・確かめられなかった・見ていない・読めなかった）。無ければ空 */
export function contradictionNotes(counts: { withdrawn: number; unverified: number; unmatched: number; badSettings: number; skippedEpisodes: number }): string {
  return [
    counts.withdrawn > 0 ? `もう一度確かめて、${counts.withdrawn}件を取り下げました` : "",
    counts.unverified > 0 ? `${counts.unverified}件は確かめられなかったので、そのまま出しています` : "",
    counts.unmatched > 0 ? `設定資料の名前が出てこない ${counts.unmatched}か所は見ていません` : "",
    counts.badSettings > 0 ? `設定資料 ${counts.badSettings}件は読めませんでした` : "",
    counts.skippedEpisodes > 0 ? `前の話の材料にできなかった話が ${counts.skippedEpisodes}話あります（競合が残っているか、読めません）` : "",
  ]
    .filter(Boolean)
    .map((line) => `。${line}`)
    .join("");
}

/** 伏線検知で、候補のほかに言うこと（もう在るので出していない・読めない台帳）。無ければ空 */
export function foreshadowNotes(counts: { duplicates: number; unreadable: number }): string {
  return (
    (counts.duplicates > 0 ? `。もう登録してあるか、同じものの ${counts.duplicates}件は出していません` : "") +
    (counts.unreadable > 0 ? `。登録してある伏線のうち ${counts.unreadable}件は読めないので、同じものが候補に出ることがあります` : "")
  );
}

/** 伏線回収確認で、照らす伏線が無くて走らせない訳。在れば undefined。「無い」と「在るのに読めない」を分ける */
export function resolutionProblem(ledger: ForeshadowLedger, open: number, calls: number): string | undefined {
  if (ledger.records.length === 0)
    return ledger.errors.length > 0
      ? `登録してある伏線 ${ledger.errors.length}件が、どれも読めません。パソコンで直し、同期してください（AI は呼びません）`
      : "登録してある伏線がまだありません。パソコンの「伏線検知」で登録し、同期してください（AI は呼びません）";
  const unreadable = ledger.errors.length > 0 ? `。ほかに ${ledger.errors.length}件は読めません` : "";
  if (open === 0) return `まだ回収していない伏線がありません${unreadable}（AI は呼びません）`;
  if (calls === 0) return `選んだ話までに張った、まだ回収していない伏線がありません${unreadable}（AI は呼びません）`;
  return undefined;
}

/** 校正ごとの材料を読み、数え方と走らせ方を返す */
export async function planCheck(work: CheckWork, check: CheckKind): Promise<CheckPlan> {
  const label = CHECK_LABELS[check];
  const ground: DeviationGround | undefined = check === "deviation" ? await readDeviationGround(work.store, work.settingsDir) : undefined;
  const ledger: ForeshadowLedger | undefined = check === "foreshadow" || check === "resolution" ? await readForeshadowLedger(work.store, work.settingsDir) : undefined;
  const settingGround: ContradictionGround | undefined = check === "contradiction" ? await readContradictionGround(work.store, work.root) : undefined;
  /** 異字同訓の訊く語の絞り（作品の全話から数える。本体 v1.13.0。`ijiDokunCheck.ts`）。競合の話は数えない（本体と同じ） */
  let ijiNarrow: IjiDokunNarrow | undefined;
  if (check === "ijidokun") {
    const fixedChoices = await readIjiDokunChoices(work.store, work.settingsDir);
    const texts: string[] = [];
    for (const row of work.rows) {
      if (row.conflicted) continue;
      const loaded = await work.inputOf(row.path).catch(() => undefined);
      if (loaded && !loaded.conflicted) texts.push(loaded.input.text);
    }
    ijiNarrow = ijiDokunNarrowOf(texts, work.memoMarkers, fixedChoices);
  }
  const open = () => openForeshadows(ledger?.records ?? []);
  /** 送る回数と字数（話ごとに1度だけ数える）。モデルの大きさで少し変わるので、見積もりは大きいほうで数える */
  const contradictionPlans = new Map<string, { calls: number; chars: number }>();
  const contradictionPlan = (input: TypoCheckInput): { calls: number; chars: number } => {
    const known = contradictionPlans.get(input.path);
    if (known) return known;
    const capability = contradictionCapabilityFor("claude", "");
    const sends = settingGround ? contradictionSendsOf(work.contradictionInput(input), settingGround, capability).sends : [];
    const users = sends.flatMap((send) => [send.settled, ...(send.future ? [send.future.user] : [])]);
    const plan = { calls: users.length, chars: users.reduce((sum, user) => sum + capability.system.length + user.length, 0) };
    contradictionPlans.set(input.path, plan);
    return plan;
  };
  const callsFor = (input: TypoCheckInput): number => {
    if (check === "ijidokun") return ijiDokunCallsOf({ ...input, narrow: ijiNarrow });
    if (check === "deviation") return deviationSourcesOf(work.deviationInput(input)).length;
    // 矛盾検知：区切りごとに1回か2回。指摘1件ごとの確かめは、走らせるまで分からないので入れない
    if (check === "contradiction") return contradictionPlan(input).calls;
    // 伏線回収確認：掛ける伏線のある区切りだけ送る
    if (check === "resolution") return resolutionSendsOf(work.withChapter(input), open()).length;
    return typoCheckChunks(input).length;
  };
  return {
    check,
    label,
    callsFor,
    problem(loaded, calls) {
      if (check === "deviation" && !ground) return "照らすプロットがまだありません。パソコンの「プロット自力作成」か「プロット逆算」で作り、同期してください（AI は呼びません）";
      if (check === "contradiction" && !settingGround) return "照らす設定資料がまだありません。パソコンの「一括抽出」で作り、同期してください（AI は呼びません）";
      if (calls === 0 && check === "contradiction") return "本文に、設定資料の名前が出てきません（AI は呼びません）";
      if (calls === 0 && check === "ijidokun")
        return loaded.some((item) => ijiDokunCallsOf(item.input) > 0)
          ? "確かめる語は、どれも作品の中で同じ字に揃っているか、パソコンで「この字で通す」と決めた語です（AI は呼びません）"
          : "使い分けを確かめる語が本文にありません（AI は呼びません）";
      if (check === "resolution") return resolutionProblem(ledger!, open().length, calls);
      return undefined;
    },
    sends(list, chars) {
      return (
        `本文 約${chars.toLocaleString("ja-JP")}字（${list.length}話）` +
        // プロットは話の数だけ繰り返し送る。1回ぶんの字数と、毎回送ることを言う
        (ground ? `・プロット 約${ground.plot.length.toLocaleString("ja-JP")}字（1回ごと）${ground.synopses.length > 0 ? "・前後の話のあらすじ" : ""}` : "") +
        (check === "resolution"
          ? `・まだ回収していない伏線 ${new Set(list.flatMap((input) => resolutionSendsOf(work.withChapter(input), open()).flatMap((send) => send.targets.map((target) => target.id)))).size}件の名前と説明と張った所`
          : "") +
        (check === "foreshadow" && ledger && ledger.records.length > 0 ? `・登録してある伏線の名前 ${Math.min(ledger.records.length, 60)}件` : "") +
        // 設定資料と前の話も送る。本文より多くなることがあるので、頼みの文も入れた全部の字数を言う
        (settingGround
          ? `・本文に出てくる設定資料・前の話のあらすじと場面。全部で約${list.reduce((sum, input) => sum + contradictionPlan(input).chars, 0).toLocaleString("ja-JP")}字。指摘が出たら、1件ごとに前後の数行をもう1回送って確かめる`
          : "")
      );
    },
    priceNote(calls) {
      return check === "contradiction" && calls > 0 ? "。指摘1件ごとに、確かめがもう1回" : "";
    },
    async run(request) {
      const { list, call, signal } = request;
      // 手元の AI は、モデルの文脈の長さに合わせて材料の量を決める
      const capability = settingGround ? contradictionCapabilityFor(request.providerId, request.model, await request.contextWindow()) : undefined;
      const notes: CheckNotes = { withdrawn: 0, unverified: 0, unmatched: 0, badSettings: settingGround?.errors.length ?? 0, skippedEpisodes: settingGround?.skippedEpisodes.length ?? 0, duplicates: 0 };
      const resolved = new Set(request.resolvedBefore ?? []);
      const total: TypoCheckResult = { findings: [], failures: [], calls: 0, rejected: 0 };
      let interrupted = list.length;
      for (const [index, input] of list.entries()) {
        if (signal.aborted) {
          interrupted = Math.min(interrupted, index);
          break;
        }
        const result: TypoCheckResult & Partial<Omit<ContradictionResult, keyof TypoCheckResult>> & Partial<Pick<ForeshadowResult, "duplicates">> =
          check === "contradiction"
            ? await checkEpisodeContradictions(work.contradictionInput(input), settingGround!, capability!, call, signal, (more) => request.onMoreCalls?.(more))
            : check === "foreshadow"
            ? // 台帳は話ごとに読み直さない。前の話で見つけた候補は、まだ台帳に無いので足して渡す（同じものを二度出さない）
              await checkEpisodeForeshadows(
                // 張った話数を台帳に書くので、話の一覧の話数を渡す
                work.withChapter(input),
                work.contradictionInput(input).label,
                [...knownForeshadows(ledger!), ...total.findings.map((finding) => ({ label: finding.reason, plantedQuote: finding.original }))],
                call,
                signal
              )
            : check === "resolution"
            ? await checkEpisodeResolutions(work.withChapter(input), work.contradictionInput(input).label, open(), resolved, call, signal)
            : check === "typo"
            ? await checkEpisodeTypos(input, call, signal)
            : check === "proofread"
              ? await checkEpisodeProofread({ path: input.path, text: input.text, memoMarkers: input.memoMarkers, keepWords: work.keepWords }, call, signal)
              : check === "deviation"
                ? await checkEpisodeDeviation(work.deviationInput(input), ground!, deviationTypesFor(request.providerId, request.model), call, signal)
                : await checkEpisodeIjiDokun({ path: input.path, text: input.text, memoMarkers: input.memoMarkers, keepWords: work.keepWords, narrow: ijiNarrow }, call, signal);
        // 区切りを全部見終わる前に止めたなら、この話から走らせ直す（見られた区切りの指摘は足して残す）。
        // 最後の区切りを頼んでいるあいだに止めたのなら、この話は見終わっている
        const unfinished = result.stopped ?? (signal.aborted && result.calls < callsFor(input));
        notes.duplicates += result.duplicates ?? 0;
        notes.withdrawn += result.withdrawn ?? 0;
        notes.unverified += result.unverified ?? 0;
        notes.unmatched += result.unmatched ?? 0;
        if (unfinished) {
          interrupted = Math.min(interrupted, index);
          // この話は走らせ直すので、この話で見つけた分は「もう見つかった」に数えない（数えると、走らせ直したときに消える）
          for (const finding of result.findings as ResolutionFinding[]) if (finding.resolution) resolved.delete(finding.resolution.id);
        }
        // 話ごとに、すぐ［提案］へ書く（途中で止めても、見られた話の指摘は残る。払った分を捨てない）。
        // 前の指摘はこの話の同じ種類だけ入れ替える。途中で画面を離れたら、前の指摘は消さずに足すだけ
        const before = readProposals(globalThis.localStorage);
        const placed = withOnlyLine<ProposalFinding>(result.findings, input.text);
        writeProposals(
          globalThis.localStorage,
          unfinished ? addProposals(before, work.root, placed, check) : replaceEpisodeProposals(before, work.root, input.path, placed, check)
        );
        total.findings.push(...result.findings);
        total.failures.push(...result.failures);
        total.calls += result.calls;
        total.rejected += result.rejected;
      }
      return { total, notes, interrupted, resolved: [...resolved] };
    },
    resultLine(outcome) {
      return (
        typoResultText(
          outcome.total,
          check === "deviation" ? "本文やプロット" : settingGround ? "本文や設定資料" : check === "resolution" ? "本文や伏線" : undefined,
          ledger ? "候補" : undefined
        ) +
        (ground?.trimmedNote ? `。${ground.trimmedNote}` : "") +
        (settingGround ? contradictionNotes(outcome.notes) : "") +
        (check === "foreshadow" && ledger ? foreshadowNotes({ duplicates: outcome.notes.duplicates, unreadable: ledger.errors.length }) : "") +
        (check === "resolution" && ledger && ledger.errors.length > 0 ? `。登録してある伏線のうち ${ledger.errors.length}件は読めないので、照らしていません` : "")
      );
    },
  };
}
