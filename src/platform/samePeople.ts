import {
  applyCharacterGroup,
  describeGroupClues,
  distinctPairRefusal,
  emptyCharacter,
  findDuplicateGroups,
  planDistinctPair,
  unifyCharacters,
  type Character,
  type GroupApplied,
  type GroupChoice,
} from "../shared";
import type { FileStore } from "./fileStore";
import { saveRecord, saveRecordFailureText, unwritableReason, type RecordFile } from "./materialEnrich";
import { ledgerProblem, pendingCharacterIds, readExtractLedger } from "./materialMerge";
import { deleteTextFileWithRecovery } from "./textFile";

/**
 * **同じ人物の確認**（D0166「抽出の終わりに、同じ人の組を見せて1回でまとめる。違う人だけ外して押す。自動ではまとめない」。画面は
 * `src/app/samePeopleScreen.ts`）。どの人を並べるか・何をどう書くかは本体の部品のまま（写しを作らない）。ここに在るのは、端末の置き場の口：
 *
 * - 残す人の資料は、書く前の中身を退避に残してから書き換える（`saveRecord`）。まとめられる人のファイルは、退避へ写してから消す
 *   （`deleteTextFileWithRecovery`。アプリが消した控えが付くので、次の送信で訊かれない）
 * - パソコンで承認待ちの案がある人の入った組は並べない（あとの承認で、まとめる前の写しに巻き戻る）
 * - 読めない資料が1件でもあれば、並べない・書かない
 * - 押したときに読み直し、見せた人が組から外れていれば書かない
 */
export interface SameGroup {
  ids: string[];
  /** 残す名前の勧め */
  keepId: string;
  people: Character[];
  clues: string[];
  /** 2人の組で、別人として覚えられない訳（同じ名前） */
  distinctRefusal: string | null;
}

export async function findSamePeople(store: FileStore, root: string, settingsDir: string): Promise<SameGroup[]> {
  const ledger = await readExtractLedger(store, settingsDir);
  const problem = ledgerProblem(ledger, "同じ人物を確認できません");
  if (problem) throw new Error(problem);
  const characters = ledger.baseline.characters;
  const waiting = await pendingCharacterIds(store, root);
  const byId = new Map(characters.map((person) => [person.id, person]));
  return findDuplicateGroups(characters)
    .filter((group) => !group.ids.some((id) => waiting.has(id)))
    .map((group) => {
      const people = group.ids.map((id) => byId.get(id)!);
      return {
        ids: group.ids,
        keepId: group.keepId,
        people,
        clues: describeGroupClues(group, (id) => byId.get(id)?.name ?? id),
        distinctRefusal: people.length === 2 ? distinctPairRefusal(people[0]!, people[1]!) : null,
      };
    });
}

/**
 * 印を外した人がどうなるか（押す前に見せる文）。まとめたあとの姿と照らして、外れる別名まで言う。
 * 書くとき（`applyCharacterGroup`）と同じ部品で組むので、文と働きがずれない
 */
export function othersNotice(people: readonly Character[], same: ReadonlySet<string>, keepId: string): string {
  const others = people.filter((person) => !same.has(person.id));
  const keep = people.find((person) => person.id === keepId);
  if (others.length === 0 || !keep) return "";
  let unified = keep;
  for (const person of people) if (same.has(person.id) && person.id !== keepId) unified = unifyCharacters(unified, person, [...people]).unified;
  const quoted = (names: readonly string[]) => names.map((name) => `「${name}」`).join("");
  const apart: string[] = [];
  const notes: string[] = [];
  for (const person of others) {
    const refusal = distinctPairRefusal(unified, person);
    if (refusal) {
      notes.push(refusal);
      continue;
    }
    apart.push(person.name);
    const plan = planDistinctPair(unified, person);
    unified = plan.first;
    notes.push(...plan.strippedAliases.map(({ name, aliases }) => `「${name}」の別名${quoted(aliases)}は外れます。`));
  }
  return [apart.length > 0 ? `印を外した${quoted(apart)}は、別の人物として登録します。` : "", ...notes].join("");
}

