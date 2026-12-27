import { describe, expect, it } from "vitest";
import { emptyCharacter } from "novel-ai-assistant/src/models/character";
import { emptyLocation } from "novel-ai-assistant/src/models/location";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { readWorkDictionary } from "../src/platform/workDictionary";
import { emptyWorldItem } from "novel-ai-assistant/src/models/world";

const SETTINGS = "灯台守_確認用/設定";

describe("設定資料から変換の候補の語を作る", () => {
  it("読みのある名前とカタカナの別名・固有の用語が出る。モブ・読みの無い漢字・見出しの世界観・壊れた1件は出ない", async () => {
    const store = new MemoryFileStore();
    const put = (path: string, value: unknown) => store.putExternally(`${SETTINGS}/${path}`, new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)));
    put("characters/char_001.json", { ...emptyCharacter("char_001", "風見"), reading: "カザミ", aliases: ["ミナト"] });
    put("characters/char_002.json", { ...emptyCharacter("char_002", "漁師"), reading: "りょうし", isMob: true });
    put("characters/char_003.json", "{ 壊れた JSON");
    put("locations/loc_001.json", emptyLocation("loc_001", "北の岬"));
    put("world/world_001.json", { ...emptyWorldItem("world_001", "灯守石"), category: "term", reading: "ひもりいし" });
    put("world/world_002.json", { ...emptyWorldItem("world_002", "灯の決まり"), category: "rule", reading: "ひのきまり" });
    const words = await readWorkDictionary(store, SETTINGS);
    expect(words.map((w) => [w.reading, w.surface, w.kind])).toEqual([
      ["かざみ", "風見", "character"],
      ["ひもりいし", "灯守石", "term"],
      ["みなと", "ミナト", "character"],
    ]);
  });
  it("設定資料の無い作品は0件", async () => {
    expect(await readWorkDictionary(new MemoryFileStore(), SETTINGS)).toEqual([]);
  });
});
