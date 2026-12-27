import { expect, test } from "vitest";
import { dropFormDrafts, readFormDraft, writeFormDraft } from "../src/app/formDraft";
import { materialDraftOf, takeMaterialDraft } from "../src/app/materialEditScreen";
import { addKept, keptShown } from "../src/app/keptNotice";

/** 原稿でない欄の書きかけの控えと、取り直しで残した物の知らせの覚え */
function memory(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  };
}
const field = (key: string, value: string) => ({ key, label: key, value, multiline: false });

test("控えて読み、空にすると消える。書けない・壊れた置き場でも投げない", () => {
  const storage = memory();
  writeFormDraft(storage, "consult", "灯台", "問い");
  expect(readFormDraft(storage, "consult", "灯台")).toBe("問い");
  writeFormDraft(storage, "consult", "灯台", "");
  expect(storage.length).toBe(0);
  const full = { ...memory(), setItem: () => { throw new Error("空きが無い（作り物）"); }, getItem: () => "{壊" };
  expect(() => writeFormDraft(full, "consult", "灯台", "問い")).not.toThrow();
  expect(readFormDraft(full, "consult", "灯台")).toBeUndefined();
});

test("作品を外したら、その作品の控えだけを消す（名前の頭が同じ作品には触らない）", () => {
  const storage = memory();
  for (const root of ["灯台", "灯台2"]) {
    writeFormDraft(storage, "consult", root, "問い");
    writeFormDraft(storage, "material", root, { name: { from: "", to: "姉" } }, "character/char_001");
  }
  dropFormDrafts(storage, "灯台");
  expect(readFormDraft(storage, "consult", "灯台")).toBeUndefined();
  expect(readFormDraft(storage, "material", "灯台", "character/char_001")).toBeUndefined();
  expect(readFormDraft(storage, "consult", "灯台2")).toBe("問い");
  expect(readFormDraft(storage, "material", "灯台2", "character/char_001")).toBeDefined();
});

test("設定資料：変えた欄だけを控えて戻す。ほかで変わった欄には重ねず、もう保存済みの欄は捨てる", () => {
  const draft = materialDraftOf([field("name", "姉"), field("role", ""), field("summary", "静か")], { name: "ミナ", role: "語り手", summary: "静かな人" });
  expect(takeMaterialDraft([field("name", "姉"), field("role", "妹"), field("summary", "静かな人")], draft)).toEqual({
    values: { name: "ミナ" },
    stale: { role: { from: "", to: "語り手" } },
  });
  expect(takeMaterialDraft([field("name", "姉")], "壊れた物")).toEqual({ values: {}, stale: {} });
});

test("残した物の知らせ：見せるまで覚え、見せた写しは二度と出さない。同じ場所へ戻した話は、次にまた戻したら出す", () => {
  const storage = memory();
  const side = { root: "灯台", path: "本文/第01話.conflict-20261228.txt" };
  const back = { root: "灯台", path: "本文/第02話.txt" };
  expect(addKept(storage, [side, back])).toEqual([side, back]);
  expect(addKept(storage, [])).toEqual([side, back]);
  keptShown(storage, [side, back]);
  expect(addKept(storage, [side])).toEqual([]);
  expect(addKept(storage, [back])).toEqual([back]);
});
