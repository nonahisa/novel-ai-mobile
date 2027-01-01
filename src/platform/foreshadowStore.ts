import {
  FORESHADOW_ID_PREFIX,
  FORESHADOW_SCHEMA_VERSION,
  emptyForeshadow,
  foreshadowFileName,
  nextForeshadowId,
  normalizeForComparison,
  parseForeshadow,
  type Foreshadow,
  type KnownForeshadow,
} from "../shared";
import { FileExistsError, FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import type { ForeshadowDraft } from "./foreshadowCheck";
import type { ResolutionDraft } from "./foreshadowResolve";
import { replaceTopLevelText } from "./jsonFieldEdit";
import { ledgerShapeProblem } from "./ledgerShapeGate";
import { readTextFile, writeTextFilePreservingFormat } from "./textFile";
import { readKind, type WorkTerms } from "./workTerms";

/**
 * **伏線の台帳**（`設定/foreshadows/` に1件1ファイル。本体の `core/foreshadowStore.ts` と同じ置き場・同じ形。引継ぎ書 310章）。
 * モバイル版が書くのは3つだけ：作者が［登録］を押した新しい1件（`addForeshadow`。在るファイルは書き換えない）と、
 * ［回収済み］を押した1件の、状態と回収の記録（`resolveForeshadow`。ほかの欄は替えない）と、伏線一覧で選んだ
 * 「未回収」と「意図して開けたまま」の入れ替え（`setForeshadowOpenness`。状態の字だけ）。
 *
 * 守り：
 * - 「無いときだけ作る」で書く。同じ名前が在れば上書きせず、番号を取り直す
 * - **番号はファイルの名前からも数える**。壊れて読めない1件の番号を、新しい1件に振らない（同じ番号が2つあると、片方が読めなくなる）
 * - **読めない記録が1件でもあれば足さない**（本体の設計書 5.5.5.1 と同じ。2026-12-27）。同じ伏線がもう在るかも確かめられない
 * - 2台で別々に足して番号が重なったら、統合の［番号の重なりの修正］で作者が直す（同 5.5.5.1。作者の答え 2026-12-23）
 * - 続けて押しても1件ずつ書く（同時に走ると、同じ番号を2つ取る）
 * - もう台帳に在る（名前か引用が同じ）なら書かない。走らせたあとで同期が届いていることがある
 */
const DIRECTORY = "foreshadows";

const OTHER_RECORD_TEXT = "伏線の記録が、ほかの端末で変更された可能性があるため、保存しませんでした。一覧を開き直してから、もう一度確認してください";

export interface ForeshadowLedger {
  records: Foreshadow[];
  errors: WorkTerms["errors"];
}

export async function readForeshadowLedger(store: FileStore, settingsDir: string): Promise<ForeshadowLedger> {
  const errors: WorkTerms["errors"] = [];
  return { records: await readKind(store, settingsDir, DIRECTORY, parseForeshadow, errors), errors };
}

/** 検算に渡す形（名前と引用） */
export function knownForeshadows(ledger: ForeshadowLedger): KnownForeshadow[] {
  return ledger.records.map(({ label, plantedQuote }) => ({ label, plantedQuote }));
}

export type AddForeshadowResult =
  | { kind: "added"; record: Foreshadow; path: string }
  | { kind: "already"; record: Foreshadow }
  /** 読めない記録があるので、足さなかった */
  | { kind: "unreadable"; count: number };

const queues = new Map<string, Promise<unknown>>();

/** その作品の台帳への書き込みを、前の1件が終わってから始める（前の失敗では列を止めない） */
function enqueue<T>(settingsDir: string, run: () => Promise<T>): Promise<T> {
  const next = (queues.get(settingsDir) ?? Promise.resolve()).then(run, run);
  queues.set(
    settingsDir,
    next.catch(() => undefined)
  );
  return next;
}

/** 台帳へ1件足す */
export function addForeshadow(store: FileStore, settingsDir: string, draft: ForeshadowDraft, options: { now?: Date; beforeWrite?: (path: string) => Promise<void> } = {}): Promise<AddForeshadowResult> {
  return enqueue(settingsDir, () => write(store, settingsDir, draft, options));
}

export type ResolveForeshadowResult =
  | { kind: "resolved"; label: string }
  /** もう未回収ではない（別の端末で回収済みにした・意図して開けたままにした） */
  | { kind: "notOpen"; label: string }
  /** その番号の伏線が無い・読めない・番号が2つある（どれを書き換えるか決められない） */
  | { kind: "missing" }
  | { kind: "refused"; detail: string };

/**
 * 在る1件を「回収済み」にする。**替えるのは状態・回収の話数・回収の引用・書いた時刻だけ**（作者のメモ・回収予定・知らない欄は、
 * ファイルに書いてあるまま残す）。読んでから書くまでに外で変わっていたら書かない。元は退避してから書く
 */
export function resolveForeshadow(store: FileStore, settingsDir: string, draft: ResolutionDraft, options: { now?: Date; beforeWrite?: (path: string) => Promise<void> } = {}): Promise<ResolveForeshadowResult> {
  return enqueue(settingsDir, async () => {
    const directory = joinStorePath(settingsDir, DIRECTORY);
    const names = await store.listFiles(directory).catch((error: unknown) => {
      if (error instanceof FileNotFoundError) return [];
      throw error;
    });
    const mine = names.filter((name) => name === `${draft.id}.json` || (name.startsWith(`${draft.id}_`) && name.endsWith(".json")));
    if (mine.length !== 1) return { kind: "missing" };
    const path = joinStorePath(directory, mine[0]!);
    const content = await readTextFile(store, path);
    let record: Foreshadow;
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(content.text) as Record<string, unknown>;
      record = parseForeshadow(raw);
    } catch {
      return { kind: "missing" };
    }
    if (record.id !== draft.id) return { kind: "missing" };
    // 番号の持ち主が替わっていたら、別の伏線を回収済みにしない（2台が同じ番号で登録し、同期で付け直したとき。引継ぎ書 379章）
    if (!sameText(record.label, draft.label)) return { kind: "refused", detail: OTHER_RECORD_TEXT };
    if (record.status !== "open") return { kind: "notOpen", label: record.label };
    const newer = ledgerShapeProblem("伏線", content.text, FORESHADOW_SCHEMA_VERSION);
    if (newer) return { kind: "refused", detail: newer };
    const next = { ...raw, status: "resolved", resolvedChapter: draft.chapter, resolvedQuote: draft.quote, updatedAt: (options.now ?? new Date()).toISOString() };
    await options.beforeWrite?.(path);
    const written = await writeTextFilePreservingFormat(store, path, `${JSON.stringify(next, null, 2)}\n`, content, content.hash);
    if (written.ok) return { kind: "resolved", label: record.label };
    return {
      kind: "refused",
      detail: written.reason === "modified_externally" ? "読み込んだあとで伏線の記録が変わったため、保存しませんでした。同期の完了後に、もう一度お試しください" : (written.detail ?? "伏線の記録を保存できませんでした"),
    };
  });
}

