import { mountMirror, syncMirrorScroll, TAP_PLACED_EVENT } from "./textareaLongPress";

/**
 * **左の線（既定の textarea）のカーソルの印を、こちらで描く**（iOS の手当て）。
 *
 * 2026-11-19 iPad mini 実機（Mac の B2・作者の画面写真 7:38）：縦書きの textarea で、字は正しい所に入るのに、
 * iPad が描くカーソル（横の短い青線）が1〜2字下のずれた所に出る（シミュレーターでは出ない）。縦書きの試しの A で
 * 同じことがあり、iOS の印を透明にしてこちらで描いて直した（引継ぎ書 36章。`editablePane.ts`）。それに倣う：
 *
 * - 範囲が無く（カーソルだけ）、欄に焦点があるときだけ描く。iOS の印は `caret-color: transparent` で隠す
 * - 位置は、textarea と同じ見た目の写しに「カーソルの前までの字 + 印の字（幅の無い空白）」を入れて読む。読んだらすぐ消す
 * - 縦書きは列を横切る短い線（字の幅）、横書きは行の高さの縦の線
 * - 描き直すのは、選びが変わったとき・打ったとき・送ったとき・大きさが変わったとき（次の描きの前に1回だけ）
 *
 * ちらつかないように（2026-11-20 作者「カーソルの表示がいろんな場所でちらつきます」。引継ぎ書 152章）：
 * - iOS の印は、見張っているあいだずっと透明にする（印を消すたびに透明をやめていたので、範囲の合間に iOS の印が透けた）
 * - 短く押してからこちらが置くまで（`data-tap-pending`）は、端末の置いた所ではなく、こちらが置く所に描く
 *   （端末の置いた所に出てから跳んでいた。置くまで消すと、押してから出るまで空いた。153章）
 * - 動かしたら、点いた所から点滅し直す（消えている時に動くと見えなかった）
 *
 * `shiftOf` は、縦書きの進む向きへのずらし（px）。立てた数字のまわりで、裏の層がよけさせた字と字の間に線を合わせる（`leftTcy.ts`）
 */
export function watchOwnCaret(area: HTMLTextAreaElement, shiftOf: (offset: number) => number = () => 0): () => void {
  const caret = document.createElement("div");
  caret.className = "own-caret textarea-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.hidden = true;
  let frame = 0;

  const host = (): HTMLElement | null => area.parentElement;
  let lastAt = "";
  const hide = () => {
    caret.hidden = true;
    lastAt = "";
  };
  const paint = () => {
    frame = 0;
    const parent = host();
    const pending = area.dataset.tapPending;
    // 指を置いているあいだは描き直さない（端末が置いた所へ1こま描くと、離してからこちらの所へ跳ぶ。`textareaLongPress.ts`）
    // 横書きは iPad の印のままにする（ずれるのは縦書きだけ。写しの折り返しが欄と1字ずつ違い、横書きでは印が字から離れた所に
    // 出た。2026-12-21 作者の iPad・Mac のシミュレーター）。縦書きのときだけ iOS の印を透明にして、こちらで描く
    const own = getComputedStyle(area).writingMode.startsWith("vertical");
    area.classList.toggle("own-caret-shown", own);
    if (!own) return hide();
    if (area.dataset.tapPressing !== undefined && pending === undefined) return;
    const offset = pending !== undefined ? Math.min(Number(pending), area.value.length) : area.selectionStart;
    if (!parent || document.activeElement !== area || (pending === undefined && area.selectionStart !== area.selectionEnd)) return hide();
    if (caret.parentElement !== parent) parent.appendChild(caret);
    if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
    const mirror = mountMirror(area);
    const marker = document.createElement("span");
    marker.textContent = "​";
    mirror.append(area.value.slice(0, offset), marker, area.value.slice(offset));
    syncMirrorScroll(mirror, area);
    const m = marker.getBoundingClientRect();
    const vertical = getComputedStyle(area).writingMode.startsWith("vertical");
    const fontSize = parseFloat(getComputedStyle(area).fontSize) || 16;
    mirror.remove();
    const p = parent.getBoundingClientRect();
    const a = area.getBoundingClientRect();
    // 欄の外（送って見えない所）なら描かない
    const inside = m.right >= a.left - 1 && m.left <= a.right + 1 && m.bottom >= a.top - 1 && m.top <= a.bottom + 1;
    if (!inside) return hide();
    const left = m.left - p.left + parent.scrollLeft;
    const top = m.top - p.top + parent.scrollTop;
    if (vertical) {
      const width = Math.max(m.width, fontSize);
      const center = m.left + m.width / 2 - p.left + parent.scrollLeft;
      Object.assign(caret.style, { left: `${center - width / 2}px`, top: `${top + shiftOf(offset)}px`, width: `${width}px`, height: "2px" });
    } else {
      Object.assign(caret.style, { left: `${left}px`, top: `${top}px`, width: "2px", height: `${Math.max(m.height, fontSize)}px` });
    }
    const at = `${caret.style.left},${caret.style.top}`;
    if (at !== lastAt) {
      // 点いた所から点滅し直す
      caret.style.animation = "none";
      void caret.offsetWidth;
      caret.style.animation = "";
    }
    lastAt = at;
    caret.hidden = false;
  };
  const refresh = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };
  const onSelectionChange = () => {
    if (document.activeElement === area) refresh();
  };
  const onBlur = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    hide();
  };
  document.addEventListener("selectionchange", onSelectionChange);
  area.addEventListener("input", refresh);
  area.addEventListener("focus", refresh);
  area.addEventListener("blur", onBlur);
  area.addEventListener("scroll", refresh);
  area.addEventListener("keyup", refresh);
  area.addEventListener("pointerup", refresh);
  area.addEventListener("compositionupdate", refresh);
  area.addEventListener("compositionend", refresh);
  area.addEventListener(TAP_PLACED_EVENT, refresh);
  const resize = new ResizeObserver(refresh);
  resize.observe(area);
  // 縦書き⇔横書きを替えたら、どちらの印を出すかを決め直す
  const flip = new MutationObserver(refresh);
  flip.observe(area, { attributes: true, attributeFilter: ["class", "style"] });
  window.visualViewport?.addEventListener("resize", refresh);
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    flip.disconnect();
    document.removeEventListener("selectionchange", onSelectionChange);
    area.removeEventListener("input", refresh);
    area.removeEventListener("focus", refresh);
    area.removeEventListener("blur", onBlur);
    area.removeEventListener("scroll", refresh);
    area.removeEventListener("keyup", refresh);
    area.removeEventListener("pointerup", refresh);
    area.removeEventListener("compositionupdate", refresh);
    area.removeEventListener("compositionend", refresh);
    area.removeEventListener(TAP_PLACED_EVENT, refresh);
    window.visualViewport?.removeEventListener("resize", refresh);
    area.classList.remove("own-caret-shown");
    caret.remove();
  };
}
