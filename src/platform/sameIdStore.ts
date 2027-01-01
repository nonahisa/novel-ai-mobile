import { hashBytes } from "novel-ai-assistant/src/core/hash";
import {
  DUPLICATE_ID_FOLDERS,
  DUPLICATE_ID_SINGLE_FILES,
  mentionsId,
  parseRepairNote,
  type DuplicateIdFile,
  type DuplicateIdPlan,
  type DuplicateIdRepairNote,
  type NotedGroup,
  type PlannedChange,
} from "../shared";
import { FileExistsError, FileNotFoundError, dirname, joinStorePath, type FileStore } from "./fileStore";
import { createRecoveryPath } from "./textFile";
import { readAllSettled } from "./workTerms";

/**
 * **番号の重なりの直しの、読み書きの側**（引継ぎ書 407章。2027-01-01 作者の答え「スマホでも直したい」）。
 * 決め方（見つける・どの記録がどの番号を指すか・書き換えの計画）は本体の `core/duplicateIds.ts` をそのまま使う。
 * ここは本体の `core/duplicateIdStore.ts`（`vscode` を読むので借りられない）を写した物で、**順番と守りは本体と同じにする。**
 *
 * ## 書く順番（どこで止まっても中身が消えない順）
 *
 * 1. 「どのファイルを何番にするか」の控えを置く（送らない `.aiwriter/cache/`。置き場も形も本体と同じ）
 * 2. 書き換えるファイルの写しを回復先へ置く
 * 3. 新しい番号のファイルを**新しく作り**、読み直して確かめる
 * 4. その番号を指す記録を書き換える（このときには指す先がもう在る）
 * 5. 古いファイルを回復先へ写し、写しを照らしてから消す。重なっていた資料は最後——ここまで済んで初めて重なりが消えるので、
 *    手前で落ちたら、もう一度押して続きができる
 * 6. 控えを消す
 *
 * 途中で失敗したら、書いた分を逆の順に戻す。アプリごと止められたら戻せないので、次に押したとき控えから続ける。
 * 直している間に**元のファイルだけが消え、新しい番号のほうが在る**なら、戻さずに済んだ分と控えを残して止まる。
 *
 * ## 本体と違う所
 *
 * - 保存の道（`writeTextFilePreservingFormat`・`saveRecord`）は通さない。更新の時刻や知らない欄を動かさず、番号の字だけを替える
 * - 古いファイルは名前の変更1手で移せないので、「写す → 照らす → 読んだときの中身のままなら消す」
 * - 書く前に `beforeWrite`（`touchedPaths.ts`）を通す。番号の付け替えは大きさが変わらず、isomorphic-git が見落とす
 * - 置き換え・消去は `expectedHash` を渡し、置き場にも直前に照らさせる
 */

const NOTE_PATH = "aiwriter/cache/duplicate-id-repair.json";

export interface SameIdRoots {
  /** 設定フォルダー（置き場の根から） */
  readonly settings: string;
  /** `.aiwriter`（置き場の根から） */
  readonly aiwriter: string;
}

export interface SameIdSnapshot {
  readonly files: readonly DuplicateIdFile[];
  /** `DuplicateIdFile.path` → 読んだときのバイト */
  readonly bytes: ReadonlyMap<string, Uint8Array>;
  readonly roots: SameIdRoots;
  /** 途中で止まった直しの控え。無ければ undefined */
  readonly note: Uint8Array | undefined;
}

