import { chapterAtManuscriptLine, EPISODE_PLOTS_DIR, episodePlotFileName, parseEpisodePlot, parseEpisodeFileName, type EpisodePlotDoc } from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { readTextFile } from "./textFile";

/**
 * **単話プロットを、原稿を書きながら見る**（2026-12-12 作者の答え「案A と C の複合」。引継ぎ書 318章）。読むだけで、書かない。
 *
 * 置き場はパソコン版と同じ `設定/episode-plots/第N話.md`。読み取りは統合の `parseEpisodePlot`（見出しの言い換えも読む）。
 * 「全部」を見る所は 3節の抜き出しでなく**ファイルの文を上から全部**出す（`parseEpisodePlot` は知らない節と見出しの前の行を
 * 捨てるので、抜き出しだけでは作者の書いた物が消えて見える）。展開の箇条書き（`doc.items`）は帯で1つずつ送るのに使う。
 */
export type EpisodePlotView =
  /** 話数が読めない（ファイル名に話数が無い・合本の中で話数の無い話） */
  | { kind: "noChapter" }
  /** その話の単話プロットのファイルが無い */
  | { kind: "none"; chapter: number }
  /** ファイルは在るのに読めない（壊れた字・置き場の失敗） */
  | { kind: "unreadable"; chapter: number; reason: string }
  | { kind: "ok"; chapter: number; text: string; doc: EpisodePlotDoc };

/**
 * 原稿の、いまの話の話数（単話プロットの置き場を決める話数）。統合の `features/episodePlotNav.ts` の
 * `manuscriptEpisodePlotChapter` と同じ順（そちらは vscode に頼るので借りられない）：
 * 合本はカーソルの行の話（`chapterAtManuscriptLine`）→ 走査の結果（`chapterEnd ?? chapterStart`。統合の `plotMode.ts` の
 * `episodePlotChapterOf` と同じ。`plotMode` は作品の台帳まで引き込むので借りない）→ ファイル名。読めなければ null（推測で埋めない）
 */
export function manuscriptEpisodePlotChapter(
  fileName: string,
  rawText: string,
  /** カーソルの行（1始まり）。分からなければ 1 */
  line: number,
  /** 走査（`scanWorkFolder`）が返したこの話。無ければ undefined */
  scanned: { chapterStart?: number | null; chapterEnd?: number | null } | undefined
): number | null {
  const inCollected = chapterAtManuscriptLine(rawText, line);
  if (inCollected !== undefined) return inCollected;
  if (scanned) return scanned.chapterEnd ?? scanned.chapterStart ?? null;
  const parsed = parseEpisodeFileName(fileName);
  return parsed.chapterEnd ?? parsed.chapterStart ?? null;
}

/** その話の単話プロットの置き場 */
export function episodePlotPath(settingsDir: string, chapter: number): string {
  return joinStorePath(settingsDir, EPISODE_PLOTS_DIR, episodePlotFileName(chapter));
}

/** 単話プロットを読む。無い・読めないを混ぜない */
export async function readEpisodePlotView(store: FileStore, settingsDir: string, chapter: number | null): Promise<EpisodePlotView> {
  if (chapter === null) return { kind: "noChapter" };
  let text: string;
  try {
    text = (await readTextFile(store, episodePlotPath(settingsDir, chapter))).text.replace(/\r\n?/g, "\n");
  } catch (error) {
    if (error instanceof FileNotFoundError) return { kind: "none", chapter };
    return { kind: "unreadable", chapter, reason: error instanceof Error ? error.message : String(error) };
  }
  return { kind: "ok", chapter, text, doc: parseEpisodePlot(text) };
}
