import { decodeLedger } from "./ledgerText";
import "./bufferShim";
import { gitCache } from "./gitCache";
import { fetchIncrementally, type RemoteRelation } from "./fetchIncremental";
import git from "isomorphic-git";
import { sideFileName } from "novel-ai-assistant/src/core/conflictFile";
import type { TextFileContent } from "novel-ai-assistant/src/core/textDecode";
import { decodeBytes } from "novel-ai-assistant/src/core/textDecode";
import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { FileChangedError, FileExistsError, FileNotFoundError, dirname, joinStorePath, normalizeStorePath, type FileStore } from "./fileStore";
import type { createGitFs } from "./gitFs";
import { gitHttp } from "./gitHttp";
import { POSTING_FILE, isAppendOnlyPath, mergeProposalJsonl } from "../shared";
import { KEEP_WORDS_FILE } from "./proofreadCheck";
import { changedPostPaths, mergePostingLedgers, sameLedger, type FollowStory } from "./postingLedgerMerge";
import { followStories } from "./postingStoryFollow";
import { isSettingsJsonPath, mergeSettingsTexts } from "./settingsMerge";
import { clearReceived, forgetReceived, readReceived, receivedRecorder } from "./receivedNote";
import { deleteTextFileWithRecovery, encodeForNewFile, writeTextFilePreservingFormat, type WriteTextFailureReason } from "./textFile";
import { collectChanges } from "./workPush";
import { isLearningPath } from "./learningShare";
import { isKeptPath, readKeptPath } from "./keptFiles";
import { RENAME_ONE, clashingNames, nameKeyOf, sameFileGroups, sameNamesText } from "./sameFileNames";
import { noteSameStories, readSameStories, storyText, type SameStory } from "./sameStory";

/**
 * 同期の食い違いの扱い（設計書 6章「競合したら、両方とも残す」。決まりは共通設計書 2.8・本体の設計書 5.5.4）。
 *
 * 向こうの新しい版を取ってきたあと（`fetchRemoteHead`）、話ごとに3つを比べる。
 *
 * - **祖先**＝手元の HEAD（最後に向こうとそろえた版）
 * - **こちら**＝作業の木（書きかけを含む。記録していない変更も「こちらの変更」）
 * - **あちら**＝取ってきた向こうの版（`refs/remotes/origin/<枝>`）
 *
 * 浅い取得（`depth: 1`）なので歴史はたどらない。祖先は HEAD と決めて、木どうしを比べる
 * （isomorphic-git の `merge` は合流の元を歴史から探すので、途中の版が無いと止まる。`test/syncConflict.test.ts`）。
 *
 * ## 守ること
 *
 * - **競合が残っているあいだは、HEAD も作業の木も動かさない。** HEAD を先に進めると、選んでいない話の
 *   こちらの文が「ふつうの手元の変更」になり、送ると向こうの文を黙って潰す。HEAD が祖先のままなら、
 *   `pushWork` は `behind` を返し続ける
 * - **書きかけの話を黙って上書きしない。** isomorphic-git の「変わったか」は大きさと時刻で見るので見落とす
 *   （`git.test.ts` の【限界】）。あちらが変えた話は、こちらの中身を読んで名前（`oid`）を数えて比べ、
 *   書く直前にもう一度読む
 * - **開いている話は、取り込む前に保存を済ませる**（2026-11-16 作者の答え A「保存してから取り込む」）。
 *   `integrateIncoming` の `openStories` に自動保存の係（`src/app/autoSave.ts`）を渡すと、先に `flush()` し、
 *   1つでも「保存済み」にならなければ何も動かさずに止める。取り込みで書き換えた開いている話は `reopen` に返すので、
 *   呼ぶ側は読み直して自動保存の係を作り直す（古いハッシュのままだと次の保存が「外で変わりました」になる）
 * - **選ぶまで、競合した話には AI を当てない**（呼ぶ側が `plan.undecided` を見る）
 * - 原稿をこちらから書き換えるのは［あちら］を選んだときだけで、`writeTextFilePreservingFormat`
 *   を通す（文字コード・改行を保つ。外で変わっていたら書かない）
 * - ［両方残す］は本体と同じ：原稿はこちらの文のまま、あちらの文を同じフォルダーの
 *   `{元の名前}.conflict-{YYYY-MM-DD-HHmm}{拡張子}`（本体の `sideFileName`）へ、新しく作るだけで残す。
 *   元と同じ文字コード・改行で書く（`encodeForNewFile`）。設定資料の JSON には出さない（本体と同じ）
 *
 * - **投稿の台帳（`投稿状態.json`）・note の記事の一覧・マガジンの並びも、統合と同じ部品で合わせる**（統合 1.34.1 の `core/ledgerListMerge.ts`。
 *   引継ぎ書 379章）。投稿の台帳だけは自前で、両方の印を残し、
 *   話の中身が動いた先へ移す（`postingLedgerMerge.ts`。380章）。分けるとき（`planIncoming`）は「印を合わせる」
 *   （`decision: "merge"`）と決めた扱いにするだけで、何も書かない。書くのは取り込むとき（`integrateIncoming`）、HEAD を進める直前だけ
 *   （あちらの台帳にこちらの印を足して作業の木へ。書く直前に、こちらの中身が分けたときのままか確かめる）。話の競合が残っているあいだは、
 *   台帳も動かさない。作者が台帳を自分で選んだら、そちらが勝つ。合わせられなければ、いつもどおり選ぶ
 *
 * - **設定資料（`設定/` の JSON）・指摘対象外の語・作品の設定（`.aiwriter/config.json`）は、欄ごと・件ごとに合わせる**（2026-12-24。決まりは
 *   統合と同じ部品。`settingsMerge.ts`）。扱いは投稿の台帳と同じ「合わせると決めた」形。作者が決めた値が両側で違う・片側がファイルごと
 *   消した・合わせた結果を読めないなら、いつもどおり選ぶ
 *
 * - **途中で止まった受信で、もう受け取り終えた設定資料は、受け取った中身を「分かれる前」とみる**（`receivedNote.ts`）。HEAD のままで比べると、
 *   止まっているあいだに前の値へ戻した欄に、あちらの直しがまた入る。受け取ったあとにこちらで消した物は、いつも選ぶ
 *
 * 選んだ結果（［こちら］［両方残す］）は、端末の中だけの控え（`.git/novelai-conflict-choices.json`。
 * 送らない）に、あちらの版とこちらの中身の名前と一緒に残す。どちらかが変われば控えは効かなくなり、
 * もう一度選んでもらう。全部選び終えたら `integrateIncoming` が取り込む。
 */

type GitFs = ReturnType<typeof createGitFs>;

/** 指摘対象外の記録（`設定/keep_words.json`） */
const isKeepWords = (path: string): boolean => path.slice(path.lastIndexOf("/") + 1) === KEEP_WORDS_FILE;

/** 投稿の記録（`設定/投稿状態.json`） */
const isPosting = (path: string): boolean => path.slice(path.lastIndexOf("/") + 1) === POSTING_FILE;

/** 項目ごとに合わせる設定資料か（決まりを別に持つ投稿の台帳と指摘対象外の記録は除く） */
const isPlainSettings = (path: string): boolean => isSettingsJsonPath(path) && !isKeepWords(path) && !isPosting(path);

/** 受け取り終えたことを控える物（話を全部書いたあとに書く、設定資料と指摘対象外の記録） */
const isReceivable = (path: string): boolean => isKeepWords(path) || isPlainSettings(path);

