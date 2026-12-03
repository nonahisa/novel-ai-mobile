import { describe, expect, test } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { scanWorkFolder } from "../src/platform/workScan";
import { CONFLICTED_EPISODE_MESSAGE, DUPLICATED_LABEL, LOCKED_LABEL, renderEpisodeList, renderWorkList } from "../src/app/workScreens";
import { libraryWorkUnsent } from "../src/app/workListView";
import { episodeHash, parseRoute } from "../src/app/shell";

/** 作品一覧（A）と話の一覧（B）の HTML。作品は作り物（`_確認用`）だけ */
const enc = (text: string) => new TextEncoder().encode(text);
const visibleText = (html: string) => html.replace(/<[^>]+>/g, "");

describe("作品一覧と話の一覧の HTML", () => {
  test("作品が無いときは空の形だけで、字を出さない（設計書 4.6）", () => {
    const html = renderWorkList([], new Date());
    expect(html).toContain("work-empty");
    expect(visibleText(html).trim()).toBe("");
  });

  test("話には開く場所（置き場の根から）と作品を持たせる。題は字のまま出す", async () => {
    const store = new MemoryFileStore();
    store.putExternally("猫<b>_確認用/.aiwriter/config.json", enc(JSON.stringify({ workTitle: "猫<b>_確認用" })));
    store.putExternally("猫<b>_確認用/本文/第1話 <i>夜.txt", enc("猫"));
    const work = await scanWorkFolder(store, "猫<b>_確認用");
    const html = renderEpisodeList(work);
    expect(html).toContain(`class="ep" data-episode="猫&lt;b&gt;_確認用/本文/第1話 &lt;i&gt;夜.txt" data-root="猫&lt;b&gt;_確認用"`);
    expect(html).toContain("&lt;i&gt;夜");
    expect(renderWorkList([{ ok: true, work }], new Date())).toContain("猫&lt;b&gt;_確認用");
  });

  test("競合の印のある話は開かせない（押すと理由だけ）", async () => {
    const store = new MemoryFileStore();
    store.putExternally("港_確認用/.aiwriter/config.json", enc("{}"));
    store.putExternally("港_確認用/本文/第1話.txt", enc("<<<<<<< ours\n船\n=======\n舟\n>>>>>>> theirs\n"));
    const html = renderEpisodeList(await scanWorkFolder(store, "港_確認用"));
    expect(html).toContain(`class="ep" aria-disabled="true" data-planned="${CONFLICTED_EPISODE_MESSAGE}"`);
    expect(html).not.toContain("data-episode");
  });
});

describe("原稿エディターの場所", () => {
  test("作品と話の場所を往復できる（書庫の中の作品も）", () => {
    for (const [root, path] of [
      ["灯台守_確認用", "灯台守_確認用/本文/第1話 手紙.txt"],
      ["書庫_確認用/港_確認用", "書庫_確認用/港_確認用/本文/第2話.txt"],
      // .md の話も開く（2026-12-04 Mac の 0.2.52：.md の話を押すと［作品］へ戻された。0.1.39 から。引継ぎ書 253章）
      ["書庫_確認用/港_確認用", "書庫_確認用/港_確認用/本文/第1話 ハイエルフ.md"],
      ["灯台守_確認用", "灯台守_確認用/本文/第5話.MD"],
    ] as const) {
      expect(parseRoute(episodeHash(root, path))).toEqual({ kind: "episode", root, path });
    }
  });

  test("作品の外・隠したフォルダー・話（.txt・.md）でないものは開かない（作品一覧へ）", () => {
    for (const hash of [
      `#/episode/${encodeURIComponent("灯台守_確認用")}/${encodeURIComponent("../壊.txt")}`,
      `#/episode/${encodeURIComponent("灯台守_確認用")}/${encodeURIComponent(".aiwriter/config.txt")}`,
      `#/episode/${encodeURIComponent("灯台守_確認用")}/${encodeURIComponent("本文/.novelai-recovery/a.txt")}`,
      `#/episode/${encodeURIComponent(".novelai-drafts")}/a.txt`,
      `#/episode/${encodeURIComponent("灯台守_確認用")}/${encodeURIComponent("設定/章立て.json")}`,
      "#/episode/a/b/c.txt",
      "#/episode/%E0%A4%A/a.txt",
    ]) {
      expect(parseRoute(hash).kind).toBe("tab");
    }
    expect(() => episodeHash("灯台守_確認用", "ほか_確認用/本文/第1話.txt")).toThrow();
  });
});

