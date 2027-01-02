import { describe, expect, test } from "vitest";
import { sideFileName } from "novel-ai-assistant/src/core/conflictFile";
import { deleteKept, isKeptPath, listKept, readKept, readKeptPath } from "../src/platform/keptFiles";
import { deletedLabel, keptDeleteQuestion, keptNotice, keptWhen, renderKeptList, renderKeptView } from "../src/app/keptScreen";
import { renderSyncScreen } from "../src/app/syncScreen";
import { keptHash, parseRoute } from "../src/app/shell";
import { scanWorkFolder } from "../src/platform/workScan";
import type { WorkSyncView } from "../src/platform/workSync";
import { MemoryFileStore } from "../src/platform/memoryFileStore";

const WORK = "灯台守_確認用";
const NOW = new Date(2027, 0, 2, 12, 0);
const store = async (files: Record<string, string>) => {
  const made = new MemoryFileStore();
  for (const [path, text] of Object.entries(files)) {
    await made.createDirectory(path.slice(0, path.lastIndexOf("/")));
    await made.writeFile(path, new TextEncoder().encode(text), { mode: "create" });
  }
  return made;
};

describe("残した内容の名前", () => {
  test("［両方残す］が作る名前から、元の話と日時を読む", () => {
    const first = sideFileName("第5話 がくや.txt", new Date(2027, 0, 2, 8, 59));
    const second = sideFileName("第5話 がくや.txt", new Date(2027, 0, 2, 8, 59), new Set([first]));
    expect(readKeptPath(`本文/${first}`)).toEqual({ path: `本文/${first}`, of: "本文/第5話 がくや.txt", when: { year: 2027, month: 1, day: 2, hour: 8, minute: "59" } });
    expect(keptWhen(readKeptPath(first), NOW)).toBe("1/2 8:59");
    expect(keptWhen(readKeptPath(second), NOW)).toBe("1/2 8:59（2）");
    expect(keptWhen(readKeptPath("第5話.conflict-2026-12-30-0905.txt"), NOW)).toBe("2026/12/30 9:05");
  });
  test("パソコンの古い形の名前は、日時なしで出す", () => {
    const old = readKeptPath("本文/第9話.conflict-origin_main.txt");
    expect(old).toEqual({ path: "本文/第9話.conflict-origin_main.txt", of: "本文/第9話.txt" });
    expect(keptWhen(old, NOW)).toBe("");
  });
  test("ふつうの話・隠したフォルダーの中は、残した内容ではない", () => {
    expect(isKeptPath("本文/第1話.txt")).toBe(false);
    expect(isKeptPath(".novelai-recovery/第1話.conflict-2027-01-02-0859.txt")).toBe(false);
  });
});

test("作品の中から探す。新しい物が先。話の数と字数には入らない", async () => {
  const s = await store({
    [`${WORK}/本文/第1話.txt`]: "一話。\n",
    [`${WORK}/本文/第1話.conflict-2027-01-01-0100.txt`]: "古い。\n",
    [`${WORK}/本文/第一章/第2話.conflict-2027-01-02-0859.txt`]: "新しい。\n",
    [`${WORK}/設定/覚え.conflict-2026-12-31-2300.md`]: "覚え。\n",
    [`${WORK}/.novelai-recovery/第1話.conflict-2027-01-02-0900.txt`]: "退避。\n",
  });
  expect((await listKept(s, WORK)).map((one) => one.path)).toEqual(["本文/第一章/第2話.conflict-2027-01-02-0859.txt", "本文/第1話.conflict-2027-01-01-0100.txt", "設定/覚え.conflict-2026-12-31-2300.md"]);
  expect((await scanWorkFolder(s, WORK)).stats.episodeCount).toBe(1);
  expect(await listKept(s, "無い作品")).toEqual([]);
});

test("読めないフォルダーは飛ばして、訳を渡す。無いフォルダーは訳に数えない", async () => {
  const s = await store({ [`${WORK}/本文/第1話.conflict-2027-01-01-0100.txt`]: "一。\n", [`${WORK}/設定/覚え.conflict-2026-12-31-2300.md`]: "覚え。\n" });
  const real = s.listEntries.bind(s);
  s.listEntries = async (path) => (path.endsWith("設定") ? Promise.reject(new Error("読み込めない（作り物）")) : real(path));
  const skipped: unknown[] = [];
  expect((await listKept(s, WORK, (error) => skipped.push(error))).map((one) => one.path)).toEqual(["本文/第1話.conflict-2027-01-01-0100.txt"]);
  expect(skipped).toHaveLength(1);
  await listKept(s, "無い作品", (error) => skipped.push(error));
  expect(skipped).toHaveLength(1);
});

test("削除の問い：送信していない物に「GitHub からも」と言わない。復元の一覧では、元の話の名前と日時で出す", () => {
  expect(keptDeleteQuestion(true)).toBe("残した内容を削除しますか？\nいまの話は変わりません。次の送信で、GitHub からも削除されます。");
  expect(keptDeleteQuestion(false)).toBe("残した内容を削除しますか？\nいまの話は変わりません。");
  expect(deletedLabel("本文/第1話.conflict-2027-01-02-0859.txt", NOW)).toBe("本文/第1話（別に残した内容　1/2 8:59）");
  expect(deletedLabel("本文/第2話.txt", NOW)).toBe("本文/第2話");
});

