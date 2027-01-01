import { isCutUtf8, type TextFileContent } from "../platform/textFile";
import { sha1Bytes } from "novel-ai-assistant/src/core/hash";
import type { FileStore } from "../platform/fileStore";
import { decodeBytes } from "../shared";
import { createAutoSave, type AutoSave, type AutoSaveFailure, type AutoSaveStatus, type AutoSaveTimer, type VisibilitySource } from "./autoSave";
import { createDraftJournal, restoreDecision, secondJournalPathFor, type DraftJournal, type JournalEntry } from "./draftJournal";

/**
 * **話を開いて書くあいだの係**（原稿エディター C の土台。設計書 5.3 の4・5.4）。画面には触らない。
 *
 * 読む・自動保存（`autoSave.ts`）・書きかけの控え（`draftJournal.ts`）を1つにまとめる。
 *
 * 守ること：
 *
 * - **開いただけでは何も書かない**。本文は読んだ字のまま（改行は LF、末尾の改行も残したまま）渡し、
 *   画面も同じ形で返す。形を変えると、開いたとたんに自動保存が原稿を書き直す
 * - 競合の印のある話は開かない（保存がいつも `conflict_markers` で止まる。直すのは同期の画面 G）
 * - 止められる前の控えがあり、保存してある本文と違えば、書きかけとして戻す。戻した書きかけは
 *   自動保存が書く。最初の保存なので退避を取る（戻した字が違っていても、開く前の本文は退避から戻せる）
 * - 控えを書いたあとで本文が変わっていたら（同期で入れ替わった・外で変わった）、戻すかを訊く
 *   （`confirmRestore`。同じなら黙って戻す。2026-11-16 作者の答え「本文が変わったときだけ訊く」）
 * - **控えを消すのは、保存が済んだ（「保存済み」になった）ときだけ**。「保存待ち」「外で変わりました」の
 *   あいだと、閉じたときに保存できていなければ控えを残す（次に開いたとき戻る）
 * - **控えが在るのに読めないときは、その控えに書かず・消さず、この回は2つめの名前へ控える**（読み直しても駄目なとき。`onJournalError` で
 *   知らせる）。前は、新しい控えで上書きするか、裏へ回すだけで消していて、書きかけが知らせなく無くなった（引継ぎ書 363章）。
 *   2つめの控えが在れば、開いたときはそちらを使う（あとで書いた物）。いつもの控えは、その次に開いたときに訊く
 * - 裏に回ったら、保存と控えの両方をすぐ書く（`visibilitychange` と、端末のアプリの状態 `background`。
 *   どちらか一方が届かない端末があっても書く。設計書 5.4「アプリが裏に回るとき」）
 */

/** アプリが裏に回ったことを知らせる所（端末では Capacitor の `appStateChange`）。外す関数を返す */
export type BackgroundSource = (onBackground: () => void) => () => void;

export type OpenEpisodeResult =
  | { ok: true; session: EpisodeSession }
  | { ok: false; reason: "conflict_markers" | "unreadable"; detail?: string };

export interface EpisodeSession {
  readonly path: string;
  /** 画面に出す本文（戻した書きかけがあればそれ） */
  text(): string;
  /** 最後に保存した本文（開いたとき・保存が済んだときの字）。外で変わったときに合わせる元（引継ぎ書 76章） */
  baseText(): string;
  /** 書きかけの控えを消す（外で変わった本文と合わせて保存し終えたあと。開き直す前に呼ぶ） */
  discardDraft(): Promise<void>;
  /** 開いたときに控えから書きかけを戻したか */
  readonly restored: boolean;
  status(): AutoSaveStatus;
  /** 画面で打ったとき */
  edit(text: string): void;
  /** 裏に回ったとき：まだ本文に無い変換中の字を挟んだ本文を、控えにだけ書く（そのまま端末に止められても残る） */
  keepDraft(text: string): Promise<void>;
  /** 戻って来たとき：控えを、いまの書きかけに合わせ直す */
  resumeDraft(): void;
  /** いま保存する（話を移るとき）。控えも書くか消す */
  flush(): Promise<AutoSaveStatus>;
  onStatusChange(listener: (status: AutoSaveStatus) => void): () => void;
  onFailure(listener: (failure: AutoSaveFailure) => void): () => void;
  /** 時計と聞き手を外す（保存しない。要るなら先に `flush()`）。控えは保存が済んでいなければ残す */
  dispose(): void;
}

