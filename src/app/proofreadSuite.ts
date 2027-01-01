import { countChars, decideFeatureAI, paidUsageNotice } from "../shared";
import { readAiChoices } from "../platform/aiAssignment";
import { loadUsableAis, localMachinesOf, type AiProviderId } from "../platform/usableAi";
import type { DeviceSettings } from "../platform/deviceSettings";
import type { FileStore } from "../platform/fileStore";
import type { SecretVault } from "../platform/secretVault";
import type { ModelCall, TypoCheckInput } from "../platform/typoCheck";
import { backgroundWork, whileWorking, type BackgroundWork } from "../platform/backgroundWork";
import { Capacitor } from "@capacitor/core";
import { noteFailure } from "../platform/failureLog";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { confirmPaidUsageGroups, type PaidConfirmGroup } from "./paidConfirm";
import { checkAiFeature, CHECK_LABELS, episodeName, loadCheckWork, planCheck, type CheckKind, type CheckPlan, type CheckRunOutcome, type CheckWork } from "./checkRunner";

/**
 * **上のバーの［校正］：印を付けた校正をまとめて実行**（2026-12-14 作者の答え「案の2ですね」・念押し「校正で選んだ内容は覚えてください」。
 * 設計書 4.4「上のバーの［校正］」・引継ぎ書 332章）。
 *
 * - 窓：「この話／作品全体」の切り替えと、校正の印。並びと既定は統合の「校正一括実行」「この話を校正」（`core/proofreadingSuite.ts`）に
 *   合わせる：軽いものから重いものへ。表記ゆれは作品全体のときだけ（話1つに絞ると別物になる）。伏線検知・伏線回収確認は入れない
 *   （作者の指示 2026-11-08「伏線の検知は校正ではない」。［…］から1つずつ走らせる）
 * - 印と切り替えは端末に覚える。印は「この話」と「作品全体」で別に覚える（統合と同じ。同じ控えだと、この話で走らせるたびに
 *   作品全体の控えから表記ゆれが落ちる）。AI が使えずに灰色の校正も、印は消さない
 * - まとめ実行の画面：校正ごとに数え（`checkRunner.ts`）、走らせられない校正は訳を出して外し、**有料の確認の窓は1回だけ**出す
 *   （呼ぶ AI ごとに、回数と送る物を1枚に並べる）。順に走らせ、指摘は話ごとに［提案］へ。終わりに校正ごとの1行
 */

export type SuiteCheckId = "notation" | Exclude<CheckKind, "foreshadow" | "resolution">;
export type SuiteScope = "episode" | "work";

/** 並び（走らせる順）。`workOnly` は作品全体のときだけ並ぶ */
export const SUITE_CHECKS: readonly { id: SuiteCheckId; label: string; workOnly?: true }[] = [
  { id: "notation", label: "表記ゆれ", workOnly: true },
  { id: "typo", label: CHECK_LABELS.typo },
  { id: "proofread", label: CHECK_LABELS.proofread },
  { id: "ijidokun", label: CHECK_LABELS.ijidokun },
  { id: "deviation", label: CHECK_LABELS.deviation },
  { id: "contradiction", label: CHECK_LABELS.contradiction },
];

/** はじめの印（統合の既定。異字同訓は見逃しを測っていない・プロット逸脱は前提が要るので、はじめは付けない） */
const DEFAULT_WORK: readonly SuiteCheckId[] = ["notation", "typo", "proofread", "contradiction"];
const DEFAULT_EPISODE: readonly SuiteCheckId[] = ["typo", "proofread", "contradiction"];

export const SUITE_STORAGE_KEY = "novelai.proofreadSuite";

export interface SuiteChoice {
  scope: SuiteScope;
  episode: SuiteCheckId[];
  work: SuiteCheckId[];
}

const inScope = (scope: SuiteScope) => SUITE_CHECKS.filter((check) => scope === "work" || !check.workOnly);

