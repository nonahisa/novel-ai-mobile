import { undecidedSet } from "./undecidedSet";
import type { FileStore } from "../platform/fileStore";
import { forgetDismissed } from "../platform/dismissedFindings";
import { dismissedInGroup, majorityKeep, notationFindings, notationFixCount, notationOptions, scanNotation, type NotationScan } from "../platform/notationCheck";
import { noteFailure } from "../platform/failureLog";
import { decideFeatureAI, type NotationVariantGroup } from "../shared";
import type { DeviceSettings } from "../platform/deviceSettings";
import type { SecretVault } from "../platform/secretVault";
import { readAiChoices } from "../platform/aiAssignment";
import { loadUsableAis, localMachinesOf } from "../platform/usableAi";
import { adviseNotation, describeNotationAdvice, notationAdviceExcerptChars, notationAdviceMaterial } from "../platform/notationAdvice";
import { aiBlockedText, markAiOff, pressAiOff, type AiAction, type AiBlock } from "./aiReach";
import { confirmPaidUsage } from "./paidConfirm";
import { tell } from "./dialog";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { excerptAround, readProposals, replaceWorkProposals, writeProposals } from "./typoProposals";

/**
 * **表記ゆれの画面**（2026-12-11 作者の答え「A 1枚で選ぶ」。絵は `docs/試作/表記ゆれの画面の案/1_揃える先の選び方.png`。
 * 引継ぎ書 302章）。作品の全話から揃っていない組を見つけ、1枚に並べる。組ごとに［直さない］か揃える先を押して選び、
 * 下の［○件を校正・メモへ］で指摘にする。**本文はここでは替えない**。見つけるのに AI は使わない
 *
 * - 組ごとの［AI の助言］（2026-12-12。引継ぎ書 320章。本体の「表記ゆれをAIに訊く」）：どれに揃えるのがよいかを AI に1回訊き、
 *   答えを組の下に1行で出す。**揃える先は勝手に選ばない**（選ぶのは作者）。送るのは組の書き方と出てくる行だけ。訊くのは1度に1組
 *
 * - ［校正・メモ］で見送った所は、数にも指摘にも入れない。見送りのある組にだけ［見送り ○件の取り消し］が出る（押すと、その組の
 *   見送りを控えから外す。本文は替わらない）
 * - はじめはどれも［直さない］（どちらへ揃えるかは作者が決める）。［どれも多いほうへ］で一度に選べる
 * - 見なかった話（競合・読めない）は、名前を頭に出す。黙って減らさない
 */
export interface NotationScreenDeps {
  store: FileStore;
  root: string;
  title: Promise<string>;
  undecidedConflicts: () => Promise<readonly string[]>;
  toast: (text: string) => void;
  stillHere: () => boolean;
  /** ［AI の助言］に使う（誤字脱字の割り当て。本体と同じ） */
  settings: Promise<DeviceSettings>;
  vault: SecretVault;
  /** AI が使えない訳（通信しない。`shell.ts` の `aiBlocksNow`） */
  aiBlocks: (actions: readonly AiAction[]) => Promise<Map<AiAction, AiBlock>>;
}

/** 組の下の助言の行：訊いている途中か、答えの1行（答え・訊けなかった・読めなかったを文で分ける） */
export type NotationAdviceView = { asking: true } | { asking: false; text: string; trouble: boolean };

const episodeName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.(txt|md)$/i, "");

/** 例の1文：少ないほうの書き方の、最初の所（直すかどうかは、少ないほうの使い方を見て決める） */
function renderExample(group: NotationVariantGroup): string {
  const form = group.kind === "digit_width" ? group.forms[0] : group.forms[group.forms.length - 1];
  const found = form?.occurrences[0];
  if (!form || !found) return "";
  return `<p class="variant-example">${excerptAround(found.lineText, found.column, form.surface.length)}</p>`;
}

function renderAdvice(index: number, view: NotationAdviceView | undefined, busy: boolean): string {
  const line = view
    ? `<p class="variant-advice-text${!view.asking && view.trouble ? " trouble" : ""}" role="status">${escapeHtml(view.asking ? "AI に問い合わせています…" : view.text)}</p>`
    : "";
  return `<div class="variant-advice"><button type="button" class="ghost variant-ask" data-ask="${index}"${busy ? " disabled" : ""}>AI の助言</button>${line}</div>`;
}

