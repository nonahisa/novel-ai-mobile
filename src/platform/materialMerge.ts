import {
  AIWRITER_DIR,
  KIND_LABELS,
  NEW_JSON_FILE_FORMAT,
  PENDING_DIR,
  SETTINGS_KINDS,
  abilityFileName,
  characterFileName,
  decodeBytes,
  diffCharacter,
  diffSettingsRecord,
  emptyAbility,
  emptyCharacter,
  emptyLocation,
  emptyOrganization,
  emptyWorldItem,
  fieldsFor,
  formatJsonForFile,
  initialAbilityTermOf,
  locationFileName,
  normalizeAbilityName,
  normalizeCharacterName,
  normalizeLocationName,
  normalizeOrganizationName,
  normalizeWorldItemName,
  nextAbilityId,
  nextCharacterId,
  nextLocationId,
  nextOrganizationId,
  nextWorldItemId,
  organizationFileName,
  parseAbilitySystem,
  planCharacterSave,
  planSettingsMerge,
  readPendingKind,
  unwrapPendingCharacter,
  worldItemFileName,
  type Ability,
  type Character,
  type CustomFieldSet,
  type EnrichRecord,
  type ExtractionBaseline,
  type ExtractionReplay,
  type FieldChange,
  type Location,
  type Organization,
  type WorldItem,
} from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { DIRECTORY, PARSE, saveRecord, saveRecordFailureText, type EnrichKind, type RecordFile } from "./materialEnrich";
import { readTextFile } from "./textFile";
import { readCustomFieldSet } from "./workMaterials";
import { readAllSettled, readErrorMessage } from "./workTerms";

/**
 * **資料の抽出の結果を、在る設定資料に合わせる・作者が選んだ分だけ書く**（画面なし。調べは `docs/資料の抽出の調べ.md`）。
 *
 * 合わせ方は本体の部品のまま（`planCharacterSave`・`planSettingsMerge`。写しを作らない）：作者の書いた資料は登場話を足すだけ、
 * AI が作った資料は空の欄を埋め、食い違いは消さずに残す。ここに在るのは、その外側の守り：
 *
 * 1. 在る資料が1件でも読めなければ、案を作らない・書かない（読めない1件を抜いて合わせると、同じ人物を新しく作り、番号も重なる）
 * 2. 書くのは、作者が選んだ物だけ
 * 3. **新しい資料の番号は、書く直前に読み直した資料から決める**（{@link newRecordId}。本体と同じ数え方で、案の仮の番号は使わない）。
 *    「新しく作る」だけで書き、同じ番号・同じ名前が在れば書かない。2台で別々に足して番号が重なったときは、［番号の重なりの修正］で直す
 *    （0.15.0・407章）
 * 4. 在る資料は `saveRecord`（読んだときの中身と照らす・知らない欄や新しい形なら書かない・元を退避する）
 * 5. 書く直前に、作者だけの欄が変わっていないかをもう一度見る（本体の部品が変わっても、ここで止まる）
 * 6. パソコンで承認待ちの案がある人物には書かない（後の承認で、案の古い写しに巻き戻るため）
 *
 * 能力の総称と決まり（`ability_system.json`）は書かない
 */

/** 在る資料（合わせる相手）。`errors` が1件でもあれば、合わせない */
export interface ExtractLedger {
  files: Record<EnrichKind, RecordFile[]>;
  baseline: ExtractionBaseline;
  /** 作者が決めた能力の総称（AI が入れた物なら null。本体の `initialAbilityTermOf`） */
  abilityTerm: string | null;
  customFields: CustomFieldSet | undefined;
  errors: { file: string; message: string }[];
}