export interface OpenEpisodeOptions {
  /** 裏に回ったことを知る所（既定は `document`） */
  visibility?: VisibilitySource;
  /** アプリが裏に回ったことを知る所（端末のアプリの状態）。在れば、裏に回ったとき保存と控えを書く */
  background?: BackgroundSource;
  /** 自動保存と控えの時計（テストで偽の時計に差し替える） */
  timer?: AutoSaveTimer;
  /** 控えを読めなかった（`read`。その控えには触れない）・書けなかった（`write`。原稿は自動保存が書く）・消せなかった（`clear`）とき。知らせるだけ */
  onJournalError?: (kind: "read" | "write" | "clear", error: unknown) => void;
  /**
   * 控えを書いたあとで本文が変わっていたとき、書きかけを戻すか（true で戻す。false なら控えを消す）。
   * 無ければ戻す（字を失わない側）
   */
  confirmRestore?: () => Promise<boolean>;
  /**
   * 控えたあとで本文が変わっていたとき、もとの本文・書きかけ・いまの本文を合わせる（引継ぎ書 370章）。合わせた字を返す。合わせられない・
   * やめたなら undefined（{@link confirmRestore} で訊く）
   */
  mergeRestore?: (input: { base: string; draft: string; file: string }) => Promise<string | undefined>;
  /** 控えに添えたハッシュ（と git での名前）から、もとの本文を探す（`draftBase.ts`） */
  findBase?: (hash: string, blob: string | undefined) => Promise<string | undefined>;
  /** 控えの字が、もう保存・同期されていたか（消し忘れの控えを、書きかけとして合わせない） */
  alreadySaved?: (draft: string) => Promise<boolean>;
  /** まだこの話を開いているか。離れていたら、控えを書かず・消さず、窓も出さずに終える（開き直した側の控えを壊さない） */
  stillWanted?: () => boolean;
  /**
   * 書きかけの控えに触れない（編集者が校閲中の話。引継ぎ書 286章）。控えは戻さず・消さず・書かない（欄は読むだけなので、
   * 書きかけは増えない）。外れてから開いたときに、今までどおり戻すかを決める
   */
  holdDraft?: boolean;
  /**
   * 開いている係の控えを、そのまま引き継ぐ（外の変更と合わせて書いたあとの開き直し）。控えは読まず・訊かず、{@link takeOver} で入れ替えるまで
   * 前の係が書き続ける（開き直しているあいだに打った字も控えに残る。引継ぎ書 367章）
   */
  continueFrom?: EpisodeSession;
  /** 原稿を書く直前に呼ぶ（アプリが書いた話の控え） */
  beforeWrite?: (path: string) => Promise<void>;
}

/** 控えを読み直すまでの長さ */
const JOURNAL_REREAD_MS = 200;
/** 途中で切れた本文を読み直す回数と間 */
const CUT_REREADS = 3;
const CUT_WAIT_MS = 700;