describe("話の一覧の印：校閲中の鍵・話数の重複や欠番（設計書 4.2 B。引継ぎ書 69章）", () => {
  async function work() {
    const store = new MemoryFileStore();
    store.putExternally("港_確認用/.aiwriter/config.json", enc("{}"));
    store.putExternally("港_確認用/本文/第1話 霧.txt", enc("霧"));
    store.putExternally("港_確認用/本文/第2話 船.txt", enc("船"));
    store.putExternally("港_確認用/本文/第2話 舟.txt", enc("舟")); // 同じ話数
    store.putExternally("港_確認用/本文/第4話 灯.txt", enc("灯")); // 第3話が無い
    const lock = (file: string, kind: "acquire" | "release", holderKind: "editor" | "author", time: string) =>
      JSON.stringify({ kind, file, holder: "edit-pc", holderKind, time, note: "校閲" });
    store.putExternally(
      "港_確認用/.aiwriter/locks/locks.jsonl",
      enc(
        [
          lock("本文/第1話 霧.txt", "acquire", "editor", "2026-11-16T01:00:00Z"),
          lock("本文/第4話 灯.txt", "acquire", "editor", "2026-11-16T01:00:00Z"),
          lock("本文/第4話 灯.txt", "release", "editor", "2026-11-16T02:00:00Z"),
        ].join("\n") + "\n"
      )
    );
    return scanWorkFolder(store, "港_確認用");
  }

  test("編集者が押さえている話に「校閲中」（外した鍵は出さない・誰かは出さない）。同じ話数の両方に「話数の重複」。頭に欠番", async () => {
    const html = renderEpisodeList(await work());
    const rows = html.split('<button class="ep"').slice(1);
    const row = (name: string) => visibleText(rows.find((r) => r.includes(name))!);
    expect(row("霧")).toContain(LOCKED_LABEL);
    expect(row("灯")).not.toContain(LOCKED_LABEL);
    expect(row("船")).toContain(DUPLICATED_LABEL);
    expect(row("舟")).toContain(DUPLICATED_LABEL);
    expect(row("霧")).not.toContain(DUPLICATED_LABEL);
    expect(visibleText(html)).toContain("話数の欠番：第3話");
    expect(html).not.toContain("edit-pc");
  });

  test("作品一覧の札に、本体と同じ印（話数の重複1件・話数の欠番1件）", async () => {
    const html = renderWorkList([{ ok: true, work: await work() }], new Date());
    expect(visibleText(html)).toContain("話数の重複1件");
    expect(visibleText(html)).toContain("話数の欠番1件");
  });
});

/**
 * 作品の一覧を書庫ごとにまとめる（2026-11-29 作者の答え「案C」：見出しに同期の札をまとめ、作品の行に送っていない話の数、
 * 見出しを［たたむ］でたためる）。書庫は1つのリポジトリに作品を並べたもの（作品の場所が「書庫/作品」）。作品は作り物（`_確認用`）だけ
 */