/** 5種類の資料を、書き戻せる形（読んだときの中身つき）で全部読む。読み方の決まりは `readKind` と同じ */
export async function readExtractLedger(store: FileStore, settingsDir: string): Promise<ExtractLedger> {
  const errors: ExtractLedger["errors"] = [];
  const files = {} as ExtractLedger["files"];
  for (const kind of SETTINGS_KINDS) files[kind] = await readRecordFiles(store, settingsDir, kind, errors);
  const customFields = await readCustomFieldSet(store, settingsDir, errors);
  let abilityTerm: string | null = null;
  try {
    abilityTerm = initialAbilityTermOf(parseAbilitySystem(JSON.parse((await readTextFile(store, joinStorePath(settingsDir, "ability_system.json"))).text)));
  } catch (error) {
    if (!(error instanceof FileNotFoundError)) errors.push({ file: "ability_system.json", message: readErrorMessage(error) });
  }
  const records = <T>(kind: EnrichKind) => files[kind].map((file) => file.record) as unknown as T[];
  return {
    files,
    baseline: {
      characters: records<Character>("character"),
      abilities: records<Ability>("ability"),
      locations: records<Location>("location"),
      organizations: records<Organization>("organization"),
      world: records<WorldItem>("world"),
    },
    abilityTerm,
    customFields,
    errors,
  };
}

async function readRecordFiles(store: FileStore, settingsDir: string, kind: EnrichKind, errors: ExtractLedger["errors"]): Promise<RecordFile[]> {
  const dir = joinStorePath(settingsDir, DIRECTORY[kind]);
  let names: string[];
  try {
    names = await store.listFiles(dir);
  } catch (error) {
    if (error instanceof FileNotFoundError) return [];
    throw error;
  }
  const wanted = names.filter((name) => name.endsWith(".json") && !name.startsWith("_")).sort();
  const contents = await readAllSettled(store, wanted.map((name) => joinStorePath(dir, name)));
  const files: RecordFile[] = [];
  const seen = new Set<string>();
  for (const [index, name] of wanted.entries()) {
    try {
      const read = contents[index]!;
      if (!read.ok) throw read.error;
      const content = decodeBytes(read.bytes);
      const raw: unknown = JSON.parse(content.text);
      const record = PARSE[kind](raw);
      if (name !== `${record.id}.json` && !name.startsWith(`${record.id}_`)) throw new Error(`ファイル名とID「${record.id}」が一致しません。`);
      if (seen.has(record.id)) throw new Error(`ID「${record.id}」が重複しています。`);
      seen.add(record.id);
      files.push({ kind, record, path: joinStorePath(dir, name), content, raw: raw as Record<string, unknown> });
    } catch (error) {
      errors.push({ file: `${DIRECTORY[kind]}/${name}`, message: readErrorMessage(error) });
    }
  }
  return files.sort((a, b) => a.record.id.localeCompare(b.record.id));
}

/** 在る資料が読めないときに、作者へ出す一言（読めれば undefined） */
export function ledgerProblem(ledger: Pick<ExtractLedger, "errors">, stopped = "抽出しません"): string | undefined {
  if (ledger.errors.length === 0) return undefined;
  const first = ledger.errors[0]!;
  const rest = ledger.errors.length > 1 ? `（ほか${ledger.errors.length - 1}件）` : "";
  return `読み込めない設定資料があるため、${stopped}：${first.file} ${first.message}${rest}。パソコンで直してから、もう一度実行してください`;
}

/** 案の1件（新しい資料か、在る資料へ足す物）。**選ぶ単位はこの1件** */
export interface ExtractProposal {
  /** 選ぶときの鍵（種類と番号） */
  key: string;
  kind: EnrichKind;
  status: "new" | "update";
  name: string;
  isMob: boolean;
  /** 作者の書いた資料（足すのは登場話だけ） */
  byAuthor: boolean;
  /** 変わる欄（前と後。新しい資料は前が空） */
  changes: FieldChange[];
  /** そのうち、今入っている字を別の字に替える欄。空なら、足すだけ */
  replaces: FieldChange[];
  /** 書けない訳（あれば選べない） */
  blocked?: string;
  /** 初めから選んでおくか（足すだけの物は選ぶ。今の字を替える物は、作者が選ぶまで選ばない） */
  preselected: boolean;
  /** 合わせたあとの記録（書く物） */
  record: EnrichRecord;
  /** 在る資料のファイル（読んだときの中身。新しい資料には無い） */
  target?: RecordFile;
}

/** 並びに足すだけの欄（前の物を消さない。`diffCharacter`・`diffSettingsRecord` の見出し） */
const ADD_ONLY_LABELS = new Set(["別名", "別の言い方", "使い手", "関係", "位置関係", "登場話", "呼称", "能力"]);

const keyOf = (kind: EnrichKind, id: string) => `${kind}:${id}`;

