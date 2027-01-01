import { describe, expect, it } from "vitest";
import { createSharedCount } from "../src/platform/sharedCount";

function setup() {
  const waiting: { repo: string; done: (value: number) => void; fail: (error: Error) => void }[] = [];
  const shared = createSharedCount<number>((repo) => new Promise((done, fail) => waiting.push({ repo, done, fail })));
  return { shared, waiting };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createSharedCount", () => {
  it("数えている途中に頼まれたら、新しく数えずにその結果を使う。ほかの書庫は別に数える", async () => {
    const { shared, waiting } = setup();
    const all = [shared.count("novels"), shared.count("novels"), shared.count("灯台守")];
    expect(waiting.map((one) => one.repo)).toEqual(["novels", "灯台守"]);
    waiting[0]!.done(3);
    waiting[1]!.done(1);
    expect(await Promise.all(all)).toEqual([3, 3, 1]);
  });

  it("終わった結果は覚えない", async () => {
    const { shared, waiting } = setup();
    const first = shared.count("novels");
    waiting[0]!.done(1);
    await first;
    void shared.count("novels");
    expect(waiting).toHaveLength(2);
  });

  it("途中で中が書き換わったら古い結果を使わず、済んでから1回だけ数え直す", async () => {
    const { shared, waiting } = setup();
    const first = shared.count("novels");
    shared.touch("novels/港/本文/第1話.txt");
    const second = shared.count("novels");
    const third = shared.count("novels");
    expect(waiting).toHaveLength(1);
    waiting[0]!.done(0);
    expect(await first).toBe(0);
    await settle();
    expect(waiting).toHaveLength(2);
    waiting[1]!.done(1);
    expect(await Promise.all([second, third])).toEqual([1, 1]);
  });

  it("数え直しの途中でまた書き換わったら、そのあとに頼まれた分はもう1回数える", async () => {
    const { shared, waiting } = setup();
    void shared.count("novels");
    shared.touch("");
    void shared.count("novels");
    waiting[0]!.done(0);
    await settle();
    shared.touch("novels");
    const last = shared.count("novels");
    waiting[1]!.done(1);
    await settle();
    waiting[2]!.done(2);
    expect(await last).toBe(2);
  });

  it("よその書き換えと、名前が前で同じなだけの書庫では数え直さない", () => {
    const { shared, waiting } = setup();
    const first = shared.count("novels");
    shared.touch("novels2/港/001.txt");
    expect(shared.count("novels")).toBe(first);
    expect(waiting).toHaveLength(1);
  });

  it("数えに失敗しても、待っていた分は数え直せる", async () => {
    const { shared, waiting } = setup();
    const first = shared.count("novels");
    shared.touch("novels");
    const second = shared.count("novels");
    waiting[0]!.fail(new Error("読み込めません"));
    await expect(first).rejects.toThrow("読み込めません");
    await settle();
    waiting[1]!.done(2);
    expect(await second).toBe(2);
  });
});
