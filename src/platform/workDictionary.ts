import { buildDictionary, parseAbility, parseCharacter, parseLocation, parseOrganization, parseWorldItem, type DictionaryEntry } from "../shared";
import type { FileStore } from "./fileStore";
import { readKind, type WorkTerms } from "./workTerms";

/**
 * **作品の設定資料から、変換の候補に出す語を作る**（表記・読み・種類。読むだけ）。
 *
 * 語の選び方は、本体が Rittoku IME へ渡す辞書と同じ `buildDictionary`（モブ・1字の語・読みの分からない語は入れない。
 * 世界観は「固有の用語」だけ）。読めない1件は飛ばす。書き出したファイル（`.aiwriter/exports/ime/`）は同期しない置き場なので使わない。
 */
export async function readWorkDictionary(store: FileStore, settingsDir: string): Promise<DictionaryEntry[]> {
  const errors: WorkTerms["errors"] = [];
  const [characters, locations, organizations, abilities, worldItems] = await Promise.all([
    readKind(store, settingsDir, "characters", parseCharacter, errors),
    readKind(store, settingsDir, "locations", parseLocation, errors),
    readKind(store, settingsDir, "organizations", parseOrganization, errors),
    readKind(store, settingsDir, "abilities", parseAbility, errors),
    readKind(store, settingsDir, "world", parseWorldItem, errors),
  ]);
  return buildDictionary({ characters, locations, organizations, abilities, worldItems }).entries;
}