export class SameIdRepairError extends Error {
  constructor(
    message: string,
    /** 何も変わっていない（始める前に止めた・元に戻せた）か */
    readonly unchanged: boolean,
    /** 作者に見てもらう場所。元に戻せなかったときに入る */
    readonly paths: readonly string[] = [],
    /** 戻せなかったのではなく、済んだ分を**わざと戻さずに**止めたか */
    readonly keptProgress = false
  ) {
    super(message);
    this.name = "SameIdRepairError";
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

function locate(roots: SameIdRoots, name: string): string {
  const cut = name.indexOf("/");
  return joinStorePath(roots[name.slice(0, cut) as keyof SameIdRoots], name.slice(cut + 1));
}

async function readIfExists(store: FileStore, path: string): Promise<Uint8Array | undefined> {
  try {
    return await store.readFile(path);
  } catch (error) {
    if (error instanceof FileNotFoundError) return undefined;
    throw error;
  }
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/**
 * BOM を残して読む（書き戻したときに消さない）。UTF-8 として読めない字があるファイルは、書き戻すと中身が変わるので、
 * JSON として読めない形にして「読めないファイル」の道へ回す（本体と同じ）
 */
function decode(bytes: Uint8Array): string {
  const loose = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  return hashBytes(encode(loose)) === hashBytes(bytes) ? loose : `読めない文字があります\n${loose}`;
}

/** 設定資料と、番号が書いてある記録を全部読む。**何も書かない。** 読めない物が1つでもあれば投げる（見落としたまま直さない） */
export async function readSameIdSnapshot(store: FileStore, roots: SameIdRoots): Promise<SameIdSnapshot> {
  const names: string[] = [];
  for (const folder of DUPLICATE_ID_FOLDERS) {
    let entries: string[];
    try {
      entries = await store.listFiles(locate(roots, folder));
    } catch (error) {
      if (error instanceof FileNotFoundError) continue;
      throw error;
    }
    for (const name of [...entries].sort()) if (name.endsWith(".json")) names.push(`${folder}/${name}`);
  }
  names.push(...DUPLICATE_ID_SINGLE_FILES);
  const contents = await readAllSettled(store, names.map((name) => locate(roots, name)));
  const files: DuplicateIdFile[] = [];
  const bytes = new Map<string, Uint8Array>();
  for (const [index, name] of names.entries()) {
    const read = contents[index]!;
    if (!read.ok) {
      if (read.error instanceof FileNotFoundError) continue;
      throw read.error;
    }
    bytes.set(name, read.bytes);
    files.push({ path: name, text: decode(read.bytes) });
  }
  return { files, bytes, roots, note: await readIfExists(store, locate(roots, NOTE_PATH)) };
}

/** 控えの文。無ければ undefined */
export const repairNoteText = (snapshot: SameIdSnapshot): string | undefined => snapshot.note && decode(snapshot.note);

/** 控えだけを読む（画面に「途中で止まっています」を出すかどうか）。読めなければ undefined */
export async function readStoppedRepair(store: FileStore, aiwriter: string): Promise<DuplicateIdRepairNote | undefined> {
  try {
    const bytes = await readIfExists(store, locate({ settings: "", aiwriter }, NOTE_PATH));
    return bytes && parseRepairNote(decode(bytes));
  } catch {
    return undefined;
  }
}

async function putNote(store: FileStore, file: string, bytes: Uint8Array): Promise<void> {
  await store.createDirectory(dirname(file));
  try {
    await store.writeFile(file, bytes, { mode: "create" });
  } catch (error) {
    if (!(error instanceof FileExistsError)) throw error;
    await store.writeFile(file, bytes, { mode: "overwrite" });
  }
}

/** 控えを `previous`（無ければ「控えが無い」）へ戻す。失敗しても投げない（残った控えは、次に押したときファイルと突き合わせる） */
async function putNoteBack(store: FileStore, snapshot: SameIdSnapshot, previous: Uint8Array | undefined): Promise<void> {
  const file = locate(snapshot.roots, NOTE_PATH);
  try {
    if (previous) await putNote(store, file, previous);
    else await store.deleteFile(file);
  } catch {
    // 残っても、直しを取り違えることは無い
  }
}

/** 要らなくなった控えを消す */
export const clearRepairNote = (store: FileStore, snapshot: SameIdSnapshot): Promise<void> => putNoteBack(store, snapshot, undefined);

type Undo =
  | { kind: "created"; target: string; written: Uint8Array; source: string }
  | { kind: "rewritten"; target: string; written: Uint8Array; original: Uint8Array }
  | { kind: "retired"; target: string; original: Uint8Array };

const isRecordPath = (name: string): boolean => name.startsWith("settings/");

export interface ApplySameIdInput {
  readonly plan: DuplicateIdPlan;
  /** この端末の番号（控えに書く） */
  readonly device: string;
  /** 前の控えのうち、今回は手を付けない組。直し終えても控えに残す */
  readonly carried?: readonly NotedGroup[];
  /** 書く直前に、その道をアプリが書いた控えへ（`touchedPaths.ts`） */
  readonly beforeWrite?: (path: string) => Promise<void>;
}

/** 計画のとおりに書く。**作者が選んでいる間に変わっていたら、何も書かずに止める。** 元のファイルを残した回復先を返す */
export async function applySameIdPlan(store: FileStore, snapshot: SameIdSnapshot, input: ApplySameIdInput): Promise<{ recoveryPaths: string[] }> {
  const { plan, device, carried = [] } = input;
  await assertUnchanged(store, snapshot, plan);

  const at = (name: string): string => locate(snapshot.roots, name);
  const original = (name: string): Uint8Array => {
    const bytes = snapshot.bytes.get(name);
    if (!bytes) throw new Error(`「${baseName(name)}」の読んだときの中身がありません。`);
    return bytes;
  };
  const touch = async (path: string): Promise<void> => {
    await input.beforeWrite?.(path).catch(() => undefined);
  };
  const create = async (path: string, bytes: Uint8Array): Promise<void> => {
    await touch(path);
    await store.writeFile(path, bytes, { mode: "create" });
  };
  const replace = async (path: string, bytes: Uint8Array, before: Uint8Array): Promise<void> => {
    await touch(path);
    await store.writeFile(path, bytes, { mode: "overwrite", expectedHash: hashBytes(before) });
  };
  const assertContent = async (path: string, expected: Uint8Array, what: string): Promise<void> => {
    const current = await readIfExists(store, path);
    if (current && hashBytes(current) === hashBytes(expected)) return;
    throw new Error(`${what}（${baseName(path)}）の中身が、思っていたものと違います。`);
  };
  const keepCopy = async (path: string, bytes: Uint8Array): Promise<string> => {
    const copy = await createRecoveryPath(store, path);
    await store.writeFile(copy, bytes, { mode: "create" });
    await assertContent(copy, bytes, "回復先の写し");
    return copy;
  };

  /** 書いたあとの、いまの中身のはずのもの。写しを書き換えてから確かめる道があるので分けて持つ */
  const written = new Map<string, Uint8Array>();
  const expected = (name: string): Uint8Array => written.get(name) ?? original(name);
  const undo: Undo[] = [];
  /** 自分が作ったのか、同時に届いたのかが決められないファイル。消さない */
  const uncertain: string[] = [];
  const recoveryPaths: string[] = [];
  /** 新しい番号のファイルが在ると確かめた資料。元だけが消えたら、もう戻れない */
  const placed: { source: string; target: string }[] = plan.changes.flatMap((change) =>
    change.kind === "retire" ? [{ source: at(change.from), target: at(change.copy) }] : []
  );
  const noteOf = (groups: readonly NotedGroup[]): Uint8Array => {
    const note: DuplicateIdRepairNote = { version: 1, device, groups };
    return encode(`${JSON.stringify(note, null, 2)}\n`);
  };
  /** 何も書けずに止まっても、続きを見分けるために控えを残すか */
  let keepNote = false;

  try {
    await putNote(store, at(NOTE_PATH), noteOf([...plan.note.groups, ...carried]));
  } catch (error) {
    // 控えが無いまま書き始めると、途中で閉じたときに続きを見分けられない
    await putNoteBack(store, snapshot, snapshot.note);
    throw new SameIdRepairError(messageOf(error), true);
  }

  try {
    for (const change of plan.changes) if (change.kind === "rewrite") recoveryPaths.push(await keepCopy(at(change.path), original(change.path)));

    // 資料を先に、それを指す案（承認待ち）をあとに置く。指す先の無い案を作らない
    const moves = plan.changes
      .filter((change): change is Extract<PlannedChange, { kind: "move" }> => change.kind === "move")
      .sort((left, right) => Number(isRecordPath(right.from)) - Number(isRecordPath(left.from)));
    for (const move of moves) {
      const bytes = encode(move.text);
      const target = at(move.to);
      const source = at(move.from);
      /** 同じ直しが同期で届き、元のファイルも消えている。新しいほうを自分の書いたものとして続ける */
      const alreadyMoved = async (): Promise<boolean> => {
        const arrived = await readIfExists(store, target);
        if (!arrived) return false;
        const identical = hashBytes(arrived) === hashBytes(bytes);
        const sourceGone = !(await readIfExists(store, source));
        if (identical && sourceGone) return true;
        // 元がこれから消えるかもしれない・もう消えている。控えを残せば、次に押したとき、この資料を指す記録がどちらのことかを訊ける
        if (identical || sourceGone) keepNote = true;
        return false;
      };
      let arrived = await alreadyMoved();
      if (!arrived) {
        if (await readIfExists(store, target)) throw arrivedMeanwhile(target);
        try {
          await create(target, bytes);
          undo.push({ kind: "created", target, written: bytes, source });
        } catch (error) {
          arrived = await alreadyMoved().catch(() => false);
          if (!arrived) {
            // 中身が同じでも自分のものとは限らない。同じ直しが同期で届くと、同じ中身になる
            if (await readIfExists(store, target).catch(() => bytes)) {
              uncertain.push(target);
              throw arrivedMeanwhile(target);
            }
            throw error;
          }
        }
      }
      placed.push({ source, target });
      written.set(move.to, bytes);
      await assertContent(target, bytes, "新しいファイル");
    }

    for (const change of plan.changes) {
      if (change.kind !== "rewrite") continue;
      const target = at(change.path);
      const bytes = encode(change.text);
      const current = await readIfExists(store, target);
      if (current && hashBytes(current) === hashBytes(bytes)) {
        // 同じ付け替えが、同期でもう届いている
        written.set(change.path, bytes);
        continue;
      }
      await assertContent(target, original(change.path), "書き換えるファイル");
      undo.push({ kind: "rewritten", target, written: bytes, original: original(change.path) });
      await replace(target, bytes, original(change.path));
      written.set(change.path, bytes);
      await assertContent(target, bytes, "書き換えたファイル");
    }

    // **資料は最後に片づける。** 先に消してから落ちると、重なりは無くなって見えるのに、承認待ちの古い案が元の番号（別の人物）を
    // 指したまま残り、直す入口も出なくなる
    const retiring = plan.changes
      .filter((change): change is Exclude<PlannedChange, { kind: "rewrite" }> => change.kind !== "rewrite")
      .sort((left, right) => Number(isRecordPath(left.from)) - Number(isRecordPath(right.from)));
    for (const change of retiring) {
      const source = at(change.from);
      // 前の直しで置いた写しが、いまも在ることを確かめてから。写しの中の番号も、すぐ上で付け替えていることがある
      if (change.kind === "retire") await assertContent(at(change.copy), expected(change.copy), "新しい番号の写し");
      if (!(await readIfExists(store, source))) {
        // 同期が先に消した。新しいほうが在るなら、片づけ終えたのと同じ
        if (change.kind === "move") await assertContent(at(change.to), expected(change.to), "新しいファイル");
        continue;
      }
      await assertContent(source, original(change.from), "古いファイル");
      recoveryPaths.push(await keepCopy(source, original(change.from)));
      const step: Undo = { kind: "retired", target: source, original: original(change.from) };
      undo.push(step);
      try {
        await store.deleteFile(source, { expectedHash: hashBytes(original(change.from)) });
      } catch (error) {
        if (await readIfExists(store, source)) throw error;
        // もう無い：同期が先に消したか、消せたのに返事が来なかった。片づいたのと同じなので、戻して作り直さない
        undo.splice(undo.indexOf(step), 1);
        if (change.kind === "move") await assertContent(at(change.to), expected(change.to), "新しいファイル");
      }
    }
  } catch (error) {
    if (await sourceVanished(store, placed, undo)) {
      throw new SameIdRepairError(messageOf(error), false, [...undo.map((step) => step.target), ...recoveryPaths], true);
    }
    const left = [...(await rollBack(undo)), ...uncertain];
    if (left.length === 0) {
      if (!keepNote) await putNoteBack(store, snapshot, snapshot.note);
      throw new SameIdRepairError(messageOf(error), true);
    }
    throw new SameIdRepairError(messageOf(error), false, [...left, ...recoveryPaths]);
  }

  await putNoteBack(store, snapshot, carried.length > 0 ? noteOf(carried) : undefined);
  // 古い退避は片づけない（本体と同じ。作者の前の版をまとめて消さない）
  return { recoveryPaths };

  /** 書いた分を逆の順に戻す。戻せなかった場所を返す。**1つでも戻せなければ、そこで止める**（参照の先を消さない） */
  async function rollBack(steps: readonly Undo[]): Promise<string[]> {
    for (let index = steps.length - 1; index >= 0; index -= 1) {
      try {
        await undoOne(steps[index]!);
      } catch {
        return steps.slice(0, index + 1).map((step) => step.target);
      }
    }
    return [];
  }

  async function undoOne(step: Undo): Promise<void> {
    const current = await readIfExists(store, step.target);
    const same = (bytes: Uint8Array): boolean => current !== undefined && hashBytes(current) === hashBytes(bytes);
    if (step.kind === "created") {
      // 自分が置いたものだけを消す。あとから変わっていたら触らない（参照はもう元の番号へ戻し終えている）
      if (current === undefined || !same(step.written)) return;
      // 元のファイルが無ければ、これがただ1つの残りである（直している間に同期が消した）
      if (!(await readIfExists(store, step.source))) throw new Error("元のファイルがありません");
      await store.deleteFile(step.target, { expectedHash: hashBytes(step.written) });
      return;
    }
    if (same(step.original)) return;
    if (current === undefined) await create(step.target, step.original);
    else if (step.kind === "rewritten" && same(step.written)) await replace(step.target, step.original, step.written);
    else throw new Error("書いたあとに変わっています");
    await assertContent(step.target, step.original, "戻したファイル");
  }
}

/**
 * 新しい番号のほうは在るのに、元のファイルが（自分が消したのではなく）消えているか。
 * **確かめられなければ「消えている」に倒す**——戻すより、済んだ分と控えを残すほうが後で直せる
 */
async function sourceVanished(store: FileStore, placed: readonly { source: string; target: string }[], undo: readonly Undo[]): Promise<boolean> {
  for (const { source, target } of placed) {
    if (undo.some((step) => step.kind === "retired" && step.target === source)) continue;
    try {
      if (!(await readIfExists(store, source)) && (await readIfExists(store, target))) return true;
    } catch {
      return true;
    }
  }
  return false;
}

const arrivedMeanwhile = (target: string): Error => new Error(`「${baseName(target)}」が、直している間にできていました。もう一度お試しください。`);

/**
 * 関わるファイルが、読んだときのままか。見るのは「重なった番号か、これから付ける番号が書いてあるファイル」の全部（選んでいる間に
 * 届いた新しい参照や、同じ番号を先に取った別の資料にも気づく）。関わらないファイルの動きでは止めない
 */
async function assertUnchanged(store: FileStore, snapshot: SameIdSnapshot, plan: DuplicateIdPlan): Promise<void> {
  const ids = plan.renumbered.flatMap((record) => [record.oldId, record.newId]);
  const involved = (from: SameIdSnapshot): Map<string, string> => {
    const found = new Map<string, string>();
    for (const file of from.files) {
      if (ids.some((id) => mentionsId(`${file.path}\n${file.text}`, id))) found.set(file.path, hashBytes(from.bytes.get(file.path) ?? new Uint8Array()));
    }
    return found;
  };
  const before = involved(snapshot);
  const latest = await readSameIdSnapshot(store, snapshot.roots);
  const now = involved(latest);
  const changed = [...new Set([...before.keys(), ...now.keys()])].filter((name) => before.get(name) !== now.get(name));
  if (repairNoteText(latest) !== repairNoteText(snapshot)) changed.push(NOTE_PATH);
  if (changed.length === 0) return;
  throw new SameIdRepairError(`選んでいる間にファイルが変わりました（${changed.map(baseName).join("、")}）。もう一度お試しください。`, true);
}