/**
 * 確かめ終えた答えを在る資料に合わせ、案の一覧にする。**書かない。**
 *
 * @param waiting パソコンで承認待ちの案がある人物の id（`pendingCharacterIds`）
 */
export function planExtraction(ledger: ExtractLedger, replay: ExtractionReplay, waiting: ReadonlySet<string> = new Set()) {
  const problem = ledgerProblem(ledger);
  if (problem) throw new Error(problem);
  const people = planCharacterSave(ledger.baseline.characters, replay.extracted);
  const settings = planSettingsMerge(replay.settings.candidates(), ledger.baseline);
  const changed: Record<EnrichKind, EnrichRecord[]> = {
    character: [...(people?.created ?? []), ...(people?.updated ?? [])],
    ability: settings.changed.abilities,
    organization: settings.changed.organizations,
    location: settings.changed.locations,
    world: settings.changed.world,
  };
  const proposals = SETTINGS_KINDS.flatMap((kind) => {
    const existing = new Map(ledger.files[kind].map((file) => [file.record.id, file]));
    return changed[kind].map((record) => proposalOf(kind, record, existing.get(record.id), ledger.customFields, waiting));
  });
  // 新しい物を先に、種類の並びは設定資料の画面と同じ
  proposals.sort((a, b) => Number(a.status === "update") - Number(b.status === "update"));
  return { proposals, people: people?.merged, settings };
}

function proposalOf(kind: EnrichKind, record: EnrichRecord, target: RecordFile | undefined, customFields: CustomFieldSet | undefined, waiting: ReadonlySet<string>): ExtractProposal {
  const before = target?.record ?? emptyRecord(kind, record);
  const fields = customFields ? fieldsFor(customFields, kind) : [];
  const diff =
    kind === "character"
      ? diffCharacter(before as Character, record as Character, fields)
      : diffSettingsRecord(kind, before as never, record as never, fields);
  const changes = [...diff.changes];
  // 欄の見た目は同じで、話ごとの記録や引用だけが増えることがある。黙って書かず、そう言う
  if (changes.length === 0) changes.push({ label: "話ごとの記録", before: "", after: "どの話に書いてあったかの記録だけが増えます" });
  // 並びの欄（関係・呼称など）は、在った1つが消える・言い換わるときだけ「替わる」に数える（本体が同じ相手の関係をまとめることがある）
  const swaps = (change: FieldChange) =>
    ADD_ONLY_LABELS.has(change.label) ? (change.entries ?? []).some((entry) => entry.state === "removed") : change.before !== "" && !change.after.includes(change.before);
  const replaces = target ? changes.filter(swaps) : [];
  const blocked = target ? (waiting.has(record.id) && kind === "character" ? WAITING_TEXT : touchedProblem(target.record, record)) : undefined;
  return {
    key: keyOf(kind, record.id),
    kind,
    status: target ? "update" : "new",
    name: record.name,
    isMob: kind === "character" && (record as Character).isMob,
    byAuthor: target ? !target.record.autoGenerated : false,
    changes,
    replaces,
    ...(blocked ? { blocked } : {}),
    preselected: !blocked && replaces.length === 0,
    record,
    ...(target ? { target } : {}),
  };
}

function emptyRecord(kind: EnrichKind, record: EnrichRecord): EnrichRecord {
  const { id, name } = record;
  switch (kind) {
    case "character":
      return { ...emptyCharacter(id, name), name: "" };
    case "ability":
      return emptyAbility(id, name);
    case "organization":
      return emptyOrganization(id, name);
    case "location":
      return emptyLocation(id, name);
    case "world":
      return emptyWorldItem(id, name, (record as WorldItem).category);
  }
}

/* ---------- 守り：作者だけの欄 ---------- */

