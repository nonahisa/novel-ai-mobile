import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { sha256Text } from "novel-ai-assistant/src/core/hash";
import { expect, test } from "vitest";
import { findDraftBase, wasSavedBefore } from "../src/platform/draftBase";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { readTextFile, writeTextFilePreservingFormat } from "../src/platform/textFile";
import { author } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";

/** 書きかけの控えの「もとの本文」を探す（引継ぎ書 370章）。作品は作り物 */
const utf8 = (text: string) => new TextEncoder().encode(text);
const STORY = "作品/本文/第1話.txt";
async function setup() {
  const backend = new MemoryGitFsBackend(1_000);
  const fs = createGitFs(backend);
  const store = new GitFsFileStore(backend);
  await backend.mkdir("/作品");
  await git.init({ fs, dir: "/作品", defaultBranch: "main" });
  await store.createDirectory("作品/本文");
  await backend.writeFile(`/${STORY}`, utf8("もと\r\n二行\r\n"));
  await git.add({ fs, dir: "/作品", filepath: "本文/第1話.txt" });
  await git.commit({ fs, dir: "/作品", message: "はじめ", author });
  const { oid } = await git.hashBlob({ object: utf8("もと\r\n二行\r\n") });
  const { text } = await readTextFile(store, STORY);
  return { backend, fs, store, oid, hash: sha256Text(text), text };
}

test("受信で替わった話は、前の版の中身を端末の git から取り出す", async () => {
  const { backend, fs, store, oid, hash, text } = await setup();
  await backend.writeFile(`/${STORY}`, utf8("GitHub\n"));
  expect(await findDraftBase({ store, fs, path: STORY, hash, blob: oid })).toBe(text);
});
test("アプリの中で書き換えた話は、退避から取り出す", async () => {
  const { store, hash, text } = await setup();
  const original = await readTextFile(store, STORY);
  expect((await writeTextFilePreservingFormat(store, STORY, "採った\n", original, original.hash)).ok).toBe(true);
  expect(await findDraftBase({ store, path: STORY, hash })).toBe(text);
});
test("控えの字が、前に同期した版か退避に在るか（末尾の改行・CRLF の違いは同じとみなす）", async () => {
  const { fs, store } = await setup();
  expect(await wasSavedBefore({ store, fs, path: STORY }, "もと\n二行")).toBe(true);
  expect(await wasSavedBefore({ store, fs, path: STORY }, "もと\n二行\n")).toBe(true);
  expect(await wasSavedBefore({ store, fs, path: STORY }, "もと\n二行\n三行\n")).toBe(false);
  const original = await readTextFile(store, STORY);
  await writeTextFilePreservingFormat(store, STORY, "採った\n", original, original.hash);
  expect(await wasSavedBefore({ store, path: STORY }, "もと\n二行\n")).toBe(true);
  expect(await wasSavedBefore({ store, path: STORY }, "別の字\n")).toBe(false);
});
test("末尾の空行がいくつ在っても、git の側で見分ける。改行1つまでの違いは同じ、2つ違えば別", async () => {
  const { backend, fs, store } = await setup();
  await backend.writeFile(`/${STORY}`, utf8("一\n\n\n"));
  await git.add({ fs, dir: "/作品", filepath: "本文/第1話.txt" });
  for (const [draft, same] of [["一\n\n\n", true], ["一\n\n", true], ["一\n\n\n\n", true], ["一", false]] as const) {
    expect(await wasSavedBefore({ store, fs, path: STORY }, draft), JSON.stringify(draft)).toBe(same);
  }
});
test("末尾に改行の無い話（保存で改行を全部外す）・BOM 付きの話も、git の側で見分ける。退避を読めなければ訊く側", async () => {
  const { backend, fs, store } = await setup();
  await backend.writeFile(`/${STORY}`, utf8("一\n二"));
  await git.add({ fs, dir: "/作品", filepath: "本文/第1話.txt" });
  expect(await wasSavedBefore({ store, fs, path: STORY }, "一\n二\n\n\n")).toBe(true);
  await backend.writeFile(`/${STORY}`, new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("三\n")]));
  await git.add({ fs, dir: "/作品", filepath: "本文/第1話.txt" });
  expect(await wasSavedBefore({ store, fs, path: STORY }, "三\n")).toBe(true);
  const original = await readTextFile(store, STORY);
  await writeTextFilePreservingFormat(store, STORY, "四\n", original, original.hash);
  const readFile = store.readFile.bind(store);
  store.readFile = async (path) => (path.endsWith(".bak") ? Promise.reject(new Error("読み込めない（作り物）")) : readFile(path));
  expect(await wasSavedBefore({ store, fs, path: STORY }, "別の字\n")).toBe(true);
});
test("git を待ちきれない・読めないときは「保存していない」と言わない（合わせずに訊く）。待ちは全体で1つ", async () => {
  for (const broken of [async () => new Promise<never>(() => undefined), async () => Promise.reject(new Error("読み込めない（作り物）"))]) {
    const { backend, fs, store } = await setup();
    backend.readFile = broken;
    const started = Date.now();
    expect(await wasSavedBefore({ store, fs, path: STORY, until: Date.now() + 40 }, "別の字\n")).toBe(true);
    expect(Date.now() - started).toBeLessThan(400);
  }
});
test("git の読みが遅ければ、待ちすぎずに undefined（今までどおり訊く）", async () => {
  const { fs, store, oid, hash, backend } = await setup();
  await backend.writeFile(`/${STORY}`, utf8("GitHub\n"));
  backend.readFile = async () => new Promise(() => undefined);
  expect(await findDraftBase({ store, fs, path: STORY, hash, blob: oid, until: Date.now() + 20 })).toBeUndefined();
});
test("ハッシュの合わない物は返さない。どこにも無ければ undefined", async () => {
  const { fs, store, oid } = await setup();
  expect(await findDraftBase({ store, fs, path: STORY, hash: sha256Text("別の本文"), blob: oid })).toBeUndefined();
  expect(await findDraftBase({ store, fs, path: STORY, hash: sha256Text("別の本文"), blob: "0".repeat(40) })).toBeUndefined();
});
