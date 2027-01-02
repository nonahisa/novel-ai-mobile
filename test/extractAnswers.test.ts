import { expect, it } from "vitest";
import type { ExtractAnswer } from "../src/shared";
import { EXTRACT_DIRECTORY, EXTRACT_KEEP, createExtractAnswerStore } from "../src/platform/extractAnswers";
import { MemoryFileStore } from "../src/platform/memoryFileStore";

/** 資料の抽出で読めた答えの控え（払った分を頼み直さない） */
const answer = (name: string) => ({ characters: [{ name }] }) as unknown as ExtractAnswer;
const ROOT = "灯台守_確認用";

it("AI とモデルが同じときだけ、前の答えが出る。作品のフォルダーには置かない", async () => {
  const store = new MemoryFileStore();
  const answers = createExtractAnswerStore(store, ROOT);
  await Promise.all([answers.add("claude/a", "h1", answer("ミナト")), answers.add("claude/a", "h2", answer("トウジ")), answers.add("gemini/b", "h1", answer("灯"))]);
  const again = createExtractAnswerStore(store, ROOT);
  expect([...(await again.load("claude/a"))]).toEqual([["h1", answer("ミナト")], ["h2", answer("トウジ")]]);
  expect([...(await again.load("gemini/b")).keys()]).toEqual(["h1"]);
  expect((await again.load("claude/c")).size).toBe(0);
  expect((await createExtractAnswerStore(store, "別_確認用").load("claude/a")).size).toBe(0);
  await expect(store.listFiles(ROOT)).rejects.toThrow();
});

it("控えが壊れていても止まらない。溜まりすぎたら古い物から落とす", async () => {
  const store = new MemoryFileStore();
  const answers = createExtractAnswerStore(store, ROOT);
  for (let index = 0; index < EXTRACT_KEEP + 2; index++) await answers.add("m", `h${index}`, answer("x"));
  const kept = await answers.load("m");
  expect(kept.size).toBe(EXTRACT_KEEP);
  expect(kept.has("h1")).toBe(false);
  expect(kept.has(`h${EXTRACT_KEEP + 1}`)).toBe(true);
  const [name] = await store.listFiles(EXTRACT_DIRECTORY);
  store.putExternally(`${EXTRACT_DIRECTORY}/${name}`, new TextEncoder().encode("{ こわれている"));
  expect((await answers.load("m")).size).toBe(0);
  await answers.add("m", "新", answer("灯"));
  expect([...(await answers.load("m")).keys()]).toEqual(["新"]);
});
