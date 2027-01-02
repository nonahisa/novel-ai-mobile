import { ACTION_TREE, COMMUNITY_DISCORD_URL, isItemVisibleInRuntime, type ActionGroup, type ActionItem } from "../shared";

/**
 * **予定している画面とメニューの並べ方**（Android詳細設計書 4.3・4.4.1〜4.4.3 の【案】。
 * `docs/試作/メニュー試作.html` と同じ並べ方）。
 *
 * 作者の頼み（2026-11-07）：「予定されている画面（メニュー構造（未開発グレーアウト化））」。
 * 【案】はまだ決まっていないので、**作者が触って決める材料**として、案のとおりに全部並べる。
 * まだ作っていない項目は押せない形（灰色）にし、押したら「まだ作っていません」と出す。
 * 作ってある項目（`built`）だけが画面を開く。
 *
 * 画面の描き方は `menuScreen.ts`。ここは中身（何をどこに置くか）だけを持ち、テストで見張る。
 */

/** 開ける画面 */
/** `proposals` は［提案］のタブ（頭に、最後に開いた話の誤字脱字の入口がある） */
export type ScreenId = "works" | "tategaki" | "check" | "allActions" | "github" | "import" | "display" | "licenses" | "ai" | "drafts" | "proposals" | "stats" | "update" | "materials" | "issueReport" | "aloud" | "editorMode" | "userDictionary";

/**
 * 外の決まった URL を端末のブラウザで開く項目（画面を持たない）。開く先は ここの1つずつだけで、作品や原稿は送らない。
 * Capacitor は、アプリの外の URL へのリンクを端末のブラウザへ渡す
 */
export type LinkId = "community";

export const LINKS: Readonly<Record<LinkId, string>> = {
  community: COMMUNITY_DISCORD_URL,
};

/** メニューの1項目 */
export interface PlannedItem {
  label: string;
  /**
   * 項目の下の小さな注意。**データを消す・外へ送るなど、見落とすと損が大きいことだけ**に使う
   * （2026-11-14 作者「不要なセカンダリラベルや説明を避け、レイアウトに説明させてください」。設計書 4.6）
   */
  note?: string;
  /** 作ってあれば、開く画面 */
  built?: ScreenId;
  /** 外の URL を開く項目なら、その名前（`LINKS`） */
  link?: LinkId;
  /** 本体の詳細メニューの操作を名指しするとき（「すべての機能」と同じ名前） */
  action?: string;
}

/** 画面の中のまとまり */
export interface PlannedSection {
  title: string;
  items: PlannedItem[];
}

/** 下のタブ（設計書 4.3 の狭い段。4つ） */
export interface PlannedTab {
  id: "works" | "write" | "proposals" | "other";
  label: string;
  sections: PlannedSection[];
}

