import { describe, expect, it } from "vitest";
import { syncAllWorks, type SyncAllDeps } from "../src/app/syncAll";
import type { SyncOutcome } from "../src/platform/workSyncRun";

/**
 * **全体同期**（2026-12-03 作者「上のバーに全体同期のボタン」。引継ぎ書 247章）。GitHub とつないだ作品（書庫も1つ）を
 * 1つずつ、受信してから送信する。受信で競合が出た作品・受信できなかった作品は送らない。結果は1行
 */
function deps(
  fetched: Record<string, SyncOutcome | Error>,
  sent: Record<string, SyncOutcome | Error> = {},
  over: Partial<SyncAllDeps> = {}
): SyncAllDeps & { asked: string[] } {
  const asked: string[] = [];
  const answer = (table: Record<string, SyncOutcome | Error>, root: string): SyncOutcome => {
    const outcome = table[root] ?? { kind: "nothing_to_push" };
    if (outcome instanceof Error) throw outcome;
    return outcome;
  };
  return {
    asked,
    listRepos: async () => Object.keys(fetched),
    token: async () => "gho_tukurimono",
    fetchOne: async (root) => {
      asked.push(`受信:${root}`);
      return answer(fetched, root);
    },
    sendOne: async (root) => {
      asked.push(`送信:${root}`);
      return answer(sent, root);
    },
    unsent: async () => ({ deleted: 0, state: undefined }),
    canRun: () => true,
    ...over,
  };
}

