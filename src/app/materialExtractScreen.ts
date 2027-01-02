import { Capacitor } from "@capacitor/core";
import { decideFeatureAI, paidUsageNotice } from "../shared";
import { readAiChoices } from "../platform/aiAssignment";
import { backgroundWork, whileWorking, type BackgroundWork } from "../platform/backgroundWork";
import type { DeviceSettings } from "../platform/deviceSettings";
import { createExtractAnswerStore } from "../platform/extractAnswers";
import { noteFailure } from "../platform/failureLog";
import type { FileStore } from "../platform/fileStore";
import type { EnrichKind } from "../platform/materialEnrich";
import { UNREADABLE_ANSWER, estimateExtract, prepareExtract, runExtract, type ExtractMaterial, type ExtractOutcome } from "../platform/materialExtract";
import { newRecordId, writeExtraction, type ExtractProposal } from "../platform/materialMerge";
import { findSamePeople } from "../platform/samePeople";
import { toStorePath } from "../platform/paths";
import type { SecretVault } from "../platform/secretVault";
import type { ModelCall } from "../platform/typoCheck";
import { loadUsableAis, localMachinesOf } from "../platform/usableAi";
import { readWorkLayout, scanWorkFolder } from "../platform/workScan";
import { chooseAiForRun } from "./aiChoose";
import { episodeName, type PickRow } from "./checkRunner";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { confirmPaidUsage } from "./paidConfirm";
import { mountEpisodePicker, pickedEpisodesText } from "./typoScreen";
import { undecidedSet } from "./undecidedSet";

/**
 * **資料の抽出の画面**（`#/materials/<作品>/extract`。D0380・D0384「この絵で作る」。絵は `docs/試作/資料の抽出の案/見本.png`）。
 *
 * 話を選ぶか全話 → 見積もりの5行 → 有料の確認 → AI に頼む → 結果から選ぶ → ［○件を資料に追加］。
 * - **押すまで資料は書かない。** 押したら、その場で資料に入れる（D0385）。今ある資料は、書く前の中身を退避に残す（`saveRecord`）
 * - 初めから印を付けるのは、追加だけの物（D0386）。今の字が替わる物・書けない物には付けない
 * - 1話か何話かの結果はそのまま並べ、全話の結果は種類ごとの数から中へ入る
 * - 読めた答えは端末に控える（`extractAnswers.ts`）。離れて戻っても、同じ AI なら頼み直さない
 * 仕組みは `platform/materialExtract.ts`（頼む・確かめる）と `platform/materialMerge.ts`（合わせる・書く）
 */

export interface MaterialExtractDeps {
  store: FileStore;
  root: string;
  /** 初めに選んでおく話（最後に開いた話。無い・この作品の話でないなら、いちばん新しい話） */
  episode?: string;
  settings: Promise<DeviceSettings>;
  vault: SecretVault;
  toast: (text: string) => void;
  stillHere: () => boolean;
  undecidedConflicts?: () => Promise<readonly string[]>;
  beforeWrite?: (path: string) => Promise<void>;
  /** 同期しているあいだは書かない（書いている物と、受け取る物が混ざらないように） */
  syncing?: () => boolean;
  /** 設定資料の一覧へ。`samePeople` なら、同じ人に見える組を確かめる画面へ（D0166「抽出の終わりに」） */
  /** 画面を閉じる。知らせは、移った先の画面で出す */
  done: (samePeople?: boolean, notice?: string) => void;
  background?: BackgroundWork;
  /** 裏に回ったら、いまの1か所で止めるか（既定は iOS だけ。`typoScreen.ts` と同じ） */
  pauseWhenHidden?: boolean;
  now?: () => string;
}

