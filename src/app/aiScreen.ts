import { escapeHtml } from "./menuScreen";
import type { CloudProvider } from "../platform/aiKeys";
import type { FeatureRow } from "../platform/aiAssignment";

/**
 * **設定 → AI**（［ほか］→ 設定 → AI。`#/ai`。設計書 7章【案】「設定（H）→ AI：使う AI の登録・鍵・機能ごとの割り当て」。
 * 引継ぎ書 71章）。いまは鍵の登録まで（割り当ては次の段）。
 *
 * - クラウドの AI ごとに1行：名前（本体の表示名）・「登録済み」の印・押す所
 * - 登録していなければ［登録］。登録してあれば［確かめる］（モデルの一覧を訊く。本文は送らない）・［入力し直す］・［消す］
 * - 鍵の字は画面に出さない
 */

export type KeyRow = { provider: CloudProvider; registered: boolean; result?: { text: string; ok: boolean } };

export function renderKeyRows(rows: readonly KeyRow[]): string {
  return rows
    .map(({ provider, registered, result }) => {
      const flag = registered ? `<span class="flag ok">登録済み</span>` : "";
      const line = result ? `<p class="ai-result${result.ok ? "" : " warn"}" role="status">${escapeHtml(result.text)}</p>` : "";
      const buttons = registered
        ? `<button data-ai-check="${provider.id}">確かめる</button><button data-ai-set="${provider.id}">入力し直す</button><button data-ai-remove="${provider.id}">消す</button>`
        : `<button data-ai-set="${provider.id}">登録</button>`;
      return (
        `<div class="ai-row" data-provider="${provider.id}">` +
        `<div class="ai-head"><span class="name">${escapeHtml(provider.displayName)}</span>${flag}</div>` +
        `<div class="ai-actions">${buttons}</div>${line}</div>`
      );
    })
    .join("");
}

export function renderAiScreen(rows: readonly KeyRow[]): string {
  return `<section class="menu-section"><h2>APIキー</h2><div id="aiKeys">${renderKeyRows(rows)}</div></section>`;
}

/** 鍵を訊く窓の字（本体の apiKeyHelp の題と貼り付けの案内。保存先だけ端末の言い方） */
export function keyPrompt(provider: CloudProvider): { message: string; placeholder: string; note: string } {
  return {
    message: `${provider.keyName}のAPIキーを入力してください`,
    placeholder: "APIキーを貼り付けてください",
    note: "入力内容は端末の鍵の置き場（Keystore／Keychain）に保存され、ほかの所には書き込まれません。",
  };
}

export function removeQuestion(provider: CloudProvider): string {
  return `この端末から${provider.keyName}のAPIキーを消します。\nもう一度使うには、入力し直します`;
}

/** 既定の AI（割り当ての無い機能が使う）。選んでいなければ「選んでいません」 */
export function renderDefaultRow(text: string | undefined): string {
  return (
    `<div class="ai-row"><div class="ai-head"><span class="name">${escapeHtml(text ?? "選んでいません")}</span></div>` +
    `<div class="ai-actions"><button data-ai-default>選ぶ</button></div></div>`
  );
}

/** 機能ごとの行（本体の並びと名前）。割り当てた AI の鍵が無ければ、既定で動くと出す */
export function renderFeatureRows(rows: readonly FeatureRow[]): string {
  return `<div class="ep-list ai-features">${rows
    .map((row) => {
      const state = row.assigned
        ? `${escapeHtml(row.assigned)}${row.fellBack ? `<span class="flag warn">鍵が無いので既定で動きます</span>` : ""}`
        : "既定のまま";
      return `<button class="ep" data-ai-feature="${row.feature}"><span class="name">${escapeHtml(row.label)}</span><span class="chars">${state}</span></button>`;
    })
    .join("")}</div>`;
}

export function renderAssignmentSections(defaultText: string | undefined, rows: readonly FeatureRow[]): string {
  return (
    `<section class="menu-section"><h2>既定の AI</h2><div id="aiDefault">${renderDefaultRow(defaultText)}</div></section>` +
    `<section class="menu-section"><h2>機能ごとの割り当て</h2><div id="aiFeatures">${renderFeatureRows(rows)}</div></section>`
  );
}

/**
 * **ローカルLLM**（作者のパソコンの Ollama・LM Studio。2026-11-29 作者の答え「見出しは「ローカルLLM」」「https にする」。引継ぎ書 217章）。
 * 登録したパソコンごとに1行：見出し「Ollama（mypc.tail1234.ts.net）」と［接続の確認］［登録の解除］。いちばん下に［パソコンの登録］。
 * メニュー・釦は名詞の形（2026-11-29 作者「メニューに使うなら「〜を追加」」）
 */
export type LocalRow = { url: string; label: string; result?: { text: string; ok: boolean } };

export function renderLocalRows(rows: readonly LocalRow[]): string {
  const items = rows
    .map(({ url, label, result }) => {
      const line = result ? `<p class="ai-result${result.ok ? "" : " warn"}" role="status">${escapeHtml(result.text)}</p>` : "";
      return (
        `<div class="ai-row" data-local="${escapeHtml(url)}">` +
        `<div class="ai-head"><span class="name">${escapeHtml(label)}</span></div>` +
        `<div class="ai-actions"><button data-local-check="${escapeHtml(url)}">接続の確認</button><button data-local-remove="${escapeHtml(url)}">登録の解除</button></div>${line}</div>`
      );
    })
    .join("");
  return `${items}<div class="ai-actions"><button data-local-add>パソコンの登録</button></div>`;
}

export function renderLocalSection(rows: readonly LocalRow[]): string {
  return `<section class="menu-section"><h2>ローカルLLM</h2><div id="aiLocal">${renderLocalRows(rows)}</div></section>`;
}

export const LOCAL_ADDRESS_PROMPT = { message: "パソコンの住所", placeholder: "https://mypc.tail1234.ts.net" } as const;