export async function openEpisode(store: FileStore, path: string, options: OpenEpisodeOptions = {}): Promise<OpenEpisodeResult> {
  let opened;
  let openedBytes: Uint8Array;
  try {
    openedBytes = await store.readFile(path);
    opened = decodeBytes(openedBytes);
    // ほかの道具が書いている途中で、字の途中で切れている：文字コードを取り違えて開くと、保存で原稿の文字コードが替わる。少し待って読み直す
    for (let wait = 0; wait < CUT_REREADS && isCutUtf8(openedBytes, opened.encoding); wait++) {
      await new Promise((resolve) => setTimeout(resolve, CUT_WAIT_MS));
      openedBytes = await store.readFile(path);
      opened = decodeBytes(openedBytes);
    }
    if (isCutUtf8(openedBytes, opened.encoding)) return { ok: false, reason: "unreadable", detail: "ファイルが途中で切れています。ほかのアプリが保存している途中の可能性があります。少し待ってから、もう一度開いてください" };
  } catch (error) {
    return { ok: false, reason: "unreadable", detail: error instanceof Error ? error.message : String(error) };
  }
  if (opened.hasConflictMarkers) return { ok: false, reason: "conflict_markers" };

  // 書きかけのもとになっている本文（開いたときは読んだ本文、保存が済むたびにその字）。自動保存の係に、最後に保存した字を直に聞く：
  // 「保存済み」の知らせで覚えると、保存のあいだに1字でも打つと知らせが来ず、保存前の字のまま残る（開き直すと、外で変わっていないのに
  // 書きかけを戻すかを訊いた。2026-12-24）
  const inherited = options.continueFrom && drafts.get(options.continueFrom);
  const base: DraftBase = inherited?.base ?? { text: () => opened.text, blob: blobNameOf(() => openedBytes) };
  const journalAt = (file?: string): DraftJournal =>
    createDraftJournal(store, path, {
      base: () => base.text(),
      baseBlob: () => base.blob(),
      ...(file ? { file } : {}),
      ...(options.timer ? { timer: options.timer } : {}),
      onError: (error, kind) => options.onJournalError?.(kind, error),
    });
  let journal = inherited?.journal ?? journalAt();
  let kept: JournalEntry | undefined;
  if (inherited) kept = undefined;
  else if (options.holdDraft) journal = heldJournal(journal);
  else {
    // 読めないのが1回だけのことがあるので、少し待って1度だけ読み直す
    const read = (from: DraftJournal): Promise<{ entry?: JournalEntry; error?: unknown }> =>
      from
        .readEntry()
        .catch(() => new Promise((resolve) => setTimeout(resolve, JOURNAL_REREAD_MS)).then(() => from.readEntry()))
        .then((entry) => (entry ? { entry } : {}), (error: unknown) => ({ error: error ?? new Error("読み込めない") }));
    const second = journalAt(secondJournalPathFor(path));
    const later = await read(second);
    if (later.entry && later.entry.text !== opened.text) [journal, kept] = [second, later.entry];
    else {
      if (later.entry) await second.clear();
      const usual = await read(journal);
      kept = usual.entry;
      // 読めない控えには書かない・消さない。2つめも読めないなら、この回は控えない
      if (usual.error) journal = later.error ? heldJournal(journal) : second;
      const error = usual.error ?? later.error;
      if (error) options.onJournalError?.("read", error);
    }
  }
  const autoSave = createAutoSave({
    store,
    path,
    opened,
    ...(options.timer ? { timer: options.timer } : {}),
    ...(options.beforeWrite ? { beforeWrite: options.beforeWrite } : {}),
  });
  // 控えのもとは、書いたファイルの字（打った字のままだと、末尾の改行をそろえて書いた話で、開き直すと「ほかで変わった」と訊く。2026-12-24）
  const ownBase: DraftBase = { text: () => autoSave.savedFileText(), blob: blobNameOf(() => autoSave.savedBytes() ?? openedBytes) };
  // 引き継ぐときは、入れ替えるまで前の係の元のまま
  if (!inherited) Object.assign(base, ownBase);
  const decision = restoreDecision(kept, opened.text);
  const left = () => options.stillWanted?.() === false;
  const gone: OpenEpisodeResult = { ok: false, reason: "unreadable", detail: "開く前に離れました" };
  let merged: string | undefined;
  if (decision === "ask" && kept?.base && options.findBase && options.mergeRestore) {
    const original = await options.findBase(kept.base, kept.blob).catch(() => undefined);
    // 末尾の改行だけを打った書きかけは、保存した版と見分けられないので、消し忘れを疑わずに合わせる
    const bare = (text: string) => text.replace(/\n+$/, "");
    const stale = original !== undefined && bare(original) !== bare(kept.text) && ((await options.alreadySaved?.(kept.text).catch(() => true)) ?? false);
    if (left()) return gone;
    if (original !== undefined && !stale) merged = await options.mergeRestore({ base: original, draft: kept.text, file: opened.text });
  }
  if (left()) return gone;
  const restored = merged !== undefined || decision === "restore" || (decision === "ask" && (options.confirmRestore ? await options.confirmRestore() : true));
  if (left()) return gone;
  if (merged !== undefined) {
    autoSave.edit(merged);
    // 控えも、合わせた字と、いまの本文を元にした物へ（保存の前に止まっても、次に開いたとき訊かずに戻る）
    if (merged === opened.text) await journal.clear();
    else journal.note(merged);
  } else if (restored) autoSave.edit(kept!.text);
  else if (kept !== undefined) await journal.clear();
  const draft: SessionDraft = { journal, base, ownBase, owned: !inherited, carry: (text) => text };
  const session = wrap(path, autoSave, ownedJournal(draft), restored, options.visibility, options.background);
  drafts.set(session, draft);
  formats.set(session, { encoding: opened.encoding, eol: opened.eol, hasTrailingNewline: opened.hasTrailingNewline });
  return { ok: true, session };
}

