import type { FileStore } from "../platform/fileStore";
import { majorityKeep, notationFindings, notationFixCount, notationOptions, scanNotation, type NotationScan } from "../platform/notationCheck";
import { noteFailure } from "../platform/failureLog";
import type { NotationVariantGroup } from "../shared";
import { tell } from "./dialog";
import { escapeHtml, renderAppBar } from "./menuScreen";
import { excerptAround, readProposals, replaceWorkProposals, writeProposals } from "./typoProposals";

/**
 * **表記ゆれの画面**（2026-12-11 作者の答え「A 1枚で選ぶ」。絵は `docs/試作/表記ゆれの画面の案/1_揃える先の選び方.png`。
 * 引継ぎ書 302章）。作品の全話から揃っていない組を見つけ、1枚に並べる。組ごとに［直さない］か揃える先を押して選び、
 * 下の［○件を校正・メモへ］で指摘にする。**本文はここでは替えない**。AI は使わない（料金も確認の窓も無い）
 *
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
}

const episodeName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.(txt|md)$/i, "");

/** 例の1文：少ないほうの書き方の、最初の所（直すかどうかは、少ないほうの使い方を見て決める） */
function renderExample(group: NotationVariantGroup): string {
  const form = group.kind === "digit_width" ? group.forms[0] : group.forms[group.forms.length - 1];
  const found = form?.occurrences[0];
  if (!form || !found) return "";
  return `<p class="variant-example">${excerptAround(found.lineText, found.column, form.surface.length)}</p>`;
}

function renderGroup(group: NotationVariantGroup, index: number, keep: string | undefined): string {
  const button = (value: string, inner: string, on: boolean, extra = "") =>
    `<button type="button" role="radio" aria-checked="${on}" class="${on ? "on" : ""}${extra}" data-variant="${index}" data-keep="${escapeHtml(value)}">${inner}</button>`;
  const options = notationOptions(group)
    .map((option) => {
      const tags = [...(option.official ? ["公用文"] : []), ...(option.dialogueOnly ? ["台詞だけ"] : [])].join("・");
      return button(option.keep, `<span>${escapeHtml(option.label)} <small>${option.count}</small></span>${tags ? `<em>${tags}</em>` : ""}`, keep === option.keep);
    })
    .join("");
  return `<section class="variant-group">${renderExample(group)}<div class="variant-options" role="radiogroup" aria-label="${escapeHtml(group.label)}">${button("", "直さない", keep === undefined, " skip")}${options}</div></section>`;
}

export function notationFixTotal(groups: readonly NotationVariantGroup[], choices: ReadonlyMap<string, string>): number {
  return groups.reduce((sum, group) => sum + (choices.has(group.key) ? notationFixCount(group, choices.get(group.key)!) : 0), 0);
}

/** 組の一覧（DOM の無い試験で中身を確かめる） */
export function renderNotation(scan: NotationScan, choices: ReadonlyMap<string, string>): string {
  const skipped = [
    ...(scan.conflicted.length > 0 ? [`競合が残っている話は見ていません：${scan.conflicted.map(episodeName).join("、")}`] : []),
    ...(scan.unreadable.length > 0 ? [`読めない話は見ていません：${scan.unreadable.map(episodeName).join("、")}`] : []),
  ].map((text) => `<p class="flag warn long">${escapeHtml(text)}</p>`);
  if (scan.groups.length === 0) {
    const none = scan.keptGroupCount > 0 ? `揃っていない書き方は ${scan.keptGroupCount}組ありますが、どれも「今後直さない」に入っています` : "揃っていない書き方はありません";
    return `${skipped.join("")}<p class="menu-empty">${none}</p>`;
  }
  const total = notationFixTotal(scan.groups, choices);
  return (
    skipped.join("") +
    `<div class="draft-actions"><button type="button" id="variantMajority">どれも多いほうへ</button></div>` +
    `<div class="variant-list">${scan.groups.map((group, index) => renderGroup(group, index, choices.get(group.key))).join("")}</div>` +
    `<div class="variant-foot"><div class="draft-actions"><button type="button" class="primary" id="variantSend"${total === 0 ? " disabled" : ""}>${total.toLocaleString("ja-JP")}件を校正・メモへ</button></div></div>`
  );
}

export function mountNotation(screen: HTMLElement, deps: NotationScreenDeps): void {
  screen.innerHTML = `${renderAppBar("表記ゆれ", { back: true, subId: "notationSub" })}<div id="notationSlot" aria-busy="true"></div>`;
  const slot = screen.querySelector<HTMLElement>("#notationSlot")!;
  const choices = new Map<string, string>();
  let scan: NotationScan | undefined;
  const paint = () => {
    if (scan) slot.innerHTML = renderNotation(scan, choices);
  };
  void (async () => {
    try {
      const undecided = new Set(await deps.undecidedConflicts().catch((): readonly string[] => []));
      const [found, title] = await Promise.all([scanNotation(deps.store, deps.root, undecided), deps.title]);
      if (!deps.stillHere()) return;
      scan = found;
      screen.querySelector<HTMLElement>("#notationSub")!.textContent = `${title}・${found.groups.length}組`;
      paint();
    } catch (error) {
      noteFailure("表記ゆれ（読み込み）", error);
      if (deps.stillHere()) slot.innerHTML = `<p class="flag shu long">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>`;
    } finally {
      slot.removeAttribute("aria-busy");
    }
  })();
  slot.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!target || !scan) return;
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
  const send = (found: NotationScan) => {
    const { findings, unplaced } = notationFindings(found.groups, choices);
    const next = replaceWorkProposals(readProposals(globalThis.localStorage), deps.root, findings, "notation");
    writeProposals(globalThis.localStorage, next);
    // 数が多いと端末の覚えに入りきらないことがある（`writeProposals` は黙って続ける）。入ったかを読み直す
    if (readProposals(globalThis.localStorage).length !== next.length) return void tell("数が多く、この端末に覚えきれませんでした。揃える組を減らして、もう一度押してください。");
    location.hash = "#/proposals";
    if (unplaced > 0) void tell(`同じ行に同じ語が続いていて、${unplaced}件は場所を1つに決められませんでした。ほかを採ってから、もう一度［表記ゆれ］を走らせると出ます。`);
  };
}
