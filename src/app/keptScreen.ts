import { episodeNameOf } from "../platform/paths";
import { isKeptPath, readKeptPath, type KeptContent, type KeptFile } from "../platform/keptFiles";
import { linesHtml } from "./conflictScreen";
import { escapeHtml } from "./menuScreen";

/**
 * **別に残した内容**の画面（決定 D0351。見本は `docs/試作/残した内容の案.html`。記録 434章）。同期の画面と話の一覧の下に並べ、押すと
 * 読むだけの画面（`#/kept/<作品>/<中の道>`）。文字列で作るので、DOM の無いテストでも中身を確かめられる
 */
export const KEPT_LABEL = "別に残した内容";
/** ［両方残す］のあとの知らせ。`work`：いま開いている作品とは別の作品の話（書庫は全部の作品の競合が並ぶ） */
export const keptNotice = (work?: string): string => `GitHub の内容は${work ? `、作品「${work}」の` : ""}「${KEPT_LABEL}」に保存しました`;
/** `sent`：GitHub に在る（一度も送信していない物に「GitHub からも」と言わない） */
export const keptDeleteQuestion = (sent: boolean): string => `残した内容を削除しますか？\nいまの話は変わりません。${sent ? "次の送信で、GitHub からも削除されます。" : ""}`;
/** 削除されたファイルの一覧の名前。残した内容は、元の話の名前と残した日時で出す */
export function deletedLabel(path: string, now = new Date()): string {
  const plain = (one: string) => one.replace(/\.(txt|md)$/i, "");
  if (!isKeptPath(path)) return plain(path);
  const kept = readKeptPath(path);
  const when = keptWhen(kept, now);
  return `${plain(kept.of)}（${KEPT_LABEL}${when ? `　${when}` : ""}）`;
}

/** 残した日時。今年でなければ年も出す */
export function keptWhen({ when, nth }: KeptFile, now = new Date()): string {
  if (!when) return "";
  return `${when.year === now.getFullYear() ? "" : `${when.year}/`}${when.month}/${when.day} ${when.hour}:${when.minute}${nth ? `（${nth}）` : ""}`;
}

/** 一覧。無ければ空 */
/** 見出しの下の説明（2027-01-02 作者の答え D0389） */
export const KEPT_NOTE = "この端末と GitHub で内容が違ったときに、もう片方を残したものです。押すと、いまの話との違いを確認できます。";

export function renderKeptList(root: string, kept: readonly KeptFile[], now = new Date()): string {
  if (kept.length === 0) return "";
  const rows = kept
    .map((one) => `<button class="ep" data-kept="${escapeHtml(one.path)}" data-root="${escapeHtml(root)}"><span class="no"></span><span class="name">${escapeHtml(episodeNameOf(one.of))}</span><span class="chars">${escapeHtml(keptWhen(one, now))}</span></button>`)
    .join("");
  return `<div class="ep-list kept-list"><h2 class="chap">${KEPT_LABEL}：${kept.length}</h2><p class="kept-note">${KEPT_NOTE}</p>${rows}</div>`;
}

export type KeptSide = "current" | "kept";

/** 読むだけの画面。もう片方に無い行に色（競合の画面と同じ見た目）。`removable` でなければ［削除］を出さない */
export function renderKeptView({ kept, current, unreadable }: KeptContent, side: KeptSide, removable: boolean): string {
  const tab = (one: KeptSide, label: string) => `<button data-kept-view="${one}" aria-pressed="${side === one}">${label}</button>`;
  const shown = side === "kept" ? kept : current;
  const other = side === "kept" ? current : kept;
  const body = shown
    ? `<div class="cf-text" data-side="${side}">${linesHtml(shown.text, (other ?? shown).text)}</div>`
    : `<p class="sync-state"><span class="flag warn">${unreadable ? "いまの話を読み込めませんでした" : "元の話が見つかりません"}</span></p>`;
  return `<div class="seg cf-tabs">${tab("current", "いまの話")}${tab("kept", "残した内容")}</div>${body}<div class="cf-choices">${shown ? `<button data-kept-copy>全文をコピー</button>` : ""}${removable ? `<button data-kept-delete class="danger">削除</button>` : ""}</div>`;
}