/** 話ごとの分け方 */
export type IncomingKind =
  /** こちらだけ変えた（取り込んでも、こちらの文はそのまま残る） */
  | "ours_only"
  /** あちらだけ変えた（取り込むと、作業の木をあちらの文にする） */
  | "theirs_only"
  /** 両方とも同じに変えた */
  | "same"
  /** 両方とも違うように変えた（片方が消した場合も） */
  | "conflict";

/** 作者が選ぶもの。［こちら］［あちら］［両方残す］ */
export type ConflictChoice = "ours" | "theirs" | "both";

export interface IncomingEntry {
  /** 作品フォルダーからの道（`/` 区切り） */
  path: string;
  kind: IncomingKind;
  /** 祖先の中身の名前（無ければ null）。途中で止まった受信で受け取り終えた設定資料は、受け取った中身 */
  base: string | null;
  /** 作業の木の中身の名前（消えていれば null） */
  ours: string | null;
  /** あちらの中身の名前（消していれば null） */
  theirs: string | null;
  /**
   * 競合で、もう選んだもの（［こちら］か［両方残す］。［あちら］はふつう選ぶと「同じ」になる。
   * こちらと文字コード・改行が違い、こちらの形で書いたときだけ `theirs` を控える）
   */
  decision?: "ours" | "both" | "theirs" | "merge";
  /** `decision: "merge"` のとき、取り込みで作業の木へ書く台帳（あちらの台帳＋こちらが足した印） */
  merged?: string;
  /** 1つの話とみた組の、古い中身のままの名前（`sameStory.ts`）。端末のファイルには入れず、次の送信で新しい中身にそろえる */
  waiting?: true;
}

export interface IncomingPlan {
  /** 祖先（手元の HEAD） */
  base: string;
  /** あちらの版 */
  theirs: string;
  /** 変わった話（どれも変わっていなければ空） */
  entries: IncomingEntry[];
  /** 競合した話 */
  conflicts: IncomingEntry[];
  /** 競合のうち、まだ選んでいない話（ここにある話には AI を当てない） */
  undecided: IncomingEntry[];
  /** あちらに、この端末では同じファイルになり、中身の違う名前が並んでいる（`sameFileNames.ts`）。在れば取り込まない */
  sameNames?: string[];
  /** 取り込んだあとも、あちらの版に違う中身で並ぶが、1つの話と分かっている組（`sameStory.ts`） */
  stories?: SameStory[];
}

export interface IncomingInput {
  fs: GitFs;
  /** git の作業の木（`/` で始まる） */
  dir: string;
  /** あちらの版。省けば `refs/remotes/origin/<今の枝>` */
  theirs?: string;
  /** アプリが書いた道（`collectChanges` と同じ。isomorphic-git が見落としても拾う） */
  touched?: readonly string[];
}

const CHOICES_FILE = "novelai-conflict-choices.json";

interface ChoiceRecord {
  theirs: string;
  entries: Record<string, { choice: "ours" | "both" | "theirs"; ours: string | null }>;
}

/** 版の木を「道 → 中身の名前」に開く */
async function flattenCommit(fs: GitFs, dir: string, commit: string): Promise<Map<string, string>> {
  const { commit: body } = await git.readCommit({ fs, cache: gitCache(fs), dir, oid: commit });
  const out = new Map<string, string>();
  const walk = async (tree: string, prefix: string): Promise<void> => {
    const { tree: entries } = await git.readTree({ fs, cache: gitCache(fs), dir, oid: tree });
    for (const entry of entries) {
      const path = prefix + entry.path;
      if (entry.type === "tree") await walk(entry.oid, `${path}/`);
      else if (entry.type === "blob") out.set(path, entry.oid);
    }
  };
  await walk(body.tree, "");
  return out;
}

/**
 * 作業の木の中身の名前（無ければ null）。**必ず中身を読んで数える**（大きさと時刻では見ない）。
 * 在るのに読めなければ投げる（「無い」と数えると、読めなかっただけの話が「こちらで消した話」に化ける。引継ぎ書 392章）
 */
async function worktreeOid(fs: GitFs, dir: string, path: string): Promise<string | null> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array((await fs.promises.readFile(`${dir}/${path}`)) as Uint8Array);
  } catch (error) {
    if (!isMissing(error)) throw error;
    return null;
  }
  return (await git.hashBlob({ object: bytes })).oid;
}

/** ファイルが無い（親が無い・その名前がフォルダー、も同じ）という失敗か */
const isMissing = (error: unknown): boolean => ["ENOENT", "ENOTDIR", "EISDIR"].includes((error as { code?: string } | undefined)?.code ?? "");

/** `strict`：在るのに読めなければ投げる（書き足す前。空から作り直すと、先に選んだ分が消える）。省けば「まだ選んでいない」 */
async function readChoices(fs: GitFs, dir: string, strict = false): Promise<ChoiceRecord | undefined> {
  let text: string;
  try {
    text = (await fs.promises.readFile(`${dir}/.git/${CHOICES_FILE}`, "utf8")) as string;
  } catch (error) {
    if (strict && !isMissing(error)) throw error;
    return undefined;
  }
  try {
    const parsed = JSON.parse(text) as ChoiceRecord;
    return typeof parsed.theirs === "string" && parsed.entries ? parsed : undefined;
  } catch {
    return undefined;
  }
}

async function writeChoices(fs: GitFs, dir: string, record: ChoiceRecord): Promise<void> {
  await fs.promises.writeFile(`${dir}/.git/${CHOICES_FILE}`, JSON.stringify(record));
}

async function clearChoices(fs: GitFs, dir: string): Promise<void> {
  try {
    await fs.promises.unlink(`${dir}/.git/${CHOICES_FILE}`);
  } catch {
    // 無ければよい
  }
}

async function resolveTheirs(input: IncomingInput): Promise<string> {
  if (input.theirs) return input.theirs;
  const branch = (await git.currentBranch({ fs: input.fs, dir: input.dir })) ?? "main";
  return git.resolveRef({ fs: input.fs, dir: input.dir, ref: `refs/remotes/origin/${branch}` });
}

/**
 * 話ごとに「こちらだけ／あちらだけ／同じ／競合」に分ける。ファイルには何も書かない。
 */
