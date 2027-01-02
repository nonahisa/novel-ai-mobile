import { describe, expect, it } from "vitest";
import { PULL_MAX_OFFSET_PX, PULL_READY_PX, pullAngle, pullOffset, pullStage, refreshWorks, type RefreshDeps } from "../src/app/pullRefresh";
import type { SyncOutcome } from "../src/platform/workSyncRun";

/**
 * 作品の一覧を下へ引っぱって最新にする（2026-11-29 作者「作品タブで下にスライドさせたら、状況を最新化したりできないでしょうか？」）。
 * GitHub とつないだ作品だけ、いまの［取ってくる］と同じ取り方で取ってきて、結果を1行にする
 */
function deps(outcomes: Record<string, SyncOutcome | Error>, over: Partial<RefreshDeps> = {}): RefreshDeps & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    listRepos: async () => Object.keys(outcomes),
    token: async () => "gho_tukurimono",
    fetchOne: async (root) => {
      asked.push(root);
      const outcome = outcomes[root]!;
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
    canRun: () => true,
    ...over,
  };
}

describe("pullStage", () => {
  it("引いた長さで、引いている・離せば取る・何もしないを分ける", () => {
    expect(pullStage(0)).toBe("idle");
    expect(pullStage(-20)).toBe("idle");
    expect(pullStage(PULL_READY_PX - 1)).toBe("pulling");
    expect(pullStage(PULL_READY_PX)).toBe("ready");
  });
});

describe("pullOffset・pullAngle（一覧が下がって回る印。2026-12-06 作者「ちょっと下がってぐるぐる回り出すUI」）", () => {
  it("一覧は指の半分ほどついて下がり、引きすぎても決まった長さで止まる", () => {
    expect(pullOffset(0)).toBe(0);
    expect(pullOffset(-30)).toBe(0);
    expect(pullOffset(40)).toBe(22);
    expect(pullOffset(PULL_READY_PX)).toBeGreaterThan(0);
    expect(pullOffset(PULL_READY_PX)).toBeLessThan(PULL_READY_PX);
    expect(pullOffset(1000)).toBe(PULL_MAX_OFFSET_PX);
  });
  it("印は引くほど回り、一回りで頭に戻る", () => {
    expect(pullAngle(0)).toBe(0);
    expect(pullAngle(10)).toBe(40);
    expect(pullAngle(90)).toBe(0);
    expect(pullAngle(100)).toBe(40);
  });
});

describe("refreshWorks", () => {
  it("GitHub とつないだ作品が無ければ、取りに行かず何も言わない（札と字数は出し直す）", async () => {
    const d = deps({});
    expect(await refreshWorks(d)).toEqual({ message: undefined, failures: [] });
  });

  it("サインインしていなければ取りに行かず、1行で知らせる", async () => {
    const d = deps({ "同期試験_確認用": { kind: "up_to_date" } }, { token: async () => undefined });
    expect((await refreshWorks(d)).message).toBe("GitHub にサインインしていないため、受信していません");
    expect(d.asked).toEqual([]);
  });

  it("新しい分を取り込んだ作品があれば、その数", async () => {
    const d = deps({ a: { kind: "fetched", taken: 1, kept: 0 }, b: { kind: "up_to_date" }, c: { kind: "fetched", taken: 2, kept: 0 } });
    expect((await refreshWorks(d)).message).toBe("2作品を受信しました");
    expect(d.asked).toEqual(["a", "b", "c"]);
  });

  it("どれも新しい分が無ければそう言う", async () => {
    expect((await refreshWorks(deps({ a: { kind: "up_to_date" } }))).message).toBe("新しい変更はありません");
  });

  it("両方で書き換えた話があれば、それをいちばん先に言う（札の「競合」を押して選ぶ）", async () => {
    const d = deps({ a: { kind: "fetched", taken: 1, kept: 0 }, b: { kind: "conflicts", paths: ["本文/第1話.txt"] } });
    expect((await refreshWorks(d)).message).toBe("この端末と GitHub の両方で変更された内容があります。作品の一覧の「競合」を押して選んでください");
  });

  it("通信できなければ、前の札のまま1行だけ（失敗の記録には残す）", async () => {
    const result = await refreshWorks(deps({ a: { kind: "failed", reason: "offline" }, b: new Error("つながらない") }));
    expect(result.message).toBe("通信できないため、更新していません");
    expect(result.failures).toHaveLength(2);
  });

  it("一部だけ取れなかったら、取れた分のあとに数を添える", async () => {
    const result = await refreshWorks(deps({ a: { kind: "fetched", taken: 1, kept: 0 }, b: { kind: "failed", reason: "no_access" } }));
    expect(result.message).toBe("1作品を受信しました。取れなかった作品：1");
    expect(result.failures).toEqual([{ root: "b", text: "この作品のリポジトリを開けません。リポジトリの名前と、サインインした GitHub のアカウントを確認してください。", kind: "no_access" }]);
  });

  it("サインインし直しが要るなら、その1行", async () => {
    expect((await refreshWorks(deps({ a: { kind: "failed", reason: "sign_in_again" } }))).message).toBe("GitHub にサインインし直してください。");
  });

  it("途中で原稿を開いたら、次の作品へは進まない", async () => {
    let open = false;
    const d = deps({ a: { kind: "up_to_date" }, b: { kind: "up_to_date" } }, {});
    const fetchOne = d.fetchOne;
    d.fetchOne = async (root, token) => {
      const outcome = await fetchOne(root, token);
      open = true;
      return outcome;
    };
    d.canRun = () => !open;
    await refreshWorks(d);
    expect(d.asked).toEqual(["a"]);
  });
});
