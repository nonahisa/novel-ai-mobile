import { splitBackup, type BackupSplit } from "./backupSplit";
import { inspectWorkTextBackup, inspectWorkZip, WorkZipError, type WorkZipInspection } from "novel-ai-assistant/src/core/workZip";
import { outlineSections } from "novel-ai-assistant/src/core/chapterOutline";
import { decodeBytes, isWorkInfoFile, parseCollectedFile } from "../shared";
import { isEpisodeFileName } from "./paths";
import { isLeftOut } from "./workZip";
import { NotOurZip, exactly, isOsExtra, openWorkZip, readZipEntries, readZipEntry, type WorkZip, type ZipEntry, type ZipSource } from "./workZipRead";

/**
 * **［バックアップ取込］で選んだファイルを、中身で見分けて読む**（D0404「自動認識させてください」。記録 451章）。
 *
 * **端末には何も書かない。** 返すのは、何のバックアップかと、入れる物の一覧だけ。見分ける順：
 * 1. このアプリの［書き出す（ZIP）］（`openWorkZip` の決まり）
 * 2. 作品のフォルダーらしいのに、書き出しの形でない物は断る。統合の読み取りは `.txt`・`.md` を全部話として拾うので、設定資料が話に混ざる
 * 3. 投稿サイトのバックアップ（統合の `core/workZip.ts`。読み方を写さない）
 *
 * 破損した ZIP・外を指す名前は、訳を持った `WorkZipProblem` を投げる（1件も読まない）。統合の部品の訳の文は画面に出さない
 * （読む側は `reason` で言い分ける）
 */
/** どのサイトの物か分からなければ null（D0411「サイト不明で取り込む」。統合と同じ） */
export type BackupSite = WorkZipInspection["site"];

export interface OwnBackup {
  kind: "own";
  title: string;
  when?: number;
  stories: number;
  /** 設定資料のフォルダーの中のファイル */
  materials: number;
  zip: WorkZip;
  /** 作品に入れる物（鍵は作品のフォルダーからの道）。書き出すときに入れない物は、固め直した ZIP に在っても除く */
  files: Map<string, ZipEntry>;
}
export interface SiteBackup {
  kind: "site";
  site: BackupSite;
  title: string;
  stories: number;
  chars: number;
  /** 1つのファイルに全話が入っているか */
  collected: boolean;
  chapters: number;
  /** 抜けている番号と、2つ以上ある番号（取り込みは止めない） */
  missing: readonly number[];
  repeated: readonly number[];
  /** 中身まで同じだったので、1つにまとめた話 */
  dropped: readonly string[];
  /** 入れない物（絵など） */
  skipped: readonly string[];
  /** Shift_JIS の本文に在る半角の「?」の数（書き出したときに置き換わった字かもしれない）。ほかの文字コードなら 0 */
  replaced: number;
  /** 全話が1つのファイルに入っている物（2話以上）を、話ごとに分けた形（D0417）。分けられなければ null、訊かなくてよい物では省く */
  split?: BackupSplit | null;
  inspection: WorkZipInspection;
}
/**
 * 取り込めない訳。`workFolder`：作品のフォルダーらしいが、書き出しの形でない／
 * `tooLarge`：大きすぎる／`sameNames`：大文字と小文字だけが違う名前が2つある（iPhone・iPad では片方が失われる）／`brokenSettings`：作品の設定が破損している／`other`：バックアップではない
 */
export interface NotBackup {
  kind: "none";
  reason: "workFolder" | "tooLarge" | "sameNames" | "brokenSettings" | "other";
}
export type Backup = OwnBackup | SiteBackup | NotBackup;

const MB = 1024 * 1024;
export interface BackupLimits {
  /** 投稿サイトの物（選んだファイルの全部と、開いたあとの字の合計）。統合の部品は全部を一度に抱える */
  site: number;
  /** このアプリの書き出しの中の1ファイル（絵も入る） */
  own: number;
}
const LIMITS: BackupLimits = { site: 64 * MB, own: 100 * MB };

/** 開くだけで動く形式。作品に要らない（統合の `workFolderZip.ts` と同じ一覧） */
const RUNNABLE = /\.(exe|com|scr|msi|bat|cmd|ps1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|reg|dll|jar|sh|command|app)$/i;

/**
 * 作品に入れない物。書き出すときに入れない物（`isLeftOut`）に、固め直した ZIP に入りうる物を足す。iPhone・iPad は大文字と小文字を区別しないので、
 * 小文字にそろえて見る（`.GIT` を置くと、よそのリポジトリにつながる）
 */
function isRefused(path: string): boolean {
  const lower = path.toLowerCase();
  return isLeftOut(path) || isLeftOut(lower) || lower.split("/").includes(".git") || RUNNABLE.test(path) || (lower.startsWith(".vscode/") && lower !== ".vscode/settings.json");
}

const isText = (name: string) => /\.(txt|md)$/i.test(name);
const none = (reason: NotBackup["reason"]): NotBackup => ({ kind: "none", reason });

export async function readBackup(source: ZipSource, limits: BackupLimits = LIMITS): Promise<Backup> {
  // 名前の終わりは当てにならない（端末の選ぶ画面が替えることがある）。ZIP かは頭の印で見る
  const head = source.size < 4 ? undefined : new DataView((await exactly(source, 0, 4)).slice().buffer).getUint32(0, true);
  if (head !== 0x04034b50) return /\.zip$/i.test(source.name) && head !== 0x06054b50 ? broken(source) : readText(source, limits);
  let zip: WorkZip;
  try {
    zip = await openWorkZip(source);
  } catch (error) {
    if (!(error instanceof NotOurZip)) throw error;
    return readSiteZip(source, limits);
  }
  return readOwn(zip, limits);
}

