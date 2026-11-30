import { decideFeatureAI } from "../shared";
import { readAiChoices } from "../platform/aiAssignment";
import type { DeviceSettings } from "../platform/deviceSettings";
import type { SecretVault } from "../platform/secretVault";
import { loadUsableAis, localMachinesOf } from "../platform/usableAi";
import { askChoice, tell } from "./dialog";

/**
 * **AI が使えないとき、AI の釦を灰色にし、押すと理由を出す**（2026-11-30 作者の答え「B：割り当てと圏外」「1：灰色＋押すと理由」。
 * 作者さんの問い「AI接続がない時、AIが必要なメニューをグレーアウトできますか？」。引継ぎ書 235章）。
 *
 * - 使えないと決めるのは2つだけ：その機能に使える AI が無い（鍵もローカルLLM も無い。割り当ては本体の `decideFeatureAI`）と、
 *   端末が圏外（`navigator.onLine` が false）。どちらも通信はしない（開くたびに見ても待ちが出ない）。
 *   パソコンに届かない・鍵が切れているのは、いまどおり走らせる前の見積もりの画面で知らせる
 * - 釦は灰色で残し（`off` と `aria-disabled`）、押すと窓で理由を出す。AI が無いときは窓に［AI の設定］
 * - 灰色にする所：話の画面の［…］、話の一覧の長押し、［提案］の頭、設定資料の［本文から読み直し］。
 *   ［すべての機能］の行は［提案］を開くだけ（AI を使わずに一覧を見られる）なので灰色にしない
 */

export type AiAction = "typo" | "proofread" | "synopsis" | "enrich";
export type AiBlock = "none" | "offline";

/** 機能 → 本体の割り当ての名前（`typoScreen.ts`・`synopsisScreen.ts`・`materialEnrichScreen.ts` と同じ） */
const FEATURE: Readonly<Record<AiAction, Parameters<typeof decideFeatureAI>[0]>> = {
  typo: "typo",
  proofread: "proofread",
  synopsis: "generate",
  enrich: "extract",
};
const LABEL: Readonly<Record<AiAction, string>> = { typo: "誤字脱字", proofread: "推敲", synopsis: "あらすじ", enrich: "読み直し" };

/** 押したときの窓の文 */
export function aiBlockedText(action: AiAction, block: AiBlock): string {
  const label = LABEL[action];
  return block === "offline"
    ? `圏外なので、${label}に使う AI に届きません。電波の届く所でもう一度押してください`
    : `${label}に使う AI がありません。［ほか］→［AI］で、APIキーを登録するか、ローカルLLM を登録してください`;
}

/** 使えない訳（使えれば undefined）。割り当ての読みは呼ぶ側で済ませる（純関数。単体テストで見る） */
export function aiBlockFor(
  action: AiAction,
  online: boolean,
  choices: ReturnType<typeof readAiChoices>,
  has: (provider: string) => boolean
): AiBlock | undefined {
  if (!decideFeatureAI(FEATURE[action], choices.assignments, choices.defaultChoice, has as never).choice) return "none";
  if (!online) return "offline";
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
    const block = aiBlockFor(action, online, choices, (id) => usable.has(id as never));
    if (block) blocks.set(action, block);
  }
  return blocks;
}

/** 灰色の釦を押したときの窓。AI が無いときは［AI の設定］で AI の画面へ */
export async function explainAiBlocked(action: AiAction, block: AiBlock): Promise<void> {
  const text = aiBlockedText(action, block);
  if (block === "offline") return tell(text);
  if (await askChoice(text, "AI の設定", "閉じる")) location.hash = "#/ai";
}

/** 灰色の印（釦・リンク） */
export function markAiOff(element: HTMLElement, off: boolean): void {
  element.classList.toggle("off", off);
  if (off) element.setAttribute("aria-disabled", "true");
  else element.removeAttribute("aria-disabled");
}
