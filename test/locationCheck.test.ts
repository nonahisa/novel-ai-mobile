import { describe, expect, it } from "vitest";
import { emptyLocation, type Location } from "novel-ai-assistant/src/models/location";
import { readProposals, replaceEpisodeProposals, replaceLocationProposals } from "../src/app/typoProposals";
import { checkLocations, locationCheckText } from "../src/platform/locationCheck";
import { MemoryFileStore } from "../src/platform/memoryFileStore";

/** 位置関係の照合：判定は本体の部品。ここは読むことと、並べる形・黙って減らさないことを見る。作品は作り物 */
const encode = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
type Relation = NonNullable<Location["relations"]>[number];
const north = (target: string, over: Partial<Relation> = {}): Relation => ({ kind: "direction", target, targetId: null, value: "北", chapters: [], evidence: null, authorLocked: true, ...over });
const place = (id: string, name: string, relations: Relation[]) => ({ ...emptyLocation(id, name), relations });

function work(locations: Location[], episodes: Record<string, string> = {}): MemoryFileStore {
  const store = new MemoryFileStore();
  store.putExternally("作品/本文/第1話.txt", encode("　学校は港の北の高台にある。\n"));
  store.putExternally("作品/本文/第3話.txt", encode("　朝。\n　港は学校の北に広がっていた。\n"));
  for (const [name, text] of Object.entries(episodes)) store.putExternally(`作品/本文/${name}`, encode(text));
  for (const location of locations) store.putExternally(`作品/設定/locations/${location.id}.json`, encode(location));
  return store;
}
/** 学校は港の北・港は学校の北（どちらも北とは言えない） */
const both = (over: [Partial<Relation>, Partial<Relation>] = [{}, {}]) => [place("loc_001", "学校", [north("港", over[0])]), place("loc_002", "港", [north("学校", over[1])])];
const quoted: [Partial<Relation>, Partial<Relation>] = [
  { chapters: [1], evidence: "学校は港の北の高台にある" },
  { chapters: [3], evidence: "港は学校の北に広がっていた" },
];

describe("照らす", () => {
  it("本文に根拠のある食い違いは、あとの話のその行に置き、2つの記述を並べる。何も書かない", async () => {
    const store = work(both(quoted));
    const check = await checkLocations(store, "作品");
    expect(check.records).toEqual([]);
    expect(check.findings).toHaveLength(1);
    expect(check.findings[0]).toMatchObject({ path: "作品/本文/第3話.txt", line: 2, target: "港は学校の北に広がっていた", suggestion: "", reason: "場所" });
    expect(check.findings[0]!.compare!.map((row) => row.label)).toEqual(["ほかの記述", "この話では"]);
    expect(check.findings[0]!.compare![0]!.text).toContain("学校は港の北の高台にある");
    expect(locationCheckText(check)).toBe("位置関係の食い違い 1件");
  });
  it("作者が書いた関係どうしは、本文の行が無いので、その場所の資料として返す", async () => {
    const check = await checkLocations(work(both()), "作品");
    expect(check.findings).toEqual([]);
    expect(check.records.map((record) => record.locationId)).toEqual(["loc_001"]);
  });
  it("食い違いが無い・材料が無いを、分けて言う", async () => {
    expect(locationCheckText(await checkLocations(work([both()[0]!, place("loc_002", "港", [])]), "作品"))).toBe("位置関係の食い違いはありませんでした");
    expect(locationCheckText(await checkLocations(work([place("loc_001", "学校", [])]), "作品"))).toBe("位置関係を書いた場所の資料がありません");
  });
  it("読めない資料と、競合の残る話は、数を言う（黙って減らさない）", async () => {
    const store = work(both(quoted));
    store.putExternally("作品/設定/locations/loc_009.json", encode("{ こわれ"));
    const check = await checkLocations(store, "作品", ["作品/本文/第3話.txt"]);
    expect([check.unreadable, check.skippedEpisodes]).toEqual([1, 1]);
    expect(check.findings[0]!.path).toBe("作品/本文/第1話.txt");
    expect(locationCheckText(check)).toBe("位置関係の食い違い 1件。読み込めない場所の資料 1件は照合していません。読み込めない・競合の残る話 1話は、根拠を確認していません");
  });
});

describe("一覧に並べる", () => {
  const finding = (path: string, target: string) => ({ path, line: 1, original: target, target, suggestion: "", reason: "場所", confidence: "high" as const });
  const located = (path: string, target: string) => ({ ...finding(path, target), byLocation: true as const });
  it("照らし直すと前の照合の分だけを入れ替え、AI の矛盾検知と、ほかの作品の分は残す。AI を走らせ直しても照合の分は残る", () => {
    let list = replaceEpisodeProposals([], "作品", "作品/1.txt", [finding("作品/1.txt", "AI の指摘")], "contradiction");
    list = replaceLocationProposals(list, "作品", [located("作品/1.txt", "前の照合")]);
    list = replaceLocationProposals(list, "別", [located("別/1.txt", "別の作品")]);
    list = replaceLocationProposals(list, "作品", [located("作品/1.txt", "いまの照合")]);
    expect(list.map((item) => item.target)).toEqual(["AI の指摘", "別の作品", "いまの照合"]);
    list = replaceEpisodeProposals(list, "作品", "作品/1.txt", [], "contradiction");
    expect(list.map((item) => item.target)).toEqual(["別の作品", "いまの照合"]);
    // 端末に覚えて読み直しても、照合の印は残る
    expect(readProposals({ getItem: () => JSON.stringify(list) }).map((item) => item.byLocation)).toEqual([true, true]);
  });
});