export async function planIncoming(input: IncomingInput): Promise<IncomingPlan> {
  const { fs, dir } = input;
  const base = await git.resolveRef({ fs, dir, ref: "HEAD" });
  const theirs = await resolveTheirs(input);
  if (theirs === base) return { base, theirs, entries: [], conflicts: [], undecided: [] };

  const baseFiles = await flattenCommit(fs, dir, base);
  const theirsFiles = await flattenCommit(fs, dir, theirs);
  const theirsChanged = new Set<string>();
  for (const path of new Set([...baseFiles.keys(), ...theirsFiles.keys()])) {
    if (baseFiles.get(path) !== theirsFiles.get(path)) theirsChanged.add(path);
  }

  // 前の回に受け取り終えた物は、あちらがそのあと取り下げて HEAD と同じになっていても見る（見ないと、取り下げた直しが「こちらの直し」になる）
  const received = await readReceived(fs, dir, base);
  for (const path of received.keys()) if (!theirsChanged.has(path) && (await worktreeOid(fs, dir, path)) !== null) theirsChanged.add(path);

  /*
    この端末では同じファイルになる、別の名前（`sameFileNames.ts`）。古い名前は「もう無い」と見せ、そのファイルは残る名前の話として見比べる。
    古い名前のまま比べると、残る話のファイルまで「あちらが消した」と消してしまう
  */
  const key = await nameKeyOf(fs, dir);
  /** もう無いと見せる名前 */
  const absent = new Set<string>();
  /** 残る名前 → 古い名前のときの中身（分かれる前） */
  const before = new Map<string, (string | null)[]>();
  /** 途中で止まった受信で「あちらが消した」と控えた名前を含む組の、残る名前 */
  const erased = new Set<string>();
  // 変わった名前そのものでなく、同じファイルになる名前が変わった組も見る（3つのうち1つだけを直した回に、残る2つの違いを見落とさない）
  const changedKeys = new Set(key ? [...theirsChanged].map(key) : []);
  let clashing = key ? clashingNames(theirsFiles, key, (path) => changedKeys.has(key(path))) : [];
  /** 1つの話とみた組（`sameStory.ts`）：見比べに使う名前と、前の中身・新しい中身 */
  const storyOf = new Map<string, { shown: string; was: string; now: string }>();
  const stories: SameStory[] = [];
  if (key) {
    const noted = new Map((await readSameStories(fs, dir, base)).map((one) => [key(one.names[0]!), one]));
    const names = new Set([...baseFiles.keys(), ...theirsFiles.keys(), ...theirsChanged]);
    for (const [at, group] of sameFileGroups(names, key)) {
      const known = noted.get(at);
      const keepNote = (now: string) => {
        const left = group.filter((path) => theirsFiles.has(path));
        if (new Set(left.map((path) => theirsFiles.get(path))).size > 1) stories.push({ names: left, text: now });
      };
      if (!group.some((path) => theirsChanged.has(path))) {
        if (known) keepNote(known.text);
        continue;
      }
      // 投稿の記録は、話の並びと一緒に合わせるので、ここでは決めない。途中で止まった受信で「消した」と控えた組は、下の見比べに任せる
      const one = group.some((path) => isPosting(path) || isLearningPath(path) || received.get(path) === null) ? undefined : storyText(group, baseFiles, theirsFiles, known?.text);
      if (!one) continue;
      const left = group.filter((path) => theirsFiles.has(path));
      const fresh = left.filter((path) => theirsFiles.get(path) === one.now);
      const shown = fresh.find((path) => theirsFiles.get(path) !== baseFiles.get(path) && baseFiles.has(path)) ?? fresh.find((path) => baseFiles.has(path)) ?? fresh[0] ?? left[0]!;
      for (const path of left) storyOf.set(path, { shown, ...one }), theirsChanged.add(path);
      for (const path of group) if (!theirsFiles.has(path)) absent.add(path);
      keepNote(one.now);
    }
    clashing = clashing.filter((path) => !storyOf.has(path));
    for (const group of sameFileGroups(names, key).values()) {
      if (group.some((path) => storyOf.has(path))) continue;
      const gone = group.filter((path) => !theirsFiles.has(path));
      const left = group.filter((path) => theirsFiles.has(path));
      if (gone.length === 0 || !group.some((path) => theirsChanged.has(path))) continue;
      const oids = gone.map((path) => baseFiles.get(path) ?? received.get(path) ?? null);
      if (left.length > 0) {
        for (const path of gone) absent.add(path);
        // 途中で止まった受信で、古い名前のときに受け取った中身も「こちらでは直していない」中身
        const taken = gone.map((path) => received.get(path) ?? null);
        for (const path of left) before.set(path, [...oids, ...taken]), theirsChanged.add(path);
        if (group.some((path) => received.get(path) === null)) for (const path of left) erased.add(path);
      } else {
        // どの名前も消された：1つの話として扱う（名前ごとに訊くと、［こちら］で残した話を、もう1つの名前の分が消す）
        const now = await worktreeOid(fs, dir, gone[0]!);
        const keep = gone[Math.max(0, oids.indexOf(now))]!;
        for (const path of gone) if (path !== keep) absent.add(path);
      }
    }
  }

  const record = await readChoices(fs, dir);
  const entries: IncomingEntry[] = [];
  for (const path of [...theirsChanged].sort()) {
    const story = storyOf.get(path);
    // 1つの話とみた組は、新しい中身と見比べる。古い中身のままの名前は、端末のファイルに入れない（次の送信でそろえる）
    const waiting = story !== undefined && theirsFiles.get(path) !== story.now;
    const t = story ? story.now : (theirsFiles.get(path) ?? null);
    if (absent.has(path)) {
      entries.push({ path, kind: "same", base: baseFiles.get(path) ?? null, ours: null, theirs: null });
      continue;
    }
    const o = await worktreeOid(fs, dir, path);
    if (story && path !== story.shown) {
      entries.push({ path, kind: "same", base: baseFiles.get(path) ?? null, ours: o, theirs: theirsFiles.get(path) ?? null, ...(waiting ? { waiting: true as const } : {}) });
      continue;
    }
    // 学習の写しは作者に選ばせない。いつもあちらの中身にする（元はエンジンの記録にあり、次に送るとき書き直す）
    if (isLearningPath(path)) {
      entries.push({ path, kind: o === t ? "same" : "theirs_only", base: o, ours: o, theirs: t });
      continue;
    }
    const old = before.get(path);
    // 同じファイルになる名前の組では、「消した」という控えは端末のファイルの中身を言わない（もう片方の名前の中身かもしれない）ので、使わない
    const taken = o === null || (old !== undefined && received.get(path) === null) ? undefined : received.get(path);
    // 古い名前のときの中身のままなら、こちらでは直していない
    const untouched = old !== undefined && o !== null && old.includes(o) ? o : undefined;
    // 前に同期した版に、中身の違う2つが並んでいた：端末の1つだけのファイルを、どちらから書いた・どちらを消したのかは決められない。
    // 残る名前の中身から書いたとみなすと、訊かずにもう片方の話を上書きする・消すので、必ず訊く
    const mixed = old !== undefined && taken === undefined && untouched === undefined && new Set([baseFiles.get(path) ?? null, ...old].filter((one) => one !== null)).size > 1;
    // 消したと控えたあとに端末で書いた物も、前の版から直した物とはみなさない
    const unsure = mixed || (old !== undefined && taken === undefined && untouched === undefined && o !== null && erased.has(path));
    const b = unsure ? null : story && (taken === undefined || waiting) ? story.was : taken === undefined ? (untouched ?? baseFiles.get(path) ?? old?.find((one) => one !== null) ?? null) : taken;
    // 「こちらだけ」は、受け取ったあとにこちらで直した物だけ（ここに来るのは、あちらが HEAD から変えた道か、受け取り終えた道）
    // 新しく増えた資料を受け取ったあとに消したなら、黙って作り直さない
    const removed = o === null && t !== null && typeof received.get(path) === "string";
    const kind: IncomingKind = removed || (unsure && o !== t) ? "conflict" : o === t ? "same" : o === b ? "theirs_only" : t === b ? "ours_only" : "conflict";
    const entry: IncomingEntry = { path, kind, base: b, ours: o, theirs: t, ...(waiting ? { waiting: true as const } : {}) };
    const chosen = record?.theirs === theirs ? record.entries[path] : undefined;
    if (kind === "conflict" && chosen && chosen.ours === o) entry.decision = chosen.choice;
    if (kind === "conflict" && !entry.decision && (!unsure || isAppendOnlyPath(path))) {
      const merged = await mergeableLedger(fs, dir, entry, base, theirs);
      if (merged !== undefined) {
        entry.decision = "merge";
        entry.merged = merged;
      }
    }
    entries.push(entry);
  }
  // あちらが変えていない話の、こちらの変更（取り込んでもそのまま残る）
  for (const change of await collectChanges(fs, dir, input.touched ?? [])) {
    if (theirsChanged.has(change.path)) continue;
    // そろえて送るのを待っているだけの名前は、こちらで書いた物ではない
    if ("waiting" in change) continue;
    entries.push({
      path: change.path,
      kind: "ours_only",
      base: baseFiles.get(change.path) ?? null,
      ours: "deleted" in change ? null : (change.oid ?? null),
      theirs: baseFiles.get(change.path) ?? null,
    });
  }
  entries.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const conflicts = entries.filter((entry) => entry.kind === "conflict");
  return { base, theirs, entries, conflicts, undecided: conflicts.filter((entry) => !entry.decision), ...(clashing.length > 0 ? { sameNames: clashing } : {}), ...(stories.length > 0 ? { stories } : {}) };
}