/** 知らない名前は捨て、並びの順にそろえる。読めなければ既定 */
function parseIds(value: unknown, scope: SuiteScope, fallback: readonly SuiteCheckId[]): SuiteCheckId[] {
  if (!Array.isArray(value)) return [...fallback];
  const chosen = new Set(value.filter((id): id is string => typeof id === "string"));
  return inScope(scope)
    .filter((check) => chosen.has(check.id))
    .map((check) => check.id);
}

export function readSuiteChoice(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): SuiteChoice {
  let stored: { scope?: unknown; episode?: unknown; work?: unknown } = {};
  try {
    const raw = storage?.getItem(SUITE_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") stored = parsed as typeof stored;
  } catch {
    /* 読めない控えは既定へ */
  }
  return {
    scope: stored.scope === "work" ? "work" : "episode",
    episode: parseIds(stored.episode, "episode", DEFAULT_EPISODE),
    work: parseIds(stored.work, "work", DEFAULT_WORK),
  };
}

export function writeSuiteChoice(choice: SuiteChoice, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(SUITE_STORAGE_KEY, JSON.stringify(choice));
  } catch {
    /* 覚えられなくても走らせるのは止めない */
  }
}

/** いまの切り替えで走らせる校正（並びの順。灰色は入れない） */
export function suiteRunIds(choice: SuiteChoice, blocked: ReadonlySet<SuiteCheckId> = new Set()): SuiteCheckId[] {
  return choice[choice.scope].filter((id) => !blocked.has(id));
}

/** 窓の中身（DOM の無い試験で中身を確かめる） */
export function renderSuiteSheet(choice: SuiteChoice, blocked: ReadonlySet<SuiteCheckId>): string {
  const marked = new Set(choice[choice.scope]);
  const count = suiteRunIds(choice, blocked).length;
  const rows = SUITE_CHECKS.map((check) => {
    const hidden = check.workOnly && choice.scope !== "work";
    const off = blocked.has(check.id);
    return (
      `<label class="pick-row${off ? " disabled" : ""}"${hidden ? " hidden" : ""}${off ? ` data-suite-off="${check.id}"` : ""}>` +
      `<input type="checkbox" data-suite-check="${check.id}"${marked.has(check.id) ? " checked" : ""}${off ? ' aria-disabled="true"' : ""} />` +
      `<span class="pick-name">${escapeHtml(check.label)}</span></label>`
    );
  }).join("");
  return (
    `<p class="dialog-title" id="suiteTitle">校正</p>` +
    `<div class="seg suite-scope" role="group" aria-label="校正する範囲">` +
    `<button type="button" data-suite-scope="episode" aria-pressed="${choice.scope === "episode"}">この話</button>` +
    `<button type="button" data-suite-scope="work" aria-pressed="${choice.scope === "work"}">作品全体</button></div>` +
    `<div class="suite-checks">${rows}</div>` +
    `<div class="dialog-actions"><button type="button" data-answer="no">やめる</button>` +
    `<button type="button" class="primary" data-answer="yes" id="suiteRun"${count === 0 ? " disabled" : ""}>まとめて実行（${count}）</button></div>`
  );
}

/** 窓の答え：まとめて実行（選び）・灰色の校正を押した（窓を閉じて、訳と［AIの設定］を出す。`aiReach.ts` の `pressAiOff`）・やめた */
export type SuiteSheetAnswer = { kind: "run"; choice: SuiteChoice } | { kind: "blocked"; check: Exclude<SuiteCheckId, "notation"> } | undefined;

/**
 * ［校正］の窓。印と切り替えは、変えるたびに覚える（［やめる］でも残す）。［まとめて実行］なら、いまの選びを返す。
 * `blocked`：AI が使えない校正（灰色。印は残すが数えない。押すと窓を閉じて訳を出す。行き止まりにしない）
 */
