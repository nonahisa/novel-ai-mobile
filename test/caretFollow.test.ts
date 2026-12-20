import { describe, expect, it } from "vitest";
import { createCaretFollow, SETTLE_MS } from "../src/app/caretFollow";

function setup() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const view: { shown: boolean | undefined } = { shown: true };
  const read: boolean[] = [];
  const follow = createCaretFollow({
    shown: () => view.shown,
    reading: (byHand) => read.push(byHand),
    setTimer: (fn, ms) => {
      timers.set(next, { at: now + ms, fn });
      return next++;
    },
    clearTimer: (id) => timers.delete(id),
  });
  const wait = (ms: number) => {
    now += ms;
    for (const [id, t] of [...timers]) if (t.at <= now) (timers.delete(id), t.fn());
  };
  const tap = () => (follow.down(), follow.up());
  const sweep = () => (follow.down(), follow.moved(), follow.scrolled());
  return { follow, view, read, wait, tap, sweep };
}

describe("createCaretFollow（大きさが変わったとき、カーソルの所を見せ直してよいか）", () => {
  it("触るまでは見せ直さない。押したら、何秒たっても見せ直す", () => {
    const { follow, wait, tap } = setup();
    expect(follow.on).toBe(false);
    tap();
    wait(60_000);
    expect(follow.on).toBe(true);
  });
  it("指で送ったら、その場で見せ直さない側へ。カーソルが外のまま止まれば、そのまま", () => {
    const { follow, view, wait, tap, sweep } = setup();
    tap();
    view.shown = false;
    sweep();
    expect(follow.on).toBe(false);
    wait(SETTLE_MS);
    expect(follow.on).toBe(false);
  });
  it("送ってもカーソルが見えていれば、止まったら見せ直す側へ戻る", () => {
    const { follow, wait, tap, sweep } = setup();
    tap();
    sweep();
    expect(follow.on).toBe(false);
    wait(SETTLE_MS);
    expect(follow.on).toBe(true);
  });
  it("送ったあと行を押せば、見せ直す側へ（送りの止まりを待たない。前の見直しも取り消す）", () => {
    const { follow, view, wait, tap, sweep } = setup();
    view.shown = false;
    sweep();
    tap();
    expect(follow.on).toBe(true);
    wait(SETTLE_MS);
    expect(follow.on).toBe(true);
  });
  it("送った指を離しただけでは、押したことにしない", () => {
    const { follow, view, wait, tap, sweep } = setup();
    tap();
    view.shown = false;
    sweep();
    follow.up();
    expect(follow.on).toBe(false);
    wait(SETTLE_MS);
    expect(follow.on).toBe(false);
  });
  it("指が少しぶれただけ（送られていない）なら、押したこと", () => {
    const { follow } = setup();
    follow.down();
    follow.moved();
    follow.up();
    expect(follow.on).toBe(true);
  });
  it("指でない送り（読み上げの追いかけなど）は、止まってから見て決める。決められなければ前のまま", () => {
    const { follow, view, wait, tap } = setup();
    tap();
    view.shown = undefined;
    follow.scrolled();
    wait(SETTLE_MS);
    expect(follow.on).toBe(true);
    view.shown = false;
    follow.scrolled();
    expect(follow.on).toBe(true);
    wait(SETTLE_MS);
    expect(follow.on).toBe(false);
  });
  it("指の送りが止まったあとの、指でない送り（端末の分）では、すぐには読んでいる側へ移らない", () => {
    const { follow, wait, tap, sweep } = setup();
    tap();
    sweep();
    wait(SETTLE_MS);
    expect(follow.on).toBe(true);
    follow.scrolled();
    expect(follow.on).toBe(true);
  });
  it("指の送りが止まって離れていれば、読んでいる所を覚えてもらう（指の分か、そうでない送りかを伝える）", () => {
    const { follow, view, read, wait, tap, sweep } = setup();
    tap();
    view.shown = false;
    sweep();
    expect(read).toEqual([]);
    wait(SETTLE_MS);
    expect(read).toEqual([true]);
    // そのあとの、大きさが変わったための送り
    follow.scrolled();
    wait(SETTLE_MS);
    expect(read).toEqual([true, false]);
  });
  it("離れて読んでいるあいだは、指でない送りのあとでカーソルがたまたま見えても、読んでいる側のまま", () => {
    const { follow, view, wait, tap, sweep } = setup();
    tap();
    view.shown = false;
    sweep();
    wait(SETTLE_MS);
    view.shown = true;
    follow.scrolled();
    wait(SETTLE_MS);
    expect(follow.on).toBe(false);
    // 指で送って見える所へ戻れば、いる側へ
    sweep();
    wait(SETTLE_MS);
    expect(follow.on).toBe(true);
  });
  it("カーソルが見えている・行を押したなら、読んでいる所は覚えない", () => {
    const { view, read, wait, tap, sweep } = setup();
    sweep();
    wait(SETTLE_MS);
    view.shown = false;
    sweep();
    tap();
    wait(SETTLE_MS);
    expect(read).toEqual([]);
  });
  it("全部選んでカーソルが外の終わりにあれば見せ直さない。打てば戻る", () => {
    const { follow, view, wait, tap } = setup();
    tap();
    view.shown = false;
    follow.ranged();
    wait(SETTLE_MS);
    expect(follow.on).toBe(false);
    follow.typed();
    expect(follow.on).toBe(true);
  });
});
