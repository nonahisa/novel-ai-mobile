import { describe, expect, it } from "vitest";
import { emptyCharacter } from "novel-ai-assistant/src/models/character";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { readRecordFile } from "../src/platform/materialEnrich";
import { changedValues, editFieldsOf, saveMaterialEdits } from "../src/platform/materialEdit";
import { narratorFieldShownFor } from "../src/platform/narratorField";

/**
 * **地の文の語り手の印**（本体 v1.10.0。設計書6.5.9。2026-12-06 作者の答え「両方とも作る」）。
 * 欄を出すか（一人称の作品か、印のある作品だけ）・欄の字・保存（本体の `applyCharacterEdits`）。作品は作り物（`_確認用`）だけ
 */
const enc = (text: string) => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const ROOT = "灯台守_確認用";
const SET = `${ROOT}/設定`;
const SISTER = `${SET}/characters/char_001.json`;
const NOW = "2026-12-06T00:00:00.000Z";
/** 一人称の見分けは地の文が500字以上（本体の `detectFirstPerson`） */
const FIRST_PERSON = "　僕は灯台に登った。僕は霧を見た。僕は手紙を読んだ。僕は姉を待った。\n".repeat(20);
const THIRD_PERSON = "　姉は灯台に登った。姉は霧を見た。姉は手紙を読んだ。姉は妹を待った。\n".repeat(20);

function storeWith(body: string, sister: Record<string, unknown> = {}): MemoryFileStore {
  const store = new MemoryFileStore();
  const files: Record<string, string> = {
    [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
    [`${ROOT}/本文/第1話 手紙.txt`]: body,
    [SISTER]: `${JSON.stringify({ ...emptyCharacter("char_001", "姉"), firstPerson: { default: "僕" }, ...sister }, null, 2)}\n`,
  };
  for (const [path, text] of Object.entries(files)) store.putExternally(path, enc(text));
  return store;
}

const open = async (store: MemoryFileStore) => (await readRecordFile(store, SET, "character", "char_001"))!;

describe("語り手の欄を出すか", () => {
  it("地の文が一人称の作品だけ出す。三人称だけの作品では出さない", async () => {
    expect(await narratorFieldShownFor(storeWith(FIRST_PERSON), ROOT, SET)).toBe(true);
    expect(await narratorFieldShownFor(storeWith(THIRD_PERSON), ROOT, SET)).toBe(false);
  });

  it("印を付けた人物がいれば、三人称の作品でも出す（作者の値を見えなくしない）", async () => {
    expect(await narratorFieldShownFor(storeWith(THIRD_PERSON, { narrates: { fromChapter: 3 } }), ROOT, SET)).toBe(true);
  });
});

describe("欄と保存", () => {
  it("主人公の印のすぐ下に「地の文の語り手」と範囲の欄。出さないときは欄ごと無い", async () => {
    const store = storeWith(FIRST_PERSON, { narrates: { fromChapter: 3, untilChapter: 10 } });
    const fields = await editFieldsOf(store, SET, await open(store), { narratorField: true });
    const keys = fields.map((field) => field.key);
    expect(keys.slice(keys.indexOf("isProtagonist"), keys.indexOf("isProtagonist") + 3)).toEqual(["isProtagonist", "narrates", "narratesChapters"]);
    const byKey = Object.fromEntries(fields.map((field) => [field.key, field]));
    expect(byKey["narrates"]).toMatchObject({ label: "地の文の語り手", value: "1", check: true });
    expect(byKey["narratesChapters"]).toMatchObject({ label: "この人物の「僕」で語る話（空欄はすべて。例：第3話〜第10話）", value: "第3話〜第10話" });
    expect((await editFieldsOf(store, SET, await open(store))).some((field) => field.key.startsWith("narrates"))).toBe(false);
  });

  it("入れて保存すると「すべての話」の印。範囲を書けばその話だけ。外すと印が消える", async () => {
    const store = storeWith(FIRST_PERSON);
    const read = async () => JSON.parse(dec(await store.readFile(SISTER))) as { narrates?: unknown };
    const save = async (values: Record<string, string>) => {
      const fields = await editFieldsOf(store, SET, await open(store), { narratorField: true });
      const changed = changedValues(fields, { ...Object.fromEntries(fields.map((field) => [field.key, field.value])), ...values });
      return saveMaterialEdits(store, SET, await open(store), changed, NOW);
    };
    expect((await save({ narrates: "1" })).ok).toBe(true);
    expect((await read()).narrates).toEqual({});
    expect((await save({ narratesChapters: "第4話〜" })).ok).toBe(true);
    expect((await read()).narrates).toEqual({ fromChapter: 4 });
    expect((await save({ narrates: "" })).ok).toBe(true);
    expect((await read()).narrates).toBeUndefined();
  });

  it("読めない範囲は書かずに訳を出す（黙って「すべて」にしない）", async () => {
    const store = storeWith(FIRST_PERSON, { narrates: {} });
    const before = dec(await store.readFile(SISTER));
    const fields = await editFieldsOf(store, SET, await open(store), { narratorField: true });
    const changed = changedValues(fields, { ...Object.fromEntries(fields.map((field) => [field.key, field.value])), narratesChapters: "第10話〜第3話" });
    const result = await saveMaterialEdits(store, SET, await open(store), changed, NOW);
    expect(result.ok).toBe(false);
    expect(result.notice).toContain("終わりの話が始まりより前です");
    expect(dec(await store.readFile(SISTER))).toBe(before);
  });
});
