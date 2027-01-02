import { escapeHtml } from "./menuScreen";
import type { ConflictChoice, ConflictMaterial } from "../platform/syncConflict";
import type { ApplyChoiceResult } from "../platform/syncConflict";

/**
 * **競合した話を選ぶ画面**（設計書 6章「話ごとに［こちら］［あちら］［両方残す］を選ぶ」。引継ぎ書 60章）。
 * `#/conflict/<作品>/<リポジトリの中の道>`。同期の画面（G）の「競合」の行から開く。
 *
 * - 上の［こちら｜あちら］で、どちらの文を見るかを切り替える（狭い画面に2つは並ばない）。
 *   もう片方に無い行に印を付ける（どこが違うかが分かる）
 * - 下に選ぶボタン［この端末の内容］［GitHub の内容］［両方残す］（2026-12-06 作者の答え。前は［こちらを残す］［あちらにする］で、
 *   上の切り替えと同じ字になっていた）。［GitHub の内容］は、この端末の文が消えるので確かめてから（消える・上書きは確かめる）。
 *   ［両方残す］は両方に原稿があって JSON でないときだけ（本体と同じ）
 * - 文字列で作るので、DOM の無いテストでも中身を確かめられる
 */

export type ConflictView = "ours" | "theirs";

export const CHOICE_LABELS: Readonly<Record<ConflictChoice, string>> = {
  ours: "この端末の内容",
  theirs: "GitHub の内容",
  both: "両方残す",
};

/** ［GitHub の内容］の確かめ。GitHub で消した話なら、この端末からも消す */
export function theirsQuestion(material: Pick<ConflictMaterial, "path" | "theirs" | "ours">): { message: string; yes: string } {
  const what = /\.json$/i.test(material.path) ? "資料" : "話";
  if (!material.theirs.exists) return { message: `GitHub では、この${what}が消されています。\nこの端末からも消します`, yes: "消す" };
  if (!material.ours.exists) return { message: `この端末で消した${what}を、GitHub の内容で戻します`, yes: "GitHub の内容" };
  return { message: "この端末の内容を GitHub の内容に置き換えます。\nこの端末の内容は消えます", yes: "GitHub の内容" };
}

/** 選べなかったときの1行 */
export function applyFailureText(result: Extract<ApplyChoiceResult, { ok: false }>): string {
  switch (result.reason) {
    case "stale":
      return "GitHub の内容が変わりました。もう一度［GitHub から受信］を押してください";
    case "modified_externally":
      return "この話がこの端末で書き換わりました。もう一度選んでください";
    case "encoding_error":
      return result.detail ?? "元の文字コードで保存できない文字があります";
    case "not_offered":
      return result.detail ?? "この話では選べません";
    case "review_locked":
      return result.detail ?? "編集者が校閲中の話のため、書き込めません";
    default:
      return "保存できませんでした。原稿は変えていません";
  }
}

/** 1行ずつ。`other` に無い行に色 */
export function linesHtml(text: string, other: string): string {
  const others = new Set(other.split("\n"));
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => `<span class="cf-line${others.has(line) ? "" : " cf-diff"}">${escapeHtml(line) || "&#8203;"}</span>`).join("");
}

export function renderConflictView(material: ConflictMaterial, view: ConflictView): string {
  const tab = (side: ConflictView, label: string) =>
    `<button data-cf-view="${side}" aria-pressed="${view === side}">${label}</button>`;
  const shown = view === "ours" ? material.ours : material.theirs;
  const other = view === "ours" ? material.theirs : material.ours;
  const body = shown.exists
    ? `<div class="cf-text" data-side="${view}">${linesHtml(shown.text, other.text)}</div>`
    : `<p class="sync-state"><span class="flag warn">消した</span></p>`;
  const choices = material.choices
    .map((choice) => `<button data-cf-choice="${choice}"${choice === "theirs" ? ` class="danger"` : ""}>${CHOICE_LABELS[choice]}</button>`)
    .join("");
  return `<div class="seg cf-tabs">${tab("ours", "この端末")}${tab("theirs", "GitHub")}</div>${body}<div class="cf-choices">${choices}</div>`;
}
