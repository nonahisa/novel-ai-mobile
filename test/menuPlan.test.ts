import { describe, expect, test } from "vitest";
import { ACTION_TREE } from "../src/shared";
import {
  ACTION_PLACES,
  MOBILE_ACTIONS,
  allActions,
  BUILT_ACTIONS,
  LINK_ACTIONS,
  HIDDEN_ON_MOBILE,
  TABS,
  TRIAL_ITEMS,
  buildActionList,
  hiddenActions,
  searchActions,
  type ScreenId,
} from "../src/app/menuPlan";
import { renderActionRows, renderTab, renderTabBar } from "../src/app/menuScreen";
import { parseRoute } from "../src/app/shell";

/**
 * 予定している画面とメニュー（設計書 4.3・4.4.1〜4.4.3 の【案】。作者の頼み 2026-11-07）。
 * 作ってある項目だけが画面を開き、ほかは灰色で「まだ作っていません」と出ることを見張る。
 */

const SCREENS: readonly ScreenId[] = ["tategaki", "check", "allActions", "github", "import", "display", "licenses", "ai", "drafts", "proposals", "stats", "update", "materials", "issueReport", "aloud", "editorMode", "userDictionary"];

/** 本体の木の操作の名前を全部 */
function bodyLabels(): Set<string> {
  const labels = new Set<string>();
  for (const group of ACTION_TREE)
    for (const entry of group.entries) {
      if (entry.kind === "section") for (const item of entry.items) labels.add(item.label);
      else labels.add(entry.label);
    }
  return labels;
}

describe("下のタブ（4.3）", () => {
  test("4つ：作品・書く・提案・ほか の順", () => {
    expect(TABS.map((t) => t.label)).toEqual(["作品", "書く", "校正・メモ", "ほか"]);
  });

  test("作ってある項目は、知っている画面だけを開く", () => {
    const built = TABS.flatMap((t) => t.sections.flatMap((s) => s.items)).filter((i) => i.built);
    for (const item of built) expect(SCREENS).toContain(item.built);
    expect(built.map((i) => i.label)).toEqual(["すべての機能", "設定資料", "執筆統計", "AI", "GitHub と同期", "表示", "読み上げ", "保存していない書きかけ", "編集者モード", "更新", "バージョン確認", "ライセンス", "障害報告用の記録"]);
  });

  test("試しの画面はタブに置かず、すべての機能のいちばん下にだけ置く（2026-11-18 作者「テスト用のものでなくてもいい」）", () => {
    expect(TRIAL_ITEMS.map((i) => [i.label, i.built])).toEqual([
      ["縦書き・横書きの試し", "tategaki"],
      ["動作確認ページ", "check"],
    ]);
    for (const item of TRIAL_ITEMS) expect(SCREENS).toContain(item.built);
  });

  test("本体の操作を名指しする項目は、本体の詳細メニューにある名前", () => {
    const labels = bodyLabels();
    const named = TABS.flatMap((t) => t.sections.flatMap((s) => s.items)).filter((i) => i.action);
    expect(named.length).toBeGreaterThan(10);
    for (const item of named) expect(labels, item.action).toContain(item.action);
  });

  test("タブには作ってある項目だけを出す。中が空になったまとまりは見出しごと出さない（2026-11-18）", () => {
    const write = renderTab(TABS.find((t) => t.id === "write")!);
    expect(write).not.toContain("menu-item");
    expect(write).not.toContain("<h2>");
    const other = renderTab(TABS.find((t) => t.id === "other")!);
    expect(other).not.toContain("data-planned");
    expect(other).not.toContain("menu-badge");
    expect([...other.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1])).toEqual(["探して呼ぶ", "作品の資料", "設定", "ヘルプ"]);
  });

  test("いまのタブに印が付く", () => {
    const bar = renderTabBar(TABS, "proposals");
    expect(bar.match(/aria-current="page"/g)).toHaveLength(1);
    expect(bar).toContain('class="tab current" data-tab="proposals"');
  });
});

