import { AIWRITER_DIR, CONFIG_FILE, isNoteStyleTarget } from "../shared";
import { joinStorePath, type FileStore } from "./fileStore";
import { formatOf } from "./postingMark";

/**
 * **この話は note の記事か**（D0322・受付 T0104。記事なら、いつも横書きで開く）。見るだけで、何も書かない。
 *
 * 作品の印（統合が `.aiwriter/config.json` に書く `noteArticles`）→ 無ければ形式（SNS 記事）→ 形式も無ければ日付の名前、の順。
 * `.md` でない話は記事にしない（統合の `noteStyle.ts` と同じ）。読めないときは記事にしない（小説の向きのまま開く）
 */
export async function isNoteArticle(store: FileStore, workRoot: string, path: string): Promise<boolean> {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (!name.toLowerCase().endsWith(".md")) return false;
  try {
    const mark = await store
      .readFile(joinStorePath(workRoot, AIWRITER_DIR, CONFIG_FILE))
      .then((bytes) => (JSON.parse(new TextDecoder().decode(bytes)) as { noteArticles?: unknown } | null)?.noteArticles)
      .catch(() => undefined);
    return typeof mark === "boolean" ? mark : isNoteStyleTarget(name, await formatOf(store, workRoot));
  } catch {
    return false;
  }
}
