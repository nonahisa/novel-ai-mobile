import { blankMemoLines, hasNarratorMark, parseCharacter, showsNarratorField } from "../shared";
import type { FileStore } from "./fileStore";
import { excerptSourcesOfWork } from "./materialEnrich";
import { readWorkLayout, scanWorkFolder } from "./workScan";
import { readKind } from "./workTerms";

/**
 * 設定資料の人物に「地の文の語り手」の欄を出すか（本体 v1.10.0 の `showsNarratorField`。設計書6.5.9。
 * 作者の言葉「語り手欄があるのは一人称がある作品だけ」。2026-12-06 作者の答え「両方とも作る」）。
 *
 * - 印を付けた人物がいれば、本文を読まずに出す（作者が書いた値を見えなくしない）
 * - 無ければ本文を読み、地の文が一人称の作品か、一人称で語る場面が2つ以上ある作品だけ（決まりは本体のまま）
 * - 読めなければ出さない（本体と同じ。付いている印は上で見るので、作者の値は見えなくならない）
 */
export async function narratorFieldShownFor(store: FileStore, root: string, settingsDir: string): Promise<boolean> {
  try {
    const people = await readKind(store, settingsDir, "characters", parseCharacter, []);
    if (hasNarratorMark(people)) return true;
    const [layout, work] = await Promise.all([readWorkLayout(store, root), scanWorkFolder(store, root)]);
    const sources = await excerptSourcesOfWork(store, work, layout.memoMarkers);
    return showsNarratorField(
      sources.map((source) => blankMemoLines(source.text, layout.memoMarkers)),
      []
    );
  } catch {
    return false;
  }
}