describe("すべての機能（4.4.1 の3段目）", () => {
  const list = buildActionList();

  test("本体の詳細メニューから作り、名前は本体と同じ字", () => {
    const labels = bodyLabels();
    expect(list.length).toBeGreaterThan(60);
    for (const entry of list) expect(labels).toContain(entry.label);
  });

  test("端末で出さないもの（4.4.2）は載せず、理由つきで別に並べる", () => {
    const names = new Set(list.map((e) => e.label));
    for (const label of ["フォルダー登録", "未登録作品検索", "Claude Code接続", "編集者へ渡す", "改行コード統一"]) {
      expect(names.has(label), label).toBe(false);
    }
    expect(list.some((e) => e.section === "編集者連携")).toBe(false);
    // PDF・EPUB は作る（2026-12-12 作者の答え）。こちらでは隠さない。PDF出力・EPUB出力は、統合の判定（外のプロセスを起こせない所では
    // 出さない）でまだ外れる。統合の部品が端末で動く形になれば載る。EPUBエディターは「未」で載る
    expect(names.has("EPUBエディター")).toBe(true);
    expect(Object.keys(HIDDEN_ON_MOBILE)).not.toContain("電子出版等");
    const hidden = hiddenActions();
    expect(hidden.map((h) => h.label)).toEqual(expect.arrayContaining(["フォルダー登録", "Claude Code接続"]));
    expect(hidden.map((h) => h.label)).not.toContain("PDF出力");
    for (const h of hidden) expect(h.reason.length).toBeGreaterThan(0);
    // 出さない理由の表の名前は、本体の木の名前か分類の名前（書き間違えると黙って出てしまう）
    const groups = new Set(ACTION_TREE.map((g) => g.label));
    const sections = new Set(ACTION_TREE.flatMap((g) => g.entries.filter((e) => e.kind === "section").map((e) => `${g.label}/${e.label}`)));
    const labels = bodyLabels();
    for (const key of Object.keys(HIDDEN_ON_MOBILE)) expect(groups.has(key) || sections.has(key) || labels.has(key), key).toBe(true);
  });

  test("どの行にも置き場が付き、作ってあるものは画面を開く", () => {
    for (const entry of list) expect(entry.place.length).toBeGreaterThan(0);
    for (const [label, screen] of Object.entries(BUILT_ACTIONS)) {
      expect(list.find((e) => e.label === label)?.built).toBe(screen);
    }
    const html = renderActionRows(list);
    expect(html.match(/data-screen=/g)).toHaveLength(Object.keys(BUILT_ACTIONS).length);
    // 外の URL を開く行（コミュニティ）は、画面を開かず <a> にする
    for (const [label, link] of Object.entries(LINK_ACTIONS)) expect(list.find((e) => e.label === label)?.link).toBe(link);
    expect(html.match(/data-link=/g)).toHaveLength(Object.keys(LINK_ACTIONS).length);
    expect(html.match(/data-planned=/g)).toHaveLength(list.length - Object.keys(BUILT_ACTIONS).length - Object.keys(LINK_ACTIONS).length);
  });

  test("別の場所で動く操作は「未」にせず、どこを押すかを出す（2026-12-11 作者の指摘）", () => {
    for (const [label, place] of Object.entries(ACTION_PLACES)) {
      const entry = list.find((e) => e.label === label);
      expect(entry?.place, label).toBe(place);
      expect(entry?.built, label).toBeDefined();
    }
    // 作品の一覧へ移るものは、移った先で知らせる字を持つ
    const html = renderActionRows(list);
    expect(html.match(/data-guide=/g)).toHaveLength(Object.values(BUILT_ACTIONS).filter((screen) => screen === "works").length);
    expect(html).toContain('data-guide="作品を長押し → 題の変更"');
  });

  test("モバイル版にだけある画面と押し所も載る（D0387）。同じ分類の中に並び、ユーザー辞書はアプリのキーボードを使う端末だけ", () => {
    const all = allActions({ ownKeyboard: true, editorMode: true });
    expect(all).toHaveLength(list.length + 15);
    for (const entry of MOBILE_ACTIONS) expect(SCREENS.concat("works"), entry.label).toContain(entry.built);
    // 分類の見出しが2度出ない
    const heads = [...renderActionRows(all).matchAll(/<h2 class="menu-group">([^<]+)<\/h2>/g)].map((match) => match[1]);
    expect(new Set(heads).size).toBe(heads.length);
    // 名前が、統合の写しの行と重ならない
    expect(new Set(all.map((entry) => entry.label)).size).toBe(all.length);
    for (const word of ["辞書", "キーボード"]) expect(searchActions(all, word).map((entry) => entry.label)).toContain("ユーザー辞書");
    const plain = allActions({ ownKeyboard: false, editorMode: false }).map((entry) => entry.label);
    expect(plain).toHaveLength(list.length + 13);
    expect(plain).not.toContain("ユーザー辞書");
    expect(plain).not.toContain("メモ");
    expect(renderActionRows(all)).toContain('data-guide="話を長押し → 名前の変更"');
  });

  test("検索：2〜3文字で絞れる・空白で区切ると全部を含む行・全角英数字も当たる", () => {
    expect(searchActions(list, "").length).toBe(list.length);
    expect(searchActions(list, "誤字").map((e) => e.label)).toContain("誤字脱字検知");
    expect(searchActions(list, "相関").map((e) => e.label)).toContain("人物相関図");
    expect(searchActions(list, "ＧＩＴＨＵＢ").length).toBeGreaterThan(0);
    const both = searchActions(list, "資料 人物");
    expect(both.length).toBeGreaterThan(0);
    for (const e of both) {
      const hay = `${e.label} ${e.group} ${e.section ?? ""} ${e.detail}`;
      expect(hay).toContain("資料");
      expect(hay).toContain("人物");
    }
    expect(renderActionRows(searchActions(list, "あるはずのない語"))).toContain("当てはまる機能がありません");
  });

  test("名前に < などが入っても、画面の HTML を壊さない", () => {
    const html = renderActionRows([{ label: "<b>x</b>", group: "g", detail: "", usesAI: false, place: "p" }]);
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>");
  });
});

