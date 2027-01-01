import { noteFailure } from "../platform/failureLog";
import { applyBulk, undoBulkEpisode, type BulkEpisode, type BulkLeftReason, type UndoEpisode } from "../platform/applyBulk";
import type { FileStore } from "../platform/fileStore";
import { askChoice, tell } from "./dialog";
import { escapeHtml } from "./menuScreen";
import { addProposals, kindOf, readProposals, writeProposals, type RemovedLines, type TypoProposal } from "./typoProposals";

/**
 * **［校正・メモ］の頭の、組ごとにまとめて採る行**（表記ゆれ。2026-12-11 作者の答え「まとめて採れる」。絵は
 * `docs/試作/表記ゆれの画面の案/3_採り方.png`。引継ぎ書 302章）。本文を替える部品は `platform/applyBulk.ts`。
 *
 * - 押すと「○話・○件を直す」の確認を1回出す
 * - 1話ごとに、戻すための控え（{@link BulkRecord}）を端末に置いてから本文を書く。途中でアプリが落ちても、何話まで
 *   替わったかが行に出て、戻せる。**控えを置けなければ、その話は書かずに止める**（戻せない書き換えをしない）
 * - 替えなかった所は一覧に残し、話の名前と訳を窓で出す
 * - ［元に戻す］は、替えたあとで作者が直した行には触れない
 */
export interface BulkRecord {
  id: string;
  root: string;
  group: string;
  startedAt: string;
  /** 直そうとした話の数と、終わった話の数（残した話も数える） */
  total: number;
  done: number;
  /** 最後まで進んだか、作者が止めて終わったか。false のままなら、途中で落ちている */
  finished: boolean;
  /** 採った指摘（戻したら一覧へ返す） */
  items: TypoProposal[];
  files: UndoEpisode[];
}

export const BULK_RECORDS_KEY = "novelai.proposals.bulk";
/** 覚えておく数と日数。古いものから捨てる（本文の退避は `.novelai-recovery` に別に残る） */
const RECORD_LIMIT = 5;
const RECORD_DAYS = 7;

export function readBulkRecords(storage: Pick<Storage, "getItem"> | undefined, now: Date = new Date()): BulkRecord[] {
  try {
    const value = JSON.parse(storage?.getItem(BULK_RECORDS_KEY) ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    const oldest = now.getTime() - RECORD_DAYS * 24 * 60 * 60 * 1000;
    return value.filter(
      (item): item is BulkRecord =>
        typeof item === "object" &&
        item !== null &&
        ["id", "root", "group", "startedAt"].every((key) => typeof (item as Record<string, unknown>)[key] === "string") &&
        Array.isArray((item as BulkRecord).items) &&
        Array.isArray((item as BulkRecord).files) &&
        (item as BulkRecord).files.length > 0 &&
        Date.parse((item as BulkRecord).startedAt) >= oldest
    );
  } catch {
    return [];
  }
}

/** 控えを書く。書けなければ false（端末の空きが無い など） */
function putRecord(storage: Pick<Storage, "getItem" | "setItem">, record: BulkRecord): boolean {
  const rest = readBulkRecords(storage).filter((item) => item.id !== record.id);
  try {
    storage.setItem(BULK_RECORDS_KEY, JSON.stringify([...rest, ...(record.files.length > 0 ? [record] : [])].slice(-RECORD_LIMIT)));
    return true;
  } catch {
    return false;
  }
}

/** 話の名前を変えたら、戻す控えの中の道も新しい名前へ（`episodeRenameFollow.ts`）。作品を外したら（`to` なし）その作品の控えを捨てる */
export function followBulkRecords(storage: Pick<Storage, "getItem" | "setItem">, root: string, rename?: { from: string; to: string }): void {
  const records = readBulkRecords(storage);
  if (!records.some((record) => record.root === root)) return;
  const move = <T extends { path: string }>(item: T): T => (rename && item.path === rename.from ? { ...item, path: rename.to } : item);
  const next = records.flatMap((record) => (record.root !== root ? [record] : rename ? [{ ...record, items: record.items.map(move), files: record.files.map(move) }] : []));
  storage.setItem(BULK_RECORDS_KEY, JSON.stringify(next));
}

/** 付箋の行を消したら、戻す控えの中の、下の行の番号も詰める（詰めないと、行が合わずに戻せない所が残る） */
export function followRemovedBulkLines(storage: Pick<Storage, "getItem" | "setItem">, path: string, gone: RemovedLines): void {
  const records = readBulkRecords(storage);
  if (!records.some((record) => record.files.some((file) => file.path === path))) return;
  const up = <T extends { line: number }>(item: T): T => (item.line >= gone.line + gone.count ? { ...item, line: item.line - gone.count } : item);
  const next = records.map((record) => ({
    ...record,
    items: record.items.map((item) => (item.path === path ? up(item) : item)),
    files: record.files.map((file) => (file.path === path ? { ...file, changes: file.changes.map(up) } : file)),
  }));
  storage.setItem(BULK_RECORDS_KEY, JSON.stringify(next));
}

/** まとめて採れる組（作品と組の名前ごと）。一覧に出た順 */
export interface BulkGroup {
  root: string;
  group: string;
  items: TypoProposal[];
}

export function bulkGroupsOf(list: readonly TypoProposal[], roots: ReadonlySet<string>): BulkGroup[] {
  const groups = new Map<string, BulkGroup>();
  for (const item of list) {
    if (kindOf(item) !== "notation" || !item.group || !roots.has(item.root)) continue;
    const key = `${item.root}\n${item.group}`;
    const known = groups.get(key) ?? { root: item.root, group: item.group, items: [] };
    known.items.push(item);
    groups.set(key, known);
  }
  return [...groups.values()];
}

const folderName = (root: string) => root.slice(root.lastIndexOf("/") + 1);
const episodeName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.(txt|md)$/i, "");

