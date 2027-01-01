import {
  filesBlockingRepair,
  findDuplicateIds,
  findIdReferences,
  groupKey,
  memberByRecordedName,
  parseRepairNote,
  planDuplicateIdRepair,
  resumeNotedRepair,
  unreadableDuplicates,
  type DuplicateIdGroup,
  type DuplicateIdPlan,
  type IdReference,
  type NotedGroup,
} from "../shared";
import { joinStorePath, type FileStore } from "./fileStore";
import { applySameIdPlan, baseName, clearRepairNote, readSameIdSnapshot, repairNoteText, SameIdRepairError, type SameIdRoots, type SameIdSnapshot } from "./sameIdStore";

/**
 * **番号の重なりの修正**（引継ぎ書 407章）の、始める前の見分けと、答えがそろってから書くまで。画面は `app/sameIdRepairScreen.ts`。
 *
 * 守りは本体の `features/duplicateIdRepair.ts` と同じ。**どちらの人物を指す記録かは、作者だけが決める**（名前の書いてある記録は
 * その人を先に選んでおくが、押す前に替えられる。2027-01-01 作者の答え「この形で作る」）。
 *
 * 本体と違い、**1回に直すのは1つの番号だけ**（押した資料の番号）。途中で止まった直しがあれば、どれを押してもそれを先に終える。
 */
export const SAME_ID_REPAIR_LABEL = "番号の重なりの修正";

export const KIND_OF_DIRECTORY: Readonly<Record<string, string>> = {
  characters: "character",
  abilities: "ability",
  organizations: "organization",
  locations: "location",
  world: "world",
  foreshadows: "foreshadow",
};

export interface SameIdDeps {
  store: FileStore;
  roots: SameIdRoots;
  /** この端末の番号。途中で止まった直しが自分のものかを見分ける */
  device: string;
  /** 競合したまま選んでいないファイル（置き場の根から）。調べられなければ投げる */
  undecidedConflicts: () => Promise<readonly string[]>;
  /** 取ってきたのに、まだ取り込んでいない版が在るか（`hasIncoming`）。調べられなければ投げる */
  incoming: () => Promise<boolean>;
  /** この作品をいま受信・送信しているか */
  syncing: () => boolean;
  beforeWrite?: (path: string) => Promise<void>;
}

export interface SameIdCase {
  readonly snapshot: SameIdSnapshot;
  readonly group: DuplicateIdGroup;
  /** 途中で止まった直しの続きか */
  readonly resumed: boolean;
  /** 前の控えのうち、この番号のほかの組 */
  readonly carried: readonly NotedGroup[];
}

export type SameIdStart =
  | ({ kind: "ready" } & SameIdCase)
  /** もう重なっていない */
  | { kind: "none" }
  /** 直せない。`restart` があれば、控えを捨てて初めからやり直せる */
  | { kind: "stopped"; message: string; restart?: SameIdSnapshot };

