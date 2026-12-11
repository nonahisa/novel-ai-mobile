import { containsConflictMarkers, countChars, decideFeatureAI, paidUsageNotice } from "../shared";
import { readAiChoices } from "../platform/aiAssignment";
import { loadUsableAis, localMachinesOf } from "../platform/usableAi";
import type { DeviceSettings } from "../platform/deviceSettings";
import type { FileStore } from "../platform/fileStore";
import type { SecretVault } from "../platform/secretVault";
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
import { formatChapterLabel, type EpisodeFile, type KeepWord } from "../shared";
import { chooseAiForRun } from "./aiChoose";
import { readWorkLayout, scanWorkFolder } from "../platform/workScan";
import { toStorePath } from "../platform/paths";
import { backgroundWork, whileWorking, type BackgroundWork } from "../platform/backgroundWork";
import { Capacitor } from "@capacitor/core";
import { readSeriesTerms, readWorkTerms } from "../platform/workTerms";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { confirmPaidUsage } from "./paidConfirm";
import { noteFailure } from "../platform/failureLog";
import { addProposals, readProposals, replaceEpisodeProposals, writeProposals } from "./typoProposals";

/**
 * **誤字脱字を走らせる画面**（段2。走らせる前の見積もり＝画面 F。設計書 7章）。
 * 1枚に「何話・約何字・どの AI・費用の目安」の4行。［走らせる］で有料の AI の確認の窓（本体の文言）→ 走らせる →
 * 指摘は［提案］へ。**競合が残っている話には AI を当てない**（設計書 6章）。作品の設定が壊れていれば止める（既定へ戻さない）
 */

export interface TypoRunDeps {
  /** 誤字脱字か推敲か異字同訓かプロット逸脱か矛盾検知か伏線検知か伏線回収確認か（見積もり・確認・走らせ方は同じ。頼む文と指摘の種類が違う） */
  check: "typo" | "proofread" | "ijidokun" | "deviation" | "contradiction" | "foreshadow" | "resolution";
  /**
   * 同期で競合したまま、まだ［こちら］［あちら］［両方残す］を選んでいない話（置き場の中の場所）。設計書 6章「選ぶまで、
   * その話には AI を当てない」。競合の印〈<<<<<<<〉が本文に無くても、選ぶまでは当てない。省けば無い
   */
  undecidedConflicts?: () => Promise<readonly string[]>;
  store: FileStore;
  root: string;
  path: string;
  settings: Promise<DeviceSettings>;
  vault: SecretVault;
  toast: (text: string) => void;
  stillHere: () => boolean;
  /** 裏に回っても続けるための口（試験で差し替える。既定は端末に合ったもの） */
  background?: BackgroundWork;
  /**
   * 裏に回ったら、いまの1区切りで止めるか（既定は iOS だけ。試験で差し替える）。
   * 【決定】2026-11-18 作者の答え「案A」：iOS には前面サービスが無いので、裏に回ったら次の区切りを頼まずに止め、
   * 戻ったら「裏に回したので○○の途中で止めました。続きを走らせますか」と出して残りの話だけ走らせ直せる
   */
  pauseWhenHidden?: boolean;
}