describe("syncAllWorks", () => {
  it("受信の失敗に「送れませんでした」と言わず、続きでない版・確かめられない版の作品は送らない", async () => {
    const d = deps({ 甲: new Error("分からない失敗"), 乙: { kind: "failed", reason: "no_access", receiving: true }, 丙: { kind: "rewritten" }, 丁: { kind: "unchecked" } });
    const texts = (await syncAllWorks(d)).failures.map((one) => one.text);
    expect(texts).toHaveLength(4);
    expect(texts[0]).toContain("受信できませんでした");
    expect(texts[1]).toContain("開けません");
    expect(texts[2]).toContain("続きになっていない");
    expect(texts[3]).toContain("確認できなかった");
    expect(d.asked.filter((one) => one.startsWith("送信"))).toEqual([]);
  });

  it("サインインしていなければ何もせず、サインインの画面へ回す", async () => {
    const d = deps({ 灯台守: { kind: "up_to_date" } }, {}, { token: async () => undefined });
    expect(await syncAllWorks(d)).toEqual({ signIn: true, message: undefined, failures: [] });
    expect(d.asked).toEqual([]);
  });

  it("GitHub とつないだ作品が無ければ、そう1行", async () => {
    expect((await syncAllWorks(deps({}))).message).toBe("GitHub と連携した作品はありません");
  });

  it("作品ごとに受信してから送信する。受け取った数と送った数を1行に", async () => {
    const d = deps(
      { 灯台守: { kind: "fetched", taken: 2, kept: 0 }, 書庫: { kind: "up_to_date" }, 雨の駅: { kind: "up_to_date" } },
      { 灯台守: { kind: "pushed", adopted: true }, 書庫: { kind: "pushed", adopted: false } }
    );
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守", "送信:灯台守", "受信:書庫", "送信:書庫", "受信:雨の駅", "送信:雨の駅"]);
    expect(result.message).toBe("1作品を受信しました。2作品を送信しました");
    expect(result.failures).toEqual([]);
  });

  it("進み具合を知らせる：何作品目か・どの作品か・受信か送信か（2026-12-05 iPad で「同期しています…」のまま何も分からなかった）", async () => {
    const seen: string[] = [];
    const d = deps(
      { 灯台守: { kind: "fetched", taken: 1, kept: 0 }, 書庫: { kind: "failed", reason: "offline" } },
      { 灯台守: { kind: "pushed", adopted: true } },
      { onProgress: (p) => seen.push(`${p.index}/${p.total}:${p.root}:${p.step}`) }
    );
    await syncAllWorks(d);
    expect(seen).toEqual(["1/2:灯台守:receive", "1/2:灯台守:send", "2/2:書庫:receive"]);
  });

  it("［中止］（canRun が false）は、いまの作品の受信か送信が済んだ所で止め、残りに触れない", async () => {
    let cancel = false;
    const d = deps(
      { 灯台守: { kind: "fetched", taken: 1, kept: 0 }, 書庫: { kind: "up_to_date" } },
      { 灯台守: { kind: "pushed", adopted: true } },
      { canRun: () => !cancel }
    );
    const fetchOne = d.fetchOne;
    d.fetchOne = async (root, token) => {
      const outcome = await fetchOne(root, token);
      cancel = true; // 受信のあいだに［中止］が押された
      return outcome;
    };
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守"]);
    expect(result.message).toBe("1作品を受信しました。残りの作品は止めました");
  });

  it("何も変わらなければ「新しい変更はありません」", async () => {
    expect((await syncAllWorks(deps({ 灯台守: { kind: "up_to_date" } }))).message).toBe("新しい変更はありません");
  });

  it("受信で競合が出た作品は送らない。ほかの作品は続けて、競合の札を押すよう1行で言う", async () => {
    const d = deps(
      { 灯台守: { kind: "conflicts", paths: ["本文/第1話.txt"] }, 雨の駅: { kind: "up_to_date" } },
      { 雨の駅: { kind: "pushed", adopted: true } }
    );
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守", "受信:雨の駅", "送信:雨の駅"]);
    expect(result.message).toBe("1作品を送信しました。この端末と GitHub の両方で変更された内容がある作品は、送信していません（1作品）。作品の一覧の「競合」を押して選んでください");
  });

  it("受信できなかった作品は送らない。通信できなければ「前のまま」", async () => {
    const d = deps({ 灯台守: { kind: "failed", reason: "offline" }, 雨の駅: new TypeError("Failed to fetch") });
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守", "受信:雨の駅"]);
    expect(result.message).toBe("通信できないため、更新していません");
    expect(result.failures.map((f) => f.root)).toEqual(["灯台守", "雨の駅"]);
  });

  it("どれもできず理由が1つなら、その理由（サインインし直し）", async () => {
    const result = await syncAllWorks(deps({ 灯台守: { kind: "failed", reason: "sign_in_again" } }));
    expect(result.message).toBe("GitHub にサインインし直してください。");
    expect(result.failures).toEqual([{ root: "灯台守", text: "GitHub にサインインし直してください。", kind: "sign_in_again", step: "receive" }]);
  });

  it("取り込む途中で書き換わった作品は送らない。送信で向こうが先だった作品は失敗に数える", async () => {
    const d = deps(
      { 灯台守: { kind: "changed_meanwhile" }, 雨の駅: { kind: "up_to_date" }, 港: { kind: "fetched", taken: 1, kept: 0 } },
      { 雨の駅: { kind: "behind" }, 港: { kind: "pushed", adopted: true } }
    );
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守", "受信:雨の駅", "送信:雨の駅", "受信:港", "送信:港"]);
    expect(result.message).toBe("1作品を受信しました。1作品を送信しました。できなかった作品：2");
    expect(result.failures.map((f) => [f.root, f.kind, f.step])).toEqual([
      ["灯台守", "changed_meanwhile", "receive"],
      ["雨の駅", "behind", "send"],
    ]);
  });

  it("途中で原稿などを開いたら、次の作品へ進まず、止めたことを言う", async () => {
    let left = false;
    const d = deps({ 灯台守: { kind: "up_to_date" }, 雨の駅: { kind: "up_to_date" } }, {}, { canRun: () => !left });
    const sendOne = d.sendOne;
    d.sendOne = async (root, token, state) => {
      left = true;
      return sendOne(root, token, state);
    };
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守", "送信:灯台守"]);
    expect(result.message).toBe("新しい変更はありません。残りの作品は止めました");
  });

  it("受信のあとで離れたら、その作品も送らない", async () => {
    let left = false;
    const d = deps({ 灯台守: { kind: "up_to_date" } }, {}, { canRun: () => !left });
    const fetchOne = d.fetchOne;
    d.fetchOne = async (root, token) => {
      left = true;
      return fetchOne(root, token);
    };
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守"]);
    expect(result.message).toBe("新しい変更はありません。残りの作品は止めました");
  });

  it("消した話がある作品は全体同期では送らない（同期の画面で確かめてから送る）。ほかの作品は続ける", async () => {
    const d = deps(
      { 灯台守: { kind: "up_to_date" }, 雨の駅: { kind: "up_to_date" } },
      { 雨の駅: { kind: "pushed", adopted: true } },
      { unsent: async (root) => ({ deleted: root === "灯台守" ? 1 : 0, state: undefined }) }
    );
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守", "受信:雨の駅", "送信:雨の駅"]);
    expect(result.message).toBe("1作品を送信しました。削除した話がある作品は、送信していません（1作品）。作品の一覧の［同期］を押し、確認してから送信してください");
  });

  it("状態を読めない作品（消した話が分からない）は全体同期では送らない。ほかの作品は続ける", async () => {
    const d = deps(
      { novels: { kind: "up_to_date" }, 灯台守: { kind: "up_to_date" } },
      { 灯台守: { kind: "pushed", adopted: true } },
      { unsent: async (root) => (root === "novels" ? "unknown" : { deleted: 0, state: undefined }) }
    );
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:novels", "受信:灯台守", "送信:灯台守"]);
    expect(result.message).toBe("1作品を送信しました。状態を読み込めない作品は、送信していません（1作品）。作品の一覧の［同期］を押し、同期の画面から送信してください");
  });

  // 2026-12-04：全体同期が重い（1作品ごとに変更を何度も数え直していた）。受信のあとに数えた送っていない話を、送るときにも使う
  it("受信のあとに数えた送っていない話を、送るときにそのまま渡す（数え直さない）", async () => {
    const counted: string[] = [];
    const given: unknown[] = [];
    const d = deps(
      { 灯台守: { kind: "up_to_date" } },
      { 灯台守: { kind: "pushed", adopted: true } },
      {
        unsent: async (root) => {
          counted.push(root);
          return { deleted: 0, state: `${root}の数え` };
        },
        sendOne: async (_root, _token, state) => {
          given.push(state);
          return { kind: "pushed", adopted: true };
        },
      }
    );
    await syncAllWorks(d);
    expect(counted).toEqual(["灯台守"]);
    expect(given).toEqual(["灯台守の数え"]);
  });

  it("投げられた誤りは種類を分けて記録へ渡す（通信の誤りだけを「前のまま」にする）", async () => {
    const errors: [string, string, unknown][] = [];
    const boom = new Error("配線の誤り");
    const d = deps({ 灯台守: { kind: "up_to_date" } }, { 灯台守: boom }, { onError: (root, step, error) => errors.push([root, step, error]) });
    const result = await syncAllWorks(d);
    expect(errors).toEqual([["灯台守", "send", boom]]);
    expect(result.failures.map((f) => f.kind)).toEqual(["unknown"]);
    expect(result.message).not.toBe("通信できないため、更新していません");
  });
});

