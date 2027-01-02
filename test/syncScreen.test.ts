import { describe, expect, test } from "vitest";
import { DELETED_STORY_LABEL, NEEDS_SEND_WHY, renderSyncScreen } from "../src/app/syncScreen";
import { syncFlag } from "../src/app/workListView";
import { parseRoute, syncHash } from "../src/app/shell";

/** 同期の画面（G。`src/app/syncScreen.ts`）。作品は作り物（`_確認用`）だけ */

const visibleText = (html: string) => html.replace(/<[^>]+>/g, "");

describe("同期の画面", () => {
  test("別に残した内容を残した・消した分は、ほかの変更と分けて数える（D0389）", () => {
    const shown = (kept: { added: number; removed: number }, otherCount: number) => visibleText(renderSyncScreen("灯台守_確認用", { unsent: [], otherCount, kept }, "ready"));
    expect(shown({ added: 1, removed: 0 }, 1)).toContain("別に残した内容の追加：1");
    expect(shown({ added: 1, removed: 0 }, 1)).not.toContain("ほかの変更");
    expect(shown({ added: 0, removed: 2 }, 3)).toMatch(/別に残した内容の削除：2.*ほかの変更：1/);
  });

  test("送っていない話は開ける・消した話は押せない", () => {
    const html = renderSyncScreen("灯台守_確認用", {
      unsent: [
        { path: "灯台守_確認用/本文/第1話 <手紙>.txt", deleted: false, mtimeMs: 1 },
        { path: "灯台守_確認用/本文/第2話.txt", deleted: true },
      ],
      otherCount: 1,
    }, "ready");
    expect(html).toContain(`<button data-sync-run="fetch">GitHub から受信</button><button data-sync-run="send">GitHub へ送信</button>`);
    expect(html).toContain(`data-episode="灯台守_確認用/本文/第1話 &lt;手紙&gt;.txt" data-root="灯台守_確認用"`);
    expect(html).toContain(`<div class="ep" aria-disabled="true"><span class="no"></span><span class="name">第2話</span>`);
    expect(visibleText(html)).toContain("未送信の話：2");
    expect(visibleText(html)).toContain("ほかの変更：1");
    expect(visibleText(html)).toContain(DELETED_STORY_LABEL);
    // 無くなった話があるときだけ、戻す押し所が出る
    expect(html).toContain("data-restore-deleted");
    expect(renderSyncScreen("灯台守_確認用", { unsent: [{ path: "灯台守_確認用/本文/第1話.txt", deleted: false }], otherCount: 1 })).not.toContain("data-restore-deleted");
  });

  test("送っていなければ「同期済み」だけ。git で持っていなければ空の形", () => {
    expect(visibleText(renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready"))).toBe("GitHub から受信GitHub へ送信送信済み");
    const none = renderSyncScreen("灯台守_確認用", undefined);
    expect(none).toContain("work-empty");
    expect(visibleText(none)).toBe("GitHub から受信GitHub へ送信");
    expect(none.match(/data-planned="この作品の GitHub のリポジトリが見つかりません"/g)).toHaveLength(2);
  });

  test("数えられない（状態を読めない）ときも、［受信］［送信］は押せて、読めないことを出す", () => {
    const html = renderSyncScreen("novels", "unreadable", "ready");
    expect(visibleText(html)).toBe("GitHub から受信GitHub へ送信状態を読み込めません");
    expect(html).not.toContain("data-planned");
    expect(html).toContain('data-sync-run="send"');
  });

  test("［取ってくる］［送る］：サインインしていなければサインインの画面へ。置き場が分からなければ灰色。調べるあいだは押せない", () => {
    const state = { unsent: [], otherCount: 0 };
    expect(renderSyncScreen("灯台守_確認用", state, "signedOut").match(/data-screen="github"/g)).toHaveLength(2);
    expect(renderSyncScreen("灯台守_確認用", state, "noRemote").match(/data-planned=/g)).toHaveLength(2);
    const checking = renderSyncScreen("灯台守_確認用", state, "checking");
    expect(checking.match(/aria-disabled="true">/g)).toHaveLength(2);
    expect(checking).not.toContain("data-sync-run");
  });

  test("場所を往復でき、作品の外は作品一覧へ", () => {
    for (const root of ["灯台守_確認用", "書庫_確認用/港_確認用"]) expect(parseRoute(syncHash(root))).toEqual({ kind: "sync", root });
    for (const bad of ["#/sync/..%2F壊", "#/sync/.git", "#/sync/a%2Fb%2Fc", "#/sync/%E0%A4%A"]) expect(parseRoute(bad).kind).toBe("tab");
  });
});

/**
 * 書庫の同期の画面（書庫の見出しの札から開く。#228）。送っていない話を押すと、話の画面にはその話の作品（「書庫/作品」）を渡す。
 * 書庫そのものを作品として渡すと、字数の記録などが書庫の直下に書かれ、［送る］で GitHub へ出ていく（2026-11-29 見つけた穴）
 */
describe("書庫の同期の画面", () => {
  const state = {
    unsent: [
      { path: "書庫_確認用/港_確認用/本文/第1話.txt", deleted: false },
      { path: "書庫_確認用/岬_確認用/本文/第2話.txt", deleted: false },
      { path: "書庫_確認用/はぐれ.txt", deleted: false },
    ],
    otherCount: 0,
  };

  test("話の行は、その話の作品（書庫/作品）で開く。書庫を作品として渡さない", () => {
    const html = renderSyncScreen("書庫_確認用", state, "ready", [], true);
    expect(html).toContain(`data-episode="書庫_確認用/港_確認用/本文/第1話.txt" data-root="書庫_確認用/港_確認用"`);
    expect(html).toContain(`data-episode="書庫_確認用/岬_確認用/本文/第2話.txt" data-root="書庫_確認用/岬_確認用"`);
    expect(html).not.toContain(`data-root="書庫_確認用"`);
  });

  test("どの作品にも入らない書庫の直下のファイルは、押せない行（数には入れる）", () => {
    const html = renderSyncScreen("書庫_確認用", state, "ready", [], true);
    expect(html).not.toContain(`data-episode="書庫_確認用/はぐれ.txt"`);
    expect(visibleText(html)).toContain("はぐれ");
    expect(visibleText(html)).toContain("未送信の話：3");
  });

  test("作品の同期の画面は、いままでどおりその作品で開く", () => {
    const html = renderSyncScreen("灯台守_確認用", { unsent: [{ path: "灯台守_確認用/本文/第1話.txt", deleted: false }], otherCount: 0 });
    expect(html).toContain(`data-episode="灯台守_確認用/本文/第1話.txt" data-root="灯台守_確認用"`);
  });
});

describe("区別できない名前で受信が止まっている", () => {
  const why = "GitHub に、この端末では区別できない名前のファイルが2つあります";
  test("止まった訳を、画面を開いたときから出す。競合の一覧と「送信済み」は出さない", () => {
    const html = renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [{ path: "本文/第7話 がくや.txt" }], false, why);
    expect(visibleText(html)).toBe(`GitHub から受信GitHub へ送信${why}`);
  });
  test("数えられない作品でも訳を出す", () => {
    const html = renderSyncScreen("灯台守_確認用", "unreadable", "ready", [{ path: "本文/第7話 がくや.txt" }], false, why);
    expect(html).toContain(why);
    expect(html).not.toContain("選んでください");
  });
  test("一覧の札は「競合」と言わない", () => {
    expect(syncFlag({ unsent: [], otherCount: 0 }, "same_names")).toEqual({ text: "受信できません", tone: "shu" });
    expect(syncFlag({ unsent: [], otherCount: 0 }, ["本文/第7話.txt"])?.text).toBe("競合：1話");
    // 設定資料が入っていれば「話」と数えない（引継ぎ書 450章）
    expect(syncFlag({ unsent: [], otherCount: 0 }, ["本文/第7話.txt", "設定/characters/char_801_ヨネ.json"])?.text).toBe("競合：2件");
    expect(syncFlag("half", "same_names")?.text).toBe("追加の途中で停止");
  });
});

test("GitHub の古い名前に前の内容が残っているあいだは「送信済み」と言わず、送信が要ると言う", () => {
  const html = renderSyncScreen("灯台_確認用", { unsent: [], otherCount: 0, toAlign: 1 }, "ready");
  expect(html).toContain(`<span class="flag warn">送信が必要な話：1</span>`);
  expect(html).not.toContain("送信済み");
  expect(html).not.toContain("未送信");
  expect(html.indexOf(NEEDS_SEND_WHY)).toBeGreaterThan(html.indexOf("送信が必要な話"));
  // 未送信の話と並んでも、訳を出す。要らなければ出さない
  const both = renderSyncScreen("灯台_確認用", { unsent: [{ path: "灯台_確認用/本文/第2話.txt", deleted: false }], otherCount: 0, toAlign: 1 }, "ready");
  expect(both).toContain("未送信の話：1");
  expect(both).toContain(NEEDS_SEND_WHY);
  expect(renderSyncScreen("灯台_確認用", { unsent: [], otherCount: 0 }, "ready")).not.toContain(NEEDS_SEND_WHY);
});
