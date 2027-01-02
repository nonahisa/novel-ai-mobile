import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { latestUnsentTime, readWorkSync, workRepo } from "../src/platform/workSync";
import { noteTouched } from "../src/platform/touchedPaths";
import { author } from "./support/fakeGitHub";
import { syncFlag } from "../src/app/workListView";

/** 作品の同期の状態（`src/platform/workSync.ts`。設計書 6章）。作品は作り物（`_確認用`）だけ */

type Fs = ReturnType<typeof createGitFs>;
const utf8 = (s: string) => new TextEncoder().encode(s);
const BASE = "/works";

async function write(fs: Fs, path: string, text: string): Promise<void> {
  const parts = path.split("/");
  let folder = BASE;
  for (const part of parts.slice(0, -1)) {
    folder = `${folder}/${part}`;
    await fs.promises.mkdir(folder).catch(() => undefined);
  }
  await fs.promises.writeFile(`${BASE}/${path}`, utf8(text));
}

async function repo(name: string, files: Record<string, string>) {
  const backend = new MemoryGitFsBackend(1_000);
  const fs = createGitFs(backend);
  await fs.promises.mkdir(BASE);
  await fs.promises.mkdir(`${BASE}/${name}`);
  const dir = `${BASE}/${name}`;
  await git.init({ fs, dir, defaultBranch: "main" });
  for (const [path, text] of Object.entries(files)) {
    await write(fs, `${name}/${path}`, text);
    await git.add({ fs, dir, filepath: path });
  }
  await git.commit({ fs, dir, message: "はじめ\n", author, committer: author });
  return fs;
}

