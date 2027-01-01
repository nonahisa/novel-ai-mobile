import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { expect, test } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { crc32, listWorkFiles, missingStories, workZipName, zipWork } from "../src/platform/workZip";

/** 作品をまるごと ZIP にする（引継ぎ書 376章）。作品は作り物だけ */
const ROOT = "港の灯_確認用";
const utf8 = (text: string) => new TextEncoder().encode(text);
const NOW = new Date(2026, 11, 24, 21, 5, 8);

function work(): MemoryFileStore {
  const store = new MemoryFileStore();
  for (const [path, text] of [
    ["本文/001.txt", "灯がともった。\n"],
    ["本文/002.txt", ""],
    ["設定/plot.md", "# 筋\n"],
    [".aiwriter/config.json", "{}"],
    [".aiwriter/logs/a.log", "記録"],
    [".gitignore", "exports/\n"],
    [".git/HEAD", "ref"],
    ["本文/.novelai-recovery/001.txt.1.bak", "前の字"],
    ["本文/.tmp-1", "書きかけ"],
  ] as const)
    store.putExternally(`${ROOT}/${path}`, utf8(text));
  return store;
}
async function build(store: MemoryFileStore): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const part of zipWork((path) => store.readFile(`${ROOT}/${path}`), "港の灯", (await listWorkFiles(store, ROOT, 0)).files, NOW)) parts.push(part);
  return new Uint8Array(Buffer.concat(parts));
}

test("作品の中身が全部入り、開くと1字も変わらない。退避・作業用の物・一時ファイル・.git は入れない", async () => {
  expect(crc32(utf8("123456789"))).toBe(0xcbf43926);
  const opened = unzipSync(await build(work()));
  expect(Object.fromEntries(Object.entries(opened).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]))).toEqual({
    "港の灯/.aiwriter/config.json": "{}",
    "港の灯/.gitignore": "exports/\n",
    "港の灯/本文/001.txt": "灯がともった。\n",
    "港の灯/本文/002.txt": "",
    "港の灯/設定/plot.md": "# 筋\n",
  });
});
test("ふつうの道具（Python の zipfile）でも、壊れておらず、名前と日付が読める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "novelai-zip-"));
  try {
    const file = join(dir, "a.zip");
    writeFileSync(file, await build(work()));
    const script = "import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps([z.testzip(),[[i.filename,list(i.date_time)] for i in z.infolist()][-1]]))";
    let out: string;
    try {
      out = execFileSync("python", ["-I", "-c", script, file], { encoding: "utf8" });
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return; // Python の無い機械では、上の試験だけで見る
      throw error;
    }
    expect(JSON.parse(out)).toEqual([null, ["港の灯/設定/plot.md", [2026, 12, 24, 21, 5, 8]]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // 混んだ CI の機械では、Python が立ち上がるまでに5秒を越えることがある
}, 60_000);
test("1つでも読めなければ投げる。名前は題と日時", async () => {
  const store = work();
  const readFile = store.readFile.bind(store);
  store.readFile = async (path) => (path.endsWith("002.txt") ? Promise.reject(new Error("読み込めない（作り物）")) : readFile(path));
  await expect(build(store)).rejects.toThrow("読み込めないファイルがあるため、書き出していません（本文/002.txt）");
  expect(workZipName("港/灯?", NOW)).toBe("港灯_20261224-210508.zip");
});
test("空と返ったフォルダーは読み直し、それでも空なら名前を返す。ファイルが1つも無ければ投げる", async () => {
  const store = work();
  const listEntries = store.listEntries.bind(store);
  let times = 0;
  // 1度目だけ開けない
  store.listEntries = async (path) => (path === `${ROOT}/本文` && times++ === 0 ? [] : listEntries(path));
  expect(await listWorkFiles(store, ROOT, 0)).toMatchObject({ files: expect.arrayContaining(["本文/001.txt"]), empty: [] });
  store.listEntries = async (path) => (path === `${ROOT}/本文` ? [] : listEntries(path));
  const broken = await listWorkFiles(store, ROOT, 0);
  expect(broken.empty).toEqual(["本文"]);
  expect(broken.files.some((path) => path.startsWith("本文/"))).toBe(false);
  store.listEntries = async () => [];
  await expect(listWorkFiles(store, ROOT, 0)).rejects.toThrow("1つも見つからない");
});
test("濁点の多い長い題でも、端末の名前の長さに収まる", () => {
  expect(new TextEncoder().encode(workZipName("が".repeat(60), NOW).normalize("NFD")).length).toBeLessThanOrEqual(255);
});
test("話の一覧に在るのに入らない話を見つける（名前の濁点の書き方の違いは同じとみなす）", () => {
  const files = ["本文/001.txt", "本文/港が.txt".normalize("NFD")];
  expect(missingStories(ROOT, [`${ROOT}/本文/001.txt`, `${ROOT}/本文/港が.txt`], files)).toEqual([]);
  expect(missingStories(ROOT, [`${ROOT}/本文/002.txt`], files)).toEqual([`${ROOT}/本文/002.txt`]);
});