export function openSuiteSheet(blocked: ReadonlySet<SuiteCheckId>, storage: Storage | undefined = globalThis.localStorage): Promise<SuiteSheetAnswer> {
  return new Promise((resolve) => {
    let choice = readSuiteChoice(storage);
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    const sheet = document.createElement("div");
    sheet.className = "dialog suite-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "suiteTitle");
    backdrop.appendChild(sheet);
    const paint = () => {
      sheet.innerHTML = renderSuiteSheet(choice, blocked);
    };
    const close = (value: SuiteSheetAnswer) => {
      backdrop.remove();
      resolve(value);
    };
    paint();
    sheet.addEventListener("change", (event) => {
      const box = event.target as HTMLInputElement;
      const id = box.dataset.suiteCheck as SuiteCheckId | undefined;
      if (!id) return;
      const marked = new Set(choice[choice.scope]);
      if (box.checked) marked.add(id);
      else marked.delete(id);
      choice = { ...choice, [choice.scope]: inScope(choice.scope).filter((check) => marked.has(check.id)).map((check) => check.id) };
      writeSuiteChoice(choice, storage);
      paint();
    });
    sheet.addEventListener("click", (event) => {
      const off = (event.target as HTMLElement).closest<HTMLElement>("[data-suite-off]");
      if (off) {
        // 灰色の印は変えない（押しても付け外ししない）。窓を閉じて、訳と［AIの設定］へ
        event.preventDefault();
        return close({ kind: "blocked", check: off.dataset.suiteOff as Exclude<SuiteCheckId, "notation"> });
      }
      const target = (event.target as HTMLElement).closest<HTMLElement>("[data-suite-scope], [data-answer]");
      if (!target) return;
      const scope = target.dataset.suiteScope as SuiteScope | undefined;
      if (scope) {
        choice = { ...choice, scope };
        writeSuiteChoice(choice, storage);
        paint();
        return;
      }
      if (target.dataset.answer === "no") return close(undefined);
      if (target.dataset.answer === "yes" && suiteRunIds(choice, blocked).length > 0) close({ kind: "run", choice });
    });
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close(undefined);
    });
    document.body.appendChild(backdrop);
    sheet.querySelector<HTMLButtonElement>('[data-answer="no"]')?.focus({ preventScroll: true });
  });
}

export interface SuiteRunDeps {
  store: FileStore;
  root: string;
  /** 開いていた話（この話のときに走らせる話） */
  path: string;
  choice: SuiteChoice;
  undecidedConflicts?: () => Promise<readonly string[]>;
  settings: Promise<DeviceSettings>;
  vault: SecretVault;
  toast: (text: string) => void;
  stillHere: () => boolean;
  /** 表記ゆれの画面へ（作品全体のとき。AI を使わないので、まとめ実行の終わりに開く口を出す） */
  openNotation: () => void;
  background?: BackgroundWork;
  /** 裏に回ったら、いまの1区切りで止めるか（既定は iOS だけ。`mountTypoRun` と同じ） */
  pauseWhenHidden?: boolean;
}

/** 校正1つぶんの見積もり */
interface SuiteRow {
  check: Exclude<SuiteCheckId, "notation">;
  plan: CheckPlan;
  list: TypoCheckInput[];
  calls: number;
  chars: number;
  /** 走らせない訳（材料が無い・AI が無い・競合） */
  problem?: string;
  provider?: { id: AiProviderId; displayName: string };
  model?: string;
  aiName?: string;
}

/** 確認の窓の組（呼ぶ AI ごとに、回数と送る物をまとめる） */
export function suiteConfirmGroups(rows: readonly { label: string; providerId: string; providerName: string; model: string; calls: number; sends: string }[]): PaidConfirmGroup[] {
  const groups = new Map<string, PaidConfirmGroup>();
  for (const row of rows) {
    const key = `${row.providerId}\u0000${row.model}`;
    const known = groups.get(key);
    if (known) {
      known.labels.push(row.label);
      known.notice = { sends: `${known.notice.sends}／${row.label}：${row.sends}`, calls: (known.notice.calls ?? 0) + row.calls };
    } else {
      groups.set(key, { labels: [row.label], providerId: row.providerId, providerName: row.providerName, model: row.model, notice: { sends: `${row.label}：${row.sends}`, calls: row.calls } });
    }
  }
  return [...groups.values()];
}