describe("作品の同期の状態", () => {
  test("リポジトリは置き場の直下。書庫の中の作品はその中のフォルダー", () => {
    expect(workRepo("灯台守_確認用", BASE)).toEqual({ dir: "/works/灯台守_確認用", prefix: "" });
    expect(workRepo("書庫_確認用/港_確認用")).toEqual({ dir: "/書庫_確認用", prefix: "港_確認用/" });
  });

  test("git で持っていない作品は出さない（undefined）。そろっていれば送っていない話は無い", async () => {
    const fs = await repo("灯台守_確認用", { "本文/第1話.txt": "一\n" });
    await fs.promises.mkdir(`${BASE}/手元だけ_確認用`);
    expect(await readWorkSync(fs, "手元だけ_確認用", BASE)).toBeUndefined();
    expect(await readWorkSync(fs, "灯台守_確認用", BASE)).toEqual({ unsent: [], otherCount: 0 });
  });

  test("書き換えた・足した・消した話を数え、設定の変更は別に数える。書いた時刻も添える", async () => {
    const fs = await repo("灯台守_確認用", { "本文/第1話.txt": "一\n", "本文/第2話.txt": "二\n", "設定/characters.json": "{}\n" });
    await write(fs, "灯台守_確認用/本文/第1話.txt", "一。書き足した\n");
    await write(fs, "灯台守_確認用/本文/第3話.txt", "三\n");
    await fs.promises.unlink(`${BASE}/灯台守_確認用/本文/第2話.txt`);
    await write(fs, "灯台守_確認用/設定/characters.json", "{\"a\":1}\n");
    const state = await readWorkSync(fs, "灯台守_確認用", BASE);
    expect(state!.unsent.map((f) => [f.path, f.deleted])).toEqual([
      ["灯台守_確認用/本文/第1話.txt", false],
      ["灯台守_確認用/本文/第2話.txt", true],
      ["灯台守_確認用/本文/第3話.txt", false],
    ]);
    expect(state!.otherCount).toBe(1);
    expect(state!.unsent[0]!.mtimeMs).toEqual(expect.any(Number));
    expect(latestUnsentTime(state)).toBe(Math.max(state!.unsent[0]!.mtimeMs!, state!.unsent[2]!.mtimeMs!));
    expect(latestUnsentTime({ unsent: [], otherCount: 0 })).toBeUndefined();
  });

  test("別に残した内容は、残した数と消した数を分けて添える。話には数えない（D0389）", async () => {
    const side = (time: string) => `本文/第1話.conflict-2027-01-02-${time}.txt`;
    const fs = await repo("灯台守_確認用", { "本文/第1話.txt": "一\n", [side("0900")]: "前に残した\n", "設定/characters.json": "{}\n" });
    await write(fs, `灯台守_確認用/${side("1424")}`, "残した\n");
    await fs.promises.unlink(`${BASE}/灯台守_確認用/${side("0900")}`);
    await write(fs, "灯台守_確認用/設定/characters.json", "{\"a\":1}\n");
    expect(await readWorkSync(fs, "灯台守_確認用", BASE)).toEqual({ unsent: [], otherCount: 3, kept: { added: 1, removed: 1 } });
  });

  test("書き戻しの退避（.gitignore で外していなくても）は数えない", async () => {
    const fs = await repo("灯台守_確認用", { "本文/第1話.txt": "一\n" });
    await write(fs, "灯台守_確認用/本文/.novelai-recovery/a.bak", "前の本文\n");
    expect(await readWorkSync(fs, "灯台守_確認用", BASE)).toEqual({ unsent: [], otherCount: 0 });
  });

  test("同じ秒に同じ大きさで書き換えても、アプリが書いた話（名指しの控え）なら数える", async () => {
    const backend = new MemoryGitFsBackend(0); // 時計が進まない＝同じ秒
    const fs = createGitFs(backend);
    await fs.promises.mkdir(BASE);
    const dir = `${BASE}/灯台守_確認用`;
    await fs.promises.mkdir(dir);
    await git.init({ fs, dir, defaultBranch: "main" });
    await write(fs, "灯台守_確認用/本文/第1話.txt", "一つ目\n");
    await git.add({ fs, dir, filepath: "本文/第1話.txt" });
    await git.commit({ fs, dir, message: "はじめ\n", author, committer: author });
    await write(fs, "灯台守_確認用/本文/第1話.txt", "二つ目\n"); // 同じバイト数
    // isomorphic-git は大きさと時刻で見るので見落とす
    expect(await readWorkSync(fs, "灯台守_確認用", BASE)).toEqual({ unsent: [], otherCount: 0 });
    await noteTouched(fs, dir, "本文/第1話.txt");
    expect((await readWorkSync(fs, "灯台守_確認用", BASE))!.unsent.map((f) => f.path)).toEqual(["灯台守_確認用/本文/第1話.txt"]);
  });

  test("書庫の中の作品は、その作品の変更だけを数える", async () => {
    const fs = await repo("書庫_確認用", { "港_確認用/本文/第1話.txt": "港\n", "灯_確認用/本文/第1話.txt": "灯\n" });
    await write(fs, "書庫_確認用/港_確認用/本文/第1話.txt", "港。書き足した\n");
    expect((await readWorkSync(fs, "書庫_確認用/港_確認用", BASE))!.unsent.map((f) => f.path)).toEqual(["書庫_確認用/港_確認用/本文/第1話.txt"]);
    expect(await readWorkSync(fs, "書庫_確認用/灯_確認用", BASE)).toEqual({ unsent: [], otherCount: 0 });
  });
});

