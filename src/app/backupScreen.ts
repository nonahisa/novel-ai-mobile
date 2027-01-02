import { postingSiteInfo } from "../shared";
import { addBackup, planBackupPlace, type AddedBackup, type BackupPlace } from "../platform/backupPlace";
import { readBackup, type Backup, type NotBackup, type OwnBackup, type SiteBackup } from "../platform/backupImport";
import { noteFailure } from "../platform/failureLog";
import type { FileStore } from "../platform/fileStore";
import type { GitFsBackend } from "../platform/gitFs";
import { WorkZipProblem, fileSource, type ZipSource } from "../platform/workZipRead";
import { savedWhen } from "./lostScreen";
import { escapeHtml, renderAppBar } from "./menuScreen";

/**
 * **［バックアップ取込］の画面**（`#/backup`。［作品］の［＋］から。D0404・D0410・D0411。記録 451章。見本は `docs/試作/バックアップ取込の案.html`）。
 * 見分けと読み取りは `platform/backupImport.ts`、置く所は `platform/backupPlace.ts`。
 *
 * **［作品を追加］を押すまで何も書かない。今ある作品には触れない**
 */
export const BACKUP_LABEL = "バックアップ取込";
/** 端末の選ぶ画面で選べる形。中身で見分けるので、広めに取る */
export const BACKUP_ACCEPT = ".zip,.txt,.md,application/zip,application/x-zip-compressed,application/octet-stream,text/plain";

const number = (value: number) => value.toLocaleString("ja-JP");
const field = (label: string, value: string) => `<p class="extract-field"><b>${label}</b>${escapeHtml(value)}</p>`;
const notice = (text: string) => `<p class="extract-notice">${escapeHtml(text)}</p>`;

/** 番号の並び。多ければ頭だけ */
const stories = (numbers: readonly number[]): string => numbers.slice(0, 5).map((one) => `第${one}話`).join("・") + (numbers.length > 5 ? `ほか${numbers.length - 5}話` : "");

/** 追加する前に言うこと（どれも、追加は止めない） */
function siteNotices(backup: SiteBackup): string[] {
  const numbers = [
    ...(backup.missing.length > 0 ? [`${stories(backup.missing)}がありません。`] : []),
    ...(backup.repeated.length > 0 ? [`${stories(backup.repeated)}が2つ以上あります。`] : []),
  ];
  return [
    ...(backup.split === null ? ["話ごとに分けられない形のため、1つのファイルのまま追加します。"] : []),
    ...(numbers.length > 0 ? [`${numbers.join("")}このまま追加できます。`] : []),
    ...(backup.dropped.length > 0 ? [`同じ内容の話が${backup.dropped.length}件あったため、1つにまとめます。`] : []),
    ...(backup.skipped.length > 0 ? [`話ではないファイル${backup.skipped.length}件は追加しません。`] : []),
    ...(backup.replaced > 0 ? [`①や • などの記号が、バックアップの時点で「?」に置き換わっている可能性があります（「?」は${number(backup.replaced)}個）。投稿サイトで UTF-8 を選んでダウンロードしたファイルなら、そのまま残ります。`] : []),
  ];
}

/** 全話が1つのファイルの物だけ、話ごとに分けるかを訊く（D0417） */
function splitQuestion({ split }: SiteBackup): string {
  if (!split) return "";
  const note = [...(split.chapters > 0 ? [`章立ても追加します（${number(split.chapters)}章）`] : []), ...(split.unnumbered > 0 ? [`${number(split.unnumbered)}話は話数を読み取れないため、並び順の番号を付けます`] : [])].join("。");
  const option = (value: "split" | "whole", label: string, small: string) =>
    `<li><label class="extract-card"><input type="radio" name="backupSplit" value="${value}"${value === "split" ? " checked" : ""} /><div><p class="extract-name">${label}</p>${small ? `<p class="extract-field">${small}</p>` : ""}</div></label></li>`;
  return `<h2 class="extract-group">話ごとに分けて取り込みますか？</h2><ul class="extract-cards">${option("split", "話ごとに分ける", note)}${option("whole", "1つのファイルのまま", "")}</ul>`;
}

export function renderBackup(backup: OwnBackup | SiteBackup, place: BackupPlace, now = new Date()): string {
  const fields =
    backup.kind === "own"
      ? [
          field("種類", "このアプリの書き出し"),
          field("話", `${number(backup.stories)}話`),
          field("設定資料", `${number(backup.materials)}件`),
          field("書き出した日", savedWhen(backup.when, now)),
        ]
      : [
          field("種類", backup.site ? `${postingSiteInfo(backup.site).label}のバックアップ` : "サイト不明"),
          field("話", `${number(backup.stories)}話${backup.collected ? "（1つのファイルに全話）" : ""}`),
          field("字数", `${number(backup.chars)}字`),
        ];
  const notices = [
    ...(place.numbered ? [`「${backup.title}」は、すでに端末にあります。別の作品「${place.title}」として追加します。今の作品は変更しません。`] : []),
    ...(backup.kind === "site" ? siteNotices(backup) : []),
  ];
  return (
    `<div class="extract-card lost-one"><div><p class="extract-name">${escapeHtml(backup.title)}</p>${fields.join("")}${field("保存先", "この端末だけ")}</div></div>` +
    notices.map(notice).join("") +
    (backup.kind === "site" ? splitQuestion(backup) : "") +
    `<div class="lost-actions"><button type="button" class="primary" data-add-backup>作品を追加</button></div>`
  );
}