/**
 * **自動の受信を待たずに始める**（2026-12-05 作者「並行して操作可能に」。引継ぎ書 264章）。iPad で［全体同期］を押すと
 * 「自動の受信が済むのを待っています…」のまま3分半なにもしなかった。自動の受信がいま触っている作品だけをあとに回し、
 * その作品は自動の受信が済んでから受信する（同じ作品の git を重ねて触らない）
 */
describe("syncAllWorks：自動の受信を待たずに始める", () => {
  it("自動の受信がいま触っている作品はあとに回し、済むのを待ってから受信する。ほかの作品は先に済ませる", async () => {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => (release = resolve));
    const order: string[] = [];
    const progress: string[] = [];
    const d = deps(
      { 書庫: { kind: "up_to_date" }, 灯台守: { kind: "up_to_date" }, 雨の駅: { kind: "up_to_date" } },
      {},
      {
        later: () => ({ root: "書庫", ready: ready.then(() => void order.push("自動の受信が済んだ")) }),
        onProgress: (p) => progress.push(`${p.index}/${p.total}:${p.root}:${p.step}:${p.waiting ? "待ち" : ""}`),
      }
    );
    const done = syncAllWorks(d);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // 書庫を待つあいだに、ほかの2作品は済んでいる
    expect(d.asked).toEqual(["受信:灯台守", "送信:灯台守", "受信:雨の駅", "送信:雨の駅"]);
    expect(progress.at(-1)).toBe("3/3:書庫:receive:待ち");
    release();
    await done;
    expect(d.asked.slice(4)).toEqual(["受信:書庫", "送信:書庫"]);
  });

  it("待っているあいだに［中止］なら、あとに回した作品に触れない", async () => {
    let stop = false;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => (release = resolve));
    const d = deps(
      { 書庫: { kind: "up_to_date" }, 灯台守: { kind: "up_to_date" } },
      {},
      { later: () => ({ root: "書庫", ready }), canRun: () => !stop }
    );
    const done = syncAllWorks(d);
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop = true;
    release();
    const result = await done;
    expect(d.asked).toEqual(["受信:灯台守", "送信:灯台守"]);
    expect(result.message).toContain("残りの作品は止めました");
  });
});