/** 組の行と、いちばん新しい控えの行。どちらも無ければ空 */
export function renderBulkRows(groups: readonly BulkGroup[], records: readonly BulkRecord[], roots: ReadonlySet<string>): string {
  const last = records.filter((record) => roots.has(record.root)).at(-1);
  const several = new Set([...groups.map((group) => group.root), ...(last ? [last.root] : [])]).size > 1;
  const name = (root: string, text: string) => escapeHtml(several ? `${folderName(root)}：${text}` : text);
  const rows = groups.map(
    (group, index) =>
      `<div class="bulk-row"><span class="bulk-name">${name(group.root, `${group.group}・${group.items.length}件`)}</span>` +
      `<button type="button" data-bulk-accept="${index}">${group.items.length > 1 ? `${group.items.length}件とも採る` : "採る"}</button></div>`
  );
  if (last) {
    const what = last.finished ? `採用済み・${last.items.length}件` : `途中まで採用（${last.done}／${last.total}話）・${last.items.length}件`;
    rows.push(
      `<div class="bulk-row"><span class="bulk-name">${name(last.root, last.group)}<small>${escapeHtml(what)}</small></span>` +
        `<button type="button" class="ghost" data-bulk-undo="${escapeHtml(last.id)}">元に戻す</button></div>`
    );
  }
  return rows.length > 0 ? `<div class="bulk-rows">${rows.join("")}</div>` : "";
}

const LEFT_TEXT: Readonly<Record<BulkLeftReason, string>> = {
  changed: "行が変わっています",
  external: "本文がほかのアプリや端末で変更されました",
  conflict: "競合が残っています",
  locked: "編集者が校閲中です",
  failed: "保存できませんでした",
};

/** 終わったあとの知らせ。全部替わったなら1行。残したものがあれば、話の名前と訳を並べる */
export function bulkResultText(episodes: readonly Pick<BulkEpisode, "path" | "applied" | "left">[], untouched: number): { text: string; complete: boolean } {
  const changed = episodes.filter((episode) => episode.applied.length > 0);
  const count = changed.reduce((sum, episode) => sum + episode.applied.length, 0);
  const head = count > 0 ? `${changed.length}話・${count}件を直しました` : "直した箇所はありません";
  const left = episodes.filter((episode) => episode.left.length > 0);
  if (left.length === 0 && untouched === 0) return { text: head, complete: true };
  const lines = left.map((episode) => `${episodeName(episode.path)}：${episode.left.length}件（${LEFT_TEXT[episode.left[0]!.reason]}）`);
  if (untouched > 0) lines.push(`変更していない話：${untouched}話`);
  const again = left.some((episode) => episode.left.some((item) => item.reason === "changed")) ? "\n\n行が変わった箇所は、もう一度［表記ゆれ］を実行すると検出できます。" : "";
  return { text: `${head}。次は一覧に残しました。\n\n${lines.join("\n")}${again}`, complete: false };
}

export interface BulkDeps {
  store: FileStore;
  storage: Pick<Storage, "getItem" | "setItem">;
  beforeWrite?: (path: string) => Promise<void>;
  undecidedConflicts: (root: string) => Promise<readonly string[]>;
  toast: (text: string) => void;
}

/** 走っているあいだ画面を覆う窓。［中止］（端末の［戻る］も同じ）で、いまの話を終えてから止める */
function openProgress(total: number): { show: (done: number) => void; stopped: () => boolean; close: () => void } {
  const backdrop = document.createElement("div");
  backdrop.className = "dialog-backdrop";
  backdrop.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true"><p class="dialog-message" id="bulkProgress"></p><div class="dialog-actions"><button type="button" data-answer="no">中止</button></div></div>`;
  let stop = false;
  const button = backdrop.querySelector<HTMLButtonElement>('[data-answer="no"]')!;
  button.addEventListener("click", () => {
    stop = true;
    button.disabled = true;
  });
  const show = (done: number) => {
    backdrop.querySelector<HTMLElement>("#bulkProgress")!.textContent = `直しています（${done}／${total}話）`;
  };
  show(0);
  document.body.appendChild(backdrop);
  return { show, stopped: () => stop, close: () => backdrop.remove() };
}