/** 抽出が触ってはいけない欄（作者だけが書く・作者が決めた・番号や名前） */
const AUTHOR_KEYS: Readonly<Record<string, string>> = {
  id: "番号",
  name: "名前",
  schemaVersion: "データの形式",
  autoGenerated: "作者の印",
  authorNotes: "作者メモ",
  exportNote: "資料用の補足",
  customFields: "作者が足した項目",
  status: "登場の状態",
  spoilerLevel: "公開の範囲",
  aliasReadings: "別名の読み",
  icon: "アイコン",
  distinctFrom: "別人の印",
  rejectedRelations: "退けた関係",
  rejectedValues: "誤りとした値",
  isProtagonist: "主人公の印",
  dwellings: "宿り",
  narrates: "語り手の印",
  aiNotes: "承認したメモ",
  sketchPosition: "見取り図の位置",
  introductionUse: "まとめた紹介を使うか",
  // 統合 1.39.0 の欄。部品を上げる前から見張る（パソコンで付いた印を、端末の抽出が落とさない）
  personalitySummaryUse: "まとめた性格を使うか",
  placement: "略図の置き場",
  group: "まとまり",
};

/** 中に細目を持つ欄の呼び名 */
const PARTS_LABELS: Readonly<Record<string, string>> = { physical: "容姿の細目", firstPerson: "一人称" };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 合わせたあとの記録が、作者の書いた物を変えていないか。変えていれば、その欄の名前を返す。
 * 本体の部品が守っている決まりを、書く直前にもう一度見る（本体の決まりの写しではなく、結果の検め）
 */
export function authorDataTouched(before: EnrichRecord, after: EnrichRecord): string[] {
  const left = before as unknown as Record<string, unknown>;
  const right = after as unknown as Record<string, unknown>;
  const touched = new Set<string>();
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  if (!before.autoGenerated) {
    // 作者の書いた資料：登場話を足すほかは、どの欄も変えない
    for (const key of keys) if (key !== "appearedChapters" && key !== "updatedAt" && !same(left[key], right[key])) touched.add(AUTHOR_KEYS[key] ?? key);
  }
  for (const [key, label] of Object.entries(AUTHOR_KEYS)) if (!same(left[key], right[key])) touched.add(label);
  // 書いてある欄を空にしない・並びの物を減らさない
  for (const key of keys) {
    const value = left[key];
    if (typeof value === "string" && value.trim() && !(typeof right[key] === "string" && (right[key] as string).trim())) touched.add(AUTHOR_KEYS[key] ?? key);
  }
  // 中に細目を持つ欄（容姿の細目 physical・一人称）も、1つでも空にしない
  for (const [key, label] of Object.entries(PARTS_LABELS)) {
    const parts = left[key];
    if (!parts || typeof parts !== "object") continue;
    const next = (right[key] ?? {}) as Record<string, unknown>;
    for (const [part, value] of Object.entries(parts)) {
      if (typeof value === "string" && value.trim() && !(typeof next[part] === "string" && (next[part] as string).trim())) touched.add(label);
    }
  }
  if (before.appearedChapters.some((chapter) => !after.appearedChapters.includes(chapter))) touched.add("登場話");
  if (before.aliases.some((alias) => !after.aliases.includes(alias))) touched.add("別名");
  // 作者が固定した呼び名・位置関係
  const locked = (value: unknown) => (Array.isArray(value) ? value.filter((entry) => (entry as { authorLocked?: boolean }).authorLocked === true) : []);
  if (!same(locked(left.addressTerms), locked(right.addressTerms))) touched.add("固定した呼び名");
  if (!same(locked(left.relations), locked(right.relations))) touched.add("固定した位置関係");
  return [...touched];
}

function touchedProblem(before: EnrichRecord, after: EnrichRecord): string | undefined {
  const touched = authorDataTouched(before, after);
  return touched.length > 0 ? `作者が書いた項目（${touched.join("・")}）が変わるため、保存しません` : undefined;
}

/* ---------- 守り：承認待ち ---------- */

const WAITING_TEXT = "パソコンで承認待ちの更新案があります。先にパソコンで、反映するか見送るかを決めてください";

/** パソコンの承認待ち（`.aiwriter/pending-characters/`）に更新案がある人物の id。読めない案はファイルの名前から当てる（書かない側へ倒す） */
export async function pendingCharacterIds(store: FileStore, root: string): Promise<Set<string>> {
  const directory = joinStorePath(root, AIWRITER_DIR, PENDING_DIR);
  const ids = new Set<string>();
  let names: string[];
  try {
    names = await store.listFiles(directory);
  } catch (error) {
    if (error instanceof FileNotFoundError) return ids;
    throw error;
  }
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed: unknown = JSON.parse((await readTextFile(store, joinStorePath(directory, name))).text);
      // 新しく作る案の id は仮なので、在る人物とは照らさない
      if (readPendingKind(parsed) === "creation") continue;
      const id = (unwrapPendingCharacter(parsed) as { id?: unknown } | null)?.id;
      if (typeof id === "string") {
        ids.add(id);
        continue;
      }
    } catch {
      // 下で名前から当てる
    }
    ids.add(name.slice(0, -".json".length));
  }
  return ids;
}

