import { describe, expect, it } from "vitest";
import { createWorkListCache } from "../src/platform/workListCache";
import type { WorkListItem } from "../src/platform/workScan";

/**
 * ［作品］タブの一覧を覚える（2026-12-04 作者「［作品］に戻るたびに10秒ほど待つ」。引継ぎ書 250章）。
 * 一度読んだ作品は覚えておき、二度目からは書いた作品・増えた作品だけを読み直す
 */
function setup(roots: string[]) {
  const scanned: string[] = [];
  let current = [...roots];
  const cache = createWorkListCache({
    findRoots: async () => [...current],
    scan: async (root): Promise<WorkListItem> => {
      scanned.push(root);
      if (root.includes("壊れた")) return { ok: false, root, title: root, error: "読み込めません" };
      return { ok: true, work: { root, title: `${root}の題` } as never };
    },
  });
  return { cache, scanned, setRoots: (next: string[]) => (current = next) };
}

const roots = (items: readonly WorkListItem[]) => items.map((item) => (item.ok ? item.work.root : item.root));

describe("createWorkListCache", () => {
  it("初めは全部を読み、二度目は読み直さない", async () => {
    const { cache, scanned } = setup(["novels/港", "novels/岬", "灯台守"]);
    const first = await cache.list();
    expect(roots(first.items)).toEqual(["novels/港", "novels/岬", "灯台守"]);
    expect(first).toMatchObject({ scanned: 3, reused: 0 });
    scanned.length = 0;
    const second = await cache.list();
    expect(scanned).toEqual([]);
    expect(second).toMatchObject({ scanned: 0, reused: 3 });
    expect(roots(second.items)).toEqual(["novels/港", "novels/岬", "灯台守"]);
  });

  it("書いた所の作品だけを読み直す（書庫の中の作品・作品の設定・作品の中の深い所）", async () => {
    const { cache, scanned } = setup(["novels/港", "novels/岬", "灯台守"]);
    await cache.list();
    scanned.length = 0;
    cache.touch("novels/港/本文/第1話.txt");
    cache.touch("灯台守/.aiwriter/config.json");
    await cache.list();
    expect(scanned).toEqual(["novels/港", "灯台守"]);
  });

  it("名前が前で同じなだけの作品は読み直さない（「港」と「港町」）", async () => {
    const { cache, scanned } = setup(["novels/港", "novels/港町"]);
    await cache.list();
    scanned.length = 0;
    cache.touch("novels/港町/001.txt");
    await cache.list();
    expect(scanned).toEqual(["novels/港町"]);
  });

  it("書庫そのものや置き場の根を書き換えたら、その下の作品をみな読み直す", async () => {
    const { cache, scanned } = setup(["novels/港", "novels/岬", "灯台守"]);
    await cache.list();
    scanned.length = 0;
    cache.touch("novels");
    await cache.list();
    expect(scanned).toEqual(["novels/港", "novels/岬"]);
    scanned.length = 0;
    cache.touch("");
    await cache.list();
    expect(scanned).toEqual(["novels/港", "novels/岬", "灯台守"]);
  });

  it("増えた作品は読み、消えた作品は一覧から外す", async () => {
    const { cache, scanned, setRoots } = setup(["灯台守", "雨の駅"]);
    await cache.list();
    scanned.length = 0;
    setRoots(["灯台守", "港"]);
    const next = await cache.list();
    expect(scanned).toEqual(["港"]);
    expect(roots(next.items)).toEqual(["灯台守", "港"]);
  });

  it("読めなかった作品は覚えず、毎回読み直す", async () => {
    const { cache, scanned } = setup(["壊れた設定", "灯台守"]);
    await cache.list();
    scanned.length = 0;
    await cache.list();
    expect(scanned).toEqual(["壊れた設定"]);
  });

  it("clear で全部を読み直す（引き下げての最新化）", async () => {
    const { cache, scanned } = setup(["灯台守", "雨の駅"]);
    await cache.list();
    scanned.length = 0;
    cache.clear();
    await cache.list();
    expect(scanned).toEqual(["灯台守", "雨の駅"]);
  });

  it("読んでいる途中に書かれた作品は、次にもう一度読む（古い中身を覚えない）", async () => {
    const scanned: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const cache = createWorkListCache({
      findRoots: async () => ["灯台守"],
      scan: async (root): Promise<WorkListItem> => {
        scanned.push(root);
        if (scanned.length === 1) await gate;
        return { ok: true, work: { root, title: root } as never };
      },
    });
    const first = cache.list();
    await Promise.resolve();
    cache.touch("灯台守/001.txt");
    release();
    await first;
    await cache.list();
    expect(scanned).toEqual(["灯台守", "灯台守"]);
  });
});

describe("quick（探すのを待たずに、前に並べた作品を出す）", () => {
  it("一度も並べていなければ出さない。並べたあとは、読み直さずに出す", async () => {
    const { cache, scanned } = setup(["novels/港", "灯台守"]);
    expect(await cache.quick()).toBeUndefined();
    await cache.list();
    scanned.length = 0;
    expect(roots((await cache.quick())!)).toEqual(["novels/港", "灯台守"]);
    expect(scanned).toEqual([]);
  });

  it("書いた作品は読み直してから出す（古い字数を出さない）。続く list では読み直さない", async () => {
    const { cache, scanned } = setup(["novels/港", "灯台守"]);
    await cache.list();
    scanned.length = 0;
    cache.touch("novels/港/本文/第1話.txt");
    cache.touch(".novelai-drafts/控え.json");
    expect(await cache.quick()).toHaveLength(2);
    expect(scanned).toEqual(["novels/港"]);
    expect(await cache.list()).toMatchObject({ scanned: 0, reused: 2 });
  });

  it.each(["灯台守", "novels", "", "novels/新しい作品/.aiwriter/config.json"])("作品が増えた・消えたかもしれない書き込み（「%s」）のあとは出さない。確かめ直せば出す", async (path) => {
    const { cache } = setup(["novels/港", "灯台守"]);
    await cache.list();
    cache.touch(path);
    expect(await cache.quick()).toBeUndefined();
    await cache.list();
    expect(await cache.quick()).toHaveLength(2);
  });

  it("全部を捨てた（作品を外した）あとは出さない。読んでいる途中に捨てられても出さない", async () => {
    const { cache } = setup(["novels/港", "灯台守"]);
    await cache.list();
    const reading = cache.quick();
    cache.clear();
    expect(await reading).toBeUndefined();
    expect(await cache.quick()).toBeUndefined();
  });
});