/** 押した資料（`id` は番号か、番号が同じ2件めからのファイルの名前）の直しを始められるかを見る。要らなくなった控えの片づけのほかは何も書かない */
export async function startSameIdRepair(deps: SameIdDeps, kind: string, id: string): Promise<SameIdStart> {
  const snapshot = await readSameIdSnapshot(deps.store, deps.roots);
  const found = findDuplicateIds(snapshot.files);
  let groups: readonly DuplicateIdGroup[] = found;
  let pending: readonly NotedGroup[] = [];
  const text = repairNoteText(snapshot);
  const note = text === undefined ? undefined : parseRepairNote(text);
  if (text !== undefined) {
    const halted = (reason: string): SameIdStart => ({
      kind: "stopped",
      message: `前の「${SAME_ID_REPAIR_LABEL}」が途中で止まっていて、続きができません。${reason}設定資料は変えていません。`,
      restart: snapshot,
    });
    if (!note) return halted("どこまで直したかの記録を読めないためです。");
    const resumed = resumeNotedRepair(snapshot.files, found, note);
    if (note.device !== deps.device) {
      // 重なりも、直しの残りも無ければ、片づけるのはそちらの端末に任せる
      if (resumed.groups.length === 0 && resumed.mismatched.length === 0) return { kind: "none" };
      return {
        kind: "stopped",
        message: `この作品は、ほかの端末かパソコンで直している途中です。そちらで［${SAME_ID_REPAIR_LABEL}］を終えて同期してから、もう一度押してください。設定資料は変えていません。`,
        restart: snapshot,
      };
    }
    if (resumed.mismatched.length > 0) return halted(`止まったあとにファイルが変わったためです（${resumed.mismatched.join("、")}）。`);
    groups = resumed.groups;
    pending = resumed.pending;
  }

  const is = (group: DuplicateIdGroup, noted: NotedGroup): boolean => group.kind.directory === noted.directory && group.id === noted.id;
  const stopped = groups.filter((group) => pending.some((noted) => is(group, noted)));
  const asked = groups.find((one) => KIND_OF_DIRECTORY[one.kind.directory] === kind && (one.id === id || one.members.some((member) => member.fileName === id)));
  const unfinished = stopped.find((one) => one === asked) ?? stopped.find((one) => !setAside.has(asideKey(deps, one)));
  const group = unfinished ?? asked;
  if (!group || pending.some((noted) => !groups.some((one) => is(one, noted)))) {
    const unreadable = unreadableDuplicates(snapshot.files, note);
    if (unreadable.length > 0) return { kind: "stopped", message: `番号の重なりを確かめられません。読めないファイルがあります（${unreadable.join("、")}）。先にパソコンでそのファイルを直してください。` };
    if (note && pending.length === 0) await clearRepairNote(deps.store, snapshot);
    return { kind: "none" };
  }
  const blocked = filesBlockingRepair(snapshot.files, [group]);
  if (blocked.length > 0) {
    return { kind: "stopped", message: `番号の重なりを直せません。読めないファイルに同じ番号が書いてあります（${blocked.map(baseName).join("、")}）。先にパソコンでそのファイルを直してください。` };
  }
  const busy = await syncMessage(deps);
  if (busy) return { kind: "stopped", message: busy };
  return { kind: "ready", snapshot, group, resumed: unfinished !== undefined, carried: pending.filter((noted) => !is(group, noted)) };
}

/** 途中で止まった直しのうち、続きの問いに「同じ」と答えた組。ほかの番号を直せるよう、起こしているあいだは先に出さない（控えは残す） */
const setAside = new Set<string>();
const asideKey = (deps: SameIdDeps, group: DuplicateIdGroup): string => `${deps.roots.settings}#${groupKey(group)}`;
export const setStoppedAside = (deps: SameIdDeps, one: SameIdCase): void => void (one.resumed && setAside.add(asideKey(deps, one.group)));

/**
 * 同期が片づいていなければ、その訳。**取ってきて、まだ取り込んでいない版が在るあいだは直さない**：ほかの端末の直しが入っていると、
 * 同じ資料が違う番号で2件になり、番号は重ならないので、あとから見つけられない
 */
async function syncMessage(deps: SameIdDeps): Promise<string | undefined> {
  if (deps.syncing()) return "この作品はいま同期しています。済んでから、もう一度押してください。";
  let paths: readonly string[];
  let incoming: boolean;
  try {
    paths = await deps.undecidedConflicts();
    incoming = await deps.incoming();
  } catch {
    return "受け取っていない内容や競合が残っていないかを調べられなかったので、直していません。もう一度押してください。";
  }
  const inside = paths.map((path) => path.normalize("NFC")).filter((path) => [deps.roots.settings, deps.roots.aiwriter].some((root) => path.startsWith(`${root.normalize("NFC")}/`)));
  if (inside.length === 0) return incoming ? "GitHub に、まだこの端末に取り込んでいない内容があります。同期の画面の［GitHub から受信］を先に済ませてください。" : undefined;
  return `設定資料に、同期の競合が残っています（${inside.map(baseName).join("、")}）。同期の画面で先に選んでください。`;
}

/** 控えだけを捨てて、初めからやり直せるようにする。設定資料は書き換えない。そのあいだに控えが替わっていれば捨てない */
export async function restartSameIdRepair(deps: SameIdDeps, seen: SameIdSnapshot): Promise<void> {
  const latest = await readSameIdSnapshot(deps.store, deps.roots);
  if (repairNoteText(latest) === repairNoteText(seen)) await clearRepairNote(deps.store, latest);
}