/* ---------- 書く ---------- */

export interface WriteExtractionInput {
  store: FileStore;
  /** 作品の置き場の根（承認待ちの案を探す） */
  root: string;
  settingsDir: string;
  /** 画面に並べた案の全部 */
  proposals: readonly ExtractProposal[];
  /** 作者が選んだ物の鍵 */
  chosen: ReadonlySet<string>;
  now: string;
  /** 書く直前に、その道をアプリが書いた控えへ（`touchedPaths.ts`） */
  beforeWrite?: (path: string) => Promise<void>;
  /**
   * 新しい資料の番号の決め方（`taken` は、その種類で使われている番号と、この回に先に決めた番号）。
   * **無ければ、新しい資料は書かない。** 案の `record.id` は並べるための仮の番号で、そのままファイルにしない
   */
  newId?: (kind: EnrichKind, record: EnrichRecord, taken: ReadonlySet<string>) => string;
}

const NEXT_ID: Record<EnrichKind, (existing: never[]) => string> = {
  character: nextCharacterId,
  ability: nextAbilityId,
  organization: nextOrganizationId,
  location: nextLocationId,
  world: nextWorldItemId,
};

/** 本体と同じ番号の付け方（在る番号の最大＋1） */
export const newRecordId: NonNullable<WriteExtractionInput["newId"]> = (kind, _record, taken) => NEXT_ID[kind]([...taken].map((id) => ({ id })) as never[]);

/** 番号の決め方が無いので、新しい資料を書かなかった訳 */
export const NEW_RECORDS_WAITING_TEXT = "新しい資料の作成は、モバイル版では未対応です（既存の資料への追加はできます）";

export interface WriteExtractionResult {
  written: { key: string; name: string; path: string }[];
  refused: { key: string; name: string; reason: string }[];
  /** 作者へ出す文 */
  notice: string;
}

const FILE_NAME: Record<EnrichKind, (record: never) => string> = {
  character: characterFileName,
  ability: abilityFileName,
  organization: organizationFileName,
  location: locationFileName,
  world: worldItemFileName,
};

const NORMALIZE: Record<EnrichKind, (name: string) => string> = {
  character: normalizeCharacterName,
  ability: normalizeAbilityName,
  organization: normalizeOrganizationName,
  location: normalizeLocationName,
  world: normalizeWorldItemName,
};