/** 統合の「台本の書式への変換」が残す写し。送るのは止めない（「ほかの変更」に数える）が、話には数えない（統合 1.16.0） */
describe("作品の直下の「以前のバージョン」は、送っていない話に数えない", () => {
  const COPY = "以前のバージョン/第1話（変換前 2026-12-10 0812）.txt";
  const RENAMED = "以前のバージョン/第1話 元の形.txt";

  for (const [shape, episode, config] of [
    ["本文フォルダーのある作品", "本文/第1話.txt", "{}"],
    ["原稿を直下に追加作品", "第1話.txt", "{}"],
    ["作品の設定が壊れていて読み込めない作品", "本文/第1話.txt", "{"],
  ] as const) {
    test(shape, async () => {
      for (const [repoName, prefix] of [["灯台守_確認用", ""], ["書庫_確認用", "港_確認用/"]] as const) {
        const fs = await repo(repoName, { [`${prefix}${episode}`]: "一\n", [`${prefix}.aiwriter/config.json`]: config });
        const root = `${repoName}/${prefix}`.replace(/\/$/, "");
        await write(fs, `${root}/${episode}`, "一。変換した\n");
        await write(fs, `${root}/${COPY}`, "一\n");
        await write(fs, `${root}/${RENAMED}`, "一\n");
        const state = await readWorkSync(fs, root, BASE);
        expect(state!.unsent.map((f) => f.path)).toEqual([`${root}/${episode}`]);
        expect(state!.otherCount).toBe(2);
      }
    });
  }
});

describe("同期の状態の印", () => {
  test("送っていない話の数・ほかの変更だけ・同期済み・git で持っていなければ出さない", () => {
    const file = { path: "灯台守_確認用/本文/第1話.txt", deleted: false };
    expect(syncFlag({ unsent: [file], otherCount: 2 })).toEqual({ text: "未送信の話：1", tone: "warn" });
    expect(syncFlag({ unsent: [], otherCount: 2 })).toEqual({ text: "未送信の変更：2", tone: "warn" });
    expect(syncFlag({ unsent: [], otherCount: 0, toAlign: 1 })).toEqual({ text: "送信が必要な話：1", tone: "warn" });
    expect(syncFlag({ unsent: [], otherCount: 0 })).toEqual({ text: "送信済み", tone: "ok" });
    expect(syncFlag(undefined)).toBeUndefined();
  });
  test("git で持っているのに数えられなければ「状態を読めません」（2026-12-04 作者の iPad で札が出ず、同期の画面へ入れなかった）", () => {
    expect(syncFlag("unreadable")).toEqual({ text: "状態を読み込めません", tone: "shu" });
    expect(syncFlag("unreadable", ["本文/第1話.txt", "本文/第2話.txt"])).toEqual({ text: "競合：2話", tone: "shu" });
  });
  test("取ってきた版と競合して、まだ選んでいない話があれば、それをいちばん先に出す（自動の取得で見つかったものも）", () => {
    const file = { path: "灯台守_確認用/本文/第1話.txt", deleted: false };
    expect(syncFlag({ unsent: [file], otherCount: 0 }, ["本文/第1話.txt", "本文/第2話.txt"])).toEqual({ text: "競合：2話", tone: "shu" });
    expect(syncFlag({ unsent: [], otherCount: 0 }, [])).toEqual({ text: "送信済み", tone: "ok" });
  });
});

/** 字数の記録（2026-11-20 夜 作者の答え「基準も記録のファイルに」）：基準を置き直しただけの記録は送っていない変更に数えない */
describe("字数の記録", () => {
  const stats = (days: unknown[], net: number) =>
    `${JSON.stringify({ schemaVersion: "1", deviceId: "phone1", days, baseline: { net, gross: net, fileCount: 1, conflictedCount: 0, measuredAt: "2026-11-20T10:00:00.000Z" } }, null, 2)}\n`;
  const day = { date: "2026-11-20", net: 12, gross: 12, saves: 1 };
  const PATH = "灯台守_確認用/.aiwriter/stats/phone1.json";

  test("基準だけを置き直した記録・初めて置いた基準は数えない。日の字数が変わった記録と壊れた記録は数える", async () => {
    const fs = await repo("灯台守_確認用", { "本文/第1話.txt": "一\n", ".aiwriter/stats/phone1.json": stats([day], 100) });
    await write(fs, PATH, stats([day], 250));
    expect(await readWorkSync(fs, "灯台守_確認用", BASE)).toEqual({ unsent: [], otherCount: 0 });
    await write(fs, PATH, stats([{ ...day, net: 30, gross: 30, saves: 2 }], 250));
    expect((await readWorkSync(fs, "灯台守_確認用", BASE))!.otherCount).toBe(1);
    await write(fs, PATH, "<<<<<<< 壊れた\n");
    expect((await readWorkSync(fs, "灯台守_確認用", BASE))!.otherCount).toBe(1);

    const fresh = await repo("灯台守_確認用", { "本文/第1話.txt": "一\n" });
    await write(fresh, PATH, stats([], 100));
    expect(await readWorkSync(fresh, "灯台守_確認用", BASE)).toEqual({ unsent: [], otherCount: 0 });
    await write(fresh, PATH, stats([day], 100));
    expect((await readWorkSync(fresh, "灯台守_確認用", BASE))!.otherCount).toBe(1);
  });
});

