import { escapeHtml } from "./menuScreen";

/**
 * **明るさ（明るい表示・暗い表示）を選ぶ**（設定 → 表示 → 明るさ。2026-12-06 作者の答え「アプリの中にも切り替えを
 * （端末に合わせる／明るい／暗い）」。母艦経由）。端末ごとに覚える（同期しない）。既定は端末の設定に合わせる（いままでどおり）。
 *
 * 暗い色は CSS の `@media (prefers-color-scheme: dark)` に書いてある（`style.css`・`looks.css`・用語の色の `termHighlight.ts`）。
 * 色を2か所に写さないため、選んだときは**その media の条件だけを書き換える**：暗いなら `all`（いつも効く）、明るいなら `not all`
 * （効かない）、端末に合わせるなら元の条件へ戻す。あとから足される `<style>`（用語の色）にも当てる。
 * あわせて `<html>` の `color-scheme` を替え、入力欄・選びの窓など端末が描く部品の色もそろえる。
 */
export type ColorScheme = "system" | "light" | "dark";

export const COLOR_SCHEME_KEY = "novelai.colorScheme";

export const COLOR_SCHEMES: readonly { id: ColorScheme; label: string }[] = [
  { id: "system", label: "端末の設定" },
  { id: "light", label: "明るい" },
  { id: "dark", label: "暗い" },
];

export function parseColorScheme(raw: string | null | undefined): ColorScheme {
  return raw === "light" || raw === "dark" ? raw : "system";
}

export function readColorScheme(storage: Pick<Storage, "getItem"> | undefined): ColorScheme {
  try {
    return parseColorScheme(storage?.getItem(COLOR_SCHEME_KEY));
  } catch {
    return "system";
  }
}

export function writeColorScheme(storage: Pick<Storage, "setItem" | "removeItem"> | undefined, scheme: ColorScheme): void {
  try {
    if (scheme === "system") storage?.removeItem(COLOR_SCHEME_KEY);
    else storage?.setItem(COLOR_SCHEME_KEY, scheme);
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}

const DARK_QUERY = /prefers-color-scheme\s*:\s*dark/;
/** 書き換える前の media の条件（端末に合わせるときに戻す） */
const originals = new WeakMap<CSSMediaRule, string>();

/** 暗い色の media の条件を、選んだ明るさに合わせる（入れ子の規則もたどる） */
function rewriteRules(rules: CSSRuleList, scheme: ColorScheme): void {
  for (const rule of Array.from(rules)) {
    if (typeof CSSMediaRule !== "undefined" && rule instanceof CSSMediaRule) {
      const original = originals.get(rule) ?? rule.media.mediaText;
      if (DARK_QUERY.test(original)) {
        if (!originals.has(rule)) originals.set(rule, original);
        const wanted = scheme === "dark" ? "all" : scheme === "light" ? "not all" : original;
        if (rule.media.mediaText !== wanted) rule.media.mediaText = wanted;
      }
    }
    const inner = (rule as CSSGroupingRule).cssRules;
    if (inner) rewriteRules(inner, scheme);
  }
}

function rewriteSheets(doc: Document, scheme: ColorScheme): void {
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // 外から読んだ規則は読めない（このアプリには無い）
    }
    rewriteRules(rules, scheme);
  }
}

let current: ColorScheme = "system";
let watching = false;

/** 明るさを当てる。あとから足される `<style>` にも当て続ける */
export function applyColorScheme(doc: Document, scheme: ColorScheme): void {
  current = scheme;
  const root = doc.documentElement;
  if (scheme === "system") {
    delete root.dataset.scheme;
    root.style.removeProperty("color-scheme");
  } else {
    root.dataset.scheme = scheme;
    root.style.setProperty("color-scheme", scheme);
  }
  rewriteSheets(doc, scheme);
  if (!watching && typeof MutationObserver !== "undefined") {
    watching = true;
    new MutationObserver(() => rewriteSheets(doc, current)).observe(doc.head, { childList: true, subtree: true, characterData: true });
  }
}

/** 表示の画面の「明るさ」 */
export function renderColorSchemeSection(currentScheme: ColorScheme): string {
  const buttons = COLOR_SCHEMES.map(
    (scheme) => `<button data-scheme-choice="${scheme.id}" aria-pressed="${scheme.id === currentScheme}">${escapeHtml(scheme.label)}</button>`
  ).join("");
  return `<section class="menu-section"><h2>明るさ</h2><div class="seg scheme-choice">${buttons}</div></section>`;
}