export const TABS: readonly PlannedTab[] = [
  {
    id: "works",
    label: "作品",
    sections: [
      {
        title: "作品の長押し",
        items: [
          { label: "題の変更", action: "作品名変更" },
          { label: "登録の解除", note: "GitHub のリポジトリは消さない" },
          { label: "シリーズ", action: "シリーズ連結" },
          { label: "作品の設定" },
        ],
      },
      {
        title: "話の長押し",
        items: [
          { label: "誤字脱字", action: "誤字脱字検知" },
          { label: "推敲", action: "推敲" },
          { label: "プロット逸脱", action: "プロット逸脱検知" },
          { label: "矛盾検知", action: "矛盾検知" },
          { label: "伏線検知", action: "伏線検知" },
          { label: "伏線回収確認", action: "伏線回収確認" },
          { label: "あらすじ", action: "各話あらすじ" },
        ],
      },
      {
        title: "同期",
        items: [{ label: "保存・同期", action: "保存・同期" }],
      },
    ],
  },
  {
    id: "write",
    label: "書く",
    sections: [
      {
        title: "原稿",
        items: [{ label: "話を開いて書く" }],
      },
      {
        title: "上のバーの［…］",
        items: [
          { label: "新しい話" },
          { label: "章の追加" },
          { label: "書き出し" },
          { label: "AI の実行" },
          { label: "AIに相談", action: "AIに相談" },
        ],
      },
      {
        title: "字を選んだときの帯",
        items: [
          { label: "ルビ", action: "ルビ付与" },
          { label: "傍点", action: "傍点付与" },
          { label: "資料", action: "設定資料集閲覧" },
          { label: "AIに相談" },
        ],
      },
    ],
  },
  {
    id: "proposals",
    // 横の板と同じ［校正・メモ］（2026-12-08 作者の答え「下のタブも［校正・メモ］に揃える」。引継ぎ書 279章）
    label: "校正・メモ",
    sections: [
      {
        title: "校正・メモ",
        items: [
          { label: "提案の一覧" },
          { label: "採る" },
          { label: "見送る" },
          { label: "まとめて採用・見送り" },
          { label: "編集者の提案" },
        ],
      },
    ],
  },
  {
    id: "other",
    label: "ほか",
    sections: [
      {
        title: "探して呼ぶ",
        items: [
          { label: "すべての機能", built: "allActions" },
          { label: "AIに相談", action: "AIに相談" },
          { label: "簡単ステップメニュー" },
        ],
      },
      {
        title: "作品の資料",
        items: [
          { label: "プロット", action: "プロット自力作成" },
          { label: "設定資料", action: "設定資料集閲覧", built: "materials" },
          { label: "執筆統計", action: "執筆統計", built: "stats" },
          { label: "書き出し・広報", action: "新話投稿" },
        ],
      },
      {
        title: "設定",
        items: [
          { label: "AI", action: "AI設定", built: "ai" },
          { label: "GitHub と同期", built: "github" },
          { label: "表示", built: "display" },
          // 2026-11-29 作者の答え「［ほか］→［設定］に置く」：読み上げの速さと声（`aloudSettings.ts`）
          { label: "読み上げ", built: "aloud" },
          // 2027-01-02 作者の答え D0388「保存していない書きかけ」（前は「書きかけの控え」）
          { label: "保存していない書きかけ", built: "drafts" },
          // 2026-12-06 作者の答え「案1：［ほか］→［設定］。端末ごと」：編集者モード（設計書 13.2。名前は名詞の形の決まりで「編集者モード」）
          { label: "編集者モード", built: "editorMode" },
          { label: "更新", built: "update" },
          { label: "確認省略解除・初回設定" },
        ],
      },
      {
        title: "ヘルプ",
        items: [
          { label: "使い方", action: "使い方" },
          { label: "バージョン確認", built: "check", action: "バージョン確認" },
          { label: "ライセンス", built: "licenses" },
          // 2026-11-26 作者の答え「A ヘルプに Discord を足す」。本体の「ヘルプ › コミュニティ」と同じ URL
          // 2026-11-28 作者の答え「3つとも作る」。本体の「障害報告用の記録」と同じ記録の形（`issueReportScreen.ts`）
          { label: "障害報告用の記録", action: "障害報告用の記録", built: "issueReport" },
          { label: "コミュニティ（Discord）", action: "コミュニティ", link: "community" },
        ],
      },
    ],
  },
];

/**
 * **試しの画面**（2026-11-18 作者「画面配置もテスト用のものでなくてもいいかもしれません」）。ふだんの道（タブ）からは外し、
 * 「すべての機能」のいちばん下にだけ置く。自動のテストと実機の試しは、ここか `#/tategaki`・`#/check` で開く
 */
export const TRIAL_ITEMS: readonly PlannedItem[] = [
  { label: "縦書き・横書きの試し", built: "tategaki" },
  { label: "動作確認ページ", built: "check" },
];

/* ---------- すべての機能（4.4.1 の3段目） ---------- */

/** 「すべての機能」の1行 */
export interface ActionEntry {
  label: string;
  group: string;
  section?: string;
  detail: string;
  usesAI: boolean;
  /** 設計書 4.4.2 の置き場（どこから呼ぶ予定か） */
  place: string;
  /** 作ってあれば、開く画面 */
  built?: ScreenId;
  /** 外の URL を開く項目なら、その名前（`LINKS`） */
  link?: LinkId;
}

/**
 * 端末で出さないもの（設計書 4.4.2・3章 #12・#13・4.4.3、試作の判断）。
 * 「端末で使えない操作は、どの段にも出さない」（4.4.1）。
 */
