/**
 * **本文の書体**（設定 → 表示 → 本文の書体。原稿エディターの欄）。
 *
 * 【決定】2026-11-18 作者の答え「案3 なろう寄り」：**既定はゴシック・16px・行間1.8**（小説家になろうの既定に寄せた）。
 * ［表示］で明朝とゴシックを切り替えられる（明朝は今までどおり取り寄せ。取り寄せていない Android では、明朝を選んでも
 * 端末のゴシックで出る）。見た目の案（4つ）には関わらない：見た目は色と札の形だけを替え、本文の書体は `<html data-body-font>`
 * と CSS の変数（`--font-body`）で決める。端末ごとに覚える（同期しない）
 */

export type BodyFont = "gothic" | "mincho";

export const BODY_FONT_KEY = "novelai.bodyFont";
export const DEFAULT_BODY_FONT: BodyFont = "gothic";

export function parseBodyFont(raw: string | null | undefined): BodyFont {
  return raw === "mincho" || raw === "gothic" ? raw : DEFAULT_BODY_FONT;
}

export function readBodyFont(storage: Pick<Storage, "getItem"> | undefined): BodyFont {
  try {
    return parseBodyFont(storage?.getItem(BODY_FONT_KEY));
  } catch {
    return DEFAULT_BODY_FONT;
  }
}

export function writeBodyFont(storage: Pick<Storage, "setItem"> | undefined, font: BodyFont): void {
  try {
    storage?.setItem(BODY_FONT_KEY, font);
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}

export function applyBodyFont(root: HTMLElement, font: BodyFont): void {
  root.dataset.bodyFont = font;
}

export function renderBodyFontSection(current: BodyFont): string {
  const button = (font: BodyFont, label: string) => `<button data-body-font="${font}" aria-pressed="${current === font}">${label}</button>`;
  return `<section class="menu-section"><h2>本文の書体</h2><div class="seg body-font-choice">${button("gothic", "ゴシック")}${button("mincho", "明朝")}</div></section>`;
}

/**
 * **本文の字の大きさ**（設計書 5.2【決定】2026-10-29「文字の大きさは2本指で広げる・つまむ操作で変える。変えた大きさは端末ごとに覚える」）。
 * 既定は 16px（4.8）。12〜28px に収め、1px 刻み。CSS の変数 `--body-size` に置くので、書体と同じく見た目の案に関わらない
 */
export const BODY_SIZE_KEY = "novelai.bodySize";
export const DEFAULT_BODY_SIZE = 16;
export const MIN_BODY_SIZE = 12;
export const MAX_BODY_SIZE = 28;

export function clampBodySize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_BODY_SIZE;
  return Math.min(MAX_BODY_SIZE, Math.max(MIN_BODY_SIZE, Math.round(size)));
}

export function readBodySize(storage: Pick<Storage, "getItem"> | undefined): number {
  try {
    const raw = storage?.getItem(BODY_SIZE_KEY);
    return raw ? clampBodySize(Number(raw)) : DEFAULT_BODY_SIZE;
  } catch {
    return DEFAULT_BODY_SIZE;
  }
}

export function writeBodySize(storage: Pick<Storage, "setItem"> | undefined, size: number): void {
  try {
    storage?.setItem(BODY_SIZE_KEY, String(clampBodySize(size)));
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}

export function applyBodySize(root: HTMLElement, size: number): void {
  root.style.setProperty("--body-size", `${clampBodySize(size)}px`);
}

/** 2本指の開き具合から大きさを出す（始めの大きさ × いまの指の間 ÷ 始めの指の間） */
export function pinchedSize(startSize: number, startDistance: number, distance: number): number {
  if (startDistance <= 0) return clampBodySize(startSize);
  return clampBodySize((startSize * distance) / startDistance);
}

/** ［表示］の［縮小］［拡大］：1px ずつ（2本指と同じ 12〜28px） */
export function steppedBodySize(size: number, step: 1 | -1): number {
  return clampBodySize(clampBodySize(size) + step);
}

/**
 * **［表示］の「文字の大きさ」**（2026-11-30 作者の答え「表示にも置く」）。2本指で広げる・つまむのと同じ値を使う（端末ごとに覚える）。
 * いまの大きさ・［縮小］［拡大］（1px ずつ）・［標準］（16px）と、選んだ大きさの見本の1行
 */
export function renderBodySizeSection(current: number): string {
  const size = clampBodySize(current);
  const step = (value: 1 | -1, label: string, mark: string, edge: number) =>
    `<button data-body-size-step="${value}" aria-label="${label}"${size === edge ? " disabled" : ""}>${mark}</button>`;
  return `<section class="menu-section"><h2>文字の大きさ</h2><div class="seg body-size-choice">${step(-1, "縮小", "−", MIN_BODY_SIZE)}<output aria-live="polite">${size}px</output>${step(1, "拡大", "＋", MAX_BODY_SIZE)}<button data-body-size-reset aria-pressed="${size === DEFAULT_BODY_SIZE}">標準</button></div><p class="body-size-sample" style="font-size: ${size}px">姉から手紙が届いた。</p><p class="menu-how">話の画面で、原稿の欄を2本指で広げる・つまむのでも変えられます</p></section>`;
}

/**
 * ［表示］の「文字の大きさ」をその場で書き替える（段を作り直さない）。押している釦を消すと、iOS で続けて押した分を取りこぼす
 * （2026-11-30 Mac の iPad シミュレーター 0.2.28：間を空けずに4回押して 16→18）
 */
export function updateBodySizeSection(slot: ParentNode, current: number): void {
  const size = clampBodySize(current);
  const output = slot.querySelector("output");
  if (output) output.textContent = `${size}px`;
  slot.querySelector<HTMLButtonElement>('[data-body-size-step="-1"]')?.toggleAttribute("disabled", size === MIN_BODY_SIZE);
  slot.querySelector<HTMLButtonElement>('[data-body-size-step="1"]')?.toggleAttribute("disabled", size === MAX_BODY_SIZE);
  slot.querySelector("[data-body-size-reset]")?.setAttribute("aria-pressed", String(size === DEFAULT_BODY_SIZE));
  const sample = slot.querySelector<HTMLElement>(".body-size-sample");
  if (sample) sample.style.fontSize = `${size}px`;
}
