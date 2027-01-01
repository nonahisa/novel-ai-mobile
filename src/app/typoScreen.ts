import { countChars, decideFeatureAI, paidUsageNotice } from "../shared";
import { readAiChoices } from "../platform/aiAssignment";
import { loadUsableAis, localMachinesOf } from "../platform/usableAi";
import type { DeviceSettings } from "../platform/deviceSettings";
import type { FileStore } from "../platform/fileStore";
import type { SecretVault } from "../platform/secretVault";
import type { ModelCall, TypoCheckInput } from "../platform/typoCheck";
import { chooseAiForRun } from "./aiChoose";
import { backgroundWork, whileWorking, type BackgroundWork } from "../platform/backgroundWork";
import { Capacitor } from "@capacitor/core";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { confirmPaidUsage } from "./paidConfirm";
import { noteFailure } from "../platform/failureLog";
import { checkAiFeature, CHECK_LABELS, episodeName, loadCheckWork, planCheck, type CheckKind, type CheckPlan, type CheckWork, type LoadedInput, type PickRow } from "./checkRunner";

export { contradictionNotes, episodeName, foreshadowNotes, resolutionProblem, typoResultText, type PickRow } from "./checkRunner";

/**
 * **誤字脱字を走らせる画面**（段2。走らせる前の見積もり＝画面 F。設計書 7章）。
 * 1枚に「何話・約何字・どの AI・費用の目安」の4行。［走らせる］で有料の AI の確認の窓（本体の文言）→ 走らせる →
 * 指摘は［提案］へ。**競合が残っている話には AI を当てない**（設計書 6章）。作品の設定が壊れていれば止める（既定へ戻さない）
 */

export interface TypoRunDeps {
  /** 誤字脱字か推敲か異字同訓かプロット逸脱か矛盾検知か伏線検知か伏線回収確認か（見積もり・確認・走らせ方は同じ。頼む文と指摘の種類が違う） */
  check: CheckKind;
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
    ["AI", view.ai ?? "未選択"],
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
    : `<div class="draft-actions"><button class="primary" id="typoRun">実行</button></div>`;
  return `<dl class="estimate">${rows}</dl>${action}<p class="sync-result" id="typoProgress" role="status"></p><div id="typoAfter"></div>`;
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
  const label = CHECK_LABELS[deps.check];
  screen.innerHTML = `${renderAppBar(label, { back: true })}<div id="typoSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#typoSlot")!;
  const abort = new AbortController();
  const fail = (error: unknown) => {
    noteFailure(`${label}（読み込み）`, error);
    if (deps.stillHere()) slot.innerHTML = `<p class="flag shu long">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>`;
  };
  void (async () => {
    // 作品で1度だけ読むもの（作品の作法・用語・直さない語・話の一覧）と、この校正の材料（`checkRunner.ts`）
    let work: CheckWork;
    let plan: CheckPlan;
    try {
      work = await loadCheckWork(deps);
      plan = await planCheck(work, deps.check);
    } catch (error) {
      return fail(error);
    }
    const rows = work.rows;
    /** 裏に回って止めた続きで、止める前の話に回収の候補が出た伏線（1つの伏線に回収は1つ） */
    let resolvedBefore: string[] = [];
    const settings = await deps.settings;
    // 使える AI（引継ぎ書 219章。`platform/usableAi.ts`）
    const usable = await loadUsableAis({ vault: deps.vault, machines: localMachinesOf(settings) });
    const { assignments, defaultChoice } = readAiChoices(settings);
    // その回だけ替えられる（見積もりの AI の行を押す。設定は変えない）
    let choice = decideFeatureAI(checkAiFeature(deps.check), assignments, defaultChoice, (id) => usable.has(id)).choice;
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
        notice: { sends: plan.sends(list, chars), calls },
      });
      if (!ok || !deps.stillHere()) return;
      const caller = await usable.caller(chosenProvider.id, chosen.model);
      if (!caller) return deps.toast("APIキーが見つかりません");
      run.disabled = true;
      slot.querySelector<HTMLButtonElement>("#typoPick")?.setAttribute("disabled", "");
      const progress = slot.querySelector<HTMLElement>("#typoProgress")!;
      let done = 0;
      /** 進みの分母。矛盾検知は、指摘の数だけ確かめの回が増える */
      let planned = calls;
      progress.textContent = `AI が処理しています（0/${calls}）`;
      // 止める印：画面を離れた（abort）か、iOS で裏に回った（paused）
      const stopRun = new AbortController();
      const stopWithScreen = () => stopRun.abort();
      abort.signal.addEventListener("abort", stopWithScreen);
      let paused = false;
      const onHidden = () => {
        if (document.visibilityState !== "hidden" || !(deps.pauseWhenHidden ?? Capacitor.getPlatform() === "ios")) return;
        paused = true;
        stopRun.abort();
      };
      document.addEventListener("visibilitychange", onHidden);
      let outcome: Awaited<ReturnType<CheckPlan["run"]>> | undefined;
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
              if (deps.stillHere()) progress.textContent = `AI が処理しています（${done}/${Math.max(planned, done)}）`;
            }
          };
          outcome = await plan.run({
            list,
            call: counted,
            providerId: chosenProvider.id,
            model: chosen.model,
            contextWindow: () => usable.contextWindow(chosenProvider.id, chosen.model),
            signal: stopRun.signal,
            onMoreCalls: (more) => {
              planned += more;
            },
            resolvedBefore,
          });
        });
      } finally {
        document.removeEventListener("visibilitychange", onHidden);
        abort.signal.removeEventListener("abort", stopWithScreen);
      }
      if (abort.signal.aborted || !deps.stillHere() || !outcome) return;
      if (paused && outcome.interrupted < list.length) {
        // 残りの話だけを選び直して、見積もりから（払う前にもう一度確かめる）
        selected = list.slice(outcome.interrupted).map((input) => input.path);
        resolvedBefore = outcome.resolved;
        return showEstimate(`アプリがバックグラウンドに移ったため、「${episodeName(list[outcome.interrupted]!.path)}」の途中で停止しました。続きを実行しますか`);
      }
      for (const failure of outcome.total.failures) {
        noteFailure(label, failure.reason, {
          種別: "AI に見てもらえなかった",
          チャンク: String(failure.chunk),
          使用中のAI: `${chosenProvider.displayName} / ${chosen.model}`,
        });
      }
      progress.textContent = plan.resultLine(outcome);
      slot.querySelector<HTMLElement>("#typoAfter")!.innerHTML = `<div class="menu-items"><button class="menu-item built" data-tab="proposals">提案の一覧</button></div>`;
    };

    const showEstimate = async (notice?: string): Promise<void> => {
      let loaded: LoadedInput[];
      try {
        loaded = await Promise.all(selected.map(work.inputOf));
      } catch (error) {
        return fail(error);
      }
      if (!deps.stillHere()) return;
      const conflicted = loaded.some((item) => item.conflicted);
      const calls = loaded.reduce((sum, item) => sum + plan.callsFor(item.input), 0);
      const chars = loaded.reduce((sum, item) => sum + countChars(item.input.text, true, item.input.memoMarkers).net, 0);
      const problem = conflicted ? "競合が残っている話は、AI の処理の対象外です" : plan.problem(loaded, calls) ?? (!choice || !provider ? `${label}に使う AI が登録されていません` : undefined);
      const priceLine = choice && provider ? paidUsageNotice(provider.displayName, choice.model, { sends: "", calls }).lines[2]?.replace(/^料金[:：]\s*/, "").concat(plan.priceNote(calls)) : undefined;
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
