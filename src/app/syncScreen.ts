import { conflictAmount, episodeNameOf } from "../platform/paths";
import { KEEP_WORDS_FILE } from "../platform/proofreadCheck";
import { POSTING_FILE } from "../shared";
import { escapeHtml } from "./menuScreen";
import type { KeptFile } from "../platform/keptFiles";
import { KEPT_LABEL, renderKeptList } from "./keptScreen";
import type { WorkSyncView } from "../platform/workSync";
import { needsSendText } from "./workListView";

/**
 * **同期の画面（G）**（設計書 6章。画面の見本は無いので、作品一覧・話の一覧の札と一覧の形にそろえる）。
 * 文字列で作るので、DOM の無いテストでも中身を確かめられる。配線は `shell.ts`（`#/sync/<作品>`）。
 *
 * - いちばん上に［取ってくる］［送る］（引継ぎ書 59章）。サインインしていなければ、押すと［GitHub と同期］を開く。
 *   GitHub の置き場が分からない作品（origin が無い・GitHub でない・git で持っていない）では灰色
 * - その下に、押した結果の1行（`#syncResult`）
 * - その下に、送っていない話の一覧（話を押すと原稿エディターで開く。消した話は押せない）
 * - 送っていない話が無ければ「同期済み」の印だけ（説明の文を並べない。設計書 4.6）
 * - 競合の［こちら］［あちら］［両方残す］は次の段（取ってこられるようになってから）
 */

/** 消した話の印 */
export const DELETED_STORY_LABEL = "消した";

/** GitHub の置き場が分からない作品で、灰色の［取ってくる］［送る］を押したとき */
export const NO_REMOTE_MESSAGE = "この作品の GitHub のリポジトリが見つかりません";

/**
 * ［取ってくる］［送る］が押せるか。`checking` は調べ終えるまで（灰色・押しても何も言わない）、
 * `signedOut` は押すとサインインの画面、`noRemote` は灰色
 */
export type SyncAccess = "checking" | "ready" | "signedOut" | "noRemote";

function actionButtons(access: SyncAccess, result = ""): string {
  const button = (label: string, run: "fetch" | "send") => {
    switch (access) {
      case "ready":
        return `<button data-sync-run="${run}">${escapeHtml(label)}</button>`;
      case "signedOut":
        return `<button data-screen="github">${escapeHtml(label)}</button>`;
      case "noRemote":
        return `<button class="planned" aria-disabled="true" data-planned="${NO_REMOTE_MESSAGE}">${escapeHtml(label)}</button>`;
      case "checking":
        return `<button class="planned" aria-disabled="true">${escapeHtml(label)}</button>`;
    }
  };
  return `<div class="seg sync-actions">${button("GitHub から受信", "fetch")}${button("GitHub へ送信", "send")}</div><p class="sync-result" id="syncResult" role="status">${escapeHtml(result)}</p>`;
}

/** この端末だけの作品の同期の画面（引継ぎ書 374章） */
export function renderLocalOnlyScreen(lastExport: string): string {
  return (
    `<div class="gh-panel"><p class="gh-state"><span class="flag warn">この端末だけ</span></p>` +
    `<button class="primary" data-link-cloud>クラウドに保存</button><button class="ghost" data-export-zip>書き出す（ZIP）</button>` +
    `<p class="local-export">${escapeHtml(`最後に書き出した日：${lastExport}`)}</p><p class="sync-result" id="syncResult" role="status"></p></div>`
  );
}

/** 取ってきた版と競合した話（リポジトリの中の道）。選んだものは `decision` */
export interface SyncConflictRow {
  path: string;
  /** `merge`：投稿の台帳・指摘対象外の記録を、両方の印（語）を残して合わせる（選ばなくてよい。押せない行にする。`syncConflict.ts`） */
  decision?: "ours" | "both" | "theirs" | "merge";
}

/** 選ばずに合わせる行の札（投稿の台帳と編集部の台帳は「印」、指摘対象外は「語」、ほかの設定資料は「項目」） */
function mergeLabel(path: string): string {
  if (path.endsWith(`/${KEEP_WORDS_FILE}`)) return "語を合わせる";
  return path.endsWith(".json") && !path.endsWith(`/${POSTING_FILE}`) ? "項目を合わせる" : DECISION_LABELS.merge;
}

/** 「送信が必要な話」の訳（母艦から 2027-01-02：「未送信」と並ぶと違いが分かりにくい） */
export const NEEDS_SEND_WHY = "GitHub に、同じ話の古い内容が残っています。送信すると、新しい内容にそろいます。";

const DECISION_LABELS = { ours: "この端末", both: "両方", theirs: "GitHub", merge: "印を合わせる" } as const;