describe("syncAllWorks：同期中もほかの画面へ（話を開いている作品は次に回す）", () => {
  it("話を開いている作品は受信も送信もせず、次の同期に回したと1行で言う。ほかの作品は続ける", async () => {
    const d = deps({ 灯台守: { kind: "up_to_date" }, 雨の駅: { kind: "fetched", taken: 1, kept: 0 } }, {}, { skip: (root) => root === "灯台守" });
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:雨の駅", "送信:雨の駅"]);
    expect(result.message).toBe("1作品を受信しました。開いていた作品（灯台守）は次の同期に回しました");
  });

  it("受信のあとで話を開いたら、その作品は送らない", async () => {
    let open = false;
    const d = deps(
      { 灯台守: { kind: "up_to_date" } },
      {},
      {
        skip: () => open,
        unsent: async () => {
          throw new Error("数えないはず");
        },
      }
    );
    d.fetchOne = async (root) => {
      d.asked.push(`受信:${root}`);
      open = true;
      return { kind: "up_to_date" };
    };
    const result = await syncAllWorks(d);
    expect(d.asked).toEqual(["受信:灯台守"]);
    expect(result.message).toContain("開いていた作品（灯台守）は次の同期に回しました");
  });
});

describe("syncAllWorks：待つあいだの［中止］と、全部を次に回したとき", () => {
  it("自動の受信を待っているあいだに［中止］なら、済むのを待たずに返る（0.2.61 の［中止］と同じ速さ）", async () => {
    let cancel!: () => void;
    const cancelled = new Promise<void>((resolve) => (cancel = resolve));
    let stop = false;
    const d = deps(
      { 書庫: { kind: "up_to_date" } },
      {},
      { later: () => ({ root: "書庫", ready: new Promise<void>(() => undefined) }), canRun: () => !stop, cancelled }
    );
    const done = syncAllWorks(d);
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop = true;
    cancel();
    const result = await done;
    expect(d.asked).toEqual([]);
    expect(result.message).toContain("残りの作品は止めました");
  });

  it("全部の作品を次に回したら「新しい変更はありません」と言わない（何も確かめていない）", async () => {
    const d = deps({ 灯台守: { kind: "up_to_date" } }, {}, { skip: () => true });
    const result = await syncAllWorks(d);
    expect(result.message).toBe("開いていた作品（灯台守）は次の同期に回しました");
  });
});