export const EXTRACT_LABEL = "資料の抽出";
const SENDS = "本文・指示文・今ある資料の名前";
/** 画面の種類の並びと、短い呼び名 */
const KINDS: readonly (readonly [EnrichKind, string])[] = [
  ["character", "人物"],
  ["location", "場所"],
  ["ability", "能力"],
  ["organization", "組織"],
  ["world", "世界観"],
];
const kindName = (kind: EnrichKind) => KINDS.find(([key]) => key === kind)![1];
const CHEVRON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>`;

/** 案の組（新しい資料・今ある資料への追加・今ある資料の書き換え） */
type Group = "new" | "add" | "swap";
export const groupOf = (proposal: ExtractProposal): Group => (proposal.status === "new" ? "new" : proposal.replaces.length > 0 ? "swap" : "add");
const GROUP_TITLES: Readonly<Record<Group, string>> = { new: "新しい資料", add: "今ある資料への追加", swap: "今ある資料の書き換え" };

const chaptersText = (value: string) =>
  value
    .split("、")
    .filter(Boolean)
    .map((chapter) => `第${chapter}話`)
    .join("・");

/** 1つの欄の変わり方（前は消し線、足す字は色） */
function fieldHtml(change: ExtractProposal["changes"][number], proposal: ExtractProposal): string {
  const row = (html: string) => `<p class="extract-field"><b>${escapeHtml(change.label)}</b>${html}</p>`;
  const added = (text: string) => `<ins>＋ ${escapeHtml(text)}</ins>`;
  const isChapters = change.label === "登場話";
  if (proposal.status === "new") return row(escapeHtml(isChapters ? chaptersText(change.after) : change.after));
  if (proposal.replaces.includes(change)) return row(`<del>${escapeHtml(change.before)}</del> → <ins>${escapeHtml(change.after)}</ins>`);
  if (isChapters) {
    const before = new Set(change.before.split("、"));
    return row(added(chaptersText(change.after.split("、").filter((chapter) => !before.has(chapter)).join("、"))));
  }
  const entries = change.entries?.filter((entry) => entry.state === "added") ?? [];
  if (entries.length > 0) return row(added(entries.map((entry) => entry.text).join("・")));
  // 今の字を残して後ろに足す物は、足した分だけでなく全部を見せる（どこに足されるかが分かるように）
  return row(change.before ? `${escapeHtml(change.before)} → <ins>${escapeHtml(change.after)}</ins>` : added(change.after));
}

function cardHtml(proposal: ExtractProposal, chosen: ReadonlySet<string>): string {
  const waiting = proposal.blocked?.startsWith("パソコンで承認待ち") === true;
  const tags =
    `<span class="extract-tag">${kindName(proposal.kind)}</span>` +
    (proposal.isMob ? `<span class="extract-tag">モブ</span>` : "") +
    (proposal.byAuthor ? `<span class="extract-tag author">作者</span>` : "") +
    (waiting ? `<span class="extract-tag">パソコンで承認待ち</span>` : "");
  const fields = proposal.blocked ? (waiting ? "" : `<p class="extract-field">${escapeHtml(proposal.blocked)}</p>`) : proposal.changes
        // 新しい資料の名前は、見出しに出ている
        .filter((change) => !(proposal.status === "new" && change.label === "名前"))
        .map((change) => fieldHtml(change, proposal))
        .join("");
  return (
    `<li><label class="extract-card${proposal.blocked ? " blocked" : ""}"><input type="checkbox" data-pick="${escapeHtml(proposal.key)}"${chosen.has(proposal.key) ? " checked" : ""}${proposal.blocked ? " disabled" : ""} />` +
    `<div><p class="extract-name">${escapeHtml(proposal.name)}${tags}</p>${fields}</div></label></li>`
  );
}

/** 結果の中の見る所。`all`＝全部、種類＝その種類の追加分、`swap`＝書き換え、`excluded`＝除外した物 */
export type ExtractView = "summary" | "all" | "swap" | "excluded" | EnrichKind;

/** ［全話］の結果から種類に入ったときは、書き換えを別の行に分けてあるので混ぜない */
function proposalsIn(proposals: readonly ExtractProposal[], view: ExtractView, apart: boolean): ExtractProposal[] {
  if (view === "all") return [...proposals];
  if (view === "swap") return proposals.filter((proposal) => groupOf(proposal) === "swap");
  return proposals.filter((proposal) => proposal.kind === view && !(apart && groupOf(proposal) === "swap"));
}

function cardsHtml(proposals: readonly ExtractProposal[], chosen: ReadonlySet<string>): string {
  return (["new", "add", "swap"] as const)
    .map((group) => {
      const rows = proposals.filter((proposal) => groupOf(proposal) === group);
      return rows.length === 0 ? "" : `<h2 class="extract-group">${GROUP_TITLES[group]}</h2><ul class="extract-cards">${rows.map((proposal) => cardHtml(proposal, chosen)).join("")}</ul>`;
    })
    .join("");
}

/** 読めなかった話・頼まずに終わった話の知らせと、その分だけの再実行 */
function missedHtml(outcome: ExtractOutcome): string {
  const reasons = new Map<string, string[]>();
  for (const { label, reason } of outcome.failures) reasons.set(reason, [...(reasons.get(reason) ?? []), label]);
  const lines = [...reasons].map(([reason, labels]) => {
    const text = reason.replace(/。$/, "");
    return `${labels.join("・")}は、${text === UNREADABLE_ANSWER ? text : `読み取れませんでした（${text}）`}。`;
  });
  if (outcome.unsent.length > 0) lines.push(`${outcome.unsent.length > 3 ? `${outcome.unsent[0]}〜${outcome.unsent[outcome.unsent.length - 1]}` : outcome.unsent.join("・")}は、まだ実行していません。`);
  if (lines.length === 0) return "";
  const labels = [...outcome.failures.map((failure) => failure.label), ...outcome.unsent];
  const again = labels.length === 1 ? `${labels[0]}を再実行` : `残りの${labels.length}か所を再実行`;
  return `<div class="extract-missed" role="alert">${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}<div><button type="button" id="extractAgain">${escapeHtml(again)}</button></div></div>`;
}

/** 案にできなかった人物・取り違えのおそれ（在るときだけ） */
function noticesHtml(outcome: ExtractOutcome): string {
  const lines = [
    ...outcome.notices,
    ...outcome.unplacedNarrators.map((narrator) => `「${narrator.firstPerson}」で語る人物を、${narrator.candidates.map((name) => `「${name}」`).join("")}のどれか決められなかったため、追加していません。`),
    ...(outcome.skippedPeople.length > 0 ? [`${outcome.skippedPeople.map((name) => `「${name}」`).join("")}は、別人と登録した名前が付いていたため、追加していません。`] : []),
  ];
  return lines.map((line) => `<p class="extract-notice">${escapeHtml(line)}</p>`).join("");
}

/** 結果の画面の中身（DOM の無い試験で中身を確かめる）。`whole` は全話の結果（種類ごとの数から入る） */
export function renderExtractResult(outcome: ExtractOutcome, chosen: ReadonlySet<string>, view: ExtractView, whole: boolean): string {
  const { proposals, excluded } = outcome;
  const empty = proposals.length === 0 && outcome.read > 0 ? `<p class="extract-empty">新しい資料も、追加できる項目もありませんでした</p>` : "";
  let body: string;
  if (view === "excluded") {
    body = `<ul class="extract-excluded">${excluded.map((row) => `<li><span>${escapeHtml(row.name)}</span><small>${escapeHtml(row.reason)}</small></li>`).join("")}</ul>`;
  } else if (view === "summary") {
    const kindRow = (key: string, label: string, rows: readonly ExtractProposal[], count: string) => {
      const open = rows.filter((proposal) => !proposal.blocked);
      const on = open.filter((proposal) => chosen.has(proposal.key)).length;
      return (
        `<li><input type="checkbox" data-kind="${key}" aria-label="${label}"${on > 0 && on === open.length ? " checked" : ""}${on > 0 && on < open.length ? " data-some" : ""}${open.length === 0 ? " disabled" : ""} />` +
        `<button type="button" data-view="${key}"><span>${label}</span><small>${count}</small>${CHEVRON}</button></li>`
      );
    };
    const kinds = KINDS.flatMap(([kind, label]) => {
      const rows = proposalsIn(proposals, kind, true);
      if (rows.length === 0) return [];
      const fresh = rows.filter((proposal) => proposal.status === "new").length;
      return [kindRow(kind, label, rows, [fresh > 0 ? `新規 ${fresh}` : "", rows.length > fresh ? `追加 ${rows.length - fresh}` : ""].filter(Boolean).join("・"))];
    });
    const swaps = proposalsIn(proposals, "swap", true);
    body =
      (kinds.length > 0 ? `<ul class="extract-kinds">${kinds.join("")}</ul>` : "") +
      (swaps.length > 0 ? `<ul class="extract-kinds">${kindRow("swap", "書き換え", swaps, String(swaps.length))}</ul>` : "");
  } else {
    const chips = whole
      ? ""
      : `<div class="extract-chips" role="group" aria-label="種類">${([["all", "すべて"], ...KINDS] as [ExtractView, string][])
          .map(([key, label]) => [key, label, proposalsIn(proposals, key, false).length] as const)
          .filter(([, , count]) => count > 0)
          .map(([key, label, count]) => `<button type="button" data-view="${key}" aria-pressed="${view === key}">${label} ${count}</button>`)
          .join("")}</div>`;
    body = (proposals.length > 0 ? chips : "") + cardsHtml(proposalsIn(proposals, view, whole), chosen);
  }
  const top = view === "summary" || view === "all";
  const excludedRow = excluded.length > 0 && top ? `<ul class="extract-kinds"><li><span></span><button type="button" data-view="excluded"><span>本文と合わず除外</span><small>${excluded.length}</small>${CHEVRON}</button></li></ul>` : "";
  const foot =
    proposals.length > 0 && view !== "excluded"
      ? `<div class="extract-foot"><button type="button" class="primary" id="extractApply"${chosen.size === 0 ? " disabled" : ""}>${chosen.size}件を資料に追加</button></div>`
      : "";
  return `${top ? missedHtml(outcome) + noticesHtml(outcome) : ""}${empty}${body}${excludedRow}${foot}`;
}

export function mountMaterialExtract(screen: HTMLElement, deps: MaterialExtractDeps): () => void {
  screen.innerHTML = `${renderAppBar(EXTRACT_LABEL, { back: true })}<div class="extract" id="extractSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#extractSlot")!;
  const abort = new AbortController();
  const now = deps.now ?? (() => new Date().toISOString());
  /** ［←］で、画面の中の1つ前へ（無ければ一覧へ） */
  let goBack: (() => void) | undefined;
  screen.querySelector(".appbar-back")?.addEventListener("click", (event) => {
    if (!goBack) return;
    event.stopPropagation();
    goBack();
  });
  const setTitle = (text: string) => {
    const title = screen.querySelector<HTMLElement>(".appbar-title");
    if (title) title.textContent = text;
  };
  const show = (html: string) => {
    slot.removeAttribute("aria-busy");
    slot.onclick = null;
    slot.onchange = null;
    slot.innerHTML = html;
    window.scrollTo(0, 0);
  };
  const fail = (error: unknown) => {
    noteFailure(`${EXTRACT_LABEL}（読み込み）`, error);
    if (deps.stillHere()) show(`<p class="flag shu long" id="extractProblem">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>`);
  };

  void (async () => {
    const settings = await deps.settings;
    const usable = await loadUsableAis({ vault: deps.vault, machines: localMachinesOf(settings) });
    const { assignments, defaultChoice } = readAiChoices(settings);
    let choice = decideFeatureAI("extract", assignments, defaultChoice, (id) => usable.has(id)).choice;
    let provider = choice ? usable.entry(choice.provider) : undefined;
    const answers = createExtractAnswerStore(deps.store, deps.root);
    const undecided = await undecidedSet(deps.undecidedConflicts);
    const [layout, work] = await Promise.all([readWorkLayout(deps.store, deps.root), scanWorkFolder(deps.store, deps.root)]);
    const rows: PickRow[] = work.episodes.flatMap((episode) => {
      const path = toStorePath(episode.filePath);
      return path ? [{ path, name: episodeName(path), conflicted: episode.hasConflictMarkers === true || undecided.has(path) }] : [];
    });
    const open = rows.filter((row) => !row.conflicted);
    if (open.length === 0) throw new Error(rows.length === 0 ? "抽出できる本文がありません" : "競合が残っている話は、AI の処理の対象外です");
    let whole = false;
    let picked = [(open.find((row) => row.path === deps.episode) ?? open[open.length - 1]!).path];
    const modelKey = () => `${choice!.provider}/${choice!.model}`;
    /** 材料をそろえる。いまの資料と本文を読み直すので、始める前と、資料に入れる前の両方で使う */
    const prepare = (): Promise<ExtractMaterial> =>
      prepareExtract({
        store: deps.store,
        work,
        settingsDir: layout.settings,
        memoMarkers: layout.memoMarkers,
        ...(whole ? {} : { episodes: new Set(picked) }),
        undecidedConflicts: undecided,
      });

    const showPicker = () => {
      setTitle("話の選択");
      goBack = () => void showStart();
      show("");
      mountEpisodePicker(slot, rows, picked, (next) => {
        picked = next;
        void showStart();
      });
    };

    const showStart = async (notice?: string): Promise<void> => {
      setTitle(EXTRACT_LABEL);
      goBack = undefined;
      let material: ExtractMaterial | undefined;
      let problem: string | undefined;
      let known = new Map<string, never>() as Awaited<ReturnType<typeof answers.load>>;
      try {
        material = await prepare();
        if (choice) known = await answers.load(modelKey());
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      }
      if (!deps.stillHere()) return;
      if (!choice || !provider) problem ??= `${EXTRACT_LABEL}に使う AI が登録されていません`;
      const calls = material ? estimateExtract(material, known).calls : 0;
      const chars = material ? material.chunks.reduce((sum, { chunk }) => sum + chunk.text.length, 0) : 0;
      const reused = material ? material.chunks.length - calls : 0;
      const price =
        material && choice && provider
          ? calls === 0
            ? "前回の結果を使うため、かかりません"
            : (paidUsageNotice(provider.displayName, choice.model, { sends: "", calls }).lines[2] ?? "").replace(/^料金[:：]\s*/, "") + (reused > 0 ? `（前回の結果がある${reused}か所を除く）` : "")
          : "—";
      const aiText = choice ? usable.describe(choice) : "未選択";
      const row = (label: string, html: string) => `<div class="estimate-row"><dt>${label}</dt><dd>${html}</dd></div>`;
      const press = (id: string, text: string) => `<button type="button" class="estimate-switch" id="${id}">${escapeHtml(text)}</button>`;
      show(
        (notice ? `<p class="flag warn long" id="extractPaused">${escapeHtml(notice)}</p>` : "") +
          `<div class="extract-range" role="group" aria-label="範囲"><button type="button" data-range="some" aria-pressed="${!whole}">話を選ぶ</button><button type="button" data-range="whole" aria-pressed="${whole}">全話</button></div>` +
          `<dl class="estimate">` +
          row("話", whole ? escapeHtml(`全${rows.length}話`) : rows.length > 1 ? press("extractPick", pickedEpisodesText(picked.map(episodeName))) : escapeHtml(episodeName(picked[0]!))) +
          row("字数", material ? `約${chars.toLocaleString("ja-JP")}字` : "—") +
          row("AI", usable.entries.length > 0 ? press("extractAi", aiText) : escapeHtml(aiText)) +
          row("送る内容", SENDS) +
          row("料金", escapeHtml(price)) +
          `</dl>` +
          (material && material.skipped.length > 0 ? `<p class="flag warn long">${escapeHtml(`競合が残っている話（${material.skipped.join("・")}）は、対象外です`)}</p>` : "") +
          (problem
            ? `<p class="flag shu long" id="extractProblem">${escapeHtml(problem)}</p>` + (choice && provider ? "" : `<div class="menu-items"><button class="menu-item built" data-screen="ai">AI の設定</button></div>`)
            : `<button type="button" class="primary extract-go" id="extractRun">${calls === 0 ? "結果を表示" : "実行"}</button>` +
              (reused > 0 ? `<div class="menu-items"><button type="button" class="menu-item built" id="extractFresh">前回の結果を使わずに実行</button></div>` : "")) +
          `<p class="sync-result" id="extractProgress" role="status"></p>`
      );
      slot.onclick = (event) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
        if (!button || button.disabled) return;
        if (button.dataset.range) {
          whole = button.dataset.range === "whole";
          void showStart();
        } else if (button.id === "extractPick") showPicker();
        else if (button.id === "extractAi") {
          void chooseAiForRun(usable, deps.toast).then((next) => {
            if (!next || !deps.stillHere()) return;
            choice = next;
            provider = usable.entry(next.provider);
            void showStart(notice);
          });
        } else if (button.id === "extractRun" && material) void run(material, known);
        else if (button.id === "extractFresh" && material) void run(material, new Map());
      };
    };

    /** 走らせる。`known` にある答えは頼まない */
    const run = async (material: ExtractMaterial, known: Awaited<ReturnType<typeof answers.load>>): Promise<void> => {
      const chosenAi = choice!;
      const chosenProvider = provider!;
      const key = modelKey();
      const { calls, sendChars } = estimateExtract(material, known);
      let call: ModelCall = () => Promise.reject(new Error("AI は呼びません"));
      if (calls > 0) {
        const ok = await confirmPaidUsage({
          actionLabel: EXTRACT_LABEL,
          providerId: chosenProvider.id,
          providerName: chosenProvider.displayName,
          model: chosenAi.model,
          notice: { sends: `${SENDS}（約${sendChars.toLocaleString("ja-JP")}字）`, calls },
        });
        if (!ok || !deps.stillHere()) return;
        const caller = await usable.caller(chosenProvider.id, chosenAi.model);
        if (!caller) return deps.toast("APIキーが見つかりません");
        // 頼んでいる1回は、裏に回っても止めない（払った答えを捨てない）。止めるのは画面を離れたときだけ
        call = (request) => caller({ ...request, signal: abort.signal });
      }
      if (!deps.stillHere()) return;
      slot.querySelectorAll("button").forEach((button) => (button.disabled = true));
      const progress = (text: string) => {
        const line = slot.querySelector<HTMLElement>("#extractProgress");
        if (line && deps.stillHere()) line.textContent = text;
      };
      const stopRun = new AbortController();
      const stop = () => stopRun.abort();
      abort.signal.addEventListener("abort", stop);
      const onHidden = () => {
        if (document.visibilityState === "hidden" && (deps.pauseWhenHidden ?? Capacitor.getPlatform() === "ios")) stop();
      };
      document.addEventListener("visibilitychange", onHidden);
      const saving: Promise<unknown>[] = [];
      let outcome: ExtractOutcome | undefined;
      let failure: unknown;
      try {
        let done = 0;
        const work = async (step: (count: number) => void) => {
          outcome = await runExtract(material, (request) => call(request).finally(() => step(++done)), {
            signal: stopRun.signal,
            answers: known,
            onStep: (_index, _total, label) => progress(`AI が処理しています（${label}・${done + 1}/${calls}）`),
            onAnswer: (hash, answer) => saving.push(answers.add(key, hash, answer).catch((error: unknown) => noteFailure(`${EXTRACT_LABEL}（結果の保存）`, error))),
          });
        };
        if (calls > 0) await whileWorking(deps.background ?? backgroundWork(), EXTRACT_LABEL, calls, work);
        else await work(() => undefined);
      } catch (error) {
        failure = error;
      } finally {
        document.removeEventListener("visibilitychange", onHidden);
        abort.signal.removeEventListener("abort", stop);
        await Promise.all(saving);
      }
      if (abort.signal.aborted || !deps.stillHere()) return;
      if (!outcome) return fail(failure);
      for (const missed of outcome.failures) noteFailure(EXTRACT_LABEL, missed.reason, { 種別: "AI に見てもらえなかった", 使用中のAI: `${chosenProvider.displayName} / ${chosenAi.model}` });
      if (outcome.read === 0) {
        const reasons = [...new Set(outcome.failures.map((missed) => missed.reason))].join("／");
        return showStart(reasons ? `読み取れませんでした：${reasons}` : "アプリがバックグラウンドに移ったため、停止しました");
      }
      showResult(outcome, known.size > 0 ? new Map([...known, ...outcome.answers]) : outcome.answers);
    };

    const showResult = (outcome: ExtractOutcome, known: Awaited<ReturnType<typeof answers.load>>) => {
      const chosen = new Set(outcome.proposals.filter((proposal) => proposal.preselected).map((proposal) => proposal.key));
      const top: ExtractView = whole ? "summary" : "all";
      const range = whole ? "全話" : picked.length === 1 ? episodeName(picked[0]!) : `${picked.length}話`;
      let view: ExtractView = top;
      let busy = false;
      const draw = (scroll = false) => {
        const place = window.scrollY;
        const inner = whole && view !== "summary";
        setTitle(view === "excluded" ? "本文と合わず除外" : inner ? (view === "swap" ? "書き換え" : kindName(view as EnrichKind)) : `抽出の結果：${range}`);
        goBack = inner || view === "excluded" ? () => go(top) : () => void showStart();
        slot.innerHTML = renderExtractResult(outcome, chosen, view, whole);
        slot.querySelectorAll<HTMLInputElement>("[data-some]").forEach((box) => (box.indeterminate = true));
        window.scrollTo(0, scroll ? 0 : place);
      };
      const go = (next: ExtractView) => {
        view = next;
        draw(true);
      };
      show("");
      draw(true);
      slot.onchange = (event) => {
        const box = event.target as HTMLInputElement;
        if (busy) return;
        const keys = box.dataset.kind
          ? proposalsIn(outcome.proposals, box.dataset.kind as ExtractView, true).filter((proposal) => !proposal.blocked).map((proposal) => proposal.key)
          : box.dataset.pick
            ? [box.dataset.pick]
            : [];
        for (const key of keys) box.checked ? chosen.add(key) : chosen.delete(key);
        // 描き直すと焦点が外れるので、下の数だけを直す
        const apply = slot.querySelector<HTMLButtonElement>("#extractApply");
        if (apply) {
          apply.textContent = `${chosen.size}件を資料に追加`;
          apply.disabled = chosen.size === 0;
        }
      };
      slot.onclick = (event) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
        if (!button || button.disabled || busy) return;
        if (button.dataset.view) go(button.dataset.view as ExtractView);
        else if (button.id === "extractAgain") {
          // 選び直した印は、作り直すと初めに戻る。読めた分は頼まない
          busy = true;
          void showStart()
            .then(() => prepare())
            .then((next) => (deps.stillHere() ? run(next, known) : undefined))
            .catch(fail);
        } else if (button.id === "extractApply") void apply(button);
      };
      const apply = async (button: HTMLButtonElement) => {
        if (deps.syncing?.()) return deps.toast("同期が終わってから、もう一度お試しください");
        busy = true;
        const controls = [...slot.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")].filter((control) => !control.disabled);
        for (const control of controls) control.disabled = true;
        button.textContent = "追加しています";
        let result: Awaited<ReturnType<typeof writeExtraction>>;
        try {
          result = await writeExtraction({
            store: deps.store,
            root: deps.root,
            settingsDir: layout.settings,
            proposals: outcome.proposals,
            chosen,
            now: now(),
            newId: newRecordId,
            ...(deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {}),
          });
        } catch (error) {
          noteFailure(`${EXTRACT_LABEL}（保存）`, error);
          result = { written: [], refused: [], notice: `保存の途中で止まりました：${error instanceof Error ? error.message : String(error)}` };
        }
        for (const refused of result.refused) noteFailure(`${EXTRACT_LABEL}（保存）`, refused.reason);
        if (!deps.stillHere()) return;
        if (result.written.length > 0 && result.refused.length === 0) {
          const people = result.written.some((one) => one.key.startsWith("character:"));
          const same = people ? await findSamePeople(deps.store, deps.root, layout.settings).catch(() => []) : [];
          if (!deps.stillHere()) return;
          return deps.done(same.length > 0, result.notice);
        }
        // 入れられなかった物の訳は長いので、流さずに画面へ残す
        setTitle(EXTRACT_LABEL);
        goBack = undefined;
        show(
          `<p class="flag warn long" id="extractSaved">${escapeHtml(`${result.written.length}件を設定資料に追加しました`)}</p>` +
            (result.refused.length > 0
              ? `<h2 class="extract-group">追加しなかった資料</h2><ul class="extract-excluded">${result.refused.map((row) => `<li><span>${escapeHtml(row.name)}</span><small>${escapeHtml(row.reason)}</small></li>`).join("")}</ul>`
              : `<p>${escapeHtml(result.notice)}</p>`) +
            `<div class="menu-items"><button type="button" class="menu-item built" id="extractList">設定資料</button></div>`
        );
        slot.onclick = (event) => {
          if ((event.target as HTMLElement).id === "extractList") deps.done();
        };
      };
    };

    await showStart();
  })().catch(fail);

  return () => abort.abort();
}
