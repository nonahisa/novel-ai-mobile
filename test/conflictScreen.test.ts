import { describe, expect, test } from "vitest";
import { applyFailureText, renderConflictView, theirsQuestion } from "../src/app/conflictScreen";
import { renderSyncScreen } from "../src/app/syncScreen";
import { conflictHash, parseRoute } from "../src/app/shell";
import type { ConflictMaterial } from "../src/platform/syncConflict";

/** 競合を選ぶ画面（`src/app/conflictScreen.ts`。引継ぎ書 60章）。作品は作り物（`_確認用`）だけ */

const visibleText = (html: string) => html.replace(/<[^>]+>/g, "");

const side = (text: string, exists = true) => ({ exists, text, oid: exists ? "x" : null });
const material = (ours: string, theirs: string, choices: ConflictMaterial["choices"] = ["ours", "theirs", "both"]): ConflictMaterial => ({
  path: "本文/第1話 手紙.txt",
  theirsCommit: "c",
  ours: side(ours),
  theirs: side(theirs),
  base: side("もと\n"),
  choices,
});

describe("競合を選ぶ画面", () => {
  test("［こちら｜あちら］で見る文を替え、もう片方に無い行に印。選ぶボタンは出してよいものだけ", () => {
    const m = material("同じ行\nこの端末の行\n", "同じ行\nGitHubの<行>\n");
    const ours = renderConflictView(m, "ours");
    expect(ours).toContain(`data-cf-view="ours" aria-pressed="true"`);
    expect(ours).toContain(`<span class="cf-line">同じ行</span><span class="cf-line cf-diff">この端末の行</span>`);
    // 選ぶボタンは［この端末の版］［GitHub の内容］［両方残す］（2026-12-06 作者の答え。上の［こちら｜あちら］と同じ字にしない）
    expect(visibleText(ours)).toContain("この端末の内容GitHub の内容両方残す");
    const theirs = renderConflictView(m, "theirs");
    expect(theirs).toContain(`<span class="cf-line cf-diff">GitHubの&lt;行&gt;</span>`);
    expect(renderConflictView(material("a\n", "b\n", ["ours", "theirs"]), "ours")).not.toContain("両方残す");
  });

  test("消した側は「消した」。［GitHub の内容］の確かめは、消える・消す・戻すで言い分ける", () => {
    const deleted: ConflictMaterial = { ...material("この端末\n", ""), theirs: side("", false), choices: ["ours", "theirs"] };
    expect(visibleText(renderConflictView(deleted, "theirs"))).toContain("消した");
    expect(theirsQuestion(deleted)).toEqual({ message: "GitHub では、この話が消されています。\nこの端末からも消します", yes: "消す" });
    expect(theirsQuestion({ ...deleted, path: "設定/characters/char_801_ヨネ.json" }).message).toContain("この資料が消されています");
    expect(theirsQuestion(material("a\n", "b\n"))).toEqual({ message: "この端末の内容を GitHub の内容に置き換えます。\nこの端末の内容は消えます", yes: "GitHub の内容" });
    expect(theirsQuestion({ ...material("", "b\n"), ours: side("", false) }).message).toContain("GitHub の内容で戻します");
    expect(applyFailureText({ ok: false, reason: "stale" })).toContain("［GitHub から受信］");
  });

  test("同期の画面に競合の話を並べ、選んだ話には選んだものの印。場所は往復できる", () => {
    const html = renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [
      { path: "本文/第1話 手紙.txt" },
      { path: "本文/第2話 灯.txt", decision: "both" },
    ]);
    expect(visibleText(html)).toContain("競合：1話");
    expect(html).toContain(`data-conflict="本文/第1話 手紙.txt" data-root="灯台守_確認用"`);
    expect(visibleText(html)).toContain("選んでください");
    expect(visibleText(html)).toContain("両方");
    expect(visibleText(html)).not.toContain("送信済み");
    expect(parseRoute(conflictHash("灯台守_確認用", "本文/第1話 手紙.txt"))).toEqual({ kind: "conflict", root: "灯台守_確認用", path: "本文/第1話 手紙.txt" });
    expect(parseRoute("#/conflict/灯台守_確認用/..%2Fx.txt").kind).toBe("tab");
    expect(parseRoute("#/conflict/灯台守_確認用/.git%2Fconfig").kind).toBe("tab");
  });

  test("全部選び終えて、受信だけが残った回は「競合：0話」と言わない", () => {
    const text = visibleText(renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [{ path: "本文/第1話 手紙.txt", decision: "both" }]));
    expect(text).toContain("競合");
    expect(text).not.toContain("0話");
    expect(text).toContain("両方");
  });

  test("投稿の台帳を合わせる行は「印を合わせる」と出し、押せない（選ぶ画面へ行かない）。競合の数にも入れない", () => {
    const html = renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [
      { path: "本文/第1話 手紙.txt" },
      { path: "設定/投稿状態.json", decision: "merge" },
    ]);
    expect(visibleText(html)).toContain("競合：1話");
    expect(visibleText(html)).toContain("印を合わせる");
    expect(html).not.toContain(`data-conflict="設定/投稿状態.json"`);
    expect(html).toContain(`data-merged-ledger="設定/投稿状態.json"`);
    const words = renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [{ path: "設定/keep_words.json", decision: "merge" }]);
    expect(visibleText(words)).toContain("語を合わせる");
    expect(words).not.toContain("data-conflict=");
    const person = renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [{ path: "設定/characters/char_001.json", decision: "merge" }]);
    expect(visibleText(person)).toContain("項目を合わせる");
  });
});
