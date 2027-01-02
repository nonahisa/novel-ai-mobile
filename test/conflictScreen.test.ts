import { describe, expect, test } from "vitest";
import { applyFailureText, firstPicks, readableLines, renderConflictView, renderFieldsView, renderRecordView, theirsQuestion } from "../src/app/conflictScreen";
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

  test("選ばずに合わせる資料は、別の見出しに名前で並べ、押せない。競合の数にも入れない（D0414）", () => {
    const html = renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [
      { path: "本文/第1話 手紙.txt" },
      { path: "設定/投稿状態.json", decision: "merge" },
    ]);
    expect(visibleText(html)).toContain("競合：1話");
    expect(visibleText(html)).toContain("自動で合わせる資料：1件投稿状態");
    expect(html).not.toContain(`data-conflict="設定/投稿状態.json"`);
    expect(html).toContain(`data-merged-ledger="設定/投稿状態.json"`);
    const words = renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [{ path: "設定/keep_words.json", decision: "merge" }]);
    expect(visibleText(words)).toContain("自動で合わせる資料：1件指摘対象外の語");
    expect(visibleText(words)).not.toContain("競合");
    expect(words).not.toContain("data-conflict=");
    const person = renderSyncScreen("灯台守_確認用", { unsent: [], otherCount: 0 }, "ready", [{ path: "設定/characters/char_001.json", name: "潮見", decision: "merge" }, { path: "設定/locations/loc_002_岬の灯台.json" }]);
    expect(visibleText(person)).toContain("競合：1件岬の灯台場所選んでください");
    expect(visibleText(person)).toContain("自動で合わせる資料：1件潮見人物");
  });
});

describe("設定資料を選ぶ画面（D0414）", () => {
  const PERSON = "設定/characters/char_801_ヨネ.json";
  const fields = [
    { key: "authorNotes", label: "作者メモ", ours: "三章で<明かす>。", theirs: "五章まで伏せる。" },
    { key: "gender", label: "性別", ours: null, theirs: "女性" },
  ];

  test("違う項目だけを名前で並べる。この端末が空欄なら、書いてあるほうを初めに選んでおく", () => {
    const html = renderFieldsView(fields, firstPicks(fields), "パソコン");
    expect(visibleText(html)).toBe("作者メモこの端末三章で&lt;明かす&gt;。パソコン五章まで伏せる。性別この端末（空欄）パソコン女性選択した内容で保存");
    expect([...html.matchAll(/data-cf-field="(\w+)" data-cf-side="(\w+)" checked/g)].map(([, key, side]) => [key, side])).toEqual([["authorNotes", "ours"], ["gender", "theirs"]]);
  });

  test("中身は JSON の記号・英字の欄の名前・番号を出さない", () => {
    expect(readableLines([{ id: "n1", value: "黒髪", chapters: [1, 3] }, { value: "寡黙" }], "personalityFacets").join("|")).toBe("黒髪／第1話・第3話|寡黙");
    expect(readableLines({ status: "resolved", resolvedChapter: 5 }).join("|")).toBe("状態：回収済み|第5話");
    expect(readableLines({ 好物: "干物" }, "customFields")).toEqual(["好物：干物"]);
    expect(readableLines([])).toEqual([]);
    expect(renderFieldsView([{ key: "x", label: "メモ", ours: { id: "1" }, theirs: { id: "2" } }], { x: "ours" }, "GitHub")).toContain("画面に表示しない情報が違います");
  });

  test("項目に分けられないときは、資料ごとに選ぶ。JSON をそのまま出さない", () => {
    const gone = { ...material(JSON.stringify({ id: "char_801", name: "ヨネ", authorNotes: "元船乗り" }), "", ["ours", "theirs"]), path: PERSON, theirs: side("", false) };
    expect(visibleText(renderRecordView(gone, "モバイル版")!)).toBe("この端末名前：ヨネ作者メモ：元船乗りモバイル版削除されていますこの端末の内容モバイル版の内容");
    // 破損した資料と、話は、今までの見比べのまま
    expect(renderRecordView({ ...gone, ours: side("{") }, "GitHub")).toBeUndefined();
    expect(renderRecordView(material("a", "b"), "GitHub")).toBeUndefined();
  });

  test("相手が分かれば、切り替え・ボタン・確かめの窓も同じ名前にそろえる", () => {
    const m = material("a\n", "b\n");
    expect(visibleText(renderConflictView(m, "ours", "パソコン"))).toBe("この端末パソコンaこの端末の内容パソコンの内容両方残す");
    expect(theirsQuestion(m, "パソコン")).toEqual({ message: "この端末の内容をパソコンの内容に置き換えます。\nこの端末の内容は消えます", yes: "パソコンの内容" });
  });
});
