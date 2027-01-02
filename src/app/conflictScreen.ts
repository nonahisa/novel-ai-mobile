import { escapeHtml } from "./menuScreen";
import type { ConflictChoice, ConflictMaterial } from "../platform/syncConflict";
import type { ApplyChoiceResult } from "../platform/syncConflict";
import { recordFieldNames } from "novel-ai-assistant/src/core/recordFieldLabels";
import { FORESHADOW_STATUS_LABELS } from "../shared";
import type { ChangeSender } from "../platform/changeSender";
import { materialKindOf } from "../platform/paths";
import type { FieldChoice, FieldSide } from "../platform/settingsFields";

/**
 * **競合した話を選ぶ画面**（設計書 6章「話ごとに［こちら］［あちら］［両方残す］を選ぶ」。引継ぎ書 60章）。
 * `#/conflict/<作品>/<リポジトリの中の道>`。同期の画面（G）の「競合」の行から開く。
 *
 * - 上の［こちら｜あちら］で、どちらの文を見るかを切り替える（狭い画面に2つは並ばない）。
 *   もう片方に無い行に印を付ける（どこが違うかが分かる）
 * - 下に選ぶボタン［この端末の内容］［GitHub の内容］［両方残す］（2026-12-06 作者の答え。前は［こちらを残す］［あちらにする］で、
 *   上の切り替えと同じ字になっていた）。［GitHub の内容］は、この端末の文が消えるので確かめてから（消える・上書きは確かめる）。
 *   ［両方残す］は両方に原稿があって JSON でないときだけ（本体と同じ）
 * - 設定資料は、違う項目だけを並べて項目ごとに選ぶ（D0414「Aで良い」。`renderFieldsView`）。項目に分けられないとき（片方で削除した・
 *   別々に作った）は、中身を読める字で並べて資料ごとに選ぶ（`renderRecordView`）
 * - 「GitHub」の代わりに、分かるときだけ「パソコン」「モバイル版」と出す（`changeSender.ts`）
 * - 文字列で作るので、DOM の無いテストでも中身を確かめられる
 */

export type ConflictView = "ours" | "theirs";

export const CHOICE_LABELS: Readonly<Record<ConflictChoice, string>> = {
  ours: "この端末の内容",
  theirs: "GitHub の内容",
  both: "両方残す",
};

/** 相手の側の呼び名。分からなければ「GitHub」 */
export type OtherName = ChangeSender | "GitHub";
const choiceLabel = (choice: ConflictChoice, other: OtherName): string => (choice === "theirs" && other !== "GitHub" ? `${other}の内容` : CHOICE_LABELS[choice]);

/** ［GitHub の内容］の確かめ。GitHub で消した話なら、この端末からも消す */
export function theirsQuestion(material: Pick<ConflictMaterial, "path" | "theirs" | "ours">, other: OtherName = "GitHub"): { message: string; yes: string } {
  const label = choiceLabel("theirs", other);
  const into = other === "GitHub" ? "GitHub の内容" : label;
  const what = /\.json$/i.test(material.path) ? "資料" : "話";
  if (!material.theirs.exists) return { message: `GitHub では、この${what}が消されています。\nこの端末からも消します`, yes: "消す" };
  if (!material.ours.exists) return { message: `この端末で消した${what}を、${into}で戻します`, yes: label };
  return { message: `この端末の内容を${other === "GitHub" ? " " : ""}${into}に置き換えます。\nこの端末の内容は消えます`, yes: label };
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

/** 画面に出しても読めない欄（番号・時刻・道具の控え） */
const HIDDEN = new Set(["id", "schemaVersion", "updatedAt", "createdAt", "approvedAt", "decidedAt", "addedAt", "iconSource"]);
const WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  status: FORESHADOW_STATUS_LABELS,
  spoilerLevel: { public: "公開してよい", staff_only: "編集部まで", author_only: "作者だけ" },
};

