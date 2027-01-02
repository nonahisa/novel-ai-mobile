import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { listWorkFiles, zipWork } from "../src/platform/workZip";
import { isOtherWork, openWorkZip, planFromZip, readZipEntry, type ZipSource } from "../src/platform/workZipRead";

/** ［書き出す（ZIP）］の ZIP を読む（記録 446章）。作品は作り物だけ */
const ROOT = "minato";
const utf8 = (text: string) => new TextEncoder().encode(text);
const NOW = new Date(2026, 11, 30, 14, 20, 4);
const lost = (path: string, was?: string[]) => ({ path, at: 0, chars: 0, ...(was ? { was } : {}) });
const sourceOf = (bytes: Uint8Array, name = "港の灯_20261230-142004.zip"): ZipSource => ({ name, size: bytes.length, read: async (from, to) => bytes.slice(from, to) });
const FILES = {
  ".aiwriter/config.json": JSON.stringify({ workTitle: "港の灯", createdAt: "2026-12-01T00:00:00.000Z" }),
  "本文/第1話 手紙.txt": "手紙が届いた。\n",
  "本文/第2話 灯台の朝.txt": "朝になった。\n",
  "本文/第3話 ガス灯.txt": "桟橋の板は、朝になると鳴る。\n",
  "設定/plot.md": "# 筋\n",
};
function work(files: Record<string, string> = FILES): MemoryFileStore {
  const store = new MemoryFileStore();
  for (const [path, text] of Object.entries(files)) store.putExternally(`${ROOT}/${path}`, utf8(text));
  return store;
}
async function exported(store = work()): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const part of zipWork((path) => store.readFile(`${ROOT}/${path}`), "港の灯", (await listWorkFiles(store, ROOT, 0)).files, NOW)) parts.push(part);
  return new Uint8Array(Buffer.concat(parts));
}
const packed = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, utf8(text)])), { level: 9 });

test("自分の ZIP から、見つからない話だけを取り出す。今ある話は比べるだけ", async () => {
  const zip = await openWorkZip(sourceOf(await exported()));
  expect(zip).toMatchObject({ title: "港の灯", createdAt: "2026-12-01T00:00:00.000Z", when: NOW.getTime() });
  const { ["本文/第3話 ガス灯.txt"]: _gone, ...left } = FILES;
  const store = work({ ...left, "本文/第2話 灯台の朝.txt": "朝になった。書き足した。\n" });
  const plan = await planFromZip(store, ROOT, zip, [lost("本文/第3話 ガス灯.txt".normalize("NFD")), lost("本文/第9話.txt")]);
  expect(plan.found.map(({ chars }) => chars)).toEqual([14]);
  expect(plan.absent.map(({ path }) => path)).toEqual(["本文/第9話.txt"]);
  expect(plan.present).toEqual([{ path: "本文/第1話 手紙.txt", same: true }, { path: "本文/第2話 灯台の朝.txt", same: false }]);
  expect(plan.stories).toBe(3);
  expect(new TextDecoder().decode(await readZipEntry(zip.source, plan.found[0]!.entry))).toBe(FILES["本文/第3話 ガス灯.txt"]);
});

test("名前を変える前の ZIP からも見つける", async () => {
  const zip = await openWorkZip(sourceOf(await exported()));
  const plan = await planFromZip(work({ ".aiwriter/config.json": "{}" }), ROOT, zip, [lost("本文/第3話 夜.txt", ["本文/第3話 ガス灯.txt"])]);
  expect(plan.found.map(({ story }) => story.path)).toEqual(["本文/第3話 夜.txt"]);
});

test("パソコンで固め直した（圧縮した）ZIP も読む。Mac が足す物は数えない", async () => {
  const files = Object.fromEntries(Object.entries(FILES).map(([path, text]) => [`港の灯/${path}`, path.startsWith("本文") ? text.repeat(200) : text]));
  const zip = await openWorkZip(sourceOf(packed({ ...files, "__MACOSX/港の灯/._x": "x", "港の灯/.DS_Store": "x" })));
  const entry = zip.entries.get("本文/第3話 ガス灯.txt")!;
  expect(entry.packed).toBeLessThan(entry.size);
  expect(new TextDecoder().decode(await readZipEntry(zip.source, entry))).toBe(FILES["本文/第3話 ガス灯.txt"].repeat(200));
});

test("投稿サイトのバックアップ・外を指す名前・壊れた物・ZIP でない物は、訳を言って断る", async () => {
  await expect(openWorkZip(sourceOf(packed({ "第1話.txt": "a", "about.txt": "b" })))).rejects.toThrow("書き出す（ZIP）");
  await expect(openWorkZip(sourceOf(packed({ "作品/第1話.txt": "a" })))).rejects.toThrow("書き出す（ZIP）");
  await expect(openWorkZip(sourceOf(packed({ "作品/.aiwriter/config.json": "{}", "作品/../外.txt": "a" })))).rejects.toThrow("外を指す");
  await expect(openWorkZip(sourceOf(utf8("ただの文")))).rejects.toThrow("読み込めません");
  const bytes = await exported();
  await expect(openWorkZip(sourceOf(bytes.slice(0, bytes.length - 40)))).rejects.toThrow("読み込めません");
  // 1字だけ変わった話は、渡さない
  const bent = bytes.slice();
  const at = Buffer.from(bent).indexOf(Buffer.from("桟橋", "utf8"));
  bent[at] = bent[at]! ^ 1;
  const zip = await openWorkZip(sourceOf(bent));
  await expect(readZipEntry(zip.source, zip.entries.get("本文/第3話 ガス灯.txt")!)).rejects.toThrow("破損しています");
});

test("別の作品の ZIP を見分ける。題の変更・作り直しでは、別の作品と言わない", () => {
  const mine = { title: "港の灯", createdAt: "a" };
  expect(isOtherWork({ title: "山の道", createdAt: "b" }, mine)).toBe(true);
  expect(isOtherWork({ title: "山の道" }, mine)).toBe(true);
  expect(isOtherWork({ title: "前の題", createdAt: "a" }, mine)).toBe(false);
  expect(isOtherWork({ title: "港の灯", createdAt: "b" }, mine)).toBe(false);
});