/** 作者が選んだ案だけを資料に書く。1件ずつ確かめ、書けない物は訳を返して次へ進む（書けた物はそのまま残る） */
export async function writeExtraction(input: WriteExtractionInput): Promise<WriteExtractionResult> {
  const { store, settingsDir, now } = input;
  const result: WriteExtractionResult = { written: [], refused: [], notice: "" };
  const picked = input.proposals.filter((proposal) => input.chosen.has(proposal.key));
  if (picked.length === 0) return { ...result, notice: "資料に追加する項目を選んでください" };

  // 頼んでいるあいだに、同期などで資料が変わったかもしれない。書く前に全部読み直す
  const fresh = await readExtractLedger(store, settingsDir);
  const problem = ledgerProblem(fresh);
  if (problem) {
    return { written: [], refused: picked.map(({ key, name }) => ({ key, name, reason: problem })), notice: `何も保存していません。${problem}` };
  }
  const waiting = await pendingCharacterIds(store, input.root);
  // 新しい資料の番号を先に決める（場所どうしは番号で相手を指すので、書き始める前にそろえる）
  const assigned = new Map<string, string>();
  const reasons = new Map<string, string>();
  for (const { key, kind, name, record, target } of picked) {
    if (target) continue;
    const reason = refuseNew(kind, name, fresh);
    if (reason || !input.newId) {
      reasons.set(key, input.newId ? reason! : NEW_RECORDS_WAITING_TEXT);
      continue;
    }
    const taken = new Set([...fresh.files[kind].map((file) => file.record.id), ...[...assigned].filter(([other]) => other.startsWith(`${kind}:`)).map(([, id]) => id)]);
    const id = input.newId(kind, record, taken);
    if (taken.has(id)) reasons.set(key, "同じ番号の資料がすでにあるため、作りませんでした");
    else assigned.set(key, id);
  }

  for (const proposal of picked) {
    const { key, kind, name, target } = proposal;
    const refuse = (reason: string) => result.refused.push({ key, name, reason });
    const blocked = reasons.get(key);
    if (blocked) {
      refuse(blocked);
      continue;
    }
    const record =
      kind === "location" ? withRealTargets(proposal.record as Location, target?.record as Location | undefined, input.proposals, assigned) : proposal.record;
    if (target) {
      if (kind === "character" && waiting.has(record.id)) {
        refuse(WAITING_TEXT);
        continue;
      }
      const touched = touchedProblem(target.record, record);
      if (touched) {
        refuse(touched);
        continue;
      }
      await input.beforeWrite?.(target.path).catch(() => undefined);
      const saved = await saveRecord(store, target, record, now);
      if (saved.ok) result.written.push({ key, name, path: target.path });
      else refuse(saveRecordFailureText(saved));
      continue;
    }
    const numbered = { ...record, id: assigned.get(key)! };
    const dir = joinStorePath(settingsDir, DIRECTORY[kind]);
    const path = joinStorePath(dir, FILE_NAME[kind](numbered as never));
    try {
      // 本体の読み方に通る形だけを書く（読めない資料を作らない）
      const checked = PARSE[kind](JSON.parse(JSON.stringify({ ...numbered, updatedAt: now })));
      await store.createDirectory(dir);
      await input.beforeWrite?.(path).catch(() => undefined);
      await store.writeFile(path, new TextEncoder().encode(formatJsonForFile({ ...checked, updatedAt: now }, NEW_JSON_FILE_FORMAT)), { mode: "create" });
      result.written.push({ key, name, path });
    } catch (error) {
      refuse(`資料のファイルを作れませんでした：${readErrorMessage(error)}`);
    }
  }
  result.notice = writeNotice(result);
  return result;
}

/** 頼んだあとに、同じ名前の資料ができていれば、その訳 */
function refuseNew(kind: EnrichKind, name: string, fresh: ExtractLedger): string | undefined {
  const wanted = NORMALIZE[kind](name);
  return fresh.files[kind].some((file) => [file.record.name, ...file.record.aliases].some((other) => NORMALIZE[kind](other) === wanted))
    ? "同じ名前の資料が、あとからできていました。一覧を作り直してください"
    : undefined;
}

/**
 * 場所が指す相手の番号を、本当の番号に直す。新しい場所を指す物は、決めた番号へ替え、この回に書かないなら外す
 * （仮の番号のまま残すと、別の場所を指しかねない。相手の名前は残るので、次の抽出で本体が引き直す）
 */
function withRealTargets(record: Location, before: Location | undefined, proposals: readonly ExtractProposal[], assigned: ReadonlyMap<string, string>): Location {
  if (!record.relations) return record;
  const kept = new Set((before?.relations ?? []).map((relation) => relation.targetId));
  const temporary = new Map(proposals.filter((proposal) => proposal.kind === "location" && !proposal.target).map((proposal) => [proposal.record.id, proposal.key]));
  return {
    ...record,
    relations: record.relations.map((relation) => {
      if (relation.targetId === null || kept.has(relation.targetId)) return relation;
      const key = temporary.get(relation.targetId);
      return key === undefined ? relation : { ...relation, targetId: assigned.get(key) ?? null };
    }),
  };
}

function writeNotice(result: WriteExtractionResult): string {
  const refused = result.refused.map((entry) => `「${entry.name}」：${entry.reason}`).join("／");
  if (result.written.length === 0) return `何も保存していません。${refused}`;
  return `${result.written.length}件を設定資料に追加しました` + (refused ? `。${result.refused.length}件は追加していません：${refused}` : "");
}

/** 案の種類の名前（「登場人物」など） */
export const proposalKindLabel = (proposal: Pick<ExtractProposal, "kind">): string => KIND_LABELS[proposal.kind];