const REASONS: Record<NotBackup["reason"], (name: string) => string> = {
  other: (name) => `「${name}」は、取り込めるバックアップではありません。`,
  workFolder: (name) => `「${name}」は作品のフォルダーのようですが、このアプリの［書き出す（ZIP）］の形ではないため、取り込めません。`,
  tooLarge: (name) => `「${name}」は大きすぎるため、取り込めません。`,
  sameNames: (name) => `「${name}」には、大文字と小文字だけが違う名前のファイルがあるため、取り込めません。`,
  brokenSettings: (name) => `「${name}」は、作品の設定ファイルを読み込めないため、取り込めません。`,
};
const ACCEPTED = [
  ["このアプリの［書き出す（ZIP）］", "ZIP"],
  ["カクヨム", "ZIP"],
  ["小説家になろう", "ZIP・テキスト"],
  ["アルファポリス", "テキスト"],
  ["サイト不明（話のテキストが入った物）", "ZIP"],
] as const;

/** 取り込めないとき。`text` は訳 */
export function renderNotBackup(text: string): string {
  return (
    notice(text) +
    `<h2 class="extract-group">取り込めるファイル</h2><ul class="extract-kinds">${ACCEPTED.map(([name, note]) => `<li class="plain"><span>${name}</span><small>${note}</small></li>`).join("")}</ul>` +
    `<div class="lost-actions"><button type="button" class="ghost" data-pick-backup>別のファイルを選択</button></div>`
  );
}

export const notBackupText = (reason: NotBackup["reason"], name: string): string => REASONS[reason](name);

export const addedText = (added: AddedBackup): string => `「${added.title}」を追加しました${added.noChapters === "unmatched" ? "。章立ては追加できませんでした" : ""}`;

/** 選んだファイル（道に載せられないので、画面を移るあいだだけ持つ） */
let held: ZipSource | undefined;

/** ファイルを選ぶ欄。押すたびに作ると答えが届かないことがあるので、画面に置いておく */
export function backupPicker(screen: HTMLElement, picked: () => void): HTMLInputElement {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = BACKUP_ACCEPT;
  picker.hidden = true;
  picker.id = "backupFile";
  screen.appendChild(picker);
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    if (!file) return;
    held = fileSource(file);
    picker.value = "";
    picked();
  });
  return picker;
}

export interface BackupDeps {
  store: FileStore;
  /** 端末でないとき（画面の試験）は無い。追加はできない */
  backend: GitFsBackend | undefined;
  stillHere(): boolean;
  toast(text: string): void;
  /** 追加を終えた。画面を離れていても呼ぶ */
  done(added: AddedBackup, notice: string): void;
}

/** 選んだファイルが無ければ（開き直した）、false */
export function mountBackup(screen: HTMLElement, deps: BackupDeps): boolean {
  if (!held) return false;
  const { store, backend, stillHere, toast } = deps;
  screen.innerHTML = `${renderAppBar(BACKUP_LABEL, { back: true })}<div class="extract lost" id="backupSlot"></div>`;
  const slot = screen.querySelector<HTMLElement>("#backupSlot")!;
  const show = (html: string) => {
    if (stillHere()) slot.innerHTML = html;
  };
  let backup: Backup | undefined;
  let adding = false;
  /** 選び直したら、前の読み取りの答えは捨てる */
  let turn = 0;
  const read = async () => {
    const source = held!;
    const mine = ++turn;
    backup = undefined;
    show(`<p class="extract-empty" role="status">読み込んでいます…</p>`);
    try {
      const found = await readBackup(source);
      const place = found.kind === "none" ? undefined : await planBackupPlace(backend ?? { readdir: async () => [] }, store, found.title);
      if (mine !== turn) return;
      backup = found;
      show(found.kind === "none" ? renderNotBackup(notBackupText(found.reason, source.name)) : renderBackup(found, place!));
    } catch (error) {
      if (mine !== turn) return;
      noteFailure("バックアップの読み込み", error);
      show(renderNotBackup(error instanceof WorkZipProblem ? error.message : `「${source.name}」を読み込めませんでした。もう一度選択してください。`));
    }
  };
  const picker = backupPicker(screen, () => void read());
  slot.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!button || adding) return;
    if (button.dataset.pickBackup !== undefined) return picker.click();
    const chosen = backup;
    if (button.dataset.addBackup === undefined || !chosen || chosen.kind === "none") return;
    if (!backend) return toast("端末のアプリで使えます");
    adding = true;
    const choices = [...slot.querySelectorAll<HTMLInputElement>("[name=backupSplit]")];
    const split = choices.some((one) => one.checked && one.value === "split");
    for (const one of choices) one.disabled = true;
    button.disabled = true;
    button.textContent = "追加しています…";
    void addBackup({ backend, store, backup: chosen, split, onProgress: (done, all) => (button.textContent = `追加しています（${done}/${all}）`) }).then(
      (added) => {
        held = undefined;
        deps.done(added, addedText(added));
      },
      (error: unknown) => {
        adding = false;
        for (const one of choices) one.disabled = false;
        noteFailure("バックアップの取り込み", error);
        button.disabled = false;
        button.textContent = "作品を追加";
        toast(error instanceof WorkZipProblem ? error.message : "作品を追加できませんでした。端末の空き容量を確認して、もう一度お試しください");
      }
    );
  });
  void read();
  return true;
}
