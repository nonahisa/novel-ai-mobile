import { describe, expect, test } from "vitest";
import { encodeLastEpisode, parseLastEpisode, parseRecentEpisodes, pushRecentEpisode, readLastEpisode, readRecentEpisodes, readWrittenEpisodes, rememberLastEpisode, rememberWrittenEpisode, renderLastEpisodeCard, renderWriteLead, whenLabel, LAST_EPISODE_KEY } from "../src/app/lastEpisode";

/** 最後に開いた話（`src/app/lastEpisode.ts`。設計書 4.3）。作品は作り物（`_確認用`）だけ */

const ENTRY = { root: "灯台守_確認用", path: "灯台守_確認用/本文/第1話 手紙.txt" };

describe("最後に開いた話", () => {
  test("覚えて読み戻せる。読めない・形の違う・作品の外を指すものは覚えていないのと同じ", () => {
    expect(parseLastEpisode(encodeLastEpisode(ENTRY))).toEqual(ENTRY);
    for (const raw of [null, "", "{", "[]", "1", JSON.stringify({ root: "灯台守_確認用" }), JSON.stringify({ root: "灯台守_確認用", path: "ほか_確認用/本文/第1話.txt" })]) {
      expect(parseLastEpisode(raw)).toBeUndefined();
    }
  });

  test("端末の覚え場所が使えなくても投げない", () => {
    const broken = {
      getItem: () => {
        throw new Error("使えない");
      },
      setItem: () => {
        throw new Error("使えない");
      },
    };
    expect(readLastEpisode(broken)).toBeUndefined();
    expect(() => rememberLastEpisode(broken, ENTRY)).not.toThrow();
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    rememberLastEpisode(storage, ENTRY);
    expect(map.has(LAST_EPISODE_KEY)).toBe(true);
    expect(readLastEpisode(storage)).toEqual(ENTRY);
  });

  test("札は話の名前と作品。字はそのまま出す。覚えていなければ何も置かない", () => {
    expect(renderLastEpisodeCard(undefined)).toBe("");
    const html = renderLastEpisodeCard({ root: "猫<b>_確認用", path: "猫<b>_確認用/本文/第1話 <i>夜.txt" });
    expect(html).toContain(`data-episode="猫&lt;b&gt;_確認用/本文/第1話 &lt;i&gt;夜.txt" data-root="猫&lt;b&gt;_確認用"`);
    expect(html).toContain(`<span class="work-title">第1話 &lt;i&gt;夜</span>`);
  });
});

describe("最近開いた話（2026-11-18 作者「最後に開いた話と、最近開いた話を5つほど」）", () => {
  const ep = (n: number) => ({ root: "works/灯台守_確認用", path: `works/灯台守_確認用/本文/第${n}話.txt` });
  test("開くたびに頭に足し、同じ話は前の所から外す。最後の話＋5つまで", () => {
    let list = [] as ReturnType<typeof pushRecentEpisode>;
    for (const n of [1, 2, 3, 4, 5, 6, 7, 3]) list = pushRecentEpisode(list, ep(n));
    expect(list.map((e) => e.path.match(/第(\d)話/)![1])).toEqual(["3", "7", "6", "5", "4", "2"]);
  });

  test("覚えて読み戻す。壊れた値は空", () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    rememberLastEpisode(storage, ep(1));
    rememberLastEpisode(storage, ep(2));
    expect(readRecentEpisodes(storage).map((e) => e.path)).toEqual([ep(2).path, ep(1).path]);
    expect(parseRecentEpisodes("{")).toEqual([]);
    expect(parseRecentEpisodes(JSON.stringify([{ root: "a", path: "b/x.txt" }, ep(4)]))).toEqual([ep(4)]);
  });

  test("［書く］の頭：最後に開いた話の札、その下に開いただけの話（最後の話は重ねない）", () => {
    const html = renderWriteLead(ep(3), [ep(3), ep(2), ep(1)]);
    expect(html.match(/class="work-card"/g)).toHaveLength(1);
    expect([...html.matchAll(/<span class="name">([^<]+)<\/span>/g)].map((m) => m[1])).toEqual(["第2話", "第1話"]);
    expect(html).toContain("<h2>開いただけの話</h2>");
    expect(renderWriteLead(ep(3), [ep(3)])).not.toContain("開いただけの話");
  });
});