export const HIDDEN_ON_MOBILE: Readonly<Record<string, string>> = {
  // 電子出版等（PDF・EPUB）は 2026-12-12 作者の答え「統合の形が決まってから作る（統合の部品を借りる）」で隠すのをやめた。作るまでは「未」で出す
  "作品管理/編集者連携": "［ほか］→ 設定 → 編集者モード にまとめてある",
  未登録作品検索: "端末ではフォルダーを選ばない（4.4.3）",
  フォルダー登録: "端末ではフォルダーを選ばない（4.4.3）",
  "Claude Code接続": "MCP サーバーを持たない（3章 #12）",
  外部AI指示書設置: "外の AI に作品を触らせるのはパソコンの側（3章 #12）",
  "外部AI許可／取消": "外の AI に作品を触らせるのはパソコンの側（3章 #12）",
  改行コード統一: "端末では改行を選ぶ場面が無い（試作での仮の判断）",
  手元のAIモデル解放: "そのパソコンのメモリーから下ろす操作（統合 1.38.0）",
  誤字の学習用データ: "そのパソコンに貯める操作（統合 1.38.0）",
};

/** 大分類・小分類ごとの置き場（設計書 4.4.2 の表） */
export const PLACES: Readonly<Record<string, string>> = {
  執筆データ: "［ほか］→ 執筆統計",
  作品管理: "作品を長押し",
  "作品管理/新規執筆開始": "［作品］の［＋］→ 新規作成",
  "作品管理/既存原稿登録": "［作品］の［＋］",
  "作品管理/クラウド取得": "［作品］の［＋］→ GitHub から追加",
  "作品管理/GitHub作品管理": "［ほか］→ 設定 → GitHub と同期",
  "作品管理/作品別設定": "作品を長押し → 作品の設定",
  新作構想: "［ほか］→ プロット",
  "作品執筆/相談・助言": "話を開いて［…］",
  "作品執筆/原稿整備": "［書く］の上のバーの［…］",
  自己校正: "話を長押し → AI の実行（結果は［校正・メモ］）",
  資料管理: "［ほか］→ 設定資料",
  投稿脱稿: "［ほか］→ 書き出し・広報",
  環境設定: "［ほか］→ 設定",
  "環境設定/初回設定": "［ほか］→ 設定のいちばん下",
  ヘルプ: "［ほか］→ ヘルプ",
};

/**
 * 操作ごとの置き場。分類の置き場（`PLACES`）では、どこを押すかまで分からないもの。動くものは、いまの画面の釦の名前で書く
 * （2026-12-11 作者の指摘：動くのに「未」と出ていた。引継ぎ書 298章）
 */
export const ACTION_PLACES: Readonly<Record<string, string>> = {
  作品名変更: "作品を長押し → 題の変更",
  シリーズ連結: "作品を長押し → シリーズ",
  "形式・ジャンル": "作品を長押し → 作品の設定 → 形式・ジャンル",
  作品の種類: "作品を長押し → 作品の設定 → 作品の種類",
  メモの印: "作品を長押し → 作品の設定 → メモの印",
  本文起点: "［作品］の［＋］→ 新規作成",
  GitHubから追加: "［作品］の［＋］→ GitHub から追加",
  バックアップ取込: "［作品］の［＋］→ バックアップ取込",
  "保存・同期": "［作品］の［全体同期］",
  各話あらすじ: "話を長押し → あらすじ",
  設定資料集閲覧: "［ほか］→ 設定資料",
  AIに相談: "話を開いて［…］→ AIに相談",
  // 5種類は1回で返るので、入口は1つ（0.23.0）
  一括抽出: "［ほか］→ 設定資料 → 資料の抽出",
  単話設定抽出: "［ほか］→ 設定資料 → 資料の抽出",
  人物抽出: "［ほか］→ 設定資料 → 資料の抽出",
  場所抽出: "［ほか］→ 設定資料 → 資料の抽出",
  能力抽出: "［ほか］→ 設定資料 → 資料の抽出",
  組織抽出: "［ほか］→ 設定資料 → 資料の抽出",
  世界観抽出: "［ほか］→ 設定資料 → 資料の抽出",
  表記ゆれ検知: "作品を長押し → 表記ゆれ",
  矛盾検知: "話を長押し → 矛盾検知",
  伏線検知: "話を長押し → 伏線検知",
  伏線回収確認: "話を長押し → 伏線回収確認",
  伏線一覧: "［校正・メモ］→ 作品を見る → 伏線一覧",
  位置関係の照合: "［校正・メモ］→ 作品を見る → 位置関係",
  指摘対象外管理: "［校正・メモ］→ 作品を見る → 指摘対象外",
  // 話の画面の［校正］の窓で「作品全体」を選ぶ（0.9.34 から動くのに、一覧では「未」だった）
  校正一括実行: "話を開いて［校正］→ 作品全体",
};

