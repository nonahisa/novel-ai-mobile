import { episodeListLabel, episodeTitle, formatChapterLabel, parseEpisodeFileName, type EpisodeFile, type WorkFormatKey } from "../shared";
import { episodeNameOf } from "./paths";

/**
 * **話の一覧に見えている名前**（「第2話　灯台の朝」）。見つからない話の画面と知らせでも、同じ名前で呼ぶ
 * （2027-01-02 Mac の確かめ：一覧では「第2話」の話が、復元の画面では「002」と出た）
 */
export function shownStoryName(episode: EpisodeFile, format: WorkFormatKey | undefined): string {
  const no = formatChapterLabel(episode, format);
  const title = episodeTitle(episode, no);
  return (no ? [no, title] : [episodeListLabel(episode, no, format), title]).filter(Boolean).join("　");
}

/** ファイルの名前だけから作る（中身を読めない話・名前を控える前の話）。話数が無ければファイルの名前 */
export function storyNameFromPath(path: string): string {
  const fileName = path.slice(path.lastIndexOf("/") + 1);
  const parsed = parseEpisodeFileName(fileName);
  const no = formatChapterLabel(parsed);
  return no ? [no, parsed.subtitle].filter(Boolean).join("　") : episodeNameOf(path);
}