describe("書庫ごとにまとめた作品一覧", () => {
  /** 作品を1つ読む。`at` は話のファイルの時刻（ミリ秒。省けば時刻なし） */
  const scanned = async (root: string, title: string, at?: number) => {
    const store = new MemoryFileStore();
    store.putExternally(`${root}/.aiwriter/config.json`, enc(JSON.stringify({ workTitle: title })));
    store.putExternally(`${root}/本文/第1話.txt`, enc("海"));
    if (at !== undefined) store.setModifiedAt(`${root}/本文/第1話.txt`, at);
    return { ok: true as const, work: await scanWorkFolder(store, root) };
  };

  test("書庫の中の作品は書庫の見出しの下へ。時刻が無ければ名前の順", async () => {
    const html = renderWorkList(
      [await scanned("灯台_確認用", "灯台_確認用"), await scanned("書庫_確認用/港_確認用", "港_確認用"), await scanned("書庫_確認用/岬_確認用", "岬_確認用")],
      new Date()
    );
    expect(html).toContain(`<section class="library" data-library="書庫_確認用">`);
    expect(visibleText(html)).toMatch(/^書庫_確認用2作品たたむ港_確認用.*岬_確認用.*灯台_確認用/);
    // 書庫の札は描いたあとで見出しへ足す（作品の札と同じ）
    expect(html).toContain(`class="library-head"`);
    expect(html.indexOf("灯台_確認用")).toBeGreaterThan(html.indexOf("</section>"));
  });

  // 2026-12-04 作者「更新したものを上に並べてください」（母艦経由）。「更新」は話のファイルの時刻のいちばん新しいもの（引継ぎ書 254章）
  test("更新した作品を上に：書庫の中は新しい順。書庫（中のいちばん新しい作品）と1作品の作品も混ぜて新しい順。時刻の無いものは後ろに名前の順", async () => {
    const html = renderWorkList(
      [
        await scanned("灯台_確認用", "灯台_確認用", 3000),
        await scanned("雨_確認用", "雨_確認用"),
        await scanned("書庫_確認用/港_確認用", "港_確認用", 1000),
        await scanned("書庫_確認用/岬_確認用", "岬_確認用", 2000),
        await scanned("書庫_確認用/崎_確認用", "崎_確認用"),
        await scanned("別庫_確認用/浜_確認用", "浜_確認用", 5000),
      ],
      new Date()
    );
    expect(visibleText(html)).toMatch(/^別庫_確認用1作品たたむ浜_確認用.*灯台_確認用.*書庫_確認用3作品たたむ岬_確認用.*港_確認用.*崎_確認用.*雨_確認用/);
  });

  test("たたんだ書庫は見出しだけ。釦は［広げる］", async () => {
    const html = renderWorkList([await scanned("書庫_確認用/港_確認用", "港_確認用")], new Date(), new Set(["書庫_確認用"]));
    expect(html).toContain(`<div class="library-works" hidden>`);
    expect(html).toContain(`aria-expanded="false"`);
    expect(visibleText(html)).toContain("広げる");
  });

  test("書庫が無ければ、いままでどおり作品の行だけ", async () => {
    const html = renderWorkList([await scanned("灯台_確認用", "灯台_確認用")], new Date());
    expect(html).not.toContain("library");
  });
});

describe("書庫の中の作品の、送っていない話の数", () => {
  const state = {
    unsent: [
      { path: "書庫_確認用/港_確認用/本文/第1話.txt", deleted: false, mtimeMs: 1000 },
      { path: "書庫_確認用/港_確認用/本文/第2話.txt", deleted: false, mtimeMs: 3000 },
      { path: "書庫_確認用/岬_確認用/本文/第1話.txt", deleted: false, mtimeMs: 2000 },
    ],
    otherCount: 4,
  };
  test("その作品の中の話だけを数える（パソコン版の設計書 5.5.17 と同じ考え）", () => {
    expect(libraryWorkUnsent(state, "書庫_確認用/港_確認用")).toEqual({ count: 2, latest: 3000 });
    expect(libraryWorkUnsent(state, "書庫_確認用/岬_確認用")).toEqual({ count: 1, latest: 2000 });
    expect(libraryWorkUnsent(state, "書庫_確認用/港")).toEqual({ count: 0, latest: undefined });
    expect(libraryWorkUnsent(undefined, "書庫_確認用/港_確認用")).toEqual({ count: 0, latest: undefined });
  });
});