function renderGroup(group: NotationVariantGroup, index: number, keep: string | undefined, advice?: NotationAdviceView, busy = false, dismissed = 0): string {
  const button = (value: string, inner: string, on: boolean, extra = "") =>
    `<button type="button" role="radio" aria-checked="${on}" class="${on ? "on" : ""}${extra}" data-variant="${index}" data-keep="${escapeHtml(value)}">${inner}</button>`;
  const options = notationOptions(group)
    .map((option) => {
      const tags = [...(option.official ? ["公用文"] : []), ...(option.dialogueOnly ? ["台詞だけ"] : [])].join("・");
      return button(option.keep, `<span>${escapeHtml(option.label)} <small>${option.count}</small></span>${tags ? `<em>${tags}</em>` : ""}`, keep === option.keep);
    })
    .join("");
  return `<section class="variant-group">${renderExample(group)}<div class="variant-options" role="radiogroup" aria-label="${escapeHtml(group.label)}">${button("", "直さない", keep === undefined, " skip")}${options}</div>${renderAdvice(index, advice, busy)}${dismissed > 0 ? `<div class="variant-advice"><button type="button" class="ghost variant-ask" data-restore="${index}">見送り ${dismissed}件の取り消し</button></div>` : ""}</section>`;
}

export function notationFixTotal(groups: readonly NotationVariantGroup[], choices: ReadonlyMap<string, string>, dismissed: ReadonlySet<string> = new Set()): number {
  return groups.reduce((sum, group) => sum + (choices.has(group.key) ? notationFixCount(group, choices.get(group.key)!, dismissed) : 0), 0);
}

/** 組の一覧（DOM の無い試験で中身を確かめる） */
export function renderNotation(scan: NotationScan, choices: ReadonlyMap<string, string>, advice: ReadonlyMap<string, NotationAdviceView> = new Map()): string {
  const skipped = [
    ...(scan.conflicted.length > 0 ? [`競合が残っている話は確認していません：${scan.conflicted.map(episodeName).join("、")}`] : []),
    ...(scan.unreadable.length > 0 ? [`読み込めない話は確認していません：${scan.unreadable.map(episodeName).join("、")}`] : []),
  ].map((text) => `<p class="flag warn long">${escapeHtml(text)}</p>`);
  if (scan.groups.length === 0) {
    const none = scan.keptGroupCount > 0 ? `表記ゆれが ${scan.keptGroupCount}組ありますが、どれも「指摘対象外」に入っています` : "表記ゆれはありません";
    return `${skipped.join("")}<p class="menu-empty">${none}</p>`;
  }
  const total = notationFixTotal(scan.groups, choices, scan.dismissed);
  // 訊いているあいだは、ほかの組の［AI の助言］も止める（1度に1組。押した回数がそのまま料金になる）
  const busy = [...advice.values()].some((view) => view.asking);
  return (
    skipped.join("") +
    `<div class="draft-actions"><button type="button" id="variantMajority">すべて多いほうに統一</button></div>` +
    `<div class="variant-list">${scan.groups.map((group, index) => renderGroup(group, index, choices.get(group.key), advice.get(group.key), busy, dismissedInGroup(group, scan.dismissed).length)).join("")}</div>` +
    `<div class="variant-foot"><div class="draft-actions"><button type="button" class="primary" id="variantSend"${total === 0 ? " disabled" : ""}>${total.toLocaleString("ja-JP")}件を校正・メモへ</button></div></div>`
  );
}

