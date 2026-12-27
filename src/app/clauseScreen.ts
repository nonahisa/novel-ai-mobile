import type { ClauseEdit } from "./clauseEdit";
import { escapeHtml } from "./menuScreen";

/**
 * **選択変換の全画面**（作者 2026-12-27 の案。絵は `docs/試作/選択変換の案/1_全画面で選ぶ.png`）。
 *
 * - 文節を上へ弾く（押すだけでもよい）と、下に候補が並ぶ
 * - 文節をなぞると、なぞった分がひらがなに戻って1つになり、離すと変換し直す
 * - 選んでいる文節の読みをなぞると、その範囲で区切り直す
 *
 * 焦点は原稿の欄に残す（欄から離れると、打っている途中の字が確定する）。端末の［戻る］は［戻る］を押すのと同じ（`hardwareBack.ts`）
 */
export function openClauseScreen(edit: () => ClauseEdit | undefined, done: (commit: boolean) => void): { paint(): void; close(): void } {
  const screen = document.createElement("div");
  screen.className = "dialog-backdrop clause-screen";
  screen.setAttribute("role", "dialog");
  screen.setAttribute("aria-modal", "true");
  screen.setAttribute("aria-label", "選択変換");
  screen.innerHTML =
    '<div class="clause-line"></div><div class="clause-reading" aria-label="読み"></div>' +
    '<p class="clause-hint">上へ弾く：候補　／　なぞる：範囲を選び直す</p><div class="clause-items"></div>' +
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
    const hit = [...box.children].find((el) => {
      const r = el.getBoundingClientRect();
      return x >= r.left && x < r.right && y >= r.top - 30 && y < r.bottom + 30;
    }) as HTMLElement | undefined;
    const value = hit?.dataset[kind];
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
    if (!drag.moved && drag.kind === "part" && dy < -24 && -dy > Math.abs(dx)) {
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