describe("画面の切り替え（#/…）", () => {
  test("知らない名前・空はいちばん左のタブ", () => {
    expect(parseRoute("")).toMatchObject({ kind: "tab", tab: { id: "works" } });
    expect(parseRoute("#/nothing")).toMatchObject({ kind: "tab", tab: { id: "works" } });
    expect(parseRoute("#/other")).toMatchObject({ kind: "tab", tab: { id: "other" } });
    expect(parseRoute("#/tategaki")).toEqual({ kind: "tategaki" });
    expect(parseRoute("#/check")).toEqual({ kind: "check" });
    expect(parseRoute("#/all")).toEqual({ kind: "all" });
  });
});

describe("説明はレイアウトに任せる（2026-11-14 作者。設計書 4.6）", () => {
  test("項目の下の小さな注意は、データを消すかどうかの注意だけ", () => {
    const notes = TABS.flatMap((t) => t.sections.flatMap((s) => s.items.filter((i) => i.note).map((i) => `${i.label}：${i.note}`)));
    expect(notes).toEqual(["登録の解除：GitHub のリポジトリは消さない"]);
  });

  test("タブの画面に説明の行・設計書の番号を出さない。題はタブの名前", () => {
    for (const tab of TABS) {
      const html = renderTab(tab);
      expect(html).not.toMatch(/menu-lead|menu-how|設計書|【案】/);
      expect(html).toContain(`<span class="appbar-title">${tab.label}</span>`);
    }
  });
});