/**
 * 消す直前の見張り：消す名前と、この端末では同じファイルになる名前が、あちらの版に残っているか。残っていれば、消すと残る話も消える。
 * ふつうは `planIncoming` が先に分けるので、ここまで来ない
 */
async function remainingNames(fs: GitFs, dir: string, theirs: string): Promise<(path: string) => boolean> {
  const key = await nameKeyOf(fs, dir);
  if (!key) return () => false;
  const names = new Set([...(await flattenCommit(fs, dir, theirs)).keys()].map(key));
  return (path) => names.has(key(path));
}

/** 置き場（`FileStore`）の側で、作品フォルダーがどこにあるか */
/**
 * 開いている話（自動保存の係が持っている話）。`AutoSave` がそのまま当てはまる形
 * （`path` は置き場の根からの道、`flush()` は保存を済ませてそのときの状態を返す）
 */
export interface OpenStory {
  readonly path: string;
  flush(): Promise<string>;
}

/** 自動保存の「保存済み」（`src/app/autoSave.ts` の `AutoSaveStatus` と同じ字） */
const SAVED = "保存済み";

export interface StoreSide {
  store: FileStore;
  /** 置き場の根からの作品フォルダーの道（git の `dir` と同じ所を指す。例 `作品`） */
  storeDir: string;
  /** 開いている話。取り込む前に保存を済ませる（2026-11-16 作者の答え A） */
  openStories?: readonly OpenStory[];
  /**
   * 取り込んでよいか（自動の取得。`workSyncRun.ts` の `autoFetchAllows`）。分けたのと同じ plan で決めるので、
   * 決めてから取り込むまでのあいだに書かれても、決めたときと違う plan では取り込まない。false なら何も動かさずに `held`
   */
  accept?: (plan: IncomingPlan) => Promise<boolean>;
  /**
   * もう分けた下調べ（自動の取得が取り込むかを決めるのに使ったもの）。渡せば分け直さない（作業の木を全部たどるのは1回だけ。
   * 2026-12-05 iPad。引継ぎ書 264章）。書く直前に1つずつ読み直すのは今までどおりなので、決めたあとに書かれた話は潰さない
   */
  plan?: IncomingPlan;
  /** 段ごとにかかった時間（下調べ・書き込み・索引のそろえ。作品一覧の時間の記録 works-log へ。引継ぎ書 264章） */
  timing?: (stage: string, ms: number) => void;
}

export type IntegrateResult =
  | { kind: "up_to_date" }
  /** `accept` が取り込まないと決めた。何も動かしていない */
  | { kind: "held" }
  /** 選んでいない競合がある。何も動かしていない */
  | { kind: "conflicts"; plan: IncomingPlan }
  /** この端末では同じファイルになり、中身の違う名前が GitHub に並んでいる。何も動かしていない */
  | { kind: "same_names"; paths: string[] }
  /** 開いている話の保存が済まなかった（外で変わった・書けない字など）。何も動かしていない */
  | { kind: "open_unsaved"; path: string; status: string }
  /** 書く直前に読み直したら、こちらで書き換わっていた。HEAD は動かしていない（もう一度 `planIncoming` から） */
  | { kind: "changed_meanwhile"; path: string }
  | {
      kind: "integrated";
      head: string;
      /** こちらの変更が無く、作業の木があちらの版そのものになった（早送り） */
      fastForward: boolean;
      /** あちらの文にした話 */
      taken: string[];
      /** こちらの文を残した話（こちらだけ変えた話・［こちら］［両方残す］を選んだ話）。送るとあちらへ届く */
      kept: string[];
      /** 取り込みで書き換えた、開いている話（置き場の道）。読み直して自動保存の係を作り直す */
      reopen: string[];
    };

/**
 * 取り込む（早送り、またはこちらの変更を残したまま、あちらだけが変えた話を取り込む）。
 *
 * 選んでいない競合があれば、何もせずに `conflicts` を返す。取り込めたら HEAD をあちらの版にし、
 * 索引をそろえる（`pushWork` は索引から木を数えるため）。
 */