/** 競合の一覧（取り込むまで出す）。押すと選ぶ画面。選んだ話には選んだものの印 */
function conflictList(root: string, conflicts: readonly SyncConflictRow[]): string {
  if (conflicts.length === 0) return "";
  // 全部選び終えて受信だけが残った回は、数を出さない（「競合：0話」の下に行が並ぶと、食い違って見える）
  const undecided = conflicts.filter((row) => !row.decision).map((row) => row.path);
  const rows = conflicts
    .map((row) => {
      const name = episodeNameOf(row.path);
      const mark = row.decision
        ? `<span class="flag ok">${row.decision === "merge" ? mergeLabel(row.path) : DECISION_LABELS[row.decision]}</span>`
        : `<span class="flag shu">選んでください</span>`;
      // 投稿の台帳を合わせる行は押せない（［こちら］を選ぶと、あちらの印を消して送ることになる）
      if (row.decision === "merge") {
        return `<div class="ep" data-merged-ledger="${escapeHtml(row.path)}"><span class="no"></span><span class="name">${escapeHtml(name)}</span><span class="chars">${mark}</span></div>`;
      }
      return `<button class="ep" data-conflict="${escapeHtml(row.path)}" data-root="${escapeHtml(root)}"><span class="no"></span><span class="name">${escapeHtml(name)}</span><span class="chars">${mark}</span></button>`;
    })
    .join("");
  return `<div class="ep-list sync-list conflict-list"><h2 class="chap">${undecided.length > 0 ? `競合：${conflictAmount(undecided)}` : "競合"}</h2>${rows}</div>`;
}

export function renderSyncScreen(
  root: string,
  state: WorkSyncView,
  access: SyncAccess = "checking",
  conflicts: readonly SyncConflictRow[] = [],
  /**
   * `root` が書庫（書庫の見出しの札から開いた。#228）。話の行は、その話の作品（「書庫/作品」）で開く。書庫そのものを作品として
   * 渡すと、字数の記録などが書庫の直下に書かれ、［送る］で出ていく。どの作品にも入らない書庫の直下のファイルは押せない行にする
   */
  library = false,
  /** 区別できない名前で受信が止まっている訳（`outcomeText`）。あるあいだは、どの競合も選べないので、競合の一覧を出さない */
  stopped?: string,
  /** 別に残した内容（`keptFiles.ts`）。競合の一覧の下に出す */
  kept: readonly KeptFile[] = []
): string {
  const episodeRoot = (path: string): string | undefined => {
    if (!library) return root;
    const parts = path.split("/");
    return parts.length >= 3 && parts[0] === root ? `${root}/${parts[1]}` : undefined;
  };
  // GitHub から追加している途中で止まった作品：受信も送信もせず、取り直しへ（引継ぎ書 377章）
  if (state === "half") {
    return (
      `<div class="gh-panel"><p class="gh-state"><span class="flag shu">追加の途中で停止</span></p>` +
      `<p class="half-import">GitHub から追加している途中で止まった作品です。もう一度追加すると、続きから使えます。この端末で書き足した内容は残します。</p>` +
      `<a class="primary" href="#/import">GitHub から追加</a><p class="sync-result" id="syncResult" role="status"></p></div>`
    );
  }
  const actions = actionButtons(state ? access : "noRemote", stopped);
  if (stopped) conflicts = [];
  if (!state) return `${actions}<div class="ep-list"><div class="work-empty" aria-hidden="true"></div></div>`;
  const conflictHtml = conflictList(root, conflicts);
  const keptHtml = renderKeptList(root, kept);
  // git で持っているのに数えられない：［受信］［送信］は押せる（作者が選ぶ）。送っていない話の一覧は出せない（引継ぎ書 250章）
  if (state === "unreadable") return `${actions}${conflictHtml}${keptHtml}<p class="sync-state"><span class="flag shu">状態を読み込めません</span></p>`;
  const { added = 0, removed = 0 } = state.kept ?? {};
  const others = (
    [
      [`${KEPT_LABEL}の追加`, added],
      [`${KEPT_LABEL}の削除`, removed],
      ["ほかの変更", state.otherCount - added - removed],
    ] as const
  )
    .filter(([, count]) => count > 0)
    .map(([label, count]) => `${label}：${count}`)
    .concat(state.toAlign ? [needsSendText(state.toAlign)] : [])
    .map((text) => `<span class="flag warn">${escapeHtml(text)}</span>`)
    .join(" ");
  const why = state.toAlign ? `<p class="sync-why">${NEEDS_SEND_WHY}</p>` : "";
  if (state.unsent.length === 0) {
    const flag = others || (conflictHtml || stopped ? "" : `<span class="flag ok">送信済み</span>`);
    return `${actions}${conflictHtml}${keptHtml}${flag ? `<p class="sync-state">${flag}</p>` : ""}${why}`;
  }
  const rows = state.unsent
    .map((file) => {
      const name = episodeNameOf(file.path);
      if (file.deleted) {
        return `<div class="ep" aria-disabled="true"><span class="no"></span><span class="name">${escapeHtml(name)}</span><span class="chars"><span class="flag warn">${DELETED_STORY_LABEL}</span></span></div>`;
      }
      const workRoot = episodeRoot(file.path);
      if (workRoot === undefined) {
        return `<div class="ep" aria-disabled="true"><span class="no"></span><span class="name">${escapeHtml(name)}</span><span class="chars"></span></div>`;
      }
      return `<button class="ep" data-episode="${escapeHtml(file.path)}" data-root="${escapeHtml(workRoot)}"><span class="no"></span><span class="name">${escapeHtml(name)}</span><span class="chars"></span></button>`;
    })
    .join("");
  // 無くなった話があるときだけ（自分で消したのなら、押さずに送ればよい）
  const restore = state.unsent.some((file) => file.deleted) ? `<div class="sync-restore"><button type="button" class="ghost" data-restore-deleted>削除された話の復元</button></div>` : "";
  return `${actions}${conflictHtml}${keptHtml}<div class="ep-list sync-list"><h2 class="chap">${escapeHtml(`未送信の話：${state.unsent.length}`)}${others}</h2>${why}${rows}</div>${restore}`;
}