export function mountProofreadSuite(screen: HTMLElement, deps: SuiteRunDeps): () => void {
  const scope = deps.choice.scope;
  const ids = deps.choice[scope];
  const title = scope === "work" ? "作品全体を校正" : "この話を校正";
  // 見積もりが出るまで、作品全体では数秒かかる（端末は話を1つずつ橋を通して読む）。そのあいだ空にしない（引継ぎ書 332章）
  screen.innerHTML = `${renderAppBar(title, { back: true })}<div id="suiteSlot" aria-busy="true"><p class="suite-busy" role="status">数えています…</p></div>`;
  const slot = screen.querySelector<HTMLElement>("#suiteSlot")!;
  const abort = new AbortController();
  const fail = (error: unknown) => {
    noteFailure(`${title}（読み込み）`, error);
    if (deps.stillHere()) slot.innerHTML = `<p class="flag shu long">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>`;
  };
  void (async () => {
    let work: CheckWork;
    try {
      work = await loadCheckWork(deps);
    } catch (error) {
      return fail(error);
    }
    const settings = await deps.settings;
    const usable = await loadUsableAis({ vault: deps.vault, machines: localMachinesOf(settings) });
    const { assignments, defaultChoice } = readAiChoices(settings);
    // この話：開いていた話だけ。作品全体：競合が残っている話は外す（選ぶまで AI を当てない。設計書 6章）
    const skippedConflicts = scope === "work" ? work.rows.filter((row) => row.conflicted).length : 0;
    const paths = scope === "work" ? work.rows.filter((row) => !row.conflicted).map((row) => row.path) : [deps.path];
    const notation = scope === "work" && ids.includes("notation");
    let rows: SuiteRow[] = [];
    try {
      const loaded = await Promise.all(paths.map(work.inputOf));
      for (const id of ids) {
        if (id === "notation") continue;
        const plan = await planCheck(work, id);
        const list = loaded.map((item) => item.input);
        const calls = list.reduce((sum, input) => sum + plan.callsFor(input), 0);
        const chars = list.reduce((sum, input) => sum + countChars(input.text, true, input.memoMarkers).net, 0);
        const ai = decideFeatureAI(checkAiFeature(id), assignments, defaultChoice, (provider) => usable.has(provider)).choice;
        const provider = ai ? usable.entry(ai.provider) : undefined;
        const problem = loaded.some((item) => item.conflicted)
          ? "競合が残っている話は、AI の処理の対象外です"
          : list.length === 0
            ? "実行する話がありません"
            : plan.problem(loaded, calls) ?? (!ai || !provider ? `${plan.label}に使う AI が登録されていません` : undefined);
        rows.push({
          check: id,
          plan,
          list,
          calls,
          chars,
          ...(problem ? { problem } : {}),
          ...(ai && provider ? { provider: { id: provider.id, displayName: provider.displayName }, model: ai.model, aiName: usable.describe(ai) } : {}),
        });
      }
    } catch (error) {
      return fail(error);
    }

    const results = new Map<string, string>();
    /** 校正ごとに足し合わせた結果（裏に回って止めた続きでも、終わりの1行は止める前の分も入れる） */
    const outcomes = new Map<string, CheckRunOutcome>();
    const merged = (check: string, next: CheckRunOutcome): CheckRunOutcome => {
      const before = outcomes.get(check);
      const sum: CheckRunOutcome = before
        ? {
            total: {
              findings: [...before.total.findings, ...next.total.findings],
              failures: [...before.total.failures, ...next.total.failures],
              calls: before.total.calls + next.total.calls,
              rejected: before.total.rejected + next.total.rejected,
            },
            notes: {
              withdrawn: before.notes.withdrawn + next.notes.withdrawn,
              unverified: before.notes.unverified + next.notes.unverified,
              unmatched: before.notes.unmatched + next.notes.unmatched,
              badSettings: next.notes.badSettings,
              skippedEpisodes: next.notes.skippedEpisodes,
              duplicates: before.notes.duplicates + next.notes.duplicates,
            },
            interrupted: next.interrupted,
            resolved: next.resolved,
          }
        : next;
      outcomes.set(check, sum);
      return sum;
    };
    const showResults = () => {
      const lines = [
        ...(notation ? [`<li><span class="suite-name">表記ゆれ</span><button type="button" class="menu-item built" id="suiteNotation">表記ゆれ</button></li>`] : []),
        ...rows.map((row) => `<li data-suite-result="${row.check}"><span class="suite-name">${escapeHtml(row.plan.label)}</span><span>${escapeHtml(results.get(row.check) ?? row.problem ?? "")}</span></li>`),
      ];
      slot.querySelector<HTMLElement>("#suiteAfter")!.innerHTML =
        `<ul class="suite-results">${lines.join("")}</ul>` + `<div class="menu-items"><button class="menu-item built" data-tab="proposals">提案の一覧</button></div>`;
      slot.querySelector<HTMLButtonElement>("#suiteNotation")?.addEventListener("click", deps.openNotation);
    };

    const runAll = async (button: HTMLButtonElement, runnable: SuiteRow[]) => {
      const ok = await confirmPaidUsageGroups(
        "校正",
        suiteConfirmGroups(
          runnable.map((row) => ({ label: row.plan.label, providerId: row.provider!.id, providerName: row.provider!.displayName, model: row.model!, calls: row.calls, sends: row.plan.sends(row.list, row.chars) }))
        )
      );
      if (!ok || !deps.stillHere()) return;
      button.disabled = true;
      const progress = slot.querySelector<HTMLElement>("#suiteProgress")!;
      const total = runnable.reduce((sum, row) => sum + row.calls, 0);
      let done = 0;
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
      /** 裏に回って止めたときの残り（止めた校正の残りの話と、そのあとの校正） */
      let rest: SuiteRow[] = [];
      try {
        await whileWorking(deps.background ?? backgroundWork(), `${title}（${runnable.map((row) => row.plan.label).join("・")}）`, total, async (step) => {
          for (const [index, row] of runnable.entries()) {
            if (stopRun.signal.aborted) {
              rest = runnable.slice(index);
              break;
            }
            const caller = await usable.caller(row.provider!.id, row.model!);
            if (!caller) {
              results.set(row.check, "APIキーが見つかりません");
              continue;
            }
            let planned = row.calls;
            let mine = 0;
            const counted: ModelCall = async (request) => {
              try {
                // 頼んでいる1回は、裏に回っても止めない。止めるのは画面を離れたときだけ（1つずつの校正と同じ）
                return await caller({ ...request, signal: abort.signal });
              } finally {
                done++;
                mine++;
                step(Math.min(done, total));
                if (deps.stillHere()) progress.textContent = `${row.plan.label}：AI が処理しています（${mine}/${Math.max(planned, mine)}）`;
              }
            };
            if (deps.stillHere()) progress.textContent = `${row.plan.label}：AI が処理しています（0/${row.calls}）`;
            const outcome: CheckRunOutcome = await row.plan.run({
              list: row.list,
              call: counted,
              providerId: row.provider!.id,
              model: row.model!,
              contextWindow: () => usable.contextWindow(row.provider!.id, row.model!),
              signal: stopRun.signal,
              onMoreCalls: (more) => {
                planned += more;
              },
            });
            for (const failure of outcome.total.failures) {
              noteFailure(row.plan.label, failure.reason, { 種別: "AI に見てもらえなかった", チャンク: String(failure.chunk), 使用中のAI: `${row.provider!.displayName} / ${row.model}` });
            }
            const sum = merged(row.check, outcome);
            if (outcome.interrupted < row.list.length) {
              results.set(row.check, `${row.plan.resultLine(sum)}。「${episodeName(row.list[outcome.interrupted]!.path)}」の途中で停止しました`);
              rest = [{ ...row, list: row.list.slice(outcome.interrupted) }, ...runnable.slice(index + 1)];
              break;
            }
            results.set(row.check, row.plan.resultLine(sum));
          }
        });
      } finally {
        document.removeEventListener("visibilitychange", onHidden);
        abort.signal.removeEventListener("abort", stopWithScreen);
      }
      if (abort.signal.aborted || !deps.stillHere()) return;
      if (paused && rest.length > 0) {
        // 残りだけを数え直して、見積もりから（払う前にもう一度確かめる）
        rows = rows.map((row) => rest.find((left) => left.check === row.check) ?? { ...row, problem: results.get(row.check) ?? row.problem ?? "" });
        for (const left of rest) {
          left.calls = left.list.reduce((sum, input) => sum + left.plan.callsFor(input), 0);
          left.chars = left.list.reduce((sum, input) => sum + countChars(input.text, true, input.memoMarkers).net, 0);
        }
        return showEstimate(`アプリがバックグラウンドに移ったため、「${rest[0]!.plan.label}」の途中で停止しました。続きを実行しますか`);
      }
      progress.textContent = "済みました";
      showResults();
    };

    const showEstimate = (notice?: string) => {
      if (!deps.stillHere()) return;
      const runnable = rows.filter((row) => !row.problem);
      const estimate = rows
        .map((row) => {
          const value = row.problem ?? `${row.calls.toLocaleString("ja-JP")}回・${row.aiName ?? ""}`;
          return `<div class="estimate-row" data-suite-row="${row.check}"><dt>${escapeHtml(row.plan.label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
        })
        .join("");
      const head = [
        `<div class="estimate-row"><dt>話</dt><dd>${escapeHtml(scope === "work" ? `${paths.length}話${skippedConflicts > 0 ? `（競合が残っている ${skippedConflicts}話は除外）` : ""}` : episodeName(deps.path))}</dd></div>`,
        notation ? `<div class="estimate-row" data-suite-row="notation"><dt>表記ゆれ</dt><dd>AI は使いません</dd></div>` : "",
      ].join("");
      // 料金は呼ぶ AI ごとに回数を足して出す（同じ AI の校正を1行ずつ出すと、合わせた回数が見えない）
      const priceRows = suiteConfirmGroups(
        runnable.filter((row) => row.provider && row.model).map((row) => ({ label: row.plan.label, providerId: row.provider!.id, providerName: row.provider!.displayName, model: row.model!, calls: row.calls, sends: "" }))
      )
        .map((group) => {
          const line = paidUsageNotice(group.providerName, group.model, { sends: "", calls: group.notice.calls }).lines[2]?.replace(/^料金[:：]\s*/, "");
          const notes = runnable.filter((row) => group.labels.includes(row.plan.label)).map((row) => row.plan.priceNote(row.calls)).join("");
          return line ? `${line}${notes}` : undefined;
        })
        .filter((line): line is string => !!line);
      const price = priceRows.length > 0 ? `<div class="estimate-row"><dt>料金</dt><dd>${escapeHtml(priceRows.join("／"))}</dd></div>` : "";
      slot.removeAttribute("aria-busy");
      slot.innerHTML =
        (notice ? `<p class="flag warn long" id="suitePaused">${escapeHtml(notice)}</p>` : "") +
        `<dl class="estimate">${head}${estimate}${price}</dl>` +
        (runnable.length > 0 ? `<div class="draft-actions"><button class="primary" id="suiteGo">実行</button></div>` : "") +
        `<p class="sync-result" id="suiteProgress" role="status"></p><div id="suiteAfter"></div>`;
      const go = slot.querySelector<HTMLButtonElement>("#suiteGo");
      go?.addEventListener("click", () => void runAll(go, runnable));
      // 走らせられる校正が無ければ、訳の並び（と表記ゆれの口）だけを出す
      if (runnable.length === 0) showResults();
    };
    showEstimate();
  })();
  return () => abort.abort();
}