export interface DecideSameInput {
  store: FileStore;
  root: string;
  settingsDir: string;
  /** まとまりの人の全部 */
  ids: readonly string[];
  /** 同じ人物とした人（2人以上）。空なら、どの2人も別人として覚える */
  same: readonly string[];
  /** 残す名前の人（`same` の中の1人） */
  keepId?: string;
  now: string;
  beforeWrite?: (path: string) => Promise<void>;
}

export interface DecideSameResult {
  /** 1つでも資料を書いた */
  changed: boolean;
  /** 途中で止まった */
  failed: boolean;
  notice: string;
}

const CHANGED_TEXT = "資料が変わったため、まとめていません。もう一度確認してください";

/** 決めたとおりに書く。途中で止まったら、そこまでを残して訳を返す */
export async function decideSamePeople(input: DecideSameInput): Promise<DecideSameResult> {
  const { store, root, settingsDir, ids, same } = input;
  const groups = await findSamePeople(store, root, settingsDir);
  if (!groups.some((group) => ids.every((id) => group.ids.includes(id)))) return { changed: false, failed: true, notice: CHANGED_TEXT };

  // 書けない資料（モバイル版の知らない欄・新しい形）が1人でもあれば、1人も書かない。まとめられる人のファイルは外すので、ここで見ないと、
  // 知らない欄の中身が残る資料に入らないまま一覧から消える
  for (const file of (await readExtractLedger(store, settingsDir)).files.character) {
    if (!ids.includes(file.record.id)) continue;
    const absorbed = same.length > 1 && same.includes(file.record.id) && file.record.id !== (input.keepId ?? same[0]);
    const lost = absorbed ? Object.keys(file.record).filter((key) => !MERGED_KEYS.has(key)) : [];
    const detail =
      unwritableReason(file)?.detail ??
      (lost.length > 0 ? `この資料には、モバイル版が対応していない欄（${lost.join("・")}）があるため、まとめていません。パソコンでまとめてください` : undefined);
    if (detail) return { changed: false, failed: true, notice: `「${file.record.name}」：${detail}` };
  }

  const choices: GroupChoice[] =
    same.length > 1
      ? [{ keepId: input.keepId ?? same[0]!, absorbIds: same.filter((id) => id !== (input.keepId ?? same[0]!)), otherIds: ids.filter((id) => !same.includes(id)) }]
      : ids.slice(0, -1).map((id, index) => ({ keepId: id, absorbIds: [], otherIds: ids.slice(index + 1) }));
  const applied: GroupApplied[] = [];
  const backedUp = new Map<string, string>();
  for (const choice of choices) {
    const step = await applyCharacterGroup(deviceStore(input, choice, backedUp), choice, {
      // 承認待ちの案がある人の組は、ここまで来ない（`findSamePeople`）
      pending: { loadAll: async () => ({ updates: [], errors: [] }), stage: async () => undefined, discard: async () => false },
      discardPending: async () => [],
    });
    applied.push(step);
    if (step.failure) break;
  }
  const quoted = (names: readonly string[]) => [...new Set(names)].map((name) => `「${name}」`).join("");
  const merged = applied.flatMap((step) => step.merged);
  const distinct = applied.flatMap((step) => step.distinct);
  const failure = applied.find((step) => step.failure)?.failure;
  const parts = [
    merged.length > 0 ? `${quoted(merged)}を「${applied[0]!.unified?.name ?? ""}」にまとめました` : "",
    distinct.length > 0 ? `${merged.length > 0 ? `${quoted(distinct)}は、` : ""}別の人物として登録しました` : "",
    ...applied.flatMap((step) => step.strippedAliases.map((entry) => `「${entry.name}」の別名から${quoted(entry.aliases)}を外しました`)),
    ...applied.flatMap((step) => step.refusals).map((text) => text.replace(/。$/, "")),
    failure ? `途中で停止しました：${failure.error instanceof Error ? failure.error.message : String(failure.error)}` : "",
  ].filter(Boolean);
  return { changed: merged.length + distinct.length > 0, failed: failure !== undefined, notice: parts.join("。") };
}

/**
 * まとめるときに行き先の決まっている欄。これに無い欄（パソコンの新しい版で足された物）を持つ人は、まとめられる側にしない。
 * 本体の読み方は知らない欄も残すので `unwritableReason` には掛からず、まとめる部品が黙って落とす
 */