type FileFormat = Pick<TextFileContent, "encoding" | "eol" | "hasTrailingNewline">;
const formats = new WeakMap<EpisodeSession, FileFormat>();
/** 開いたときの、文字コード・改行・末尾の改行 */
export const openedFormat = (session: EpisodeSession): FileFormat | undefined => formats.get(session);

/** 控えのもとになった本文（係を入れ替えると替わる） */
interface DraftBase {
  text: () => string;
  /** git での中身の名前（同じ中身なら1度だけ数える） */
  blob: () => string | undefined;
}
function blobNameOf(bytesOf: () => Uint8Array): () => string {
  let known: { bytes: Uint8Array; name: string } | undefined;
  return () => {
    const bytes = bytesOf();
    if (known?.bytes === bytes) return known.name;
    const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
    const whole = new Uint8Array(head.length + bytes.length);
    whole.set(head);
    whole.set(bytes, head.length);
    known = { bytes, name: sha1Bytes(whole) };
    return known.name;
  };
}
interface SessionDraft {
  journal: DraftJournal;
  base: DraftBase;
  ownBase: DraftBase;
  /** 控えに触れてよいか。引き継いで開いた係は、{@link takeOver} までは書かず・消さない（裏へ回った知らせで、前の係の控えを消さない） */
  owned: boolean;
  /** 控えに書く字の作り方（{@link rebaseDraft}） */
  carry: (text: string) => string;
}
/** 係ごとの控え（引き継ぐときに使う） */
const drafts = new WeakMap<EpisodeSession, SessionDraft>();

function ownedJournal(draft: SessionDraft): DraftJournal {
  const { journal } = draft;
  return {
    note: (text) => (draft.owned ? journal.note(draft.carry(text)) : undefined),
    flush: async () => (draft.owned ? journal.flush() : undefined),
    read: () => journal.read(),
    readEntry: () => journal.readEntry(),
    clear: async () => (draft.owned ? journal.clear() : undefined),
  };
}

/**
 * 外の変更と合わせて書いた直後に呼ぶ：控えのもとを、いま書いた本文に替え、控えの字は `carry`（書きかけを、書いた本文へ合わせた物）にする。`written` は、書いたファイルの中身。
 * `carry` が合わせられない（undefined）あいだは、書きかけを、もとも前のまま控える（次に開いたとき、訊かずに戻して外の変更を消さない）。
 * 係を入れ替える前にアプリが止まっても、次に開いたとき、古い書きかけで外の変更を消さない
 */
