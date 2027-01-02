import type { Chapter } from "novel-ai-assistant/src/models/chapter";
import { planSplitSections } from "novel-ai-assistant/src/core/collectedSections";
import { planSplit, unnumberedCount, type SplitPart } from "novel-ai-assistant/src/core/splitCollected";
import { isWorkInfoFile } from "novel-ai-assistant/src/core/workInfoFile";
import { encodeTextFragment } from "novel-ai-assistant/src/core/textEncodePreserving";
import { decodeBytes } from "../shared";

/**
 * **全話が1つのファイルに入ったバックアップを、話ごとのファイルに分ける**（D0417。記録 453章）。何も書かない。
 *
 * 切り方・ファイルの名前・章の始まりは、統合の［話ごとのファイル分割］と同じ部品（`splitCollected.ts`・`collectedSections.ts`）。
 * **つなぎ直して、元のファイルと1バイトも違わないときだけ分ける。** 区切り行・前書き・後書きも、話のファイルに残る
 */
export interface SplitFile {
  name: string;
  bytes: Uint8Array;
}
export interface BackupSplit {
  /** 分ける前のファイルの名前 */
  from: string;
  /** 最初の話より前（作品の紹介など）。作品情報のファイルとして残す。無ければ省く */
  info?: SplitFile;
  files: readonly SplitFile[];
  /** 題から話数を読めず、並び順の番号を名前に付けた話の数 */
  unnumbered: number;
  /** 章の数 */
  chapters: number;
  /** 置いたあとのファイルの名前（作品のフォルダーからの道）から、章立てを作る */
  chaptersFor(pathOf: (name: string) => string): readonly Chapter[];
}

const INFO_NAME = "about.txt";
const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);

/** 分けられなければ undefined（分けずに、1つのファイルのまま入れる） */
export function splitBackup(files: readonly { name: string; bytes: Uint8Array; isWorkInfo: boolean }[]): BackupSplit | undefined {
  const stories = files.filter((file) => !file.isWorkInfo);
  const [file] = stories;
  // 1つのファイルに全話が入っている形だけ。話ごとのファイルが混ざっていれば、並びを決められない
  if (!file || stories.length !== 1) return undefined;
  const { text, encoding, eol, hasConflictMarkers } = decodeBytes(file.bytes);
  if (hasConflictMarkers) return undefined;
  const slash = file.name.lastIndexOf("/") + 1;
  const dot = file.name.lastIndexOf(".");
  const plan = planSplit(text, { extension: dot > slash ? file.name.slice(dot) : ".txt" });
  if (!plan?.lossless || plan.parts.length < 2) return undefined;
  const hasInfo = plan.preamble.trim() !== "";
  // 先頭の文を話に数えさせない。作品情報と読めないなら、置く所が決められない
  if (hasInfo && (files.length > 1 || !isWorkInfoFile(INFO_NAME, plan.preamble))) return undefined;

  // 元のバイト列をそのまま切る。字に直して書き直すと、改行や書けない字が替わることがある
  const body = encoding === "utf8-bom" ? file.bytes.subarray(BOM.length) : file.bytes;
  // 最初の区切り行が1行目なら、前の部分は無い（空の1行と取り違えない）
  const pieces = [...(text.startsWith(plan.parts[0]!.text) ? [] : [plan.preamble]), ...plan.parts.map((part) => part.text)];
  const cut: Uint8Array[] = [];
  let at = 0;
  for (const [index, piece] of pieces.entries()) {
    const bytes = encodeTextFragment((index < pieces.length - 1 ? `${piece}\n` : piece).replace(/\n/g, eol), encoding);
    if (!bytes || at + bytes.length > body.length || bytes.some((byte, offset) => byte !== body[at + offset])) return undefined;
    cut.push(body.subarray(at, at + bytes.length));
    at += bytes.length;
  }
  if (at !== body.length) return undefined;
  const whole = (bytes: Uint8Array) => {
    if (encoding !== "utf8-bom") return bytes;
    const out = new Uint8Array(BOM.length + bytes.length);
    out.set(BOM);
    out.set(bytes, BOM.length);
    return out;
  };
  const folder = file.name.slice(0, slash);
  const parts = cut.slice(pieces.length - plan.parts.length);
  const chapters = (pathOf: (name: string) => string) => {
    const made = planSplitSections({ parts: plan.parts as readonly SplitPart[], existingChapters: [], startPathOf: (name) => pathOf(`${folder}${name}`) });
    return made.kind === "create" ? made.chapters : [];
  };
  return {
    from: file.name,
    ...(hasInfo ? { info: { name: `${folder}${INFO_NAME}`, bytes: whole(cut[0]!) } } : {}),
    files: plan.parts.map((part, index) => ({ name: `${folder}${part.fileName}`, bytes: whole(parts[index]!) })),
    unnumbered: unnumberedCount(plan),
    chapters: chapters((name) => name).length,
    chaptersFor: chapters,
  };
}