const OPTIONAL_KEYS = ["aliasReadings", "rejectedValues", "unnamedNarrator", "isProtagonist", "dwellings", "narrates", "introduction", "introductionUse"] as const satisfies readonly (keyof Character)[];
const MERGED_KEYS: ReadonlySet<string> = new Set([...Object.keys(emptyCharacter("", "")), ...OPTIONAL_KEYS, "personalitySummary", "personalitySummaryUse"]);

/**
 * 本体のまとめる部品に渡す口。1つの組を書くあいだだけ使う。
 *
 * `backedUp` は、元の中身を退避した資料と、こちらが最後に書いた中身のハッシュ。**退避は最初の書き直しの前の1回だけ**：1人ずつ書き直すので、
 * 毎回作ると途中の姿だけで1ファイル5世代が埋まり、7人以上の組で元の中身が押し出される。外で変わっていれば、もう一度退避する
 */
function deviceStore(input: DecideSameInput, choice: GroupChoice, backedUp: Map<string, string>): Parameters<typeof applyCharacterGroup>[0] {
  const { store, settingsDir, now } = input;
  let files = new Map<string, RecordFile>();
  /** まとめられる人（書く順） */
  const absorbing = [...choice.absorbIds];
  const fileOf = (id: string): RecordFile => {
    const file = files.get(id);
    if (!file) throw new Error(CHANGED_TEXT);
    return file;
  };
  return {
    loadAll: async () => {
      const ledger = await readExtractLedger(store, settingsDir);
      files = new Map(ledger.files.character.map((file) => [file.record.id, file]));
      return { characters: ledger.baseline.characters, errors: ledger.errors };
    },
    // 続く書き換え（`saveRecord`）が、元の中身を退避に残す。控えを2つ作らない
    keepCopy: async (id) => fileOf(id).path,
    saveOrUpdate: async (character) => {
      const file = fileOf(character.id);
      const from = character.id === choice.keepId ? absorbing.shift() : undefined;
      await input.beforeWrite?.(file.path).catch(() => undefined);
      const saved = await saveRecord(store, file, from ? fillFromAbsorbed(character, fileOf(from).record as Character) : character, now, {
        skipRecovery: backedUp.get(file.path) === file.content.hash,
      });
      if (!saved.ok) throw new Error(saveRecordFailureText(saved));
      backedUp.set(file.path, saved.hash);
    },
    retire: async (id) => {
      const file = fileOf(id);
      const deleted = await deleteTextFileWithRecovery(store, file.path, file.content.hash);
      if (!deleted.ok) throw new Error(`「${file.record.name}」の資料を外せませんでした（${deleted.detail ?? "読み込んだあとで変わっています"}）`);
      return deleted.recoveryPath;
    },
  };
}

/**
 * 本体（1.38.0）のまとめ方が運ばない物を補う（受付 T0123。本体が直ったら外す）：性別・容姿の細目・作者が足した項目。残す側が空の所だけ。
 * まとめた紹介（`introduction`）と性格の要約は運ばない：材料の指紋の付いた AI の文で、まとめて材料が変われば作り直す物
 */
export function fillFromAbsorbed(unified: Character, absorbed: Character): Character {
  const filled = { ...unified } as unknown as Record<string, unknown>;
  const empty = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");
  if (empty(unified.gender) && !empty(absorbed.gender)) filled.gender = absorbed.gender;
  // 作者が足した項目。両方に違う値があれば、作者メモ（本体の `joinAuthorText`）と同じく、どちらも残す
  const custom = { ...(unified.customFields ?? {}) };
  for (const [key, value] of Object.entries(absorbed.customFields ?? {})) {
    if (empty(custom[key])) custom[key] = value;
    else if (!empty(value) && !custom[key]!.includes(value)) custom[key] = `${custom[key]}\n\n${value}`;
  }
  if (Object.keys(custom).length > 0) filled.customFields = custom;
  if (unified.physical && absorbed.physical) {
    filled.physical = Object.fromEntries(Object.entries(unified.physical).map(([key, value]) => [key, empty(value) ? (absorbed.physical as unknown as Record<string, unknown>)[key] ?? value : value]));
  }
  return filled as unknown as Character;
}