/** 欄の中身を、読める字の行にする（JSON の記号や英字の欄の名前は出さない） */
export function readableLines(value: unknown, key = ""): string[] {
  if (value === undefined || value === null || value === "") return [];
  if (typeof value === "string") return [WORDS[key]?.[value] ?? value];
  if (typeof value === "number") return [/Chapter$/.test(key) ? `第${value}話` : String(value)];
  if (typeof value === "boolean") return [value ? "はい" : "いいえ"];
  if (Array.isArray(value)) {
    if (value.every((one) => typeof one === "number")) return value.length > 0 ? [value.map((one) => (/[cC]hapters$/.test(key) ? `第${one}話` : String(one))).join("・")] : [];
    return value.flatMap((one) => {
      const lines = readableLines(one, key);
      return lines.length > 0 ? [lines.join("／")] : [];
    });
  }
  return Object.entries(value).flatMap(([inner, one]) => {
    if (HIDDEN.has(inner)) return [];
    const lines = readableLines(one, inner);
    const label = recordFieldNames([inner])[0]!;
    // 呼び名の無い欄は、中身だけ。作者が足した項目は、付けた名前がそのまま鍵になっている
    const name = key === "customFields" ? inner : label === "そのほかの欄" ? "" : label;
    return lines.length > 0 ? [`${name ? `${name}：` : ""}${lines.join("／")}`] : [];
  });
}

const linesOrEmpty = (lines: readonly string[]) => (lines.length > 0 ? lines.map((line) => `<span class="cf-value">${escapeHtml(line)}</span>`).join("") : `<span class="cf-value">（空欄）</span>`);

/** 初めに選んでおく側。この端末が空欄なら、書いてあるほう */
export const firstPicks = (fields: readonly FieldChoice[]): Record<string, FieldSide> => Object.fromEntries(fields.map(({ key, ours, theirs }) => [key, readableLines(ours, key).length === 0 && readableLines(theirs, key).length > 0 ? "theirs" : "ours"]));

/** 違う項目だけを並べ、項目ごとに選ぶ */
export function renderFieldsView(fields: readonly FieldChoice[], picks: Readonly<Record<string, FieldSide>>, other: OtherName): string {
  const items = fields.map((field, at) => {
    const [ours, theirs] = [readableLines(field.ours, field.key), readableLines(field.theirs, field.key)];
    // 出していない欄（番号や時刻）だけが違う：同じ字が並ぶ訳を言う
    const same = ours.join("\n") === theirs.join("\n") ? `<p class="cf-same">画面に表示しない情報が違います</p>` : "";
    const option = (side: FieldSide, name: string, lines: readonly string[]) =>
      `<label class="cf-option"><input type="radio" name="cf-${at}" data-cf-field="${escapeHtml(field.key)}" data-cf-side="${side}"${picks[field.key] === side ? " checked" : ""} /><span><b>${name}</b>${linesOrEmpty(lines)}</span></label>`;
    return `<fieldset class="cf-item"><legend>${escapeHtml(field.label)}</legend>${option("ours", "この端末", ours)}${option("theirs", other, theirs)}${same}</fieldset>`;
  });
  return `${items.join("")}<div class="cf-save"><button class="primary" data-cf-save>選択した内容で保存</button></div>`;
}

/** 項目に分けられない設定資料。両方の中身を読める字で並べ、資料ごとに選ぶ */
export function renderRecordView(material: ConflictMaterial, other: OtherName): string | undefined {
  const kind = materialKindOf(material.path);
  if (!kind) return undefined;
  const sides: string[] = [];
  for (const [name, side] of [["この端末", material.ours], [other, material.theirs]] as const) {
    let lines: string[] = ["削除されています"];
    if (side.exists) {
      try {
        lines = readableLines(JSON.parse(side.text));
      } catch {
        return undefined;
      }
    }
    sides.push(`<div class="cf-option plain"><span><b>${name}</b>${linesOrEmpty(lines)}</span></div>`);
  }
  return `<div class="cf-item">${sides.join("")}</div>${choicesHtml(material, other)}`;
}

const choicesHtml = (material: ConflictMaterial, other: OtherName): string =>
  `<div class="cf-choices">${material.choices.map((choice) => `<button data-cf-choice="${choice}"${choice === "theirs" ? ` class="danger"` : ""}>${choiceLabel(choice, other)}</button>`).join("")}</div>`;

export function renderConflictView(material: ConflictMaterial, view: ConflictView, other: OtherName = "GitHub"): string {
  const tab = (side: ConflictView, label: string) =>
    `<button data-cf-view="${side}" aria-pressed="${view === side}">${label}</button>`;
  const shown = view === "ours" ? material.ours : material.theirs;
  const opposite = view === "ours" ? material.theirs : material.ours;
  const body = shown.exists
    ? `<div class="cf-text" data-side="${view}">${linesHtml(shown.text, opposite.text)}</div>`
    : `<p class="sync-state"><span class="flag warn">消した</span></p>`;
  return `<div class="seg cf-tabs">${tab("ours", "この端末")}${tab("theirs", other)}</div>${body}${choicesHtml(material, other)}`;
}
