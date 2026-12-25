import { describe, expect, it } from "vitest";
import { changeOpenness, renderForeshadowList, type ForeshadowListDeps } from "../src/app/foreshadowListScreen";
import { setForeshadowOpenness } from "../src/platform/foreshadowStore";
import { replaceTopLevelText } from "../src/platform/jsonFieldEdit";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { RECOVERY_DIRECTORY_NAME } from "../src/platform/textFile";
import { emptyForeshadow } from "../src/shared";

/** **伏線の「未回収」と「意図して開けたまま」の入れ替え**：状態の字のほかは1字も変えないことと、書かない場面。作品は作り物だけ */
const ROOT = "灯台守_確認用";
const SETTINGS = `${ROOT}/設定`;
const DIR = `${SETTINGS}/foreshadows`;
const FILE = `${DIR}/foreshadow_001_銀の懐中時計.json`;
const encoder = new TextEncoder();
/** 作者が手で直した台帳：字下げ4つ・`\u` の書き方・知らない欄・中の「status」・数の書き方 */
const HAND = String.raw`{
    "schemaVersion": "0.2",
    "id": "foreshadow_001",
    "label": "\u9280の懐中時計",
    "note": "\"status\": \"open\" と書いたメモ {",
    "future": { "status": "open", "rate": 1.0, "list": ["status", {"status": "open"}] },
    "status" : "open",
    "authorNotes": "第5話で明かす\n二行目",
    "plantedChapter": 2, "updatedAt": "2026-12-01T00:00:00.000Z"
}
`;
const swap = (text: string) => text.replace('"status" : "open"', '"status" : "intentional"');
const TO = { from: "open", to: "intentional" } as const;
function setup(text: string, path = FILE): MemoryFileStore {
  const store = new MemoryFileStore();
  store.putExternally(path, encoder.encode(text));
  return store;
}
const same = async (store: MemoryFileStore, text: string, path = FILE) => expect(await store.readFile(path)).toEqual(encoder.encode(text));

describe("JSON の1つの欄の字だけを差し替える", () => {
  it("いちばん外の欄だけ。中の同じ名前や、字の中の「status」には触れない", () => {
    expect(replaceTopLevelText(HAND, "status", "intentional")).toBe(swap(HAND));
    expect(replaceTopLevelText('{"a":[1,{"status":"x"}],"status":"open"}', "status", "y")).toBe('{"a":[1,{"status":"x"}],"status":"y"}');
    expect(replaceTopLevelText('{"status":"open","a":{"status":"x"}}', "status", "y")).toBe('{"status":"y","a":{"status":"x"}}');
  });
  it("欄が無ければ、次の欄と同じ字下げで頭に足す", () => {
    expect(replaceTopLevelText('{\n  "id": "a"\n}\n', "status", "y")).toBe('{\n  "status": "y",\n  "id": "a"\n}\n');
    expect(replaceTopLevelText('{"id":"a"}', "status", "y")).toBe('{"status": "y","id":"a"}');
  });
  it("同じ名前が2度あれば、読むときに勝つ後ろを替える", () => {
    expect(replaceTopLevelText('{"status":"a","status":"b"}', "status", "y")).toBe('{"status":"a","status":"y"}');
  });
  it("壊れている・欄の値が字でないときは undefined", () => {
    for (const text of ["{ 壊れ", "[]", "null", "{}", '{"status":null}', '{"status":{"a":"b"}}']) expect(replaceTopLevelText(text, "status", "y")).toBeUndefined();
  });
});

