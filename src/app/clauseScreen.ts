import type { ClauseEdit } from "./clauseEdit";
import { escapeHtml } from "./menuScreen";

/**
 * **選択変換の全画面**（作者 2026-12-27 の案。絵は `docs/試作/選択変換の案/1_全画面で選ぶ.png`）。
 *
 * - 文節を上へ弾く（押すだけでもよい）と、下に候補が並ぶ
 * - 文節をなぞると、なぞった分がひらがなに戻って1つになり、離すと変換し直す
 * - 縦で書いているときは、全画面も縦書き（作者 2026-12-27）。字は右から、候補は左へ並ぶ。なぞるのは上下なので、弾くのは候補のある左（右でもよい）
 * - 選んでいる文節の読みをなぞると、その範囲で区切り直す
 *
 * 焦点は原稿の欄に残す（欄から離れると、打っている途中の字が確定する）。端末の［戻る］は［戻る］を押すのと同じ（`hardwareBack.ts`）
 */
export function openClauseScreen(edit: () => ClauseEdit | undefined, done: (commit: boolean) => void, vertical = false): { paint(): void; close(): void } {
  const screen = document.createElement("div");
  screen.className = `dialog-backdrop clause-screen${vertical ? " vertical" : ""}`;
  screen.setAttribute("role", "dialog");
  screen.setAttribute("aria-modal", "true");
  screen.setAttribute("aria-label", "選択変換");
  const hint = `<p class="clause-hint">${vertical ? "左" : "上"}へ弾く：候補　／　なぞる：範囲を選び直す</p>`;
  screen.innerHTML =
    '<div class="clause-body"><div class="clause-line"></div><div class="clause-reading" aria-label="読み"></div>' +
    // 縦書きでは、説明の行が候補の幅を取るので、下へ出す
    `${vertical ? "" : hint}<div class="clause-items"></div></div>${vertical ? hint : ""}` +
    '<div class="clause-actions"><button type="button" tabindex="-1" data-answer="no">戻る</button><button type="button" tabindex="-1" data-answer="yes">確定</button></div>';
  const line = screen.querySelector<HTMLElement>(".clause-line")!;
  const reading = screen.querySelector<HTMLElement>(".clause-reading")!;
  const items = screen.querySelector<HTMLElement>(".clause-items")!;
  /** なぞっている途中。`part` は文節、`kana` は読みの字の番号 */
  let drag: { kind: "part" | "kana"; id: number; from: number; to: number; x: number; y: number; moved: boolean; flicked: boolean } | undefined;

  const paint = () => {
    const now = edit();
    if (!now) return;
    const [a, b] = drag?.moved ? [Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)] : [-1, -1];
    const parts = drag?.kind === "part";
    // 長い文は字を小さくして、候補の場所を残す
    line.classList.toggle("long", now.text.length > 24);
    line.innerHTML = now.clauses
      .map((clause, i) => {
        const kana = parts && i >= a && i <= b;
        return `<button type="button" tabindex="-1" data-part="${i}" aria-pressed="${i === now.focus}"${kana ? ' class="kana"' : ""}>${escapeHtml(kana ? clause.reading : clause.text)}</button>`;
      })
      .join("");
    reading.innerHTML = [...(now.clauses[now.focus]?.reading ?? "")].map((ch, i) => `<span data-kana="${i}"${!parts && i >= a && i <= b ? ' class="kana"' : ""}>${escapeHtml(ch)}</span>`).join("");
    const shown = now.clauses[now.focus]?.text;
    items.innerHTML = now.items.map((text) => `<button type="button" tabindex="-1" data-item="${escapeHtml(text)}" aria-pressed="${text === shown}">${escapeHtml(text)}</button>`).join("");
  };
  /** 指の下（描き直すと要素が替わるので、毎回その場の要素で引く） */
  const under = (x: number, y: number, kind: "part" | "kana"): number | undefined => {
    const box = kind === "part" ? line : reading;
    // 指が行（列）から少し外れても拾う。何行かあるときは、いちばん近い行の物
    let best: { el: HTMLElement; off: number } | undefined;
    for (const el of box.children) {
      const r = el.getBoundingClientRect();
      const [along, across] = vertical ? [[y, r.top, r.bottom], [x, r.left, r.right]] : [[x, r.left, r.right], [y, r.top, r.bottom]];
      if (along[0]! < along[1]! || along[0]! >= along[2]!) continue;
      const off = Math.max(0, across[1]! - across[0]!, across[0]! - across[2]!);
      if (off < 30 && (!best || off < best.off)) best = { el: el as HTMLElement, off };
    }
    const value = best?.el.dataset[kind];
    return value === undefined ? undefined : Number(value);
  };

  // 欄の焦点を外さない。候補の列は指で送れるように、止めずに残す
  screen.addEventListener("mousedown", (event) => event.preventDefault());
  screen.addEventListener("pointerdown", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-part], [data-kana]");
    if (!target || drag) return;
    event.preventDefault();
    const kind = target.dataset.part !== undefined ? "part" : "kana";
    const from = Number(target.dataset[kind]);
    drag = { kind, id: event.pointerId, from, to: from, x: event.clientX, y: event.clientY, moved: false, flicked: false };
    screen.setPointerCapture(event.pointerId);
  });
  screen.addEventListener("pointermove", (event) => {
    if (!drag || drag.id !== event.pointerId || drag.flicked) return;
    const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y];
    if (!drag.moved && drag.kind === "part" && (vertical ? Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy) : dy < -24 && -dy > Math.abs(dx))) {
      drag.flicked = true;
      return;
    }
    // なぞり始めると字がひらがなに替わって幅が動くので、隣へ入るまでは替えない
    const to = under(event.clientX, event.clientY, drag.kind);
    if (to === undefined || to === drag.to) return;
    drag.to = to;
    drag.moved = true;
    paint();
  });
  const end = (event: PointerEvent, keep: boolean) => {
    if (!drag || drag.id !== event.pointerId) return;
    const { kind, from, to, moved } = drag;
    drag = undefined;
    const now = edit();
    if (!keep || !now) return paint();
    if (kind === "part") {
      if (moved && from !== to) void now.merge(from, to);
      else now.focusOn(from);
    } else if (moved) void now.recut(Math.min(from, to), Math.max(from, to) + 1);
    paint();
  };
  screen.addEventListener("pointerup", (event) => end(event, true));
  screen.addEventListener("pointercancel", (event) => end(event, false));
  screen.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-item], [data-answer]");
    if (!button) return;
    if (button.dataset.item !== undefined) return edit()?.choose(button.dataset.item);
    done(button.dataset.answer === "yes");
  });
  document.body.append(screen);
  paint();
  return { paint, close: () => screen.remove() };
}
