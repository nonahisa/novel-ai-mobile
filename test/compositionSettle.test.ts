import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stillComposing, trackCommitting, waitCommitted, whenSettled } from "../src/app/compositionSettle";

/** 変換が終わるまで待つ（引継ぎ書 367章） */
class Doc extends EventTarget {
  visibilityState = "visible";
  activeElement: unknown = "欄";
}
class Host extends EventTarget {
  contains = (element: unknown) => element === "欄";
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(composing = true) {
  const host = new Host();
  const doc = new Doc();
  const state = { composing, gone: false, done: false };
  void whenSettled(host as unknown as Node, () => state.composing, () => state.gone, () => false, doc as unknown as Document).then(() => (state.done = true));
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
  await vi.advanceTimersByTimeAsync(60);
  expect(state.done).toBe(false);
  state.composing = false;
  host.dispatchEvent(new Event("compositionend"));
  await vi.advanceTimersByTimeAsync(60);
  expect(state.done).toBe(true);
});
test("終わりの知らせが来なくても、焦点が外れた・裏に回った・話を離れたら済む", async () => {
  for (const how of ["焦点", "裏", "離れた"]) {
    const { host, doc, state } = setup();
    if (how === "焦点") {
      doc.activeElement = undefined;
      host.dispatchEvent(new Event("focusout"));
    }
    if (how === "裏") {
      doc.visibilityState = "hidden";
      doc.dispatchEvent(new Event("visibilitychange"));
    }
    if (how === "離れた") state.gone = true;
    await vi.advanceTimersByTimeAsync(600);
    expect(state.done, how).toBe(true);
  }
});
test("印だけが残ったまま焦点が外れている・裏に回っているなら、次に待つときも、すぐ済む", async () => {
  for (const how of ["焦点", "裏"]) {
    const doc = new Doc();
    if (how === "焦点") doc.activeElement = undefined;
    else doc.visibilityState = "hidden";
    let done = false;
    void whenSettled(new Host() as unknown as Node, () => true, () => false, () => false, doc as unknown as Document).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done, how).toBe(true);
  }
});
test("確定の直後に待ち始めても、確定した字が本文へ入りきるまで済まない。焦点が外れても同じ", async () => {
  for (const focused of [true, false]) {
    const host = new Host() as unknown as HTMLElement;
    const doc = new Doc() as unknown as Document;
    if (!focused) (doc as unknown as Doc).activeElement = undefined;
    const committing = trackCommitting(host);
    host.dispatchEvent(new Event("compositionend"));
    expect(stillComposing(host, () => false, committing, doc)).toBe(true);
    let done = false;
    void whenSettled(host, () => false, () => false, committing, doc).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(20);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(done).toBe(true);
    expect(stillComposing(host, () => false, committing, doc)).toBe(false);
  }
});
test("話を離れるとき：合図が焦点より遅れて来ても待つ。来なければ 0.4秒で「まだ変換中」と答える。変換していなければすぐ", async () => {
  const host = new Host() as unknown as HTMLElement;
  const committing = trackCommitting(host);
  let composing = true;
  let answer: boolean | undefined;
  void waitCommitted(() => composing, committing).then((value) => (answer = value));
  await vi.advanceTimersByTimeAsync(30);
  expect(answer).toBeUndefined();
  composing = false;
  host.dispatchEvent(new Event("compositionend"));
  await vi.advanceTimersByTimeAsync(30);
  expect(answer).toBeUndefined(); // 字が入りきるまで
  await vi.advanceTimersByTimeAsync(60);
  expect(answer).toBe(true);

  let late: boolean | undefined;
  void waitCommitted(() => true, () => false).then((value) => (late = value));
  await vi.advanceTimersByTimeAsync(500);
  expect(late).toBe(false);
  let idle = false;
  void waitCommitted(() => false, () => false).then(() => (idle = true));
  await vi.advanceTimersByTimeAsync(0);
  expect(idle).toBe(true);
});
