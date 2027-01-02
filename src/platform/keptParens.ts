import { PAREN_RUBY_KEPT_FILE, parseParenRubyKeptSet, type ParenRubyKept, type PostingSiteId } from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { readTextFile } from "./textFile";
import { readWorkLayout } from "./workScan";

/**
 * **パソコンの「丸括弧ルビ一覧」で「そのまま」と決めた所**（`設定/paren_ruby_kept.json`。統合 1.39.0、引継ぎ書 449章）。読むだけで、書かない。
 *
 * 小説家になろうは `漢字(かな)` を自動でルビにするので、「そのまま」の所には、ルビを避ける縦線を置いてコピーする。ほかのサイトでは使わない。
 * ファイルが無ければ空。読めないときは統合と同じくコピーは止めず、`failed` で呼ぶ側へ伝える（言い添えがルビになって出るのを知らせるため）
 */
export async function readKeptParens(store: FileStore, workRoot: string, site: PostingSiteId | undefined): Promise<{ kept: ParenRubyKept[]; failed: boolean }> {
  if (site !== "narou") return { kept: [], failed: false };
  try {
    const { settings } = await readWorkLayout(store, workRoot);
    const { text } = await readTextFile(store, joinStorePath(settings, PAREN_RUBY_KEPT_FILE));
    return { kept: parseParenRubyKeptSet(JSON.parse(text)).kept, failed: false };
  } catch (error) {
    return { kept: [], failed: !(error instanceof FileNotFoundError) };
  }
}