describe("台帳の1件の状態を入れ替える", () => {
  it.each([
    ["字下げ4つ・知らない欄", HAND],
    ["CRLF", HAND.replace(/\n/g, "\r\n")],
    ["末の改行なし", HAND.trimEnd()],
    ["BOM つき", `\ufeff${HAND}`],
  ])("状態の字のほかは1字も変わらず、戻すと元と同じになる：%s", async (_name, text) => {
    const store = setup(text);
    const touched: string[] = [];
    expect(await setForeshadowOpenness(store, SETTINGS, "foreshadow_001", TO, { beforeWrite: async (path) => void touched.push(path) })).toEqual({ kind: "changed", label: "銀の懐中時計" });
    await same(store, swap(text));
    expect(touched).toEqual([FILE]);
    // 書く前の台帳が控えに残る
    const [kept] = await store.listFiles(`${DIR}/${RECOVERY_DIRECTORY_NAME}`);
    await same(store, text, `${DIR}/${RECOVERY_DIRECTORY_NAME}/${kept}`);
    expect(await setForeshadowOpenness(store, SETTINGS, "foreshadow_001", { from: "intentional", to: "open" })).toMatchObject({ kind: "changed" });
    await same(store, text);
  });
  it("画面で見た状態と違えば書かない（回収済みになっていたときも）", async () => {
    for (const status of ["intentional", "resolved"]) {
      const text = HAND.replace('"status" : "open"', `"status" : "${status}"`);
      const store = setup(text);
      expect(await setForeshadowOpenness(store, SETTINGS, "foreshadow_001", TO)).toMatchObject({ kind: "stale" });
      await same(store, text);
    }
  });
  it("無い・壊れている・番号が2つある・名前と番号が違うときは書かない", async () => {
    expect(await setForeshadowOpenness(new MemoryFileStore(), SETTINGS, "foreshadow_001", TO)).toEqual({ kind: "missing" });
    // 番号の持ち主が替わっていたら（画面で見た見出しと違えば）書かない
    const shown = setup(HAND);
    expect(await setForeshadowOpenness(shown, SETTINGS, "foreshadow_001", TO, { label: "姉の手紙" })).toMatchObject({ kind: "refused" });
    expect(await setForeshadowOpenness(shown, SETTINGS, "foreshadow_001", TO, { label: "銀の懐中時計" })).toMatchObject({ kind: "changed" });
    expect(await setForeshadowOpenness(setup("{ 壊れ"), SETTINGS, "foreshadow_001", TO)).toEqual({ kind: "missing" });
    const twice = setup(HAND);
    twice.putExternally(`${DIR}/foreshadow_001_扉.json`, encoder.encode(HAND));
    expect(await setForeshadowOpenness(twice, SETTINGS, "foreshadow_001", TO)).toEqual({ kind: "missing" });
    await same(twice, HAND);
    const other = HAND.replace('"foreshadow_001"', '"foreshadow_002"');
    const wrong = setup(other);
    expect(await setForeshadowOpenness(wrong, SETTINGS, "foreshadow_001", TO)).toEqual({ kind: "missing" });
    await same(wrong, other);
  });
  it("形の版が新しい・読んだあとで外で変わったときは書かない", async () => {
    const newer = HAND.replace('"0.2"', '"9.0"');
    const store = setup(newer);
    expect(await setForeshadowOpenness(store, SETTINGS, "foreshadow_001", TO)).toMatchObject({ kind: "refused" });
    await same(store, newer);
    const moving = setup(HAND);
    const arrived = HAND.replace("二行目", "パソコンで直した");
    expect(await setForeshadowOpenness(moving, SETTINGS, "foreshadow_001", TO, { beforeWrite: async (path) => moving.putExternally(path, encoder.encode(arrived)) })).toMatchObject({ kind: "refused" });
    await same(moving, arrived);
  });
});

describe("画面から", () => {
  const deps = (store: MemoryFileStore, extra: Partial<ForeshadowListDeps> = {}) => ({ store, root: ROOT, busyRepos: () => [], undecidedConflicts: async () => [], ...extra });
  it("替えて、知らせの文を返す", async () => {
    const store = setup(HAND);
    expect(await changeOpenness(deps(store), "foreshadow_001", TO)).toBe("伏線「銀の懐中時計」を意図して開けたままにしました");
    await same(store, swap(HAND));
    expect(await changeOpenness(deps(store), "foreshadow_001", { from: "intentional", to: "open" })).toBe("伏線「銀の懐中時計」を未回収に戻しました");
  });
  it("編集部の作品・同期中・競合を選んでいない伏線では書かない。番号の頭が同じだけの別の伏線の競合では止めない", async () => {
    const editor = setup(HAND);
    editor.putExternally(`${ROOT}/.aiwriter/editor-share-manifest.json`, encoder.encode("{}"));
    expect(await changeOpenness(deps(editor), "foreshadow_001", TO)).toContain("編集部");
    await same(editor, HAND);
    const store = setup(HAND);
    expect(await changeOpenness(deps(store, { busyRepos: () => [ROOT] }), "foreshadow_001", TO)).toContain("同期しています");
    expect(await changeOpenness(deps(store, { undecidedConflicts: async () => [FILE.normalize("NFD")] }), "foreshadow_001", TO)).toContain("競合");
    await same(store, HAND);
    expect(await changeOpenness(deps(store, { undecidedConflicts: async () => [`${DIR}/foreshadow_0012_別.json`] }), "foreshadow_001", TO)).toContain("しました");
  });
  it("押す所は作者の作品だけ、回収済みには出さない。いまの状態に印が付く", () => {
    const records = [emptyForeshadow("foreshadow_001", "時計"), { ...emptyForeshadow("foreshadow_002", "手紙"), status: "resolved" as const }];
    expect(renderForeshadowList({ records, errors: [] })).not.toContain("data-openness");
    const html = renderForeshadowList({ records, errors: [] }, true);
    expect(html.match(/data-openness=/g)).toHaveLength(2);
    expect(html).toContain('aria-checked="true" class="on" data-openness="open"');
  });
});