describe("最近書いた話（2026-12-04 作者「最近書いたものと画面上分かりやすくしてください」→ 答え B）", () => {
  const ep = (n: number, root = "works/灯台守_確認用") => ({ root, path: `${root}/本文/第${n}話.txt` });
  const NOW = new Date(2026, 11, 4, 21, 0);
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const names = (html: string, section: string) => {
    const part = html.split(`<h2>${section}</h2>`)[1]?.split("</section>")[0] ?? "";
    return [...part.matchAll(/<span class="name">([^<]+)<\/span>/g)].map((m) => m[1]);
  };

  test("書いた話を時刻と一緒に覚える。新しい順・同じ話は前の所から外す・最後の話＋5つまで。壊れた値は空", () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    for (const [n, t] of [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [3, 8]] as const) rememberWrittenEpisode(storage, ep(n), at(4, t));
    const written = readWrittenEpisodes(storage);
    expect(written.map((e) => e.path.match(/第(\d)話/)![1])).toEqual(["3", "7", "6", "5", "4", "2"]);
    expect(written[0]!.at).toBe(at(4, 8));
    map.set("novelai.writtenEpisodes", "{");
    expect(readWrittenEpisodes(storage)).toEqual([]);
    map.set("novelai.writtenEpisodes", JSON.stringify([{ root: "a", path: "b/x.txt", at: 1 }, { ...ep(1), at: "x" }, { ...ep(2), at: at(4, 1) }]));
    expect(readWrittenEpisodes(storage)).toEqual([{ ...ep(2), at: at(4, 1) }]);
  });

  test("端末の覚え場所が使えなくても投げない", () => {
    const broken = { getItem: () => { throw new Error("使えない"); }, setItem: () => { throw new Error("使えない"); } };
    expect(() => rememberWrittenEpisode(broken, ep(1), at(4, 1))).not.toThrow();
    expect(readWrittenEpisodes(broken)).toEqual([]);
  });

  test("時刻の言い方：今日・昨日は時刻まで、それより前は日だけ", () => {
    expect(whenLabel(at(4, 20, 5), NOW)).toBe("今日 20:05");
    expect(whenLabel(at(3, 23, 10), NOW)).toBe("昨日 23:10");
    expect(whenLabel(at(2, 9, 0), NOW)).toBe("12月2日");
  });

  test("上に最近書いた話（書いた時刻）、下に開いただけの話（薄い字）。書いた話は開いただけの段に重ねない", () => {
    const dun = "novels/現代ダンジョン_確認用";
    const last = ep(1, dun);
    const recent = [last, { ...ep(9, "mobile-sync_確認用"), at: at(2, 10) }, ep(2, dun), { ...ep(5), at: at(1, 9) }];
    const written = [{ ...last, at: at(4, 20, 5) }, { ...ep(2, dun), at: at(3, 23, 10) }];
    const html = renderWriteLead(last, recent, written, NOW);
    // 札：話の名前・作品（書庫の名前は外す）・書いた時刻
    expect(html).toContain(`<span class="work-title">第1話</span>`);
    expect(html).toContain("<span>現代ダンジョン_確認用</span><span>今日 20:05 に書いた</span>");
    expect(names(html, "最近書いた話")).toEqual(["第2話"]);
    expect(html).toContain("昨日 23:10");
    expect(names(html, "開いただけの話")).toEqual(["第9話", "第5話"]);
    expect(html).toContain(`class="menu-section recent-episodes opened-only"`);
    expect(html).toContain("12月2日");
    // 書いた話が無ければ「最近書いた話」の段を出さない
    expect(renderWriteLead(last, recent, [], NOW)).not.toContain("最近書いた話");
  });

  test("書いた話が最後に開いた話から外れても、最近書いた話に並ぶ（開いた順の5つより前に書いた話も）", () => {
    const written = [{ ...ep(8), at: at(4, 1) }];
    const html = renderWriteLead(ep(1), [ep(1)], written, NOW);
    expect(names(html, "最近書いた話")).toEqual(["第8話"]);
  });

  test("最後に開いた話を書いていなければ、札を薄くして「開いただけ」と添える（2026-12-05 作者の答え A）", () => {
    const opened = renderWriteLead(ep(1), [ep(1)], [], NOW);
    expect(opened).toContain(`<div class="work-list last-episode opened-only">`);
    expect(opened).toContain("<span>開いただけ</span>");
    // 書いた話なら今までどおり：濃い字で書いた時刻
    const wrote = renderWriteLead(ep(1), [ep(1)], [{ ...ep(1), at: at(4, 20, 5) }], NOW);
    expect(wrote).toContain(`<div class="work-list last-episode">`);
    expect(wrote).not.toContain("開いただけ</span>");
  });
});
