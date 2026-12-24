import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { whenSettled } from "../src/app/compositionSettle";

/** 変換が終わるまで待つ（引継ぎ書 367章） */
class Doc extends EventTarget {
  visibilityState = "visible";
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(composing = true) {
  const host = new EventTarget();
  const doc = new Doc();
  const state = { composing, gone: false, done: false };
  void whenSettled(host, () => state.composing, () => state.gone, doc as unknown as Document).then(() => (state.done = true));
  return { host, doc, state };
}

test("変換していなければすぐ済む。変換中は、どれだけ経っても済まない", async () => {
  const idle = setup(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(idle.state.done).toBe(true);
  const busy = setup();
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(busy.state.done).toBe(false);
});
test("確定したら済む。すぐ次の変換が始まっていたら待ち続ける", async () => {
  const { host, state } = setup();
  host.dispatchEvent(new Event("compositionend")); // 続けて変換中
  await vi.advanceTimersByTimeAsync(1);
  expect(state.done).toBe(false);
  state.composing = false;
  host.dispatchEvent(new Event("compositionend"));
  await vi.advanceTimersByTimeAsync(1);
  expect(state.done).toBe(true);
});
test("終わりの知らせが来なくても、焦点が外れた・裏に回った・話を離れたら済む", async () => {
  for (const how of ["焦点", "裏", "離れた"]) {
    const { host, doc, state } = setup();
    if (how === "焦点") host.dispatchEvent(new Event("focusout"));
    if (how === "裏") {
      doc.visibilityState = "hidden";
      doc.dispatchEvent(new Event("visibilitychange"));
    }
    if (how === "離れた") state.gone = true;
    await vi.advanceTimersByTimeAsync(600);
    expect(state.done, how).toBe(true);
  }
});