/** 本体の操作のうち、モバイル版で作ってあるもの（名前 → 開く画面）。`works` は、開いたあと置き場を知らせる */
export const BUILT_ACTIONS: Readonly<Record<string, ScreenId>> = {
  バージョン確認: "check",
  AI設定: "ai",
  // 走らせる話を選ぶのは話の長押しか［提案］の頭（最後に開いた話）。すべての機能からは［提案］を開く
  誤字脱字検知: "proposals",
  推敲: "proposals",
  異字同訓: "proposals",
  プロット逸脱検知: "proposals",
  執筆統計: "stats",
  障害報告用の記録: "issueReport",
  作品名変更: "works",
  シリーズ連結: "works",
  "形式・ジャンル": "works",
  作品の種類: "works",
  メモの印: "works",
  本文起点: "works",
  GitHubから追加: "import",
  バックアップ取込: "works",
  "保存・同期": "works",
  各話あらすじ: "works",
  設定資料集閲覧: "materials",
  一括抽出: "materials",
  単話設定抽出: "materials",
  人物抽出: "materials",
  場所抽出: "materials",
  能力抽出: "materials",
  組織抽出: "materials",
  世界観抽出: "materials",
  AIに相談: "works",
  表記ゆれ検知: "works",
  矛盾検知: "works",
  伏線検知: "works",
  伏線回収確認: "works",
  伏線一覧: "proposals",
  位置関係の照合: "proposals",
  指摘対象外管理: "proposals",
  校正一括実行: "works",
};

/** 本体の操作のうち、外の URL を開くもの（名前 → `LINKS`） */
export const LINK_ACTIONS: Readonly<Record<string, LinkId>> = {
  コミュニティ: "community",
};

function hiddenReason(label: string, group: string, section?: string): string | undefined {
  return HIDDEN_ON_MOBILE[label] ?? (section ? HIDDEN_ON_MOBILE[`${group}/${section}`] : undefined) ?? HIDDEN_ON_MOBILE[group];
}

function placeOf(group: string, section?: string): string {
  return (section ? PLACES[`${group}/${section}`] : undefined) ?? PLACES[group] ?? "［ほか］→ すべての機能";
}

/** 端末の一覧に載せるか（本体の判定に、端末の事情を足す） */
function shownOnMobile(item: ActionItem): boolean {
  // 端末は外のプロセスを起動できない（false）。ブラウザ版だけの操作・旧入口も出さない
  return !item.hiddenFromActionList && isItemVisibleInRuntime(item, false) && !item.browserOnly && !item.supersededBy;
}

/** 本体の詳細メニューの木を、端末の「すべての機能」の一覧にする */
export function buildActionList(tree: readonly ActionGroup[] = ACTION_TREE): ActionEntry[] {
  const out: ActionEntry[] = [];
  const push = (item: ActionItem, group: string, section?: string) => {
    if (!shownOnMobile(item) || hiddenReason(item.label, group, section)) return;
    out.push({
      label: item.label,
      group,
      section,
      detail: item.detail.trim(),
      usesAI: item.usesAI === true,
      place: ACTION_PLACES[item.label] ?? placeOf(group, section),
      built: BUILT_ACTIONS[item.label],
      link: LINK_ACTIONS[item.label],
    });
  };
  for (const group of tree) {
    if (hiddenReason("", group.label)) continue;
    for (const entry of group.entries) {
      if (entry.kind === "section") {
        if (hiddenReason("", group.label, entry.label)) continue;
        for (const item of entry.items) push(item, group.label, entry.label);
      } else {
        push(entry, group.label);
      }
    }
  }
  return out;
}

const mobile = (label: string, group: string, detail: string, place: string, built: ScreenId = "works"): ActionEntry => ({ label, group, detail, usesAI: false, place, built });

/**
 * **モバイル版にだけある画面と押し所**（2027-01-02 作者の答え D0387「AとBの両方を足す」）。統合のメニューの写しには載らないので、
 * 探しても見つからなかった。長押しや［…］から使う物は、作品の一覧を開いて場所を知らせる（`works`。「作品名変更」などと同じ）
 */
