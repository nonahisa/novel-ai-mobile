import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { readKeptParens } from "../src/platform/keptParens";

const enc = (text: string) => new TextEncoder().encode(text);
const ROOT = "灯台守_確認用";

function storeWith(kept?: string): MemoryFileStore {
  const store = new MemoryFileStore();
  store.putExternally(`${ROOT}/.aiwriter/config.json`, enc(JSON.stringify({ workTitle: "灯台守の手紙_確認用" })));
  if (kept !== undefined) store.putExternally(`${ROOT}/設定/paren_ruby_kept.json`, enc(kept));
  return store;
}

describe("パソコンで「そのまま」と決めた丸括弧を読む（引継ぎ書 449章）", () => {
  const one = { word: "港（みなと）", line: "", decidedAt: "2027-01-02" };
  const file = JSON.stringify({ schemaVersion: 1, kept: [one] });

  it("なろうのときだけ読む", async () => {
    expect(await readKeptParens(storeWith(file), ROOT, "narou")).toEqual({ kept: [one], failed: false });
    expect(await readKeptParens(storeWith(file), ROOT, "kakuyomu")).toEqual({ kept: [], failed: false });
    expect(await readKeptParens(storeWith(file), ROOT, undefined)).toEqual({ kept: [], failed: false });
  });

  it("ファイルが無いのは、ふつうのこと", async () => {
    expect(await readKeptParens(storeWith(), ROOT, "narou")).toEqual({ kept: [], failed: false });
  });

  it("中身がおかしいときは、空で返して知らせる", async () => {
    for (const bad of ["{", "[]", '{"kept":1}']) expect(await readKeptParens(storeWith(bad), ROOT, "narou"), bad).toEqual({ kept: [], failed: true });
  });
});