export async function integrateIncoming(input: IncomingInput & StoreSide): Promise<IntegrateResult> {
  const { fs, dir, store, storeDir } = input;
  // 開いている話の書きかけを先に保存する（その字は「こちらの変更」として比べられる）
  for (const story of input.openStories ?? []) {
    const status = await story.flush();
    if (status !== SAVED) return { kind: "open_unsaved", path: story.path, status };
  }
  let started = Date.now();
  const lap = (stage: string) => {
    const now = Date.now();
    input.timing?.(stage, now - started);
    started = now;
  };
  const plan = input.plan ?? (await planIncoming(input));
  if (!input.plan) lap("下調べ");
  if (plan.theirs === plan.base) return { kind: "up_to_date" };
  if (plan.sameNames) return { kind: "same_names", paths: plan.sameNames };
  if (plan.undecided.length > 0) return { kind: "conflicts", plan };
  if (input.accept && !(await input.accept(plan))) return { kind: "held" };

  // 指摘対象外の記録と設定資料と投稿の記録は、話を全部書いたあとに書く（訳は下）
  const late = (path: string) => isKeepWords(path) || isPlainSettings(path) || isPosting(path);
  // 台帳を合わせる（書く直前にもう一度読み、こちらで書き換わっていたら何も進めない）。書けたら true
  const writeMerged = async (entry: IncomingEntry): Promise<boolean> => {
    if (entry.merged === undefined) return false;
    const storePath = joinStorePath(storeDir, entry.path);
    let original: TextFileContent;
    try {
      const bytes = await store.readFile(storePath);
      // 照らすのは、書き戻しの守り（`original.hash`）に使うのと同じバイト。別々に読むと、そのあいだに足された分を上書きする
      if ((await git.hashBlob({ object: bytes })).oid !== entry.ours) return false;
      original = decodeBytes(bytes);
      // 途中で切れた台帳を Shift_JIS で書き戻さない・次の書き足しが同じ行につながらないよう、いつも改行で終える
      if (isAppendOnlyPath(entry.path)) original = { ...original, encoding: original.encoding === "shift_jis" ? "utf8" : original.encoding, hasTrailingNewline: true };
    } catch {
      return false;
    }
    if (isPosting(entry.path)) await noteTaking(fs, dir, plan.base, { [entry.path]: { merged: entry.merged, theirs: plan.theirs } });
    // 台帳は、合わせるときに印の行が外れる。印の在るファイルを断ると、受信が止まり続けて画面から抜けられない
    return (await writeTextFilePreservingFormat(store, storePath, entry.merged, original, original.hash, { replaceMarked: isAppendOnlyPath(entry.path) })).ok;
  };
  const merges = plan.conflicts.filter((entry) => entry.decision === "merge" && entry.merged !== undefined);
  for (const entry of merges) {
    // あとで書く物（下）も、こちらで書き換わっていないかは、話に触れる前に見る（話だけ新しくなって止まるのを減らす）
    const ok = late(entry.path) ? (await worktreeOid(fs, dir, entry.path).catch(() => undefined)) === entry.ours : await writeMerged(entry);
    if (!ok) return { kind: "changed_meanwhile", path: entry.path };
  }

  // 途中で止まったときのために、始める前の投稿の記録を控える（前の回が途中で止まっていれば、そのときの物を残す）
  const ledgers: TakingNote["ledgers"] = {};
  for (const { path, ours } of plan.entries) if (isPosting(path) && ours !== null) ledgers[path] = { before: await store.readFile(joinStorePath(storeDir, path)).then((bytes) => decodeBytes(bytes).text, () => "") };
  if (!(await readTaking(fs, dir, plan.base))) await noteTaking(fs, dir, plan.base, ledgers);
  const taken: string[] = [];
  // 消す話が在るときだけ、1回だけ読む（1話ごとに GitHub の木を全部読み直さない）
  let remains: ((path: string) => boolean) | undefined;
  const key = await nameKeyOf(fs, dir);
  const paired = new Set(key ? [...sameFileGroups(plan.entries.map((entry) => entry.path), key).values()].flat() : []);
  const received = receivedRecorder(fs, dir, plan.base, await readReceived(fs, dir, plan.base));
  try {
    // 前の回に書けて、控える前に止まった物（もうあちらと同じ）
    for (const entry of plan.entries) if (entry.kind === "same" && !entry.waiting && isReceivable(entry.path)) await received.add(entry.path, entry.theirs);
    // あとで書く物は、あちらだけが変えたときも最後に（訳は下の合わせと同じ）
    const incoming = plan.entries.filter((entry) => entry.kind === "theirs_only");
    for (const entry of [...incoming.filter((item) => !late(item.path)), ...incoming.filter((item) => late(item.path))]) {
      // 書く直前にもう一度読む（分けたあとに打った字を潰さない）。照らしたバイト列のハッシュを添え、置き場が置く直前にも照らす
      const storePath = joinStorePath(storeDir, entry.path);
      // 学習の写しは、こちらで書き換わっていても止めない（原稿の受信を巻き込まない。次に送るとき、元の記録から書き直す）
      const skippable = isLearningPath(entry.path);
      let expectedHash: string | undefined;
      // 同じファイルになる2つの名前（`sameFileNames.ts`）の片方で、もうあちらの中身になっている
      const alreadyTheirs = async (now: string | null | undefined): Promise<boolean> => {
        if (!paired.has(entry.path) || entry.theirs === null || now !== entry.theirs) return false;
        taken.push(entry.path);
        if (isReceivable(entry.path)) await received.add(entry.path, entry.theirs);
        return true;
      };
      if (entry.base === null) {
        const now = await worktreeOid(fs, dir, entry.path).catch(() => undefined);
        if (await alreadyTheirs(now)) continue;
        if (now !== null) {
          if (skippable) continue;
          return { kind: "changed_meanwhile", path: entry.path };
        }
      } else {
        let now: Uint8Array;
        try {
          now = await store.readFile(storePath);
        } catch (error) {
          if (error instanceof FileNotFoundError && skippable) continue;
          if (error instanceof FileNotFoundError) return { kind: "changed_meanwhile", path: entry.path };
          throw error;
        }
        const oid = (await git.hashBlob({ object: now })).oid;
        if (await alreadyTheirs(oid)) continue;
        if (oid !== entry.base) {
          if (skippable) continue;
          return { kind: "changed_meanwhile", path: entry.path };
        }
        expectedHash = hashBytes(now);
      }
      if (isReceivable(entry.path)) await received.forget(entry.path);
      try {
        if (entry.theirs === null) {
          remains ??= await remainingNames(fs, dir, plan.theirs);
          if (remains(entry.path)) return { kind: "changed_meanwhile", path: entry.path };
          await store.deleteFile(storePath, { expectedHash });
        } else {
          // あちらの中身をそのまま書く（取り込んだ版の木と作業の木を同じにするため。形を変えると「変わった話」になる）
          const { blob } = await git.readBlob({ fs, cache: gitCache(fs), dir, oid: entry.theirs });
          // 書いたあとで止まったとき、もうあちらの並びだと分かるように
          if (isPosting(entry.path)) await noteTaking(fs, dir, plan.base, { [entry.path]: { merged: decodeBytes(blob).text, theirs: plan.theirs } });
          if (entry.base === null) {
            await store.createDirectory(dirname(storePath));
            await store.writeFile(storePath, blob, { mode: "create" });
          } else {
            await store.writeFile(storePath, blob, { mode: "overwrite", expectedHash });
          }
        }
      } catch (error) {
        const changed = error instanceof FileChangedError || error instanceof FileNotFoundError;
        if (changed && skippable) continue;
        if (changed) return { kind: "changed_meanwhile", path: entry.path };
        throw error;
      }
      taken.push(entry.path);
      if (isReceivable(entry.path)) await received.add(entry.path, entry.theirs);
    }

    // 指摘対象外の記録と設定資料は、話を全部書いたあとに合わせる。先に書いて途中で止まると、次の受信では、あちらの語が「こちらで足した語」に見え、
    // 止まっているあいだに外した語が戻る（足す・外すを、分かれる前の記録と比べて決めるため）
    for (const entry of merges) {
      if (!late(entry.path)) continue;
      if (isReceivable(entry.path)) await received.forget(entry.path);
      if (!(await writeMerged(entry))) return { kind: "changed_meanwhile", path: entry.path };
      if (isReceivable(entry.path)) await received.add(entry.path, entry.theirs);
    }
    // こちらだけが投稿の印を足した回：台帳はぶつからないが、あちらが話を差し込んでいれば、印は別の話を指す。話の行き先へ移す
    for (const entry of plan.entries.filter((one) => one.kind === "ours_only" && isPosting(one.path) && one.ours !== null)) {
      const merged = await mergePosting(fs, dir, entry, plan.base, plan.theirs);
      const now = await store.readFile(joinStorePath(storeDir, entry.path)).then((bytes) => decodeBytes(bytes).text, () => undefined);
      if (merged === undefined || now === undefined || sameLedger(merged, now)) continue;
      if (!(await writeMerged({ ...entry, merged }))) return { kind: "changed_meanwhile", path: entry.path };
    }
  } finally {
    await received.flush();
  }
  lap(`書き込み（${taken.length}件）`);
  const branch = (await git.currentBranch({ fs, dir })) ?? "main";
  // 索引をあちらの版にそろえる（こちらの文を残した話は、作業の木だけが違う＝送っていない話になる）。**HEAD を進める前に**：
  // 途中で調べに失敗して止まっても、もう一度受信すればそろえ直せる。先に進めると「最新」になって索引が古いまま残り、
  // 以後ずっと送れなくなった（中身の名前が合わない。2026-12-23）
  for (const entry of plan.entries) await git.resetIndex({ fs, cache: gitCache(fs), dir, filepath: entry.path, ref: plan.theirs });
  // HEAD を進める前に消す。あとだと、消す前に止まった控えが、HEAD が同じ版へ戻ったときに効いてしまう
  await clearReceived(fs, dir);
  await noteSameStories(fs, dir, plan.base, plan.theirs, plan.stories ?? []);
  await git.writeRef({ fs, dir, ref: `refs/heads/${branch}`, value: plan.theirs, force: true });
  await git.writeRef({ fs, dir, ref: `refs/remotes/origin/${branch}`, value: plan.theirs, force: true });
  lap(`索引のそろえ（${plan.entries.length}件）`);
  await clearChoices(fs, dir);
  await fs.promises.unlink(`${dir}/${TAKING_NOTE}`).catch(() => undefined);

  const kept = plan.entries.filter((entry) => entry.kind === "ours_only" || entry.kind === "conflict").map((entry) => entry.path);
  // 開いている話の名前は一覧の書き方なので、GitHub の名前と書き方が違うことがある
  const sameFile = key ?? ((path: string) => path);
  const written = new Set(taken.map((path) => sameFile(joinStorePath(storeDir, path))));
  const reopen = (input.openStories ?? []).map((story) => normalizeStorePath(story.path)).filter((path) => written.has(sameFile(path)));
  return { kind: "integrated", head: plan.theirs, fastForward: kept.length === 0, taken, kept, reopen };
}

