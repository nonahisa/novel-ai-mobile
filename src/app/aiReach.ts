import { decideFeatureAI } from "../shared";
import { readAiChoices } from "../platform/aiAssignment";
import type { DeviceSettings } from "../platform/deviceSettings";
import type { SecretVault } from "../platform/secretVault";
import { loadUsableAis, localMachinesOf } from "../platform/usableAi";
import { askChoice } from "./dialog";

/**
 * **AI が使えないとき、AI の釦を灰色にし、押すと訳を出す**（2026-11-30 作者の答え「B：割り当てと圏外」「1：灰色＋押すと理由」。
 * 作者さんの問い「AI接続がない時、AIが必要なメニューをグレーアウトできますか？」。引継ぎ書 235章）。
 *
 * - 使えないと決めるのは2つだけ：その機能に使える AI が無い（鍵もローカルLLM も無い。割り当ては本体の `decideFeatureAI`）と、
 *   端末が圏外（`navigator.onLine` が false）。どちらも通信はしない（開くたびに見ても待ちが出ない）。
 *   パソコンに届かない・鍵が切れているのは、いまどおり走らせる前の見積もりの画面で知らせる
 * - 釦は灰色で残し（`off` と `aria-disabled`）、押すとその場でもう一度確かめ、使えればそのまま始める。
 *   使えなければ窓で訳を出す。言い方と押し口は統合（パソコン版）にそろえる（2026-11-30 母艦経由）：
 *   AI が無い →［AIの設定］、届かない →［再試行］
 * - 灰色にする所：話の画面の［…］、字を選んだときの帯の［AIに相談］、話の一覧の長押し、［提案］の頭、設定資料の［本文から読み直し］。
 *   ［すべての機能］の行は［提案］を開くだけ（AI を使わずに一覧を見られる）なので灰色にしない
 */

export type AiAction = "typo" | "proofread" | "ijidokun" | "deviation" | "contradiction" | "foreshadow" | "resolution" | "synopsis" | "enrich" | "extract" | "notationAdvice" | "consult";
/** 使えない訳。届かないときは、使うはずの AI の名前（「Claude」「Ollama」） */
export type AiBlock = { kind: "none" } | { kind: "offline"; ai: string };

/** 機能 → 本体の割り当ての名前（`typoScreen.ts`・`synopsisScreen.ts`・`materialEnrichScreen.ts` と同じ） */
const FEATURE: Readonly<Record<AiAction, Parameters<typeof decideFeatureAI>[0]>> = {
  typo: "typo",
  proofread: "proofread",
  // 異字同訓は推敲の AI を借りる（本体と同じ。推敲の仲間で、ここだけ別の AI だと作者が驚く）
  ijidokun: "proofread",
  deviation: "deviation",
  contradiction: "contradiction",
  foreshadow: "foreshadow",
  // 伏線の回収確認は、伏線検知と同じ割り当て（本体の `checkForeshadows.ts` と同じ）
  resolution: "foreshadow",
  synopsis: "generate",
  enrich: "extract",
  extract: "extract",
  // 表記ゆれの助言は誤字脱字の割り当て（本体の `features/notationAdvice.ts` と同じ）
  notationAdvice: "typo",
  consult: "chat",
};
/** 窓の文の機能の名前（統合の「誤字脱字の検知に使う AI がありません。」にそろえる） */
const LABEL: Readonly<Record<AiAction, string>> = { typo: "誤字脱字の検知", proofread: "推敲", ijidokun: "異字同訓", deviation: "プロット逸脱", contradiction: "矛盾検知", foreshadow: "伏線検知", resolution: "伏線回収確認", synopsis: "あらすじ", enrich: "本文から読み直し", extract: "資料の抽出", notationAdvice: "表記ゆれの助言", consult: "相談" };

/** 押したときの窓の文（統合と同じ形。圏外は、なぜ届かないかが分かるように頭に添える） */
export function aiBlockedText(action: AiAction, block: AiBlock): string {
  const label = LABEL[action];
  return block.kind === "offline" ? `通信できないため、${label}に使用する AI（${block.ai}）に接続できません。` : `${label}に使う AI がありません。`;
}

/** AI の短い名前（「Claude（クラウド・有料）」→「Claude」、「Ollama（mypc）」→「Ollama」） */
export function shortAiName(displayName: string): string {
  return displayName.replace(/（.*$/, "").trim();
}

/** 使えない訳（使えれば undefined）。割り当ての読みは呼ぶ側で済ませる（純関数。単体テストで見る） */
export function aiBlockFor(
  action: AiAction,
  online: boolean,
  choices: ReturnType<typeof readAiChoices>,
  has: (provider: string) => boolean,
  nameOf: (provider: string) => string = (provider) => provider
): AiBlock | undefined {
  // 既定の AI は、鍵が無くても選ばれて返る（見積もりの画面も `usable.entry` が無ければ「まだありません」にしている）
  const choice = decideFeatureAI(FEATURE[action], choices.assignments, choices.defaultChoice, has as never).choice;
  if (!choice || !has(choice.provider)) return { kind: "none" };
  if (!online) return { kind: "offline", ai: nameOf(choice.provider) };
  return undefined;
}

export interface AiReachDeps {
  settings: Promise<DeviceSettings> | DeviceSettings;
  vault: Pick<SecretVault, "get">;
}

/** いまの端末で、機能ごとに使えない訳を読む（通信しない） */
export async function readAiBlocks(actions: readonly AiAction[], deps: AiReachDeps): Promise<Map<AiAction, AiBlock>> {
  const settings = await deps.settings;
  const usable = await loadUsableAis({ vault: deps.vault, machines: localMachinesOf(settings) });
  const choices = readAiChoices(settings);
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const blocks = new Map<AiAction, AiBlock>();
  for (const action of actions) {
    const block = aiBlockFor(
      action,
      online,
      choices,
      (id) => usable.has(id),
      (id) => shortAiName(usable.entry(id)?.displayName ?? id)
    );
    if (block) blocks.set(action, block);
  }
  return blocks;
}

/**
 * 灰色の釦を押したとき：その場でもう一度確かめ、使えればそのまま始める（`start`）。使えなければ窓で訳を出す。
 * AI が無い →［AIの設定］で AI の画面へ。届かない →［再試行］で確かめ直し、届けば始める
 */
export async function pressAiOff(action: AiAction, recheck: () => Promise<AiBlock | undefined>, start: () => void): Promise<void> {
  let block = await recheck().catch((): AiBlock => ({ kind: "none" }));
  while (block) {
    const text = aiBlockedText(action, block);
    if (block.kind === "none") {
      if (await askChoice(text, "AIの設定", "閉じる")) location.hash = "#/ai";
      return;
    }
    if (!(await askChoice(text, "再試行", "閉じる"))) return;
    block = await recheck().catch((): AiBlock => ({ kind: "none" }));
  }
  start();
}

/** 灰色の印（釦・リンク） */
export function markAiOff(element: HTMLElement, off: boolean): void {
  element.classList.toggle("off", off);
  if (off) element.setAttribute("aria-disabled", "true");
  else element.removeAttribute("aria-disabled");
}