// 2026-12-04：.md の話も「送っていない話」に数える（作者の答え B〔.md を話として開く〕の残り。引継ぎ書 253章）。
// 何を話に数えるかは、話の一覧（`workScan.ts`）と同じ決まり：本文フォルダーの中の原稿だけ。設定・README・作品情報は数えない
describe("話に数えるもの（話の一覧と同じ決まり）", () => {
  test("本文の .md の話は送っていない話。設定の .md・.txt と作品の直下の README は、ほかの変更", async () => {
    const fs = await repo("灯台守_確認用", {
      "本文/第1話.md": "一\n",
      "設定/plot.md": "筋\n",
      "設定/メモ.txt": "メモ\n",
      "README.md": "説明\n",
    });
    await write(fs, "灯台守_確認用/本文/第1話.md", "一。書き足した\n");
    await write(fs, "灯台守_確認用/本文/第2話.md", "二\n");
    await write(fs, "灯台守_確認用/設定/plot.md", "筋を直した\n");
    await write(fs, "灯台守_確認用/設定/メモ.txt", "メモを直した\n");
    await write(fs, "灯台守_確認用/README.md", "説明を直した\n");
    const state = await readWorkSync(fs, "灯台守_確認用", BASE);
    expect(state!.unsent.map((f) => f.path)).toEqual(["灯台守_確認用/本文/第1話.md", "灯台守_確認用/本文/第2話.md"]);
    expect(state!.otherCount).toBe(3);
  });

  test("本文フォルダーが無く直下に話を置いた作品：直下の .md の話は数え、README と作品情報（about.txt）は数えない", async () => {
    const fs = await repo("灯台守_確認用", { "第1話.md": "一\n", "README.md": "説明\n", "about.txt": "【あらすじ】\n灯台の話\n" });
    await write(fs, "灯台守_確認用/第1話.md", "一。書き足した\n");
    await write(fs, "灯台守_確認用/README.md", "説明を直した\n");
    await write(fs, "灯台守_確認用/about.txt", "【あらすじ】\n灯台の話。直した\n");
    const state = await readWorkSync(fs, "灯台守_確認用", BASE);
    expect(state!.unsent.map((f) => f.path)).toEqual(["灯台守_確認用/第1話.md"]);
    expect(state!.otherCount).toBe(2);
  });

  test("作品の設定（.aiwriter/config.json）の本文フォルダーに従う。書庫の中の作品も", async () => {
    const fs = await repo("書庫_確認用", {
      "港_確認用/.aiwriter/config.json": JSON.stringify({ manuscriptDir: "原稿" }),
      "港_確認用/原稿/第1話.md": "一\n",
      "港_確認用/本文/下書き.md": "下書き\n",
    });
    await write(fs, "書庫_確認用/港_確認用/原稿/第1話.md", "一。書き足した\n");
    await write(fs, "書庫_確認用/港_確認用/本文/下書き.md", "下書きを直した\n");
    const state = await readWorkSync(fs, "書庫_確認用/港_確認用", BASE);
    expect(state!.unsent.map((f) => f.path)).toEqual(["書庫_確認用/港_確認用/原稿/第1話.md"]);
    expect(state!.otherCount).toBe(1);
  });
});