/**
 * 競合した台帳（投稿・編集部・指摘対象外）と設定資料を、両方の直しを残して合わせられるなら、合わせた中身を返す（何も書かない）。合わせられなければ undefined
 */
async function mergeableLedger(fs: GitFs, dir: string, entry: IncomingEntry, base: string, theirsCommit: string): Promise<string | undefined> {
  if (isPosting(entry.path)) return mergePosting(fs, dir, entry, base, theirsCommit);
  // 行を足すだけの台帳（提案・鍵・`history/` の記録。見分けは本体の `isAppendOnlyPath`）は、両方の行を残して合わせる（本体の `mergeProposalJsonl`：あちらの行の
  // うしろに、こちらにしか無い行を足す。行は消さない）。編集部と作者が同じ台帳に行を足しても、どちらかを選んで行が消えない（段 4-3〜）
  if (isAppendOnlyPath(entry.path) && entry.ours !== null && entry.theirs !== null) {
    try {
      const theirs = decodeLedger((await git.readBlob({ fs, cache: gitCache(fs), dir, oid: entry.theirs })).blob);
      const ours = decodeLedger(new Uint8Array((await fs.promises.readFile(`${dir}/${entry.path}`)) as Uint8Array));
      return mergeProposalJsonl(theirs, ours).text;
    } catch {
      return undefined;
    }
  }
  // 指摘対象外の語は、設定フォルダーの名前が「設定」でない作品でも、ファイルの名前で見分ける
  if ((isKeepWords(entry.path) || isSettingsJsonPath(entry.path)) && entry.ours !== null && entry.theirs !== null) {
    try {
      const blob = async (oid: string) => decodeBytes((await git.readBlob({ fs, cache: gitCache(fs), dir, oid })).blob).text;
      const ours = decodeBytes(new Uint8Array((await fs.promises.readFile(`${dir}/${entry.path}`)) as Uint8Array));
      const theirs = await blob(entry.theirs);
      // 書き戻しはこちらの文字コードで行う。Shift_JIS だと、あちらの字を書けずに受信が止まり続けることがあるので、作者が選ぶ形にする
      if (ours.encoding === "shift_jis") return undefined;
      const base = entry.base === null ? {} : await blob(entry.base).then((text) => ({ base: text }), () => ({ baseUnreadable: true }));
      return mergeSettingsTexts({ path: entry.path, ...base, ours: ours.text, theirs });
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * 取り込みの途中の控え（端末の中だけ。送らない）。ファイルを書き始める前に作り、HEAD を進めたら消す。残っていれば、途中で止まった：
 * 話のファイルはもう一部があちらの並びなのに、投稿の記録は前の並びのまま（か、記録だけ先に書けた）
 */
const TAKING_NOTE = ".git/novelai-taking.json";
interface TakingNote {
  /** 始めたときの HEAD */
  base: string;
  /** 台帳ごとの、始める前の中身・合わせて書いた中身と、合わせた相手の版 */
  ledgers: Record<string, { before?: string; merged?: string; theirs?: string }>;
}

async function readTaking(fs: GitFs, dir: string, head: string): Promise<TakingNote | undefined> {
  try {
    const value = JSON.parse(new TextDecoder().decode(new Uint8Array((await fs.promises.readFile(`${dir}/${TAKING_NOTE}`)) as Uint8Array))) as TakingNote;
    return value.base === head && typeof value.ledgers === "object" && value.ledgers !== null ? value : undefined;
  } catch {
    return undefined;
  }
}

async function noteTaking(fs: GitFs, dir: string, head: string, ledgers: TakingNote["ledgers"]): Promise<void> {
  const known = await readTaking(fs, dir, head);
  const next: TakingNote = { base: head, ledgers: { ...known?.ledgers } };
  for (const [path, one] of Object.entries(ledgers)) next.ledgers[path] = { ...one, ...(known?.ledgers[path]?.before !== undefined ? { before: known.ledgers[path]!.before! } : {}) };
  await fs.promises.writeFile(`${dir}/${TAKING_NOTE}`, new TextEncoder().encode(JSON.stringify(next)));
}

/**
 * 投稿の記録を合わせる（`postingLedgerMerge.ts`）。印は、話の中身が動いた先へ移す（`postingStoryFollow.ts`）。何も書かない。
 *
 * 前の取り込みが途中で止まっていれば、控え（`TAKING_NOTE`）と照らす：台帳が始める前のままなら、ふつうに合わせる。合わせて書いた中身のままなら、
 * もうあちらの並びなので、合わせた相手の版を「分かれる前」とみる（2度ずらさない）。どちらでもなければ（止まっているあいだに印を付けた・話の名前を
 * 替えた）、どちらの並びで書かれたか決められないので、行き先は全部「分からない」
 */
async function mergePosting(fs: GitFs, dir: string, entry: IncomingEntry, head: string, theirsCommit: string): Promise<string | undefined> {
  if (entry.ours === null || entry.theirs === null) return undefined;
  try {
    const { path } = entry;
    const ours = decodeBytes(new Uint8Array((await fs.promises.readFile(`${dir}/${path}`)) as Uint8Array));
    const taking = await readTaking(fs, dir, head);
    const note = taking?.ledgers[path];
    const written = note?.merged !== undefined && note.theirs !== undefined && sameLedger(ours.text, note.merged);
    const from = written ? note.theirs! : head;
    const [baseFiles, theirsFiles] = [await flattenCommit(fs, dir, from), await flattenCommit(fs, dir, theirsCommit)];
    const text = async (oid: string) => decodeBytes((await git.readBlob({ fs, cache: gitCache(fs), dir, oid })).blob).text;
    // 書き戻しはこちらの文字コードで行う。Shift_JIS だと書けない字で受信が止まり続けることがあるので、作者が選ぶ形にする
    if (ours.encoding === "shift_jis") return undefined;
    const baseOid = baseFiles.get(path);
    const base = baseOid === undefined ? undefined : await text(baseOid);
    const theirs = await text(entry.theirs);
    // 作品のフォルダー：台帳から上へたどって、作品の設定が在る所（無ければ、台帳の2つ上）
    const parts = path.split("/").slice(0, -1);
    const roots = [...parts.keys(), parts.length].map((count) => parts.slice(0, count).map((part) => `${part}/`).join("")).reverse();
    const root = roots.find((one) => baseFiles.has(`${one}.aiwriter/config.json`) || theirsFiles.has(`${one}.aiwriter/config.json`)) ?? parts.slice(0, -1).map((part) => `${part}/`).join("");
    const inWork = (files: Map<string, string>) => new Map([...files].filter(([name]) => name.startsWith(root)).map(([name, oid]) => [name.slice(root.length).normalize("NFC"), oid]));
    const oursOf = async (story: string) => decodeBytes(new Uint8Array((await fs.promises.readFile(`${dir}/${root}${story}`)) as Uint8Array)).text;
    const untouched = !taking || written || sameLedger(ours.text, note?.before ?? base ?? "");
    const follow: FollowStory = !untouched ? () => undefined : await followStories(changedPostPaths(base, ours.text), { base: inWork(baseFiles), theirs: inWork(theirsFiles), read: text, ours: oursOf });
    return mergePostingLedgers({ path, ...(base === undefined ? {} : { base }), ours: ours.text, theirs, follow });
  } catch {
    return undefined;
  }
}

/** 競合した話の片側 */
export interface ConflictSide {
  /** 在るか（消していれば false） */
  exists: boolean;
  /** 本文（改行は LF にそろえたもの）。無ければ空 */
  text: string;
  /** 中身の名前 */
  oid: string | null;
}

/** 選ぶための材料（両方の中身） */
export interface ConflictMaterial {
  path: string;
  /** あちらの版（選ぶときに、この版のままかを確かめる） */
  theirsCommit: string;
  ours: ConflictSide & {
    /** こちらの原稿の形（文字コード・改行）とハッシュ。無ければ undefined */
    content?: TextFileContent;
  };
  theirs: ConflictSide;
  base: ConflictSide;
  /** 出してよい選択肢。［両方残す］は両方に原稿があり、JSON でないときだけ（本体と同じ） */
  choices: ConflictChoice[];
}

/** 競合した話の、選ぶための材料を読む。競合でなければ undefined */
export async function readConflict(
  input: IncomingInput & StoreSide & { path: string }
): Promise<ConflictMaterial | undefined> {
  const { fs, dir, store, storeDir, path } = input;
  const plan = await planIncoming(input);
  const entry = plan.conflicts.find((candidate) => candidate.path === path);
  if (!entry) return undefined;

  const fromBlob = async (oid: string | null): Promise<ConflictSide> => {
    if (oid === null) return { exists: false, text: "", oid: null };
    const { blob } = await git.readBlob({ fs, cache: gitCache(fs), dir, oid });
    return { exists: true, text: decodeBytes(blob).text, oid };
  };
  let content: TextFileContent | undefined;
  try {
    content = decodeBytes(await store.readFile(joinStorePath(storeDir, path)));
  } catch {
    content = undefined;
  }
  const ours = content
    ? { exists: true, text: content.text, oid: entry.ours, content }
    : { exists: false, text: "", oid: null };
  const theirs = await fromBlob(entry.theirs);
  const choices: ConflictChoice[] = ["ours", "theirs"];
  if (ours.exists && theirs.exists && !path.toLowerCase().endsWith(".json")) choices.push("both");
  return { path, theirsCommit: plan.theirs, ours, theirs, base: await fromBlob(entry.base), choices };
}

export type ApplyChoiceResult =
  | {
      ok: true;
      choice: ConflictChoice;
      /** ［両方残す］で作った別ファイル（作品フォルダーからの道） */
      sidePath?: string;
      /** ［あちら］で原稿を消したとき、消す前の中身を写した退避（置き場の道） */
      recoveryPath?: string;
      /**
       * ［あちら］で、原稿があちらの中身とバイトまで同じになったか。こちらと文字コード・改行が違うと
       * false（こちらの形で書いたので、取り込んだあと「送っていない話」になる）
       */
      exact?: boolean;
    }
  | {
      ok: false;
      reason:
        | WriteTextFailureReason
        /** 選べない選択肢（JSON の［両方残す］など） */
        | "not_offered"
        /** 材料を読んだあとに、あちらの版が進んだか、もう競合でない */
        | "stale";
      detail?: string;
    };

/**
 * ［こちら］［あちら］［両方残す］を当てる。`material` は `readConflict` が返したもの
 * （作者が見た中身。読んだあとにこちらで書き換わっていたら書かない）。
 *
 * - ［こちら］原稿は何も変えない。選んだことを控える
 * - ［あちら］原稿をあちらの文にする（`writeTextFilePreservingFormat`）。こちらが消していた話は
 *   あちらの中身で新しく作り、あちらが消した話は消す
 * - ［両方残す］原稿はこちらの文のまま、あちらの文を別ファイルへ新しく作る。作れなければ何も変えない
 *
 * 全部の競合を選んだら、`integrateIncoming` で取り込む。
 */
export async function applyConflictChoice(
  input: IncomingInput &
    StoreSide & {
      material: ConflictMaterial;
      choice: ConflictChoice;
      /** 別ファイルの名前に入れる時刻（試験で替える） */
      now?: Date;
    }
): Promise<ApplyChoiceResult> {
  const { fs, dir, store, storeDir, material, choice } = input;
  if (!material.choices.includes(choice)) return { ok: false, reason: "not_offered" };
  const plan = await planIncoming(input);
  if (plan.theirs !== material.theirsCommit) return { ok: false, reason: "stale" };
  if (plan.sameNames) return { ok: false, reason: "not_offered", detail: `${sameNamesText(plan.sameNames)}、選べません。${RENAME_ONE}同期の画面で［GitHub から受信］を押してください` };
  const entry = plan.conflicts.find((candidate) => candidate.path === material.path);
  if (!entry || entry.theirs !== material.theirs.oid) return { ok: false, reason: "stale" };
  // 作者が見たこちらの中身のままか
  if (entry.ours !== material.ours.oid) return { ok: false, reason: "modified_externally" };
  const storePath = joinStorePath(storeDir, material.path);
  // 先に選んだ分の控えを読めないなら、本文にも別ファイルにも触れる前に止める
  const known = await readChoices(fs, dir, true);

  if (choice === "theirs") {
    const original = material.ours.content;
    // これから書く中身が「分かれる前」になる。書く前に古い控えを外し、書けてから控え直す
    if (isReceivable(material.path)) await forgetReceived(fs, dir, plan.base, material.path);
    const noteTheirs = async () => {
      if (!isReceivable(material.path)) return;
      const received = receivedRecorder(fs, dir, plan.base, await readReceived(fs, dir, plan.base));
      await received.add(material.path, material.theirs.oid);
      await received.flush();
    };
    if (!material.theirs.exists) {
      // あちらは消した。こちらの中身が見たときのままなら、退避へ写してから消す（こちらの送っていない直しは
      // git に記録していないので、退避が無いと戻らない。写せなければ消さない。引継ぎ書 62章）
      if (!original) {
        await noteTheirs();
        return { ok: true, choice, exact: true };
      }
      if ((await remainingNames(fs, dir, plan.theirs))(material.path)) return { ok: false, reason: "stale" };
      const deleted = await deleteTextFileWithRecovery(store, storePath, original.hash);
      if (!deleted.ok) return { ok: false, reason: deleted.reason, ...(deleted.detail ? { detail: deleted.detail } : {}) };
      await noteTheirs();
      return { ok: true, choice, exact: true, recoveryPath: deleted.recoveryPath };
    }
    if (!original) {
      // こちらは消していた。あちらの中身をそのまま新しく作る（本文を書き戻す口は、在るファイルにしか書かない）
      const { blob } = await git.readBlob({ fs, cache: gitCache(fs), dir, oid: material.theirs.oid! });
      try {
        await store.createDirectory(dirname(storePath));
        await store.writeFile(storePath, blob, { mode: "create" });
      } catch (error) {
        return { ok: false, reason: error instanceof FileExistsError ? "modified_externally" : "path_conflict", detail: describe(error) };
      }
      await noteTheirs();
      return { ok: true, choice, exact: true };
    }
    const written = await writeTextFilePreservingFormat(store, storePath, material.theirs.text, original, original.hash);
    if (!written.ok) return { ok: false, reason: written.reason, ...(written.detail ? { detail: written.detail } : {}) };
    await noteTheirs();
    const now = await worktreeOid(fs, dir, material.path).catch(() => null);
    if (now === material.theirs.oid) return { ok: true, choice, exact: true };
    // こちらの形（文字コード・改行）で書いたので、中身の名前はあちらと違う＝まだ「競合」に見える。
    // 選んだことを、書いたあとの中身の名前と一緒に控える（取り込むと、送っていない話として残る）
    await recordChoice(fs, dir, known, material, "theirs", now);
    return { ok: true, choice, exact: false };
  }

  let sidePath: string | undefined;
  if (choice === "both") {
    // 捨てる側を先に別ファイルへ逃がしてから確定する（本体と同じ。逆だと、書き出しに失敗したとき版が失われる）
    const original = material.ours.content!;
    const bytes = encodeForNewFile(material.theirs.text, original);
    if (!bytes) {
      return { ok: false, reason: "encoding_error", detail: `GitHub の内容に、元の文字コード（${original.encoding}）で保存できない文字があります` };
    }
    const folder = dirname(storePath);
    let existing = new Set<string>();
    try {
      // 一覧は1字の形、`material.path` は2字の形のことがある（iPhone・iPad）。どちらの書き方でも、在る名前に気づくように
      existing = new Set((await store.listFiles(folder)).flatMap((name) => [name, name.normalize("NFC"), name.normalize("NFD")]));
    } catch {
      // 読めなくても止めない。作るのは「無いときだけ」なので、在るファイルは潰さない
    }
    const fileName = material.path.slice(material.path.lastIndexOf("/") + 1);
    const before = await unsentCopy(input, plan.base, folder, existing, bytes);
    const name = before ?? sideFileName(fileName, input.now ?? new Date(), existing);
    if (before === undefined) {
      try {
        await store.writeFile(joinStorePath(folder, name), bytes, { mode: "create" });
      } catch (error) {
        return { ok: false, reason: "path_conflict", detail: describe(error) };
      }
    }
    const slash = material.path.lastIndexOf("/");
    sidePath = `${slash >= 0 ? material.path.slice(0, slash + 1) : ""}${name}`;
  }

  await recordChoice(fs, dir, known, material, choice, entry.ours);
  return { ok: true, choice, ...(sidePath ? { sidePath } : {}) };
}

/**
 * 前の回に残して、まだ送信していない同じ中身の写し（在れば使い回す）。写しを作ったあとで選んだことの控えに失敗すると、選び直すたびに
 * 同じ内容が増えた。**送信した写しは使い回さない**：パソコンで削除されていると、このあとの受信で一緒に消え、残した内容が無くなる
 */
async function unsentCopy(input: IncomingInput & StoreSide & { material: ConflictMaterial }, base: string, folder: string, names: ReadonlySet<string>, bytes: Uint8Array): Promise<string | undefined> {
  const { fs, dir, store, material } = input;
  const slash = material.path.lastIndexOf("/") + 1;
  const wanted = material.path.slice(slash).normalize("NFC");
  const seen = new Set<string>();
  let sent: Set<string> | undefined;
  for (const name of names) {
    const key = name.normalize("NFC");
    if (seen.has(key) || !isKeptPath(name) || readKeptPath(key).of !== wanted) continue;
    seen.add(key);
    try {
      const found = await store.readFile(joinStorePath(folder, name));
      if (found.length !== bytes.length || found.some((byte, at) => byte !== bytes[at])) continue;
      sent ??= new Set([...(await flattenCommit(fs, dir, base)).keys()].map((path) => path.normalize("NFC")));
      if (!sent.has(`${material.path.slice(0, slash)}${name}`.normalize("NFC"))) return name;
    } catch {
      // 読めない物は使い回さない（新しく作る）
    }
  }
  return undefined;
}

/**
 * 項目ごとに選んで合わせた中身を書く（D0414。`settingsFields.ts`）。書いたあとは、あちらの中身を「分かれる前」とみるので、残る違いは
 * こちらの直しになり、次の送信で届く。書く前に止まれば元のまま、書いたあとに止まれば、もう一度選べば済む
 */
export async function applyConflictText(input: IncomingInput & StoreSide & { material: ConflictMaterial; text: string }): Promise<ApplyChoiceResult> {
  const { fs, dir, store, storeDir, material, text } = input;
  // どちらかと同じ中身になったら、その側を選んだのと同じ
  if (text === material.theirs.text) return applyConflictChoice({ ...input, choice: "theirs" });
  if (text === material.ours.text) return applyConflictChoice({ ...input, choice: "ours" });
  const original = material.ours.content;
  if (!original || !material.theirs.exists || !isReceivable(material.path)) return { ok: false, reason: "not_offered" };
  const plan = await planIncoming(input);
  const entry = plan.conflicts.find((candidate) => candidate.path === material.path);
  if (plan.theirs !== material.theirsCommit || plan.sameNames || !entry || entry.theirs !== material.theirs.oid) return { ok: false, reason: "stale" };
  if (entry.ours !== material.ours.oid) return { ok: false, reason: "modified_externally" };
  // 先に選んだ分の控えを読めないなら、書く前に止める
  const known = await readChoices(fs, dir, true);
  await forgetReceived(fs, dir, plan.base, material.path);
  const written = await writeTextFilePreservingFormat(store, joinStorePath(storeDir, material.path), text, original, original.hash);
  if (!written.ok) return { ok: false, reason: written.reason, ...(written.detail ? { detail: written.detail } : {}) };
  const received = receivedRecorder(fs, dir, plan.base, await readReceived(fs, dir, plan.base));
  await received.add(material.path, material.theirs.oid);
  await received.flush();
  await recordChoice(fs, dir, known, material, "ours", await worktreeOid(fs, dir, material.path).catch(() => null));
  return { ok: true, choice: "ours" };
}

async function recordChoice(fs: GitFs, dir: string, known: ChoiceRecord | undefined, material: ConflictMaterial, choice: "ours" | "both" | "theirs", ours: string | null): Promise<void> {
  const record = known ?? { theirs: material.theirsCommit, entries: {} };
  const next: ChoiceRecord = record.theirs === material.theirsCommit ? record : { theirs: material.theirsCommit, entries: {} };
  next.entries[material.path] = { choice, ours };
  await writeChoices(fs, dir, next);
}

/**
 * 向こうの枝の新しい版を取ってくる（浅く、文字の本文だけ）。作業の木も HEAD も動かさない。
 * 取ってきた版の名前を返す（`refs/remotes/origin/<枝>` に入る）。通信するので試験では呼ばない。
 */
export async function fetchRemoteHead(input: {
  fs: GitFs;
  dir: string;
  owner: string;
  repo: string;
  branch: string;
  token?: string;
  onRelation?: (relation: RemoteRelation) => void;
}): Promise<string> {
  // 2回目からは手元の版より新しい分だけ（深さは `fetchIncrementally` が決める。引継ぎ書 262章）
  return fetchIncrementally({
    ...input,
    gitFetch: async (depth) => {
      await git.fetch({
        fs: input.fs,
        cache: gitCache(input.fs),
        http: await gitHttp(),
        dir: input.dir,
        url: `https://github.com/${input.owner}/${input.repo}.git`,
        ref: input.branch,
        singleBranch: true,
        ...(depth !== undefined ? { depth } : {}),
        ...(input.token ? { onAuth: () => ({ username: "x-access-token", password: input.token }) } : {}),
      });
    },
  });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 取ってきたのに、まだ取り込んでいない版が在るか（競合を選ぶ前・受信が途中で止まった）。在るあいだ、手元の話の並びと投稿の記録は食い違いうる */
export async function hasIncoming(fs: GitFs, dir: string): Promise<boolean> {
  // git で持っていない作品（この端末だけ）には、あちらの版が無い。調べられないとき（ENOENT でない失敗）は投げる
  const none = await fs.promises.stat(`${dir}/.git`).then(
    () => false,
    (error: { code?: string }) => {
      if (error.code === "ENOENT") return true;
      throw error;
    }
  );
  if (none) return false;
  const branch = await git.currentBranch({ fs, dir });
  const at = (ref: string) => git.resolveRef({ fs, dir, ref }).catch(() => undefined);
  const [head, theirs] = [await at("HEAD"), branch ? await at(`refs/remotes/origin/${branch}`) : undefined];
  return head !== undefined && theirs !== undefined && head !== theirs;
}