export const MOBILE_ACTIONS: readonly ActionEntry[] = [
  mobile("ユーザー辞書", "環境設定", "登録した語を、変換の候補に表示します。パソコンの Rittoku IME の辞書を、ファイルから追加できます キーボード 漢字変換", "キーボードの［形］→ ユーザー辞書", "userDictionary"),
  mobile("GitHub と同期", "環境設定", "GitHub のサインインと、サインアウト", "［ほか］→ 設定", "github"),
  mobile("表示", "環境設定", "本文の書体と、変換中の線の位置", "［ほか］→ 設定", "display"),
  mobile("読み上げ", "環境設定", "読み上げの速さと声", "［ほか］→ 設定", "aloud"),
  mobile("保存していない書きかけ", "環境設定", "保存されなかった書きかけの確認と削除", "［ほか］→ 設定", "drafts"),
  mobile("編集者モード", "環境設定", "編集者として、作品の校閲と提案を行います", "［ほか］→ 設定", "editorMode"),
  mobile("更新", "環境設定", "新しいバージョンの確認とインストール", "［ほか］→ 設定", "update"),
  mobile("ライセンス", "ヘルプ", "使用している書体と変換エンジンのライセンス", "［ほか］→ ヘルプ", "licenses"),
  mobile("登録の解除", "作品管理", "この端末から作品を外します。GitHub のリポジトリは削除しません", "作品を長押し → 登録の解除"),
  // 「作品名変更」と並ぶので、一覧でだけ（話）を付ける
  mobile("名前の変更（話）", "作品執筆", "話の名前とファイル名の変更", "話を長押し → 名前の変更"),
  mobile("新しい話", "作品執筆", "話の追加", "話を開いて［…］→ 新しい話"),
  mobile("章の追加", "作品執筆", "章の見出しの追加", "話を開いて［…］→ 章の追加"),
  mobile("メモ", "作品執筆", "本文の中に残すメモ", "話を開いて［…］→ メモ"),
  mobile("書き出し", "投稿脱稿", "話の本文のコピーと共有", "話を開いて［…］→ 書き出し"),
  mobile("投稿の印", "投稿脱稿", "投稿済みと未投稿の記録", "話を開いて［…］→ 投稿の印"),
];

/** 「すべての機能」に並べる全部。モバイル版だけの物は、同じ分類の終わりに入れる。ユーザー辞書はアプリのキーボードを使う端末だけ、メモは編集者モードだけ（作者の作品の［…］には無い） */
export function allActions({ ownKeyboard, editorMode }: { ownKeyboard: boolean; editorMode: boolean }): ActionEntry[] {
  const out = buildActionList();
  for (const entry of MOBILE_ACTIONS) {
    if ((entry.built === "userDictionary" && !ownKeyboard) || (entry.label === "メモ" && !editorMode)) continue;
    const last = out.map((item) => item.group).lastIndexOf(entry.group);
    out.splice(last < 0 ? out.length : last + 1, 0, entry);
  }
  return out;
}

/** 端末で出さない操作（作者が「なぜ無いのか」を確かめられるように一覧にする） */
export function hiddenActions(tree: readonly ActionGroup[] = ACTION_TREE): { label: string; reason: string }[] {
  const out: { label: string; reason: string }[] = [];
  for (const group of tree) {
    for (const entry of group.entries) {
      const items = entry.kind === "section" ? entry.items : [entry];
      const section = entry.kind === "section" ? entry.label : undefined;
      for (const item of items) {
        if (item.hiddenFromActionList || item.browserOnly || item.supersededBy) continue;
        const reason = hiddenReason(item.label, group.label, section);
        if (reason) out.push({ label: item.label, reason });
      }
    }
  }
  return out;
}

/**
 * 検索欄で絞る。空白で区切った語が、名前・分類・小分類・説明の**どれかに全部**含まれる行。
 * 大文字小文字・全角半角の英数字は区別しない（打ちにくい画面で2〜3文字で絞れるように。4.4.1）
 */
export function searchActions(list: readonly ActionEntry[], query: string): ActionEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  return list.filter((entry) => {
    const hay = fold([entry.label, entry.group, entry.section ?? "", entry.detail].join(" "));
    return words.every((word) => hay.includes(word));
  });
}

function fold(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}