/** 画面を離れたときに、訊いている途中の AI を止める口を返す */
export function mountNotation(screen: HTMLElement, deps: NotationScreenDeps): () => void {
  screen.innerHTML = `${renderAppBar("表記ゆれ", { back: true, subId: "notationSub" })}<div id="notationSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#notationSlot")!;
  const choices = new Map<string, string>();
  const advice = new Map<string, NotationAdviceView>();
  const abort = new AbortController();
  let scan: NotationScan | undefined;
  let workTitle = "";
  let aiOff: AiBlock | undefined;
  const paint = () => {
    if (!scan) return;
    slot.innerHTML = renderNotation(scan, choices, advice);
    for (const ask of slot.querySelectorAll<HTMLElement>("[data-ask]")) markAiOff(ask, aiOff !== undefined);
  };
  void (async () => {
    try {
      const undecided = await undecidedSet(deps.undecidedConflicts);
      const [found, title] = await Promise.all([scanNotation(deps.store, deps.root, undecided), deps.title]);
      if (!deps.stillHere()) return;
      scan = found;
      workTitle = title;
      screen.querySelector<HTMLElement>("#notationSub")!.textContent = `${title}・${found.groups.length}組`;
      paint();
    } catch (error) {
      noteFailure("表記ゆれ（読み込み）", error);
      if (deps.stillHere()) slot.innerHTML = `<p class="flag shu long">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>`;
    } finally {
      slot.removeAttribute("aria-busy");
    }
    // ［AI の助言］：AI が使えなければ灰色にし、押すと訳を出す（`aiReach.ts`）
    aiOff = (await deps.aiBlocks(["notationAdvice"])).get("notationAdvice");
    if (deps.stillHere()) paint();
  })();
  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!target || !scan) return;
    if (target.dataset.ask !== undefined) {
      const group = scan.groups[Number(target.dataset.ask)]!;
      if ([...advice.values()].some((view) => view.asking)) return;
      if (aiOff) {
        return void pressAiOff(
          "notationAdvice",
          async () => (await deps.aiBlocks(["notationAdvice"])).get("notationAdvice"),
          () => {
            aiOff = undefined;
            paint();
            void askAdvice(group);
          }
        );
      }
      return void askAdvice(group);
    }
    if (target.dataset.restore !== undefined) {
      const group = scan.groups[Number(target.dataset.restore)]!;
      target.disabled = true;
      void forgetDismissed(deps.store, deps.root, dismissedInGroup(group, scan.dismissed)).then((left) => {
        if (!deps.stillHere() || !scan) return;
        if (left) scan = { ...scan, dismissed: left };
        else deps.toast("見送りを取り消せませんでした");
        paint();
      });
      return;
    }
    if (target.dataset.variant !== undefined) {
      const group = scan.groups[Number(target.dataset.variant)]!;
      if (target.dataset.keep) choices.set(group.key, target.dataset.keep);
      else choices.delete(group.key);
      return paint();
    }
    if (target.id === "variantMajority") {
      for (const group of scan.groups) {
        const keep = majorityKeep(group);
        if (keep !== undefined) choices.set(group.key, keep);
      }
      return paint();
    }
    if (target.id === "variantSend") send(scan);
  });
  /** 1組を AI に1回訊く（料金のかかる AI なら確認の窓。手元の AI なら訊かない） */
  const askAdvice = async (group: NotationVariantGroup) => {
    const settings = await deps.settings;
    const usable = await loadUsableAis({ vault: deps.vault, machines: localMachinesOf(settings) });
    const { assignments, defaultChoice } = readAiChoices(settings);
    const choice = decideFeatureAI("typo", assignments, defaultChoice, (id) => usable.has(id)).choice;
    const provider = choice ? usable.entry(choice.provider) : undefined;
    if (!choice || !provider) return void tell(aiBlockedText("notationAdvice", { kind: "none" }));
    const material = notationAdviceMaterial(group);
    const ok = await confirmPaidUsage({
      actionLabel: "表記ゆれの助言",
      providerId: provider.id,
      providerName: provider.displayName,
      model: choice.model,
      notice: {
        sends: `「${group.label}」の書き方と、出てくる行 約${notationAdviceExcerptChars(material).toLocaleString("ja-JP")}字（本文全体は送りません）`,
        calls: 1,
        more: ["返るのは助言だけで、本文は書き換わりません。揃える先は自分で選びます。"],
      },
    });
    if (!ok || !deps.stillHere()) return;
    const caller = await usable.caller(provider.id, choice.model);
    if (!caller) return deps.toast("APIキーが見つかりません");
    advice.set(group.key, { asking: true });
    paint();
    const outcome = await adviseNotation(material, workTitle, caller, abort.signal);
    if (abort.signal.aborted || !deps.stillHere()) return;
    const shown = (surface: string) => notationOptions(group).find((option) => option.keep === surface)?.label ?? surface;
    if (outcome.kind === "answered") advice.set(group.key, { asking: false, text: describeNotationAdvice(outcome.advice, shown), trouble: false });
    else if (outcome.kind === "cancelled") advice.delete(group.key);
    else {
      const text = outcome.kind === "failed" ? `AI に問い合わせできませんでした：${outcome.reason}` : "AI の回答を読み取れませんでした（もう一度押すと、問い合わせ直します）";
      noteFailure("表記ゆれの助言", outcome.kind === "failed" ? outcome.reason : "答えを読み取れない", { 組: group.label, 使用中のAI: `${provider.displayName} / ${choice.model}` });
      advice.set(group.key, { asking: false, text, trouble: true });
    }
    paint();
  };
  const send = (found: NotationScan) => {
    const { findings, unplaced } = notationFindings(found.groups, choices, found.dismissed);
    const next = replaceWorkProposals(readProposals(globalThis.localStorage), deps.root, findings, "notation");
    writeProposals(globalThis.localStorage, next);
    // 数が多いと端末の覚えに入りきらないことがある（`writeProposals` は黙って続ける）。入ったかを読み直す
    if (readProposals(globalThis.localStorage).length !== next.length) return void tell("数が多く、この端末に保存しきれませんでした。そろえる組を減らして、もう一度お試しください。");
    location.hash = "#/proposals";
    if (unplaced > 0) void tell(`同じ行に同じ語が続いていて、${unplaced}件は場所を1つに決められませんでした。ほかを採ってから、もう一度［表記ゆれ］を実行すると出ます。`);
  };
  return () => abort.abort();
}