/** 作者が一覧で入れ替えられる状態（回収済みは、回収の記録が要るので `resolveForeshadow`） */
export type ForeshadowOpenness = Extract<Foreshadow["status"], "open" | "intentional">;

export type SetOpennessResult =
  | { kind: "changed"; label: string }
  /** 画面で見た状態と、いまの状態が違う（別の端末で変えた） */
  | { kind: "stale"; label: string }
  /** その番号の伏線が無い・読めない・番号が2つある */
  | { kind: "missing" }
  | { kind: "refused"; detail: string };

/**
 * 「未回収」と「意図して開けたまま」を入れ替える。**替えるのはファイルの中の状態の字だけ**で、ほかは1字も動かさない
 * （字下げ・知らない欄・改行も。`jsonFieldEdit.ts`）。書いた時刻（`updatedAt`）も替えない——本体は保存のたびに入れ直すが、
 * 本体でこの時刻を見るのは回収確認の控えの鍵だけで、状態が変わればその鍵も変わる。
 * 元は退避してから書く
 */
export function setForeshadowOpenness(
  store: FileStore,
  settingsDir: string,
  id: string,
  change: { from: ForeshadowOpenness; to: ForeshadowOpenness },
  /** `label`：画面で見た見出し。違えば書かない（番号の持ち主が替わっている） */
  options: { label?: string; beforeWrite?: (path: string) => Promise<void> } = {}
): Promise<SetOpennessResult> {
  return enqueue(settingsDir, async () => {
    const directory = joinStorePath(settingsDir, DIRECTORY);
    const names = await store.listFiles(directory).catch((error: unknown) => {
      if (error instanceof FileNotFoundError) return [];
      throw error;
    });
    const mine = names.filter((name) => name === `${id}.json` || (name.startsWith(`${id}_`) && name.endsWith(".json")));
    if (mine.length !== 1) return { kind: "missing" };
    const path = joinStorePath(directory, mine[0]!);
    const content = await readTextFile(store, path);
    let record: Foreshadow;
    try {
      record = parseForeshadow(JSON.parse(content.text));
    } catch {
      return { kind: "missing" };
    }
    if (record.id !== id) return { kind: "missing" };
    if (options.label !== undefined && !sameText(record.label, options.label)) return { kind: "refused", detail: OTHER_RECORD_TEXT };
    if (record.status !== change.from) return { kind: "stale", label: record.label };
    const newer = ledgerShapeProblem("伏線", content.text, FORESHADOW_SCHEMA_VERSION);
    if (newer) return { kind: "refused", detail: newer };
    const next = replaceTopLevelText(content.text, "status", change.to);
    if (next === undefined) return { kind: "refused", detail: "伏線の記録の形式を読み取れないため、保存しませんでした" };
    await options.beforeWrite?.(path);
    const written = await writeTextFilePreservingFormat(store, path, next, content, content.hash);
    if (written.ok) return { kind: "changed", label: record.label };
    return {
      kind: "refused",
      detail: written.reason === "modified_externally" ? "読み込んだあとで伏線の記録が変わったため、保存しませんでした。もう一度お試しください" : (written.detail ?? "伏線の記録を保存できませんでした"),
    };
  });
}