/** 名前は ZIP なのに中身が違う物。目録を読みに行き、いつもの訳を投げる */
async function broken(source: ZipSource): Promise<NotBackup> {
  await readZipEntries(source);
  return none("other");
}

async function readOwn(zip: WorkZip, limits: BackupLimits): Promise<OwnBackup | NotBackup> {
  const files = new Map([...zip.entries].filter(([path]) => !isRefused(path)));
  if (new Set([...files.keys()].map((path) => path.toLowerCase())).size !== files.size) return none("sameNames");
  // 1つだけ抜いて入れると、欠けた作品ができる
  if ([...files.values()].some(({ size, packed }) => Math.max(size, packed) > limits.own)) return none("tooLarge");
  const folders = await foldersOf(zip);
  if (!folders) return none("brokenSettings");
  const { manuscript, settings } = folders;
  let stories = 0;
  for (const [path, entry] of files) {
    if (!path.startsWith(`${manuscript}/`) || !isEpisodeFileName(path) || path.split("/").some((part) => part.startsWith("."))) continue;
    // 1つのファイルに全話が入っていれば、中の話を数える（作品の一覧と同じ数）
    const text = decodeBytes(await readZipEntry(zip.source, entry, limits.own)).text;
    if (!isWorkInfoFile(path.slice(path.lastIndexOf("/") + 1), text)) stories += Math.max(1, parseCollectedFile(text)?.length ?? 1);
  }
  return {
    kind: "own",
    title: zip.title,
    ...(zip.when === undefined ? {} : { when: zip.when }),
    stories,
    materials: [...files.keys()].filter((path) => path.startsWith(`${settings}/`)).length,
    zip,
    files,
  };
}

async function foldersOf(zip: WorkZip): Promise<{ manuscript: string; settings: string } | undefined> {
  const config = zip.entries.get(".aiwriter/config.json");
  let value: { manuscriptDir?: unknown; settingsDir?: unknown } = {};
  if (config) {
    const bytes = await readZipEntry(zip.source, config);
    try {
      value = JSON.parse(decodeBytes(bytes).text) as typeof value;
    } catch {
      return undefined;
    }
    // 入れても、作品の一覧で開けない
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    if ([value.manuscriptDir, value.settingsDir].some((one) => typeof one === "string" && (/^\s*([\\/]|[A-Za-z]:)/.test(one) || one.split(/[\\/]/).some((part) => part.trim() === "..")))) return undefined;
  }
  const named = (one: unknown, usual: string) => (typeof one === "string" && one.trim() ? one.trim().replace(/\/+$/, "").normalize("NFC") : usual);
  return { manuscript: named(value.manuscriptDir, "本文"), settings: named(value.settingsDir, "設定") };
}

async function readSiteZip(source: ZipSource, limits: BackupLimits): Promise<SiteBackup | NotBackup> {
  const entries = (await readZipEntries(source)).filter(({ name }) => !isOsExtra(name));
  if (entries.some(({ name }) => name.split("/").some((part) => part === ".aiwriter" || part === ".git"))) return none("workFolder");
  const texts = entries.filter(({ name }) => isText(name));
  if (texts.length === 0) return none("other");
  // 統合の部品は絵も開くので、全部の大きさで見る
  if (source.size > limits.site || entries.reduce((sum, { size, packed }) => sum + Math.max(size, packed), 0) > limits.site) return none("tooLarge");
  // 統合の部品は CRC を照らさない。欠けた文を話にしないように、先に全部を照らす
  for (const entry of texts) await readZipEntry(source, entry, limits.site);
  const bytes = await exactly(source, 0, source.size);
  return siteOf(() => inspectWorkZip(bytes, source.name, { perEntry: limits.site, total: limits.site }));
}

async function readText(source: ZipSource, limits: BackupLimits): Promise<SiteBackup | NotBackup> {
  if (source.size === 0) return none("other");
  if (source.size > limits.site) return none("tooLarge");
  const bytes = await exactly(source, 0, source.size);
  return siteOf(() => inspectWorkTextBackup(bytes, source.name));
}

function siteOf(inspect: () => WorkZipInspection): SiteBackup | NotBackup {
  let found: WorkZipInspection;
  try {
    found = inspect();
  } catch (error) {
    if (error instanceof WorkZipError) return none("other");
    throw error;
  }
  if (found.episodeCount === 0) return none("other");
  return {
    kind: "site",
    site: found.site,
    title: found.title,
    stories: found.episodeCount,
    chars: found.totalChars,
    collected: found.collected,
    chapters: outlineSections(found.outline).length,
    missing: found.episodeNumbers.missing,
    // 1つにまとめた話は「2つある」と言わない（`dropped` で言う）
    repeated: found.episodeNumbers.duplicates.filter(({ sameBody }) => !(sameBody && found.dropped.length > 0)).map(({ number }) => number),
    dropped: found.dropped,
    skipped: found.skipped,
    replaced: found.encodingNotice.shiftJis ? found.encodingNotice.questionMarks : 0,
    ...(found.collected && found.episodeCount > 1 ? { split: splitBackup(found.files) ?? null } : {}),
    inspection: found,
  };
}