export function rebaseDraft(session: EpisodeSession, written: Uint8Array, carry: (text: string) => string | undefined): Promise<void> {
  const draft = drafts.get(session);
  if (!draft) return Promise.resolve();
  const before = { ...draft.base };
  const text = decodeBytes(written).text;
  const after: DraftBase = { text: () => text, blob: blobNameOf(() => written) };
  draft.carry = (typed) => {
    const carried = carry(typed);
    Object.assign(draft.base, carried === undefined ? before : after);
    return carried ?? typed;
  };
  draft.journal.note(draft.carry(session.text()));
  return draft.journal.flush();
}

/**
 * `continueFrom` で開いた係へ、控えごと入れ替える。このあと、呼ぶ側はすぐ、いまの字を `next.edit` へ渡す（打ち足しが無ければ `discardDraft`）。
 * 控えの書き込みは1つの列のままなので、前の係の書きかけの書き込みが、あとから新しい控えを上書きしない
 */
export function takeOver(next: EpisodeSession, before: EpisodeSession): void {
  before.dispose();
  const draft = drafts.get(next);
  if (!draft) return;
  Object.assign(draft.base, draft.ownBase);
  draft.owned = true;
}

/** 控えに書かず・消さない控え（読むのはそのまま） */
function heldJournal(journal: DraftJournal): DraftJournal {
  return {
    note: () => undefined,
    flush: async () => undefined,
    read: () => journal.read(),
    readEntry: () => journal.readEntry(),
    clear: async () => undefined,
  };
}

function wrap(
  path: string,
  autoSave: AutoSave,
  journal: DraftJournal,
  restored: boolean,
  visibility: VisibilitySource | undefined,
  background: BackgroundSource | undefined
): EpisodeSession {
  // 保存が済んだら控えは要らない（保存のあいだに打った字があれば「保存待ち」のままなので消さない）
  autoSave.onStatusChange((status) => {
    if (status !== "保存済み") return;
    void journal.clear();
  });
  const source = visibility ?? (globalThis.document as VisibilitySource | undefined);
  const detachAutoSave = autoSave.watchVisibility(source);
  const onHidden = (): void => {
    if (source?.visibilityState === "hidden" && autoSave.status() !== "保存済み") void journal.flush();
  };
  source?.addEventListener("visibilitychange", onHidden);

  const flush = async (): Promise<AutoSaveStatus> => {
    const status = await autoSave.flush();
    if (status === "保存済み") await journal.clear();
    else await journal.flush();
    return status;
  };
  const detachBackground = background?.(() => void flush());
  /** 控えに、変換中の字を挟んだ本文を書いているか */
  let kept = false;

  return {
    path,
    restored,
    text: () => autoSave.draft(),
    baseText: () => autoSave.savedText(),
    discardDraft: () => journal.clear(),
    status: () => autoSave.status(),
    async keepDraft(text) {
      kept = true;
      // 保存が済むと控えを消すので、そのあとに書く
      await flush();
      if (!kept) return;
      journal.note(text);
      await journal.flush();
    },
    resumeDraft() {
      if (!kept) return;
      kept = false;
      if (autoSave.status() === "保存済み") void journal.clear();
      else journal.note(autoSave.draft());
    },
    edit(text) {
      kept = false;
      autoSave.edit(text);
      if (autoSave.status() === "保存済み") void journal.clear();
      else journal.note(text);
    },
    flush,
    onStatusChange: (listener) => autoSave.onStatusChange(listener),
    onFailure: (listener) => autoSave.onFailure(listener),
    dispose() {
      kept = false;
      detachAutoSave();
      source?.removeEventListener("visibilitychange", onHidden);
      detachBackground?.();
      // 待っている控えは書いてから外す（保存できていない書きかけを失わない）
      if (autoSave.status() !== "保存済み") void journal.flush();
      autoSave.dispose();
    },
  };
}