/** 確かめてから、組をまとめて採る。替えたものがあれば true */
export async function acceptBulk(deps: BulkDeps, group: BulkGroup): Promise<boolean> {
  const total = new Set(group.items.map((item) => item.path)).size;
  if (!(await askChoice(`「${group.group}」を、${total}話・${group.items.length}件直します。`, "直す", "やめる"))) return false;
  let undecided: Set<string>;
  try {
    undecided = new Set(await deps.undecidedConflicts(group.root));
  } catch (error) {
    // 競合の残った話に当てない
    noteFailure("まとめて採る（競合の調べ）", error);
    await tell("競合が残っていないかを確認できなかったため、直しませんでした。もう一度お試しください");
    return false;
  }
  const record: BulkRecord = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, root: group.root, group: group.group, startedAt: new Date().toISOString(), total, done: 0, finished: false, items: [], files: [] };
  const byId = new Map(group.items.map((item) => [item.id, item]));
  const episodes: BulkEpisode[] = [];
  let recordFailed = false;
  const progress = openProgress(total);
  let untouched: number;
  try {
    ({ untouched } = await applyBulk({
      store: deps.store,
      items: group.items,
      undecidedConflicts: undecided,
      ...(deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {}),
      stopped: () => progress.stopped() || recordFailed,
      prepare: (episode) => {
        const next = {
          ...record,
          items: [...record.items, ...episode.applied.flatMap((id) => byId.get(id) ?? [])],
          files: [...record.files, { path: episode.path, changes: episode.changes }],
        };
        if (putRecord(deps.storage, next)) return true;
        recordFailed = true;
        return false;
      },
      onEpisode: (episode, done) => {
        episodes.push(episode);
        progress.show(done);
        record.done = done;
        const gone = new Set(episode.applied);
        if (gone.size > 0) {
          record.items.push(...episode.applied.flatMap((id) => byId.get(id) ?? []));
          record.files.push({ path: episode.path, changes: episode.changes });
        }
        // 書けなかった話は、先に置いた控えから外れる（`record` に足していない）
        if (!recordFailed) putRecord(deps.storage, record);
        if (gone.size > 0) writeProposals(deps.storage, readProposals(deps.storage).filter((item) => !gone.has(item.id)));
      },
    }));
  } finally {
    progress.close();
  }
  record.finished = true;
  putRecord(deps.storage, record);
  const result = bulkResultText(episodes, untouched);
  if (recordFailed) {
    await tell(`${result.text}\n\n端末の空き容量が不足し、元に戻すためのバックアップを作れなかったため、ここで中止しました。直した話は一覧の［元に戻す］で戻せます。`);
  } else if (result.complete) deps.toast(result.text);
  else await tell(result.text);
  return record.files.length > 0;
}

/** まとめて採った組を元に戻す。戻せた指摘は一覧へ返す */
export async function undoBulk(deps: Omit<BulkDeps, "undecidedConflicts">, id: string): Promise<void> {
  const record = readBulkRecords(deps.storage).find((item) => item.id === id);
  if (!record) return;
  const count = record.files.reduce((sum, file) => sum + file.changes.length, 0);
  if (!(await askChoice(`「${record.group}」の ${record.files.length}話・${count}件を、直す前に戻します。`, "戻す", "やめる"))) return;
  let restored = 0;
  const left: string[] = [];
  for (const file of [...record.files]) {
    const result = await undoBulkEpisode(deps.store, file, deps.beforeWrite);
    restored += result.restored;
    const remaining = new Set(result.left.map((change) => change.line));
    const back = record.items.filter((item) => item.path === file.path && !remaining.has(item.line));
    if (result.restored > 0) writeProposals(deps.storage, returnItems(readProposals(deps.storage), back));
    if (result.left.length > 0) left.push(`${episodeName(file.path)}：${result.left.length}件（${LEFT_TEXT[result.reason ?? "failed"]}）`);
    // 作者がそのあと直した行は、戻す控えからも外す（何度押しても戻らない）。校閲中などは残す（あとで戻せる）
    const keep = result.reason !== undefined && result.reason !== "changed";
    const gone = new Set(back.map((item) => item.id));
    record.files = record.files.filter((item) => item !== file).concat(keep ? [{ path: file.path, changes: result.left }] : []);
    record.items = record.items.filter((item) => (keep ? !gone.has(item.id) : item.path !== file.path));
    putRecord(deps.storage, record);
  }
  if (left.length === 0) deps.toast(`${restored}件を元に戻しました`);
  else await tell(`${restored}件を元に戻しました。次は、そのままです。\n\n${left.join("\n")}`);
}

/** 戻した指摘を一覧へ返す（覚えた時刻はいまにする。同じ指摘は重ねない） */
function returnItems(list: readonly TypoProposal[], back: readonly TypoProposal[]): TypoProposal[] {
  let next = [...list];
  for (const item of back) next = addProposals(next, item.root, [item], kindOf(item));
  return next;
}
