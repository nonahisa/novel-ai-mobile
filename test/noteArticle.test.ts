import { describe, expect, test } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { isNoteArticle } from "../src/platform/noteArticle";

const WORK = "記事_確認用";
async function judge(name: string, files: Record<string, string>): Promise<boolean> {
  const store = new MemoryFileStore();
  for (const [path, text] of Object.entries(files)) {
    await store.createDirectory(`${WORK}/${path.slice(0, path.lastIndexOf("/"))}`);
    await store.writeFile(`${WORK}/${path}`, new TextEncoder().encode(text), { mode: "create" });
  }
  return isNoteArticle(store, WORK, `${WORK}/本文/${name}`);
}
const config = (value: unknown) => ({ ".aiwriter/config.json": JSON.stringify(value) });
const plot = (format: string) => ({ "設定/plot.md": `# プロット\n\n## 形式\n\n${format}\n` });

describe("note の記事か", () => {
  test("作品の印で決める。印が「いいえ」なら、日付の名前でも記事にしない", async () => {
    expect(await judge("灯台.md", config({ noteArticles: true }))).toBe(true);
    expect(await judge("2027-01-01.md", config({ noteArticles: false }))).toBe(false);
  });

  test("印が無ければ形式で決める。小説の作品に混ざった日付の名前は、記事にしない", async () => {
    expect(await judge("灯台.md", plot("SNS記事"))).toBe(true);
    expect(await judge("2027-01-01.md", plot("長編"))).toBe(false);
  });

  test("形式も無ければ日付の名前で決める", async () => {
    expect(await judge("2027-01-01.md", {})).toBe(true);
    expect(await judge("第1話.md", {})).toBe(false);
  });

  test(".txt は、印があっても記事にしない。設定が壊れていれば、印が無いのと同じ", async () => {
    expect(await judge("2027-01-01.txt", config({ noteArticles: true }))).toBe(false);
    expect(await judge("第1話.md", { ".aiwriter/config.json": "{" })).toBe(false);
  });
});