/** 4行の見積もり（DOM の無い試験で中身を確かめる） */
export function renderTypoEstimate(view: {
  episode: string;
  chars: number;
  ai: string | undefined;
  priceLine: string | undefined;
  problem?: string;
  /** AI の行を押して、その回だけ別の AI に替えられるか（設計書 7章 F） */
  aiSwitch?: boolean;
}): string {
  const rows = [
    ["話", view.episode],
    ["字数", `約${view.chars.toLocaleString("ja-JP")}字`],
    ["AI", view.ai ?? "まだ選んでいません"],
    ["料金", view.priceLine ?? "—"],
  ]
    .map(([label, value]) =>
      label === "AI" && view.aiSwitch
        ? `<div class="estimate-row"><dt>AI</dt><dd><button type="button" class="estimate-switch" id="typoAi">${escapeHtml(value!)}</button></dd></div>`
        : `<div class="estimate-row"><dt>${escapeHtml(label!)}</dt><dd>${escapeHtml(value!)}</dd></div>`
    )
    .join("");
  const action = view.problem
    ? `<p class="flag shu long" id="typoProblem">${escapeHtml(view.problem)}</p>` + (view.ai ? "" : `<div class="menu-items"><button class="menu-item built" data-screen="ai">AI の設定</button></div>`)
    : `<div class="draft-actions"><button class="primary" id="typoRun">走らせる</button></div>`;
  return `<dl class="estimate">${rows}</dl>${action}<p class="sync-result" id="typoProgress" role="status"></p><div id="typoAfter"></div>`;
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

/**
 * **何話かまとめて選ぶ**（2026-11-18 母艦の順 C）。見積もりの［話を選ぶ］で開く。話の一覧の並び（本体の `compareEpisodes`）で、
 * 1行に1話。上に［すべて］、下に［決める］。競合が残っている話は選べない（AI を当てない。設計書 6章）
 */
export function renderEpisodePicker(rows: readonly PickRow[], selected: ReadonlySet<string>): string {
  const choosable = rows.filter((row) => !row.conflicted);
  const all = choosable.length > 0 && choosable.every((row) => selected.has(row.path));
  const items = rows
    .map(
      (row) =>
        `<label class="pick-row${row.conflicted ? " disabled" : ""}"><input type="checkbox" data-pick="${escapeHtml(row.path)}"${selected.has(row.path) ? " checked" : ""}${row.conflicted ? " disabled" : ""} />` +
        `<span class="pick-name">${escapeHtml(row.name)}</span>${row.conflicted ? `<span class="flag shu">競合</span>` : ""}</label>`
    )
    .join("");
  // 範囲で選ぶ（2026-11-18 作者の答え「範囲（第○話〜第○話）でも選べるように」）。話の一覧の並びで頭と末を選ぶ（欠番があってもずれない）
  const options = (pick: number) =>
    rows.map((row, index) => `<option value="${index}"${index === pick ? " selected" : ""}>${escapeHtml(row.name)}</option>`).join("");
  const indices = rows.map((row, index) => (selected.has(row.path) ? index : -1)).filter((index) => index >= 0);
  const from = indices.length > 0 ? Math.min(...indices) : 0;
  const to = indices.length > 0 ? Math.max(...indices) : rows.length - 1;
  const range =
    rows.length > 2
      ? `<div class="pick-range"><select id="pickFrom" aria-label="頭の話">${options(from)}</select><span aria-hidden="true">〜</span><select id="pickTo" aria-label="末の話">${options(to)}</select><button type="button" id="pickRangeApply">この範囲を選ぶ</button></div>`
      : "";
  return (
    range +
    `<div class="pick-head"><label class="pick-row"><input type="checkbox" id="pickAll"${all ? " checked" : ""} /><span class="pick-name">すべて</span></label></div>` +
    `<div class="pick-list">${items}</div>` +
    `<div class="draft-actions"><button class="primary" id="pickDone"${selected.size === 0 ? " disabled" : ""}>決める</button></div>`
  );
}

/** 話の一覧の並びで a 番目から b 番目まで（逆でもよい）の、選べる話 */
export function pathsInRange(rows: readonly PickRow[], a: number, b: number): string[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  return rows.slice(lo, hi + 1).filter((row) => !row.conflicted).map((row) => row.path);
}

/** 見積もりの「話」の行（1話ならその名前、何話かなら数と頭の話） */
export function pickedEpisodesText(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.length}話（${names[0]} ほか）`;
}

/**
 * ［話を選ぶ］の画面を `slot` に出し、［決める］で選んだ話（話の一覧の並びのまま）を `done` へ渡す。
 * 誤字脱字・推敲とあらすじで同じ選び方（1話ずつの印・［すべて］・範囲）を使う
 */
export function mountEpisodePicker(slot: HTMLElement, rows: readonly PickRow[], initial: readonly string[], done: (picked: string[]) => void): void {
  const picked = new Set(initial);
  const paint = () => {
    slot.innerHTML = renderEpisodePicker(rows, picked);
  };
  paint();
  slot.onchange = (event) => {
    const box = event.target as HTMLInputElement;
    // 範囲の頭と末を選んだだけでは描き直さない（描き直すと、もう片方の選びが戻る）
    if (box.tagName === "SELECT") return;
    if (box.id === "pickAll") {
      for (const row of rows) if (!row.conflicted) box.checked ? picked.add(row.path) : picked.delete(row.path);
    } else if (box.dataset.pick) {
      box.checked ? picked.add(box.dataset.pick) : picked.delete(box.dataset.pick);
    }
    paint();
  };
  slot.onclick = (event) => {
    if ((event.target as HTMLElement).id === "pickRangeApply") {
      // 選んだ範囲の話だけにする（競合の話は飛ばす）。頭と末が逆でも並びのまま
      const a = Number(slot.querySelector<HTMLSelectElement>("#pickFrom")!.value);
      const b = Number(slot.querySelector<HTMLSelectElement>("#pickTo")!.value);
      picked.clear();
      for (const path of pathsInRange(rows, a, b)) picked.add(path);
      paint();
      return;
    }
    if ((event.target as HTMLElement).id !== "pickDone" || picked.size === 0) return;
    slot.onchange = null;
    slot.onclick = null;
    done(rows.filter((row) => picked.has(row.path)).map((row) => row.path));
  };
}

export function mountTypoRun(screen: HTMLElement, deps: TypoRunDeps): () => void {
  const label = { typo: "誤字脱字", proofread: "推敲", ijidokun: "異字同訓", deviation: "プロット逸脱", contradiction: "矛盾検知", foreshadow: "伏線検知", resolution: "伏線回収確認" }[deps.check];
  /** AI へ頼む回数（誤字脱字・推敲は区切りの数。異字同訓は訊く文 20件ごとに1回） */
  const callsFor = (input: TypoCheckInput): number => {
    if (deps.check === "ijidokun") return ijiDokunCallsOf({ ...input, narrow: ijiNarrow });
    if (deps.check === "deviation") return deviationSourcesOf(deviationInput(input)).length;
    // 矛盾検知：区切りごとに1回か2回。指摘1件ごとの確かめは、走らせるまで分からないので入れない
    if (deps.check === "contradiction") return contradictionPlan(input).calls;
    // 伏線回収確認：掛ける伏線のある区切りだけ送る
    if (deps.check === "resolution") return resolutionSendsOf(withChapter(input), open()).length;
    return typoCheckChunks(input).length;
  };
  /** 異字同訓の訊く語の絞り（作品の全話から数える。本体 v1.13.0。`ijiDokunCheck.ts`） */
  let ijiNarrow: IjiDokunNarrow | undefined;
  /** プロット逸脱：照らすプロットとあらすじ（無ければ走らせない）・話の一覧の1件（見出しと話数） */
  let ground: DeviationGround | undefined;
  /** 伏線検知：もう登録してある伏線（同じものを出さない）。伏線回収確認：照らす伏線 */
  let ledger: ForeshadowLedger | undefined;
  const open = () => openForeshadows(ledger?.records ?? []);
  /** 裏に回って止めた続きで、止める前の話に回収の候補が出た伏線（1つの伏線に回収は1つ） */
  let resolvedBefore: string[] = [];
  /** 矛盾検知：照らす設定資料と前の話の材料（無ければ走らせない） */
  let settingGround: ContradictionGround | undefined;
  const contradictionInput = (input: TypoCheckInput): ContradictionInput => {
    const { path, text, memoMarkers, episode } = deviationInput(input);
    return { path, text, memoMarkers, episode, label: formatChapterLabel(episode, format) || episode.fileName };
  };
  /** 送る回数と字数（話ごとに1度だけ数える）。モデルの大きさで少し変わるので、見積もりは大きいほうで数える */
  const contradictionPlans = new Map<string, { calls: number; chars: number }>();
  const contradictionPlan = (input: TypoCheckInput): { calls: number; chars: number } => {
    const known = contradictionPlans.get(input.path);
    if (known) return known;
    const capability = contradictionCapabilityFor("claude", "");
    const sends = settingGround ? contradictionSendsOf(contradictionInput(input), settingGround, capability).sends : [];
    const users = sends.flatMap((send) => [send.settled, ...(send.future ? [send.future.user] : [])]);
    const plan = { calls: users.length, chars: users.reduce((sum, user) => sum + capability.system.length + user.length, 0) };
    contradictionPlans.set(input.path, plan);
    return plan;
  };
  const episodeOf = new Map<string, EpisodeFile>();
  let format: DeviationInput["format"];
  const deviationInput = (input: TypoCheckInput): DeviationInput => ({
    path: input.path,
    text: input.text,
    memoMarkers: input.memoMarkers,
    // 一覧に無い話（走らせる間に名前が変わった など）は、名前だけで見せる
    episode: episodeOf.get(input.path) ?? ({ fileName: input.path.slice(input.path.lastIndexOf("/") + 1), chapterStart: null, chapterEnd: null, kind: "不明" } as EpisodeFile),
    format,
  });
  /** 話の一覧の話数を添える（台帳に書く話数と、伏線を張った話との前後に使う） */
  const withChapter = (input: TypoCheckInput): TypoCheckInput => ({ ...input, chapter: deviationInput(input).episode });
  screen.innerHTML = `${renderAppBar(label, { back: true })}<div id="typoSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#typoSlot")!;
  const abort = new AbortController();
  const fail = (error: unknown) => {
    noteFailure(`${label}（読み込み）`, error);
    if (deps.stillHere()) slot.innerHTML = `<p class="flag shu long">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>`;
  };
  void (async () => {
    // 作品の中で1度だけ読むもの（作品の作法・用語・直さない語・話の一覧）
    let memoMarkers: TypoCheckInput["memoMarkers"];
    let properNouns: string[];
    let keepWords: KeepWord[];
    let rows: PickRow[];
    let undecided = new Set<string>();
    let settingsDir = "";
    try {
      const [layout, work] = await Promise.all([readWorkLayout(deps.store, deps.root), scanWorkFolder(deps.store, deps.root)]);
      memoMarkers = layout.memoMarkers;
      settingsDir = layout.settings;
      const own = (await readWorkTerms(deps.store, layout.settings)).entries;
      const series = await readSeriesTerms(deps.store, deps.root).catch(() => []);
      properNouns = [...own, ...series].map((entry) => entry.text);
      keepWords = await readKeepWords(deps.store, layout.settings);
      format = work.format;
      if (deps.check === "deviation") ground = await readDeviationGround(deps.store, layout.settings);
      if (deps.check === "foreshadow" || deps.check === "resolution") ledger = await readForeshadowLedger(deps.store, layout.settings);
      if (deps.check === "contradiction") settingGround = await readContradictionGround(deps.store, deps.root);
      undecided = new Set(await (deps.undecidedConflicts?.() ?? Promise.resolve<readonly string[]>([])).catch((): readonly string[] => []));
      rows = work.episodes.flatMap((episode) => {
        const path = toStorePath(episode.filePath);
        if (path) episodeOf.set(path, episode);
        return path ? [{ path, name: episodeName(path), conflicted: episode.hasConflictMarkers === true || undecided.has(path) }] : [];
      });
      if (!rows.some((row) => row.path === deps.path)) rows.unshift({ path: deps.path, name: episodeName(deps.path), conflicted: undecided.has(deps.path) });
    } catch (error) {
      return fail(error);
    }
    /** 話ごとの本文（読んだら覚える） */
    const inputs = new Map<string, { input: TypoCheckInput; conflicted: boolean }>();
    const inputOf = async (path: string) => {
      const known = inputs.get(path);
      if (known) return known;
      const content = await readTextFile(deps.store, path);
      const loaded = {
        input: { path, text: content.text.replace(/\r\n?/g, "\n"), memoMarkers, properNouns, keepWords },
        conflicted: containsConflictMarkers(content.text) || undecided.has(path),
      };
      inputs.set(path, loaded);
      return loaded;
    };
    if (deps.check === "ijidokun") {
      // 字が混ざっているかは作品全体で数える（1話だけ走らせても同じ答え）。競合の話は数えない（本体と同じ）
      try {
        const fixedChoices = await readIjiDokunChoices(deps.store, settingsDir);
        const texts: string[] = [];
        for (const row of rows) {
          if (row.conflicted) continue;
          const loaded = await inputOf(row.path).catch(() => undefined);
          if (loaded && !loaded.conflicted) texts.push(loaded.input.text);
        }
        ijiNarrow = ijiDokunNarrowOf(texts, memoMarkers, fixedChoices);
      } catch (error) {
        return fail(error);
      }
    }
    const settings = await deps.settings;
    // 使える AI（引継ぎ書 219章。`platform/usableAi.ts`）
    const usable = await loadUsableAis({ vault: deps.vault, machines: localMachinesOf(settings) });
    const { assignments, defaultChoice } = readAiChoices(settings);
    // その回だけ替えられる（見積もりの AI の行を押す。設定は変えない）
    // 異字同訓は推敲の AI を借りる（本体の `checkIjiDokun` と同じ）。伏線回収確認は伏線検知と同じ割り当て（本体と同じ）
    let choice = decideFeatureAI(deps.check === "ijidokun" ? "proofread" : deps.check === "resolution" ? "foreshadow" : deps.check, assignments, defaultChoice, (id) => usable.has(id)).choice;
    let provider = choice ? usable.entry(choice.provider) : undefined;
    let selected: string[] = [deps.path];

    const runAll = async (
      run: HTMLButtonElement,
      list: TypoCheckInput[],
      calls: number,
      chars: number,
      chosen: NonNullable<typeof choice>,
      chosenProvider: NonNullable<typeof provider>
    ) => {
      const ok = await confirmPaidUsage({
        actionLabel: label,
        providerId: chosenProvider.id,
        providerName: chosenProvider.displayName,
        model: chosen.model,
        notice: {
          sends:
            `本文 約${chars.toLocaleString("ja-JP")}字（${list.length}話）` +
            // プロットは話の数だけ繰り返し送る。1回ぶんの字数と、毎回送ることを言う
            (ground ? `・プロット 約${ground.plot.length.toLocaleString("ja-JP")}字（1回ごと）${ground.synopses.length > 0 ? "・前後の話のあらすじ" : ""}` : "") +
            (deps.check === "resolution"
              ? `・まだ回収していない伏線 ${new Set(list.flatMap((input) => resolutionSendsOf(withChapter(input), open()).flatMap((send) => send.targets.map((target) => target.id)))).size}件の名前と説明と張った所`
              : "") +
            (deps.check === "foreshadow" && ledger && ledger.records.length > 0 ? `・登録してある伏線の名前 ${Math.min(ledger.records.length, 60)}件` : "") +
            // 設定資料と前の話も送る。本文より多くなることがあるので、頼みの文も入れた全部の字数を言う
            (settingGround
              ? `・本文に出てくる設定資料・前の話のあらすじと場面。全部で約${list.reduce((sum, input) => sum + contradictionPlan(input).chars, 0).toLocaleString("ja-JP")}字。指摘が出たら、1件ごとに前後の数行をもう1回送って確かめる`
              : ""),
          calls,
        },
      });
      if (!ok || !deps.stillHere()) return;
      const caller = await usable.caller(chosenProvider.id, chosen.model);
      if (!caller) return deps.toast("APIキーが見つかりません");
      run.disabled = true;
      slot.querySelector<HTMLButtonElement>("#typoPick")?.setAttribute("disabled", "");
      const progress = slot.querySelector<HTMLElement>("#typoProgress")!;
      // 手元の AI は、モデルの文脈の長さに合わせて材料の量を決める
      const capability = settingGround ? contradictionCapabilityFor(chosenProvider.id, chosen.model, await usable.contextWindow(chosenProvider.id, chosen.model)) : undefined;
      const notes = { withdrawn: 0, unverified: 0, unmatched: 0, badSettings: settingGround?.errors.length ?? 0, skippedEpisodes: settingGround?.skippedEpisodes.length ?? 0 };
      let duplicates = 0;
      const resolved = new Set(resolvedBefore);
      let done = 0;
      /** 進みの分母。矛盾検知は、指摘の数だけ確かめの回が増える */
      let planned = calls;
      progress.textContent = `AI に見せています（0/${calls}）`;
      const total: TypoCheckResult = { findings: [], failures: [], calls: 0, rejected: 0 };
      // 止める印：画面を離れた（abort）か、iOS で裏に回った（paused）
      const stopRun = new AbortController();
      const stopWithScreen = () => stopRun.abort();
      abort.signal.addEventListener("abort", stopWithScreen);
      let paused = false;
      let interrupted = list.length;
      const onHidden = () => {
        if (document.visibilityState !== "hidden" || !(deps.pauseWhenHidden ?? Capacitor.getPlatform() === "ios")) return;
        paused = true;
        stopRun.abort();
      };
      document.addEventListener("visibilitychange", onHidden);
      try {
        // 走らせているあいだは、アプリを裏に回しても続ける（Android の前面サービスと通知。設計書 7章）
        await whileWorking(deps.background ?? backgroundWork(), `${label}（${list.length}話）`, calls, async (step) => {
          const counted: ModelCall = async (request) => {
            try {
              // 頼んでいる1回は、裏に回っても止めない（案A「いまの1区切りだけ終わらせる」）。止めるのは画面を離れたときだけ
              return await caller({ ...request, signal: abort.signal });
            } finally {
              done++;
              // 通知の分母は始めの回数のまま（増えたぶんは頭打ちにする）
              step(Math.min(done, calls));
              if (deps.stillHere()) progress.textContent = `AI に見せています（${done}/${Math.max(planned, done)}）`;
            }
          };
          for (const [index, input] of list.entries()) {
            if (stopRun.signal.aborted) {
              interrupted = Math.min(interrupted, index);
              break;
            }
            const result: TypoCheckResult & Partial<Omit<ContradictionResult, keyof TypoCheckResult>> & Partial<Pick<ForeshadowResult, "duplicates">> =
              deps.check === "contradiction"
                ? await checkEpisodeContradictions(contradictionInput(input), settingGround!, capability!, counted, stopRun.signal, (more) => {
                    planned += more;
                  })
                : deps.check === "foreshadow"
                ? // 台帳は話ごとに読み直さない。前の話で見つけた候補は、まだ台帳に無いので足して渡す（同じものを二度出さない）
                  await checkEpisodeForeshadows(
                    // 張った話数を台帳に書くので、話の一覧の話数を渡す
                    withChapter(input),
                    contradictionInput(input).label,
                    [...knownForeshadows(ledger!), ...total.findings.map((finding) => ({ label: finding.reason, plantedQuote: finding.original }))],
                    counted,
                    stopRun.signal
                  )
                : deps.check === "resolution"
                ? await checkEpisodeResolutions(withChapter(input), contradictionInput(input).label, open(), resolved, counted, stopRun.signal)
                : deps.check === "typo"
                ? await checkEpisodeTypos(input, counted, stopRun.signal)
                : deps.check === "proofread"
                  ? await checkEpisodeProofread({ path: input.path, text: input.text, memoMarkers: input.memoMarkers, keepWords }, counted, stopRun.signal)
                  : deps.check === "deviation"
                    ? await checkEpisodeDeviation(deviationInput(input), ground!, deviationTypesFor(chosenProvider.id, chosen.model), counted, stopRun.signal)
                    : await checkEpisodeIjiDokun({ path: input.path, text: input.text, memoMarkers: input.memoMarkers, keepWords, narrow: ijiNarrow }, counted, stopRun.signal);
            // 区切りを全部見終わる前に止めたなら、この話から走らせ直す（見られた区切りの指摘は足して残す）。
            // 最後の区切りを頼んでいるあいだに止めたのなら、この話は見終わっている
            const unfinished = result.stopped ?? (stopRun.signal.aborted && result.calls < callsFor(input));
            duplicates += result.duplicates ?? 0;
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
            writeProposals(
              globalThis.localStorage,
              unfinished
                ? addProposals(before, deps.root, result.findings, deps.check)
                : replaceEpisodeProposals(before, deps.root, input.path, result.findings, deps.check)
            );
            total.findings.push(...result.findings);
            total.failures.push(...result.failures);
            total.calls += result.calls;
            total.rejected += result.rejected;
          }
        });
      } finally {
        document.removeEventListener("visibilitychange", onHidden);
        abort.signal.removeEventListener("abort", stopWithScreen);
      }
      if (abort.signal.aborted || !deps.stillHere()) return;
      if (paused && interrupted < list.length) {
        // 残りの話だけを選び直して、見積もりから（払う前にもう一度確かめる）
        selected = list.slice(interrupted).map((input) => input.path);
        resolvedBefore = [...resolved];
        return showEstimate(`裏に回したので「${episodeName(list[interrupted]!.path)}」の途中で止めました。続きを走らせますか`);
      }
      for (const failure of total.failures) {
        noteFailure(label, failure.reason, {
          種別: "AI に見てもらえなかった",
          チャンク: String(failure.chunk),
          使用中のAI: `${chosenProvider.displayName} / ${chosen.model}`,
        });
      }
      progress.textContent = typoResultText(total, deps.check === "deviation" ? "本文やプロット" : settingGround ? "本文や設定資料" : deps.check === "resolution" ? "本文や伏線" : undefined, ledger ? "候補" : undefined) + (ground?.trimmedNote ? `。${ground.trimmedNote}` : "") + (settingGround ? contradictionNotes(notes) : "") + (deps.check === "foreshadow" && ledger ? foreshadowNotes({ duplicates, unreadable: ledger.errors.length }) : "") +
        (deps.check === "resolution" && ledger && ledger.errors.length > 0 ? `。登録してある伏線のうち ${ledger.errors.length}件は読めないので、照らしていません` : "");
      slot.querySelector<HTMLElement>("#typoAfter")!.innerHTML = `<div class="menu-items"><button class="menu-item built" data-tab="proposals">提案の一覧</button></div>`;
    };

    const showEstimate = async (notice?: string): Promise<void> => {
      let loaded: { input: TypoCheckInput; conflicted: boolean }[];
      try {
        loaded = await Promise.all(selected.map(inputOf));
      } catch (error) {
        return fail(error);
      }
      if (!deps.stillHere()) return;
      const conflicted = loaded.some((item) => item.conflicted);
      const calls = loaded.reduce((sum, item) => sum + callsFor(item.input), 0);
      const chars = loaded.reduce((sum, item) => sum + countChars(item.input.text, true, item.input.memoMarkers).net, 0);
      const problem = conflicted
        ? "競合が残っている話には AI を当てません"
        : deps.check === "deviation" && !ground
          ? "照らすプロットがまだありません。パソコンの「プロット自力作成」か「プロット逆算」で作り、同期してください（AI は呼びません）"
        : deps.check === "contradiction" && !settingGround
          ? "照らす設定資料がまだありません。パソコンの「一括抽出」で作り、同期してください（AI は呼びません）"
        : calls === 0 && deps.check === "contradiction"
          ? "本文に、設定資料の名前が出てきません（AI は呼びません）"
        : calls === 0 && deps.check === "ijidokun"
          ? loaded.some((item) => ijiDokunCallsOf(item.input) > 0)
            ? "確かめる語は、どれも作品の中で同じ字に揃っているか、パソコンで「この字で通す」と決めた語です（AI は呼びません）"
            : "使い分けを確かめる語が本文にありません（AI は呼びません）"
          : deps.check === "resolution" && resolutionProblem(ledger!, open().length, calls)
          ? resolutionProblem(ledger!, open().length, calls)
          : !choice || !provider
          ? `${label}に使う AI がまだありません`
          : undefined;
      const priceLine = choice && provider ? paidUsageNotice(provider.displayName, choice.model, { sends: "", calls }).lines[2]?.replace(/^料金[:：]\s*/, "").concat(deps.check === "contradiction" && calls > 0 ? "。指摘1件ごとに、確かめがもう1回" : "") : undefined;
      slot.removeAttribute("aria-busy");
      slot.innerHTML =
        (notice ? `<p class="flag warn long" id="typoPaused">${escapeHtml(notice)}</p>` : "") +
        renderTypoEstimate({
          episode: pickedEpisodesText(selected.map(episodeName)),
          chars,
          ai: choice ? usable.describe(choice) : undefined,
          priceLine,
          aiSwitch: usable.entries.length > 0,
          ...(problem ? { problem } : {}),
        }) + (rows.length > 1 ? `<div class="menu-items"><button class="menu-item built" id="typoPick">話の選択</button></div>` : "");
      slot.querySelector<HTMLButtonElement>("#typoPick")?.addEventListener("click", showPicker);
      slot.querySelector<HTMLButtonElement>("#typoAi")?.addEventListener("click", () => {
        void chooseAiForRun(usable, deps.toast).then((next) => {
          if (!next || !deps.stillHere()) return;
          choice = next;
          provider = usable.entry(next.provider);
          void showEstimate(notice);
        });
      });
      const run = slot.querySelector<HTMLButtonElement>("#typoRun");
      if (!run || !choice || !provider || problem) return;
      // いまの選びで走らせる（押す前に AI の行で替えても、描き直してから押すので食い違わない）
      const chosen = choice;
      const chosenProvider = provider;
      run.addEventListener("click", () => void runAll(run, loaded.map((item) => item.input), calls, chars, chosen, chosenProvider));
    };

    const showPicker = () =>
      mountEpisodePicker(slot, rows, selected, (picked) => {
        selected = picked;
        resolvedBefore = [];
        void showEstimate();
      });

    await showEstimate();
  })();
  return () => abort.abort();
}