async function write(store: FileStore, settingsDir: string, draft: ForeshadowDraft, options: { now?: Date; beforeWrite?: (path: string) => Promise<void> }): Promise<AddForeshadowResult> {
  const directory = joinStorePath(settingsDir, DIRECTORY);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { records, errors } = await readForeshadowLedger(store, settingsDir);
    const same = records.find((item) => sameText(item.label, draft.label) || sameText(item.plantedQuote, draft.quote));
    if (same) return { kind: "already", record: same };
    if (errors.length > 0) return { kind: "unreadable", count: errors.length };
    const now = (options.now ?? new Date()).toISOString();
    const record: Foreshadow = {
      ...emptyForeshadow(nextForeshadowId([...records, ...(await idsFromNames(store, directory))]), draft.label),
      note: draft.note,
      plantedChapter: draft.chapter,
      plantedQuote: draft.quote,
      source: "ai",
      // 元は AI の読み。作者が手で入れたものと区別する（本体と同じ）
      autoGenerated: true,
      createdAt: now,
      updatedAt: now,
    };
    const path = joinStorePath(directory, foreshadowFileName(record));
    await store.createDirectory(directory);
    await options.beforeWrite?.(path);
    try {
      await store.writeFile(path, new TextEncoder().encode(`${JSON.stringify(record, null, 2)}\n`), { mode: "create" });
      return { kind: "added", record, path };
    } catch (error) {
      // 読んでから書くまでのあいだに同じ名前ができた（同期が届いた）。上書きせず、読み直して番号を取り直す
      if (!(error instanceof FileExistsError)) throw error;
    }
  }
  throw new Error("伏線の記録が続けて変わっているため、登録しませんでした。同期の完了後に、もう一度お試しください");
}

function sameText(left: string, right: string): boolean {
  const a = normalizeForComparison(left);
  return a !== "" && a === normalizeForComparison(right);
}

/** ファイルの名前にある番号（中身が壊れて読めないものも数える） */
async function idsFromNames(store: FileStore, directory: string): Promise<Foreshadow[]> {
  let names: string[];
  try {
    names = await store.listFiles(directory);
  } catch (error) {
    if (error instanceof FileNotFoundError) return [];
    throw error;
  }
  return names.flatMap((name) => {
    const id = new RegExp(`^${FORESHADOW_ID_PREFIX}_[0-9]+`).exec(name)?.[0];
    return id ? [emptyForeshadow(id, name)] : [];
  });
}