/** 記録1枚。同じ種類・同じ名前の記録が多いとき（話ごとの台詞など）は、1枚にまとめる */
export interface ReferenceCard {
  readonly label: string;
  /** 記録の持ち主（「丙」・話のファイル名）。まとめたときは並べる */
  readonly owners: readonly string[];
  readonly recordedName: string;
  readonly keys: readonly string[];
  /** 記録に書いてある名前から、先に選んでおくファイル。決まらなければ undefined */
  readonly hinted: string | undefined;
}

/** これより多ければ1枚にまとめる */
const BUNDLE_OVER = 3;

export function referenceCards(one: SameIdCase): { cards: ReferenceCard[]; each: (card: ReferenceCard) => ReferenceCard[] } {
  const references = findIdReferences(one.snapshot.files, one.group);
  const card = (items: readonly IdReference[]): ReferenceCard => ({
    label: items[0]!.label,
    owners: [...new Set(items.map((item) => item.owner).filter(Boolean))],
    recordedName: items[0]!.recordedName,
    keys: items.map((item) => item.key),
    hinted: memberByRecordedName(one.group, items[0]!)?.path,
  });
  const bundles = new Map<string, IdReference[]>();
  for (const reference of references) {
    const key = JSON.stringify([reference.label, reference.recordedName]);
    bundles.set(key, [...(bundles.get(key) ?? []), reference]);
  }
  return {
    cards: [...bundles.values()].flatMap((items) => (items.length > BUNDLE_OVER ? [card(items)] : items.map((item) => card([item])))),
    each: (bundle) => references.filter((reference) => bundle.keys.includes(reference.key)).map((reference) => card([reference])),
  };
}

/** 番号がどう替わるか（答えがそろう前に見せる） */
export function renumberingOf(one: SameIdCase, keep: string): { path: string; id: string; newId: string | undefined }[] {
  const plan = planOf(one, keep, new Map(findIdReferences(one.snapshot.files, one.group).map((reference) => [reference.key, keep])));
  return one.group.members.map((member) => ({ path: member.path, id: one.group.id, newId: plan.renumbered.find((record) => record.from === member.path)?.newId }));
}

/** 書き換えの計画。答えの足りない記録が1つでもあれば投げる */
export function planOf(one: SameIdCase, keep: string, answers: ReadonlyMap<string, string>): DuplicateIdPlan {
  // 手を付けない控えの組が取ってある番号を、こちらで使わない（空いた番号は、ファイルの名前にある番号も「在る」に数える）
  const reserved = one.carried.flatMap((noted) => noted.moves.map((move) => ({ path: `settings/${noted.directory}/${move.newId}_取り置き.json`, text: "" })));
  return planDuplicateIdRepair([...one.snapshot.files, ...reserved], [{ group: one.group, keep, references: answers }]);
}

/** 直しているさいちゅうの作品（設定フォルダー）。二重に走らせない */
const writing = new Set<string>();

/** 答えのとおりに書く。終わりまで走り、途中では止めない */
export async function runSameIdRepair(deps: SameIdDeps, one: SameIdCase, plan: DuplicateIdPlan): Promise<void> {
  const key = joinStorePath(deps.roots.settings);
  if (writing.has(key)) throw new SameIdRepairError("いま直しています。", true);
  writing.add(key);
  try {
    const busy = await syncMessage(deps);
    if (busy) throw new SameIdRepairError(busy, true);
    await applySameIdPlan(deps.store, one.snapshot, { plan, device: deps.device, carried: one.carried, ...(deps.beforeWrite ? { beforeWrite: deps.beforeWrite } : {}) });
  } finally {
    writing.delete(key);
  }
}

export function repairFailureText(error: unknown): string {
  if (error instanceof SameIdRepairError && error.keptProgress) return `途中で止まりました。もう一度［${SAME_ID_REPAIR_LABEL}］を押すと、続きができます。`;
  if (error instanceof SameIdRepairError && !error.unchanged) {
    return `途中で止まり、一部を元に戻せませんでした。元の中身は消えていません。もう一度［${SAME_ID_REPAIR_LABEL}］を押すと続きができます（確かめるファイル：${error.paths.map(baseName).join("、")}）。${error.message}`;
  }
  return `番号の重なりを直せませんでした。何も変えていません。${error instanceof Error ? error.message : String(error)}`;
}