describe("削除", () => {
  const path = "本文/第1話.conflict-2027-01-02-0859.txt";
  const files = { [`${WORK}/本文/第1話.txt`]: "一話。\n", [`${WORK}/${path}`]: "残した。\n" };
  const read = async (s: MemoryFileStore, at: string) => new TextDecoder().decode(await s.readFile(`${WORK}/${at}`));

  test("残した内容だけを消す。いまの話は変わらず、端末の退避に写しが在る", async () => {
    const s = await store(files);
    const { kept, current } = await readKept(s, WORK, path);
    expect([kept.text, current?.text]).toEqual(["残した。\n", "一話。\n"]);
    expect(await deleteKept(s, WORK, path, kept)).toBe(true);
    expect(await listKept(s, WORK)).toEqual([]);
    expect(await read(s, "本文/第1話.txt")).toBe("一話。\n");
    const saved = (await s.listEntries(`${WORK}/本文/.novelai-recovery`)).map(([name]) => name);
    expect(await Promise.all(saved.map((name) => read(s, `本文/.novelai-recovery/${name}`)))).toEqual(["残した。\n"]);
  });
  test("見せたあとに中身が変わっていたら消さない", async () => {
    const s = await store(files);
    const { kept } = await readKept(s, WORK, path);
    await s.writeFile(`${WORK}/${path}`, new TextEncoder().encode("受信で変わった。\n"), { mode: "overwrite" });
    expect(await deleteKept(s, WORK, path, kept)).toBe(false);
    expect(await read(s, path)).toBe("受信で変わった。\n");
  });
  test("ふつうの話は、渡されても消さない", async () => {
    const s = await store(files);
    const { current } = await readKept(s, WORK, path);
    expect(await deleteKept(s, WORK, "本文/第1話.txt", current!)).toBe(false);
    expect(await read(s, "本文/第1話.txt")).toBe("一話。\n");
  });
});

describe("画面", () => {
  const kept = [readKeptPath("本文/第5話 <がくや>.conflict-2027-01-02-0859.txt")];
  const content = (text: string) => ({ text }) as never;
  test("同期の画面：競合の下、未送信の話の上に並べる。無ければ何も出さない", () => {
    const state = { unsent: [{ path: `${WORK}/本文/第5話.txt`, deleted: false }], otherCount: 0 };
    const html = renderSyncScreen(WORK, state, "ready", [{ path: "本文/第6話.txt" }], false, undefined, kept);
    const at = ["競合：1話", "別に残した内容：1", "未送信の話：1"].map((text) => html.indexOf(text));
    expect(at.every((one) => one > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const one of [{ unsent: [], otherCount: 0 }, "unreadable"] satisfies WorkSyncView[]) expect(renderSyncScreen(WORK, one, "ready", [], false, undefined, kept)).toContain("別に残した内容：1");
    expect(renderKeptList(WORK, [], NOW)).toBe("");
    expect(renderKeptList(WORK, kept, NOW)).toContain("第5話 &lt;がくや&gt;");
  });
  test("読む画面：違う行に色。元の話が無ければそう言い、残した内容に色を付けない。編集部の作品では［削除］を出さない", () => {
    expect(renderKeptView({ kept: content("同じ\n違う"), current: content("同じ\nいま") }, "kept", true).match(/cf-diff/g)).toHaveLength(1);
    const alone = renderKeptView({ kept: content("同じ\n違う") }, "kept", false);
    expect(alone).not.toContain("cf-diff");
    expect(alone).not.toContain("data-kept-delete");
    const missing = renderKeptView({ kept: content("同じ") }, "current", true);
    expect(missing).toContain("元の話が見つかりません");
    expect(missing).not.toContain("data-kept-copy");
  });
  test("いまの話を読めないときは、「見つかりません」と言わない", async () => {
    const path = "本文/第1話.conflict-2027-01-02-0859.txt";
    const s = await store({ [`${WORK}/${path}`]: "残した。\n" });
    expect(await readKept(s, WORK, path)).toEqual({ kept: expect.objectContaining({ text: "残した。\n" }) });
    const read = s.readFile.bind(s);
    s.readFile = async (at) => {
      if (at.endsWith("第1話.txt")) throw new Error("一時的に読めない");
      return read(at);
    };
    const content = await readKept(s, WORK, path);
    expect(content.unreadable).toBe(true);
    expect(renderKeptView(content, "current", true)).toContain("いまの話を読み込めませんでした");
  });
  test("［両方残す］の知らせ：別の作品の話なら、作品の名前を添える", () => {
    expect(keptNotice()).toBe("GitHub の内容は「別に残した内容」に保存しました");
    expect(keptNotice("港町")).toBe("GitHub の内容は、作品「港町」の「別に残した内容」に保存しました");
  });
  test("開く場所：残した内容だけを指せる", () => {
    const path = "本文/第5話 がくや.conflict-2027-01-02-0859.txt";
    expect(parseRoute(keptHash(WORK, path))).toEqual({ kind: "kept", root: WORK, path });
    const odd = "本文/100%41#1.conflict-2027-01-02-0859.md";
    expect(parseRoute(keptHash("書庫/作品", odd))).toEqual({ kind: "kept", root: "書庫/作品", path: odd });
    for (const wrong of ["本文/第5話.txt", "../x.conflict-2027-01-02-0859.txt", ".git/x.conflict-1.txt"]) expect(parseRoute(keptHash(WORK, wrong)).kind).toBe("tab");
  });
});
