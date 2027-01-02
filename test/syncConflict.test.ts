import { FileChangedError } from "../src/platform/fileStore";
import "../src/platform/bufferShim";
import iconv from "iconv-lite";
import git, { Errors } from "isomorphic-git";
import { describe, expect, test, vi } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import {
  applyConflictChoice,
  applyConflictText,
  integrateIncoming,
  hasIncoming,
  planIncoming,
  readConflict,
  type IncomingPlan,
} from "../src/platform/syncConflict";
import { collectChanges, pushWork } from "../src/platform/workPush";
import { restoreDeleted } from "../src/platform/restoreDeleted";
import { createAutoSave } from "../src/app/autoSave";
import { RECOVERY_DIRECTORY_NAME, readTextFile } from "../src/platform/textFile";
import { steadyGitFsOptions } from "./support/steadyGitFs";
import { FakeGitHub, author } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";

/**
 * 同期の食い違いの扱い（`src/platform/syncConflict.ts`。設計書 6章）。
 *
 * 手元のリポジトリに「祖先」の版を作り、あちらの版は同じリポジトリに書いて
 * `refs/remotes/origin/main` に置く（取ってきたあとの状態）。こちらは作業の木を書き換えて作る。
 */

type Fs = ReturnType<typeof createGitFs>;
type Content = string | Uint8Array;

const utf8 = (s: string) => new TextEncoder().encode(s);
const sjis = (s: string) => new Uint8Array(iconv.encode(s, "shift_jis"));
const WORK = "works/作品_確認用";
const LEDGER = "設定/投稿状態.json";
function ledgerText(posts: unknown[], sites: unknown[] = [{ site: "kakuyomu", newEpisodeUrl: "https://kakuyomu.jp/my/works/1177354054/episodes/new" }, { site: "narou", newEpisodeUrl: "https://syosetu.com/usernovelmanage/ziwaiinput/ncode/123/" }]): string {
  return `${JSON.stringify({ schemaVersion: "1", sites, posts, rankings: [] }, null, 2)}\n`;
}
const DIR = `/${WORK}`;

const start: Record<string, Content> = {
  ".gitignore": ".novelai-recovery/\n",
  "本文/第1話.txt": "吾輩は猫である。\n名前はまだ無い。\n",
  "本文/第2話.txt": "どこで生れたか\n",
  "本文/第3話.txt": sjis("とんと見当がつかぬ。\r\n"),
  "設定/characters.json": "{}\n",
  [LEDGER]: ledgerText([{ episodePath: "本文/2026-11-01_灯台.txt", site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z" }]),
};

async function writeWork(fs: Fs, path: string, content: Content): Promise<void> {
  const parts = path.split("/");
  let folder = DIR;
  for (const part of parts.slice(0, -1)) {
    folder = `${folder}/${part}`;
    await fs.promises.mkdir(folder).catch(() => undefined);
  }
  await fs.promises.writeFile(`${DIR}/${path}`, typeof content === "string" ? utf8(content) : content);
}

async function readWork(fs: Fs, path: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array((await fs.promises.readFile(`${DIR}/${path}`)) as Uint8Array);
  } catch {
    return undefined;
  }
}

const textOf = (bytes: Uint8Array | undefined) => (bytes ? new TextDecoder().decode(bytes) : undefined);

async function setup(msPerWrite = 1_000) {
  const backend = new MemoryGitFsBackend(msPerWrite);
  const fs = createGitFs(backend, steadyGitFsOptions());
  const store = new GitFsFileStore(backend);
  await fs.promises.mkdir("/works");
  await fs.promises.mkdir(DIR);
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  for (const [path, content] of Object.entries(start)) {
    await writeWork(fs, path, content);
    await git.add({ fs, dir: DIR, filepath: path });
  }
  const base = await git.commit({ fs, dir: DIR, message: "はじめ\n", author, committer: author });

  /** あちらの版を作って、取ってきたことにする（null は消した） */
  const theirs = async (changes: Record<string, Content | null>, parent = base): Promise<string> => {
    const flat = new Map<string, string>();
    const walk = async (tree: string, prefix: string) => {
      for (const entry of (await git.readTree({ fs, dir: DIR, oid: tree })).tree) {
        if (entry.type === "tree") await walk(entry.oid, `${prefix}${entry.path}/`);
        else flat.set(prefix + entry.path, entry.oid);
      }
    };
    await walk((await git.readCommit({ fs, dir: DIR, oid: base })).commit.tree, "");
    for (const [path, content] of Object.entries(changes)) {
      if (content === null) flat.delete(path);
      else flat.set(path, await git.writeBlob({ fs, dir: DIR, blob: typeof content === "string" ? utf8(content) : content }));
    }
    const writeTree = async (prefix: string): Promise<string> => {
      const names = new Map<string, string | undefined>();
      for (const [path, oid] of flat) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const slash = rest.indexOf("/");
        names.set(slash < 0 ? rest : rest.slice(0, slash), slash < 0 ? oid : undefined);
      }
      const tree = [];
      for (const [name, oid] of names) {
        tree.push(
          oid
            ? { mode: "100644", path: name, oid, type: "blob" as const }
            : { mode: "040000", path: name, oid: await writeTree(`${prefix}${name}/`), type: "tree" as const }
        );
      }
      return git.writeTree({ fs, dir: DIR, tree });
    };
    const commit = await git.writeCommit({
      fs,
      dir: DIR,
      commit: { message: "パソコンで書いた\n", tree: await writeTree(""), parent: [parent], author, committer: author },
    });
    await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: commit, force: true });
    return commit;
  };

  const io = { fs, dir: DIR, store, storeDir: WORK };
  /** こちらの版を1つ進める */
  const commitAll = async (files: Record<string, Content>): Promise<string> => {
    for (const [path, content] of Object.entries(files)) {
      await writeWork(fs, path, content);
      await git.add({ fs, dir: DIR, filepath: path });
    }
    return git.commit({ fs, dir: DIR, message: "足した\n", author, committer: author });
  };
  return { backend, fs, store, base, theirs, io, commitAll };
}

const kinds = (plan: IncomingPlan) => Object.fromEntries(plan.entries.map((entry) => [entry.path, entry.kind]));

describe("話ごとに分ける", () => {
  test("こちらだけ・あちらだけ・同じ・競合（消した場合も）を分ける", async () => {
    const { fs, theirs, io } = await setup();
    await theirs({
      "本文/第1話.txt": "吾輩は猫である。\n名前はもう有る。\n",
      "本文/第2話.txt": "生れはパソコン\n",
      "本文/第4話.txt": "新しい話\n",
      "本文/第3話.txt": null,
    });
    await writeWork(fs, "本文/第2話.txt", "生れはパソコン\n"); // 同じに変えた
    await writeWork(fs, "本文/第3話.txt", sjis("とんと見当がつかぬ。書き足した。\r\n")); // あちらは消した
    await writeWork(fs, "設定/characters.json", '{"a":1}\n'); // こちらだけ
    const plan = await planIncoming(io);
    expect(kinds(plan)).toEqual({
      "本文/第1話.txt": "theirs_only",
      "本文/第2話.txt": "same",
      "本文/第3話.txt": "conflict",
      "本文/第4話.txt": "theirs_only",
      "設定/characters.json": "ours_only",
    });
    expect(plan.undecided.map((entry) => entry.path)).toEqual(["本文/第3話.txt"]);
    expect(plan.conflicts[0]).toMatchObject({ theirs: null });
  });

  test("こちらで話の名前を変え（サブタイトル案。2026-11-21）、あちらが古い名前の話を直したら、競合として見せる（あちらの直しを黙って落とさない）", async () => {
    const { fs, theirs, io } = await setup();
    await theirs({ "本文/第2話.txt": "どこで生れたか、パソコンで書き足した\n" });
    await writeWork(fs, "本文/第2話_生れ.txt", "どこで生れたか\n");
    await fs.promises.unlink(`${DIR}/本文/第2話.txt`);
    const plan = await planIncoming(io);
    expect(kinds(plan)).toMatchObject({ "本文/第2話.txt": "conflict", "本文/第2話_生れ.txt": "ours_only" });
    expect(plan.undecided.map((entry) => entry.path)).toEqual(["本文/第2話.txt"]);
  });

  test("あちらの版が手元と同じなら、何も無い", async () => {
    const { base, io } = await setup();
    expect(await planIncoming({ ...io, theirs: base })).toMatchObject({ entries: [], conflicts: [] });
  });

  test("同じ秒に同じ大きさで書き換えた話も、中身を読んで競合と見分ける（黙って上書きしない）", async () => {
    const { fs, theirs, io } = await setup(0);
    await theirs({ "本文/第2話.txt": "生れはパソコン\n" });
    await writeWork(fs, "本文/第2話.txt", "どこで死んだか\n"); // 同じバイト数
    expect(await git.statusMatrix({ fs, dir: DIR, filepaths: ["本文/第2話.txt"] })).toEqual([["本文/第2話.txt", 1, 1, 1]]);
    const plan = await planIncoming(io);
    expect(kinds(plan)).toEqual({ "本文/第2話.txt": "conflict" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "conflicts" });
    expect(textOf(await readWork(fs, "本文/第2話.txt"))).toBe("どこで死んだか\n");
  });
});

describe("取り込む", () => {
  test("こちらに変更が無ければ早送り：作業の木と HEAD があちらの版になり、送っていない話は0", async () => {
    const { fs, theirs, io } = await setup();
    const remote = await theirs({ "本文/第1話.txt": "直した\n", "本文/第3話.txt": null, "本文/章2/第5話.txt": "五\n" });
    const result = await integrateIncoming(io);
    expect(result).toMatchObject({ kind: "integrated", head: remote, fastForward: true, kept: [] });
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(remote);
    expect(textOf(await readWork(fs, "本文/第1話.txt"))).toBe("直した\n");
    expect(await readWork(fs, "本文/第3話.txt")).toBeUndefined();
    expect(textOf(await readWork(fs, "本文/章2/第5話.txt"))).toBe("五\n");
    expect(await collectChanges(fs, DIR)).toEqual([]);
    expect(await integrateIncoming(io)).toEqual({ kind: "up_to_date" });
  });

  test("こちらだけ変えた話は残したまま、あちらだけ変えた話を取り込み、続けて送れる", async () => {
    const { fs, base, theirs, io } = await setup();
    const remote = await theirs({ "本文/第1話.txt": "パソコンで直した\n" });
    await writeWork(fs, "本文/第2話.txt", "スマホで書き足した\n");
    const result = await integrateIncoming(io);
    expect(result).toMatchObject({ kind: "integrated", fastForward: false, taken: ["本文/第1話.txt"], kept: ["本文/第2話.txt"] });
    expect((await collectChanges(fs, DIR)).map((change) => change.path)).toEqual(["本文/第2話.txt"]);

    // 偽の GitHub にも同じ2つの版を写して、送る
    const gh = new FakeGitHub();
    await gh.fs.promises.mkdir(gh.dir);
    await git.init({ fs: gh.fs, dir: gh.dir, defaultBranch: "main" });
    await copyObjects(fs, gh.fs, gh.dir, remote);
    gh.head = remote;
    expect(base).not.toBe(remote);
    const pushed = await pushWork({
      fs,
      dir: DIR,
      owner: "nonahisa",
      repo: "作品_確認用",
      branch: "main",
      token: "tkn",
      message: "スマホで書いた",
      author: { name: "作者", email: "author@example.invalid" },
      adopt: async (commit) => copyObjects(gh.fs, fs, DIR, commit),
      fetcher: gh.fetch,
      apiBase: "https://api.test",
    });
    expect(pushed).toMatchObject({ kind: "pushed", adopted: true });
    const files = await gh.files();
    expect(files["本文/第1話.txt"]).toBe("パソコンで直した\n");
    expect(files["本文/第2話.txt"]).toBe("スマホで書き足した\n");
  });

  test("索引をそろえる途中で調べに失敗して止まっても、もう一度受信すればそろい、そのあとの話を送れる", async () => {
    const { backend, fs, base, theirs, io } = await setup();
    const remote = await theirs({ "本文/第1話.txt": "パソコンで直した\n", "本文/第2話.txt": "この端末も\n", "本文/第5話.txt": "五\n" });
    const stat = backend.stat.bind(backend);
    let broken = false;
    backend.stat = async (path) => {
      if (broken && path.endsWith("本文/第2話.txt")) throw new Error("端末の部品の失敗");
      return stat(path);
    };
    // 話を書き終えたところから、調べが失敗しはじめる
    await expect(integrateIncoming({ ...io, timing: (stage) => void (broken ||= stage.startsWith("書き込み")) })).rejects.toThrow("端末の部品の失敗");
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(base);
    broken = false;
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", head: remote });
    expect(await collectChanges(fs, DIR)).toEqual([]);

    const gh = new FakeGitHub();
    await gh.fs.promises.mkdir(gh.dir);
    await git.init({ fs: gh.fs, dir: gh.dir, defaultBranch: "main" });
    await copyObjects(fs, gh.fs, gh.dir, remote);
    gh.head = remote;
    await writeWork(fs, "本文/第3話.txt", "スマホで書いた\n");
    const pushed = await pushWork({
      fs,
      dir: DIR,
      owner: "nonahisa",
      repo: "作品_確認用",
      branch: "main",
      token: "tkn",
      message: "スマホで書いた",
      author: { name: "作者", email: "author@example.invalid" },
      adopt: async (commit) => copyObjects(gh.fs, fs, DIR, commit),
      fetcher: gh.fetch,
      apiBase: "https://api.test",
    });
    expect(pushed).toMatchObject({ kind: "pushed", adopted: true });
  });

  test("競合が残っているあいだは何も動かさず、送ると「向こうが先」のまま", async () => {
    const { fs, base, theirs, io } = await setup();
    const remote = await theirs({ "本文/第1話.txt": "パソコン\n", "本文/第2話.txt": "GitHubだけ\n" });
    await writeWork(fs, "本文/第1話.txt", "スマホ\n");
    expect(await integrateIncoming(io)).toMatchObject({ kind: "conflicts" });
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(base);
    expect(textOf(await readWork(fs, "本文/第1話.txt"))).toBe("スマホ\n");
    expect(textOf(await readWork(fs, "本文/第2話.txt"))).toBe("どこで生れたか\n");

    const gh = new FakeGitHub();
    await gh.fs.promises.mkdir(gh.dir);
    await git.init({ fs: gh.fs, dir: gh.dir, defaultBranch: "main" });
    await copyObjects(fs, gh.fs, gh.dir, remote);
    gh.head = remote;
    const pushed = await pushWork({
      fs,
      dir: DIR,
      owner: "nonahisa",
      repo: "作品_確認用",
      branch: "main",
      token: "tkn",
      message: "スマホ",
      author: { name: "作者", email: "author@example.invalid" },
      fetcher: gh.fetch,
      apiBase: "https://api.test",
    });
    expect(pushed).toEqual({ kind: "behind", remoteHead: remote });
  });
});

describe("競合を選ぶ", () => {
  async function conflicted() {
    const ctx = await setup();
    await ctx.theirs({
      "本文/第1話.txt": "吾輩は猫である。\n名前はパソコンで付けた。\n",
      "本文/第3話.txt": sjis("とんと見当がつかぬ。パソコン。\r\n"),
      "設定/characters.json": '{"b":2}\n',
    });
    await writeWork(ctx.fs, "本文/第1話.txt", "吾輩は猫である。\n名前はスマホで付けた。\n");
    await writeWork(ctx.fs, "本文/第3話.txt", sjis("とんと見当がつかぬ。スマホ。\r\n"));
    await writeWork(ctx.fs, "設定/characters.json", '{"a":1}\n');
    return ctx;
  }

  test("選ぶための材料に、両方と祖先の中身が入る。JSON には［両方残す］を出さない", async () => {
    const { io } = await conflicted();
    const material = await readConflict({ ...io, path: "本文/第3話.txt" });
    expect(material).toMatchObject({
      ours: { exists: true, text: "とんと見当がつかぬ。スマホ。\n", content: { encoding: "shift_jis", eol: "\r\n" } },
      theirs: { exists: true, text: "とんと見当がつかぬ。パソコン。\n" },
      base: { exists: true, text: "とんと見当がつかぬ。\n" },
      choices: ["ours", "theirs", "both"],
    });
    expect((await readConflict({ ...io, path: "設定/characters.json" }))?.choices).toEqual(["ours", "theirs"]);
    expect(await readConflict({ ...io, path: "本文/第2話.txt" })).toBeUndefined();
  });

  test("［あちら］は原稿をあちらの文にする（Shift_JIS・CRLF のまま、バイトまで同じ）", async () => {
    const { fs, io } = await conflicted();
    const material = (await readConflict({ ...io, path: "本文/第3話.txt" }))!;
    expect(await applyConflictChoice({ ...io, material, choice: "theirs" })).toEqual({ ok: true, choice: "theirs", exact: true });
    expect([...(await readWork(fs, "本文/第3話.txt"))!]).toEqual([...sjis("とんと見当がつかぬ。パソコン。\r\n")]);
    const plan = await planIncoming(io);
    expect(kinds(plan)["本文/第3話.txt"]).toBe("same");
  });

  test("［こちら］は原稿を変えずに控え、全部選んだら取り込む。こちらの文は送っていない話になる", async () => {
    const { fs, io } = await conflicted();
    for (const path of ["本文/第1話.txt", "本文/第3話.txt", "設定/characters.json"]) {
      const material = (await readConflict({ ...io, path }))!;
      expect(await applyConflictChoice({ ...io, material, choice: "ours" })).toEqual({ ok: true, choice: "ours" });
    }
    expect(textOf(await readWork(fs, "本文/第1話.txt"))).toBe("吾輩は猫である。\n名前はスマホで付けた。\n");
    expect((await planIncoming(io)).undecided).toEqual([]);
    const result = await integrateIncoming(io);
    expect(result).toMatchObject({ kind: "integrated", fastForward: false });
    expect((await collectChanges(fs, DIR)).map((change) => change.path)).toEqual([
      "本文/第1話.txt",
      "本文/第3話.txt",
      "設定/characters.json",
    ]);
    // 控えは片付く
    await expect(fs.promises.stat(`${DIR}/.git/novelai-conflict-choices.json`)).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("［両方残す］はあちらの文を本体と同じ名前の別ファイルへ、こちらと同じ文字コード・改行で残す", async () => {
    const { fs, store, io } = await conflicted();
    const material = (await readConflict({ ...io, path: "本文/第3話.txt" }))!;
    const now = new Date(2026, 10, 16, 9, 5);
    // 同じ名前があれば -2 を付ける（本体の sideFileName）
    await store.writeFile(`${WORK}/本文/第3話.conflict-2026-11-16-0905.txt`, utf8("前の写し\n"), { mode: "create" });
    const result = await applyConflictChoice({ ...io, material, choice: "both", now });
    expect(result).toEqual({ ok: true, choice: "both", sidePath: "本文/第3話.conflict-2026-11-16-0905-2.txt" });
    expect([...(await readWork(fs, "本文/第3話.conflict-2026-11-16-0905-2.txt"))!]).toEqual([...sjis("とんと見当がつかぬ。パソコン。\r\n")]);
    expect([...(await readWork(fs, "本文/第3話.txt"))!]).toEqual([...sjis("とんと見当がつかぬ。スマホ。\r\n")]);
    expect(textOf(await readWork(fs, "本文/第3話.conflict-2026-11-16-0905.txt"))).toBe("前の写し\n");
    expect((await planIncoming(io)).conflicts.find((entry) => entry.path === "本文/第3話.txt")?.decision).toBe("both");
  });

  /** その道だけ、在るのに読めない（端末の一時の失敗） */
  const unreadable = (fs: Fs, path: string, times = Infinity) => {
    const real = fs.promises.readFile.bind(fs.promises);
    return vi.spyOn(fs.promises, "readFile").mockImplementation((async (...args: Parameters<typeof real>) => {
      if (args[0] === `${DIR}/${path}` && times-- > 0) throw new Error("読み込めない（作り物）");
      return real(...args);
    }) as typeof fs.promises.readFile);
  };

  test("先に選んだ分の控えを読めない回は、選ばずに止める（先に選んだ話が「まだ選んでいない」に戻らない・別ファイルも作らない。引継ぎ書 392章）", async () => {
    const { fs, store, io } = await conflicted();
    const first = (await readConflict({ ...io, path: "本文/第1話.txt" }))!;
    expect((await applyConflictChoice({ ...io, material: first, choice: "ours" })).ok).toBe(true);
    const third = (await readConflict({ ...io, path: "本文/第3話.txt" }))!;
    const before = await store.listFiles(`${WORK}/本文`);
    const broken = unreadable(fs, ".git/novelai-conflict-choices.json");
    await expect(applyConflictChoice({ ...io, material: third, choice: "both" })).rejects.toThrow("読み込めない");
    broken.mockRestore();
    expect(await store.listFiles(`${WORK}/本文`)).toEqual(before);
    const decision = async (path: string) => (await planIncoming(io)).conflicts.find((entry) => entry.path === path)?.decision;
    expect(await decision("本文/第1話.txt")).toBe("ours");
    expect(await decision("本文/第3話.txt")).toBeUndefined();
  });

  test("在るのに読めない話を「こちらで消した」と数えない（調べを投げて、何も動かさない。引継ぎ書 392章）", async () => {
    const { fs, io } = await conflicted();
    // 1回だけ読めない（ずっと読めなければ、こちらの変更を数える所が先に投げる）
    const broken = unreadable(fs, "本文/第1話.txt", 1);
    await expect(planIncoming(io)).rejects.toThrow("読み込めない");
    broken.mockRestore();
    expect((await planIncoming(io)).conflicts.find((entry) => entry.path === "本文/第1話.txt")?.ours).not.toBeNull();
  });

  test("［両方残す］で写しを作ったあと、選んだことの控えに失敗しても、選び直したときに同じ内容は増えない", async () => {
    const { fs, store, io } = await conflicted();
    const choose = async (minute: number) => applyConflictChoice({ ...io, material: (await readConflict({ ...io, path: "本文/第3話.txt" }))!, choice: "both", now: new Date(2027, 0, 2, 8, minute) });
    const sides = async () => (await store.listFiles(`${WORK}/本文`)).filter((name) => name.includes(".conflict-"));
    const real = fs.promises.writeFile.bind(fs.promises);
    const broken = vi.spyOn(fs.promises, "writeFile").mockImplementation((async (...args: Parameters<typeof real>) => {
      if (String(args[0]).endsWith("novelai-conflict-choices.json")) throw new Error("書けない（作り物）");
      return real(...args);
    }) as typeof fs.promises.writeFile);
    await expect(choose(59)).rejects.toThrow("書けない");
    broken.mockRestore();
    expect(await sides()).toEqual(["第3話.conflict-2027-01-02-0859.txt"]);
    expect(await choose(5)).toEqual({ ok: true, choice: "both", sidePath: "本文/第3話.conflict-2027-01-02-0859.txt" });
    expect(await sides()).toEqual(["第3話.conflict-2027-01-02-0859.txt"]);
  });

  test("同じ中身でも、送信した写しは使い回さない（パソコンで削除されていると、受信で一緒に消える）", async () => {
    const { fs, io, store } = await conflicted();
    const sent = "本文/第3話.conflict-2027-01-01-0100.txt";
    await writeWork(fs, sent, sjis("とんと見当がつかぬ。パソコン。\r\n"));
    const before = (await planIncoming(io)).base;
    await git.add({ fs, dir: DIR, filepath: sent });
    // 手元の版に入れる（あちらの版には無い＝パソコンで削除された）
    const head = await git.commit({ fs, dir: DIR, message: "写しを送った", author, parent: [before] });
    const theirs = await git.resolveRef({ fs, dir: DIR, ref: "refs/remotes/origin/main" });
    const { commit } = await git.readCommit({ fs, dir: DIR, oid: theirs });
    const gone = await git.commit({ fs, dir: DIR, message: "写しを削除した", author, tree: commit.tree, parent: [head], ref: "refs/remotes/origin/main" });
    expect((await planIncoming(io)).theirs).toBe(gone);
    const material = (await readConflict({ ...io, path: "本文/第3話.txt" }))!;
    const applied = await applyConflictChoice({ ...io, material, choice: "both", now: new Date(2027, 0, 2, 8, 59) });
    expect(applied).toMatchObject({ ok: true, sidePath: "本文/第3話.conflict-2027-01-02-0859.txt" });
    for (const path of ["本文/第1話.txt", "設定/characters.json"]) await applyConflictChoice({ ...io, material: (await readConflict({ ...io, path }))!, choice: "ours" });
    await integrateIncoming(io);
    expect((await store.listFiles(`${WORK}/本文`)).filter((name) => name.includes(".conflict-"))).toEqual(["第3話.conflict-2027-01-02-0859.txt"]);
  });

  test("［両方残す］を出していない話（JSON）では選べない", async () => {
    const { io } = await conflicted();
    const material = (await readConflict({ ...io, path: "設定/characters.json" }))!;
    expect(await applyConflictChoice({ ...io, material, choice: "both" })).toEqual({ ok: false, reason: "not_offered" });
  });

  test("材料を読んだあとにこちらで書き換えたら、選んでも書かない。選んだあとに書き換えたら、選び直しになる", async () => {
    const { fs, io } = await conflicted();
    const material = (await readConflict({ ...io, path: "本文/第1話.txt" }))!;
    await writeWork(fs, "本文/第1話.txt", "さらに書いた\n");
    expect(await applyConflictChoice({ ...io, material, choice: "theirs" })).toMatchObject({ ok: false, reason: "modified_externally" });
    expect(textOf(await readWork(fs, "本文/第1話.txt"))).toBe("さらに書いた\n");

    const again = (await readConflict({ ...io, path: "本文/第1話.txt" }))!;
    expect(await applyConflictChoice({ ...io, material: again, choice: "ours" })).toMatchObject({ ok: true });
    await writeWork(fs, "本文/第1話.txt", "選んだあとに書いた\n");
    expect((await planIncoming(io)).undecided.map((entry) => entry.path)).toContain("本文/第1話.txt");
  });

  test("あちらの版が進んだら、前の材料では選べない", async () => {
    const { io, theirs } = await conflicted();
    const material = (await readConflict({ ...io, path: "本文/第1話.txt" }))!;
    await theirs({ "本文/第1話.txt": "もう一度パソコンで\n" });
    expect(await applyConflictChoice({ ...io, material, choice: "theirs" })).toEqual({ ok: false, reason: "stale" });
  });

  test("［あちら］と［両方残す］で全部選び、取り込むと、送っていない話は別ファイルとこちらを選んだ話だけ", async () => {
    const { fs, io } = await conflicted();
    const now = new Date(2026, 10, 16, 21, 30);
    const pick = async (path: string, choice: "ours" | "theirs" | "both") =>
      applyConflictChoice({ ...io, material: (await readConflict({ ...io, path }))!, choice, now });
    expect(await pick("本文/第1話.txt", "both")).toMatchObject({ ok: true, sidePath: "本文/第1話.conflict-2026-11-16-2130.txt" });
    expect(await pick("本文/第3話.txt", "theirs")).toMatchObject({ ok: true, exact: true });
    expect(await pick("設定/characters.json", "theirs")).toMatchObject({ ok: true, exact: true });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    // 書き戻しの退避（.novelai-recovery）は .gitignore で外れる
    expect((await collectChanges(fs, DIR)).map((change) => change.path)).toEqual([
      "本文/第1話.conflict-2026-11-16-2130.txt",
      "本文/第1話.txt",
    ]);
  });

  test("［あちら］で文字コード・改行がこちらと違っても（こちらの形で書く）、選び済みになり、取り込める", async () => {
    const { fs, theirs, io } = await setup();
    // こちらは Shift_JIS・CRLF、あちら（パソコン）は UTF-8・LF で書き換えた
    await theirs({ "本文/第3話.txt": "とんと見当がつかぬ。パソコン。\n" });
    await writeWork(fs, "本文/第3話.txt", sjis("とんと見当がつかぬ。スマホ。\r\n"));
    const material = (await readConflict({ ...io, path: "本文/第3話.txt" }))!;
    expect(await applyConflictChoice({ ...io, material, choice: "theirs" })).toMatchObject({ ok: true, exact: false });
    const plan = await planIncoming(io);
    expect(plan.undecided).toEqual([]);
    expect(plan.conflicts.map((entry) => entry.decision)).toEqual(["theirs"]);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", kept: ["本文/第3話.txt"] });
    expect(new Uint8Array((await readWork(fs, "本文/第3話.txt"))!)).toEqual(sjis("とんと見当がつかぬ。パソコン。\r\n"));
  });

  test("こちらが消してあちらが変えた話：［あちら］で作り直す。あちらが消した話：［あちら］で消す", async () => {
    const ctx = await setup();
    await ctx.theirs({ "本文/第1話.txt": "GitHubで直した\n", "本文/第2話.txt": null });
    await ctx.fs.promises.unlink(`${DIR}/本文/第1話.txt`);
    await writeWork(ctx.fs, "本文/第2話.txt", "この端末で直した\n");
    const first = (await readConflict({ ...ctx.io, path: "本文/第1話.txt" }))!;
    const second = (await readConflict({ ...ctx.io, path: "本文/第2話.txt" }))!;
    expect(first.choices).toEqual(["ours", "theirs"]);
    expect(second.choices).toEqual(["ours", "theirs"]);
    expect(await applyConflictChoice({ ...ctx.io, material: first, choice: "theirs" })).toMatchObject({ ok: true, exact: true });
    expect(await applyConflictChoice({ ...ctx.io, material: second, choice: "theirs" })).toMatchObject({ ok: true });
    expect(textOf(await readWork(ctx.fs, "本文/第1話.txt"))).toBe("GitHubで直した\n");
    expect(await readWork(ctx.fs, "本文/第2話.txt")).toBeUndefined();
    expect(await integrateIncoming(ctx.io)).toMatchObject({ kind: "integrated", fastForward: true });
    expect(await collectChanges(ctx.fs, DIR)).toEqual([]);
  });

  test("あちらが消した話を［あちら］で消すとき、こちらの送っていない直しを退避に残す（git にも無いので、退避が無いと二度と戻らない）", async () => {
    const ctx = await setup();
    await ctx.theirs({ "本文/第2話.txt": null });
    await writeWork(ctx.fs, "本文/第2話.txt", "この端末で直した。まだ送っていない\n");
    const material = (await readConflict({ ...ctx.io, path: "本文/第2話.txt" }))!;
    const result = await applyConflictChoice({ ...ctx.io, material, choice: "theirs" });
    expect(result).toMatchObject({ ok: true, choice: "theirs" });
    expect(await readWork(ctx.fs, "本文/第2話.txt")).toBeUndefined();
    const recovery = `${DIR}/本文/${RECOVERY_DIRECTORY_NAME}`;
    const names = (await ctx.fs.promises.readdir(recovery)) as string[];
    expect(names).toHaveLength(1);
    expect(textOf(new Uint8Array((await ctx.fs.promises.readFile(`${recovery}/${names[0]}`)) as Uint8Array))).toBe("この端末で直した。まだ送っていない\n");
    expect(result).toMatchObject({ recoveryPath: `${WORK}/本文/${RECOVERY_DIRECTORY_NAME}/${names[0]}` });
  });

  test("退避を作れなければ、消さずに止める", async () => {
    const ctx = await setup();
    await ctx.theirs({ "本文/第2話.txt": null });
    await writeWork(ctx.fs, "本文/第2話.txt", "この端末で直した\n");
    const material = (await readConflict({ ...ctx.io, path: "本文/第2話.txt" }))!;
    // 退避のフォルダーの名前の所にファイルがあって、フォルダーを作れない
    await writeWork(ctx.fs, `本文/${RECOVERY_DIRECTORY_NAME}`, "じゃま\n");
    expect(await applyConflictChoice({ ...ctx.io, material, choice: "theirs" })).toMatchObject({ ok: false, reason: "path_conflict" });
    expect(textOf(await readWork(ctx.fs, "本文/第2話.txt"))).toBe("この端末で直した\n");
  });
});

/**
 * 【確かめた】isomorphic-git の `merge` で「競合の印を書く合流」ができるか（設計書 6章の【確かめる】）。
 * 使わないことにした理由を、実際の動きで残す（引継ぎ書 44章）。
 */
describe("isomorphic-git の merge を確かめる", () => {
  async function branches() {
    const ctx = await setup();
    const remote = await ctx.theirs({ "本文/第1話.txt": "吾輩は猫である。\n名前はパソコン。\n" });
    await writeWork(ctx.fs, "本文/第1話.txt", "吾輩は猫である。\n名前はスマホ。\n");
    return { ...ctx, remote };
  }

  test("記録していない書きかけは合流の相手にならない（記録した版どうししか合わせない）", async () => {
    const { fs, remote } = await branches();
    // 書きかけのまま合わせると、こちらの側は HEAD（祖先）なので早送りになり、作業の木はそのまま
    const result = await git.merge({ fs, dir: DIR, theirs: remote, author, abortOnConflict: false });
    expect(result).toMatchObject({ fastForward: true });
    expect(textOf(await readWork(fs, "本文/第1話.txt"))).toBe("吾輩は猫である。\n名前はスマホ。\n");
  });

  test("記録してから合わせると、abortOnConflict: false で作業の木の原稿に競合の印を書く", async () => {
    const { fs, remote } = await branches();
    await git.add({ fs, dir: DIR, filepath: "本文/第1話.txt" });
    await git.commit({ fs, dir: DIR, message: "スマホ\n", author, committer: author });
    const error = await git.merge({ fs, dir: DIR, theirs: remote, author, abortOnConflict: false }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Errors.MergeConflictError);
    const merged = textOf(await readWork(fs, "本文/第1話.txt"))!;
    expect(merged).toMatch(/^<{7} /m);
    expect(merged).toMatch(/^>{7} /m);
    expect(merged).toContain("名前はスマホ。");
    expect(merged).toContain("名前はパソコン。");
  });

  test("【限界】Shift_JIS の原稿に印を書くと、本文を UTF-8 として読み直すので字が壊れる", async () => {
    const ctx = await setup();
    const remote = await ctx.theirs({ "本文/第3話.txt": sjis("とんと見当がつかぬ。パソコン。\r\n") });
    await writeWork(ctx.fs, "本文/第3話.txt", sjis("とんと見当がつかぬ。スマホ。\r\n"));
    await git.add({ fs: ctx.fs, dir: DIR, filepath: "本文/第3話.txt" });
    await git.commit({ fs: ctx.fs, dir: DIR, message: "スマホ\n", author, committer: author });
    await git.merge({ fs: ctx.fs, dir: DIR, theirs: remote, author, abortOnConflict: false }).catch(() => undefined);
    const bytes = (await readWork(ctx.fs, "本文/第3話.txt"))!;
    const merged = iconv.decode(Buffer.from(bytes), "shift_jis");
    expect(merged).toMatch(/^<{7} /m);
    // Shift_JIS として読んでも、元の字が出てこない（作者の原稿が壊れる）
    expect(merged).not.toContain("スマホ");
    expect(merged).not.toContain("パソコン");
    expect(new TextDecoder().decode(bytes)).toContain("�");
  });

  test("祖先までの途中の版が手元に無い（浅い取得）と、合流の元を探せずに止まる", async () => {
    const { fs, theirs } = await setup();
    await git.add({ fs, dir: DIR, filepath: "本文/第2話.txt" });
    await writeWork(fs, "本文/第2話.txt", "スマホ\n");
    await git.add({ fs, dir: DIR, filepath: "本文/第2話.txt" });
    await git.commit({ fs, dir: DIR, message: "スマホ\n", author, committer: author });
    // あちらの版の親は手元に無い版（浅い取得で、途中の版を取っていない）
    const remote = await theirs({ "本文/第1話.txt": "パソコン\n" }, "0123456789abcdef0123456789abcdef01234567");
    const error = await git.merge({ fs, dir: DIR, theirs: remote, author, abortOnConflict: false }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
  });
});

/** 版と、その木と中身を、別のリポジトリへ写す（取得の代わり） */
async function copyObjects(from: Fs, to: Fs, toDir: string, commit: string): Promise<void> {
  const fromDir = from === to ? toDir : await dirOf(from);
  const seen = new Set<string>();
  const copy = async (oid: string): Promise<void> => {
    if (seen.has(oid)) return;
    seen.add(oid);
    const object = await git.readObject({ fs: from, dir: fromDir, oid, format: "content" });
    await git.writeObject({ fs: to, dir: toDir, type: object.type as "blob" | "tree" | "commit", object: object.object as Uint8Array, format: "content" });
    if (object.type === "commit") {
      const { commit: body } = await git.readCommit({ fs: from, dir: fromDir, oid });
      await copy(body.tree);
      for (const parent of body.parent) {
        try {
          await copy(parent);
        } catch {
          // 向こうに無い親は写さない
        }
      }
    } else if (object.type === "tree") {
      for (const entry of (await git.readTree({ fs: from, dir: fromDir, oid })).tree) await copy(entry.oid);
    }
  };
  await copy(commit);
}

/** 写す元のリポジトリの場所（偽の GitHub は `/remote`、手元は作品フォルダー） */
async function dirOf(fs: Fs): Promise<string> {
  try {
    await fs.promises.stat("/remote/.git");
    return "/remote";
  } catch {
    return DIR;
  }
}

describe("開いている話は、取り込む前に保存を済ませる（2026-11-16 作者の答え A）", () => {
  const open = async (store: GitFsFileStore, path: string) => {
    const story = `${WORK}/${path}`;
    return createAutoSave({ store, path: story, opened: await readTextFile(store, story) });
  };

  test("開いている話の書きかけを先に保存し、こちらの変更として残したまま取り込む", async () => {
    const { fs, store, theirs, io } = await setup();
    await theirs({ "本文/第1話.txt": "吾輩は猫である。\n名前はもう有る。\n" });
    const second = await open(store, "本文/第2話.txt");
    second.edit("どこで生れたか、スマホで書き足した\n");
    const result = await integrateIncoming({ ...io, openStories: [second] });
    expect(result).toMatchObject({ kind: "integrated", taken: ["本文/第1話.txt"], kept: ["本文/第2話.txt"], reopen: [] });
    expect(second.status()).toBe("保存済み");
    expect(textOf(await readWork(fs, "本文/第2話.txt"))).toBe("どこで生れたか、スマホで書き足した\n");
    expect(textOf(await readWork(fs, "本文/第1話.txt"))).toBe("吾輩は猫である。\n名前はもう有る。\n");
  });

  test("取り込みで書き換えた開いている話は reopen に返す（読み直して係を作り直す）", async () => {
    const { store, theirs, io } = await setup();
    await theirs({ "本文/第1話.txt": "吾輩は猫である。\n名前はもう有る。\n" });
    const first = await open(store, "本文/第1話.txt");
    const result = await integrateIncoming({ ...io, openStories: [first] });
    expect(result).toMatchObject({ kind: "integrated", reopen: [`${WORK}/本文/第1話.txt`] });
  });

  test("開いている話で書いた字と、あちらの変更がぶつかれば競合になる（書きかけは保存済み）", async () => {
    const { fs, store, theirs, io } = await setup();
    await theirs({ "本文/第1話.txt": "吾輩は猫である。\n名前はもう有る。\n" });
    const first = await open(store, "本文/第1話.txt");
    first.edit("吾輩は猫である。\n名前はスマホで付けた。\n");
    const result = await integrateIncoming({ ...io, openStories: [first] });
    expect(result).toMatchObject({ kind: "conflicts" });
    expect(textOf(await readWork(fs, "本文/第1話.txt"))).toBe("吾輩は猫である。\n名前はスマホで付けた。\n");
  });

  test("開いている話を保存できなければ、何も動かさずに止める", async () => {
    const { fs, store, theirs, io, base } = await setup();
    await theirs({ "本文/第1話.txt": "吾輩は猫である。\n名前はもう有る。\n" });
    const third = await open(store, "本文/第3話.txt");
    third.edit("とんと見当がつかぬ。🐈\n"); // Shift_JIS で書けない字
    const result = await integrateIncoming({ ...io, openStories: [third] });
    expect(result).toEqual({ kind: "open_unsaved", path: `${WORK}/本文/第3話.txt`, status: "保存待ち" });
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(base);
    expect(textOf(await readWork(fs, "本文/第1話.txt"))).toBe("吾輩は猫である。\n名前はまだ無い。\n");
  });
});

describe("指摘対象外の記録がぶつかったら、語で足し合わせる（2026-12-24）", () => {
  const FILE = "設定/keep_words.json";
  const words = (...list: string[]) => `${JSON.stringify({ schemaVersion: 1, words: list.map((word) => ({ word, note: "", addedAt: "2026-12-24" })) }, null, 2)}\n`;
  const wordsIn = (text: string | undefined) => (JSON.parse(text!) as { words: { word: string }[] }).words.map((entry) => entry.word);

  test("両方の端末が初めて作っても、選ばずに取り込み、両方の語が残る。こちらの語は、送っていない変更として残る", async () => {
    const { fs, theirs, io } = await setup();
    const remote = await theirs({ [FILE]: words("はよ") });
    await writeWork(fs, FILE, words("ほな"));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", kept: [FILE] });
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(remote);
    expect(wordsIn(textOf(await readWork(fs, FILE)))).toEqual(["ほな", "はよ"]);
    expect((await collectChanges(fs, DIR, [])).map((change) => change.path)).toEqual([FILE]);
  });

  test("設定フォルダーの名前が「設定」でない作品でも、足し合わせる", async () => {
    const { fs, theirs, io } = await setup();
    const file = "資料/keep_words.json";
    await theirs({ [file]: words("はよ") });
    await writeWork(fs, file, words("ほな"));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", kept: [file] });
    expect(wordsIn(textOf(await readWork(fs, file)))).toEqual(["ほな", "はよ"]);
  });

  test("並びだけが違うときは、あちらの並びになり、送る物を作らない（2台で別々に合わせても、記録が増え続けない）", async () => {
    const { fs, theirs, io } = await setup();
    await theirs({ [FILE]: words("はよ", "ほな") });
    await writeWork(fs, FILE, words("ほな", "はよ"));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(textOf(await readWork(fs, FILE))).toBe(words("はよ", "ほな"));
    expect(await collectChanges(fs, DIR, [FILE])).toEqual([]);
    expect(await integrateIncoming(io)).toEqual({ kind: "up_to_date" });
  });

  test("話を書けずに途中で止まったら、記録はまだ合わせない（止まっているあいだに外した語が、次の受信で戻らない）", async () => {
    const { fs, store, theirs, io, base } = await setup();
    await theirs({ [FILE]: words("はよ"), "本文/第1話.txt": "パソコンで直した\n" });
    await writeWork(fs, FILE, words("ほな"));
    const writeFile = store.writeFile.bind(store);
    store.writeFile = async (path, bytes, options) => (path.endsWith("第1話.txt") ? Promise.reject(new Error("端末の部品の失敗")) : writeFile(path, bytes, options));
    await expect(integrateIncoming(io)).rejects.toThrow("端末の部品の失敗");
    expect(textOf(await readWork(fs, FILE))).toBe(words("ほな"));
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(base);
    // 押し直せば続けられる
    store.writeFile = writeFile;
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", kept: [FILE] });
    expect(wordsIn(textOf(await readWork(fs, FILE)))).toEqual(["ほな", "はよ"]);
  });

  test("あちらだけが変えた記録も、話を全部書いたあとに書く（途中で止まり、そのあいだに外した語が戻らない）", async () => {
    const { fs, store, theirs, io } = await setup();
    // 道の順で、記録よりあとに並ぶファイルで止める
    await theirs({ [FILE]: words("はよ"), "資料/メモ.txt": "あ\n" });
    const writeFile = store.writeFile.bind(store);
    store.writeFile = async (path, bytes, options) => (path.endsWith("メモ.txt") ? Promise.reject(new Error("端末の部品の失敗")) : writeFile(path, bytes, options));
    await expect(integrateIncoming(io)).rejects.toThrow("端末の部品の失敗");
    expect(await readWork(fs, FILE)).toBeUndefined();
    store.writeFile = writeFile;
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(wordsIn(textOf(await readWork(fs, FILE)))).toEqual(["はよ"]);
  });

  test("分けたあとに語が足されたら、合わせずに止める（足した語を上書きしない）", async () => {
    const { fs, store, theirs, io, base } = await setup();
    await theirs({ [FILE]: words("はよ"), "本文/第1話.txt": "パソコンで直した\n" });
    await writeWork(fs, FILE, words("ほな"));
    const readFile = store.readFile.bind(store);
    let added = false;
    store.readFile = async (path) => {
      if (path.endsWith("keep_words.json") && !added) {
        added = true;
        await writeWork(fs, FILE, words("ほな", "せや"));
      }
      return readFile(path);
    };
    expect(await integrateIncoming(io)).toEqual({ kind: "changed_meanwhile", path: FILE });
    expect(textOf(await readWork(fs, FILE))).toBe(words("ほな", "せや"));
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(base);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(wordsIn(textOf(await readWork(fs, FILE)))).toEqual(["ほな", "せや", "はよ"]);
  });

  test("壊れている・Shift_JIS・片側がファイルごと消したときは、いつもどおり選ぶまで何も動かさない", async () => {
    for (const [ours, their] of [["{壊れ", words("はよ")], [words("ほな"), "{壊れ"], [sjis(words("ほな")), words("はよ")]] as [Content, Content][]) {
      const { fs, theirs, io, base } = await setup();
      await theirs({ [FILE]: their });
      await writeWork(fs, FILE, ours);
      expect(await integrateIncoming(io)).toMatchObject({ kind: "conflicts" });
      expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(base);
      expect(await readWork(fs, FILE)).toEqual(typeof ours === "string" ? utf8(ours) : ours);
    }
  });

  test("自分で［あちら］と選んだら、そちらが勝つ。原稿の競合は、今までどおり選ぶ", async () => {
    const { fs, theirs, io } = await setup();
    await theirs({ [FILE]: words("はよ"), "本文/第2話.txt": "パソコンで直した\n" });
    await writeWork(fs, FILE, words("ほな"));
    await writeWork(fs, "本文/第2話.txt", "スマホで直した\n");
    expect((await planIncoming(io)).conflicts.map((entry) => [entry.path, entry.decision])).toEqual([["本文/第2話.txt", undefined], [FILE, "merge"]]);
    const material = (await readConflict({ ...io, path: FILE }))!;
    expect((await applyConflictChoice({ ...io, material, choice: "theirs" })).ok).toBe(true);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "conflicts" });
    expect(wordsIn(textOf(await readWork(fs, FILE)))).toEqual(["はよ"]);
    expect(textOf(await readWork(fs, "本文/第2話.txt"))).toBe("スマホで直した\n");
  });
});

describe("設定資料がぶつかったら、項目ごとに合わせる（2026-12-24）", () => {
  const PERSON = "設定/characters/char_001.json";
  const person = (over = {}) => `${JSON.stringify({ schemaVersion: "0.1", id: "char_001", name: "ミナト", summary: "弟", authorNotes: "", autoGenerated: true, updatedAt: "2026-12-01T00:00:00.000Z", ...over }, null, 2)}\n`;
  /** 分かれる前の版に人物を1人入れる */
  const withPerson = async () => {
    const ctx = await setup();
    await writeWork(ctx.fs, PERSON, person());
    await git.add({ fs: ctx.fs, dir: DIR, filepath: PERSON });
    const base = await git.commit({ fs: ctx.fs, dir: DIR, message: "人物", author });
    return { ...ctx, base };
  };

  test("重ならない直しは、選ばずに両方残す。こちらの直しは、送っていない変更として残る", async () => {
    const { fs, theirs, io } = await withPerson();
    const remote = await theirs({ [PERSON]: person({ summary: "灯台を継いだ" }) });
    await writeWork(fs, PERSON, person({ authorNotes: "第3話で明かす" }));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", kept: [PERSON] });
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(remote);
    expect(JSON.parse(textOf(await readWork(fs, PERSON))!)).toMatchObject({ summary: "灯台を継いだ", authorNotes: "第3話で明かす" });
    expect((await collectChanges(fs, DIR, [])).map((change) => change.path)).toEqual([PERSON]);
  });

  test("作者のメモが両側で違う・片側が消した・両方の端末で別々に作ったなら、いつもどおり選ぶまで何も動かさない", async () => {
    const both = await withPerson();
    await both.theirs({ [PERSON]: person({ authorNotes: "GitHub" }) });
    await writeWork(both.fs, PERSON, person({ authorNotes: "この端末" }));
    const fresh = await setup();
    await fresh.theirs({ [PERSON]: person({ name: "別の人" }) });
    await writeWork(fresh.fs, PERSON, person());
    const gone = await withPerson();
    await gone.theirs({ [PERSON]: person({ summary: "直した" }) });
    await gone.fs.promises.unlink(`${DIR}/${PERSON}`);
    for (const { fs, io } of [both, fresh, gone]) {
      const head = await git.resolveRef({ fs, dir: DIR, ref: "HEAD" });
      const before = textOf(await readWork(fs, PERSON));
      expect(await integrateIncoming(io)).toMatchObject({ kind: "conflicts" });
      expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(head);
      expect(textOf(await readWork(fs, PERSON))).toBe(before);
    }
  });

  test("話を書けずに途中で止まったら、資料はまだ合わせない。押し直せば続けられる", async () => {
    const { fs, store, theirs, io } = await withPerson();
    await theirs({ [PERSON]: person({ summary: "灯台を継いだ" }), "本文/第1話.txt": "パソコンで直した\n" });
    const mine = person({ authorNotes: "第3話で明かす" });
    await writeWork(fs, PERSON, mine);
    const writeFile = store.writeFile.bind(store);
    store.writeFile = async (path, bytes, options) => (path.endsWith("第1話.txt") ? Promise.reject(new Error("端末の部品の失敗")) : writeFile(path, bytes, options));
    await expect(integrateIncoming(io)).rejects.toThrow("端末の部品の失敗");
    expect(textOf(await readWork(fs, PERSON))).toBe(mine);
    store.writeFile = writeFile;
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(JSON.parse(textOf(await readWork(fs, PERSON))!)).toMatchObject({ summary: "灯台を継いだ", authorNotes: "第3話で明かす" });
  });
});

describe("設定資料を何件か受け取って途中で止まったあと（引継ぎ書 361章で残した穴）", () => {
  const [FIRST, SECOND] = ["設定/characters/char_001.json", "設定/characters/char_002.json"];
  const person = (id: string, over = {}) => `${JSON.stringify({ schemaVersion: "0.1", id, name: `人物${id}`, summary: "弟", authorNotes: "", autoGenerated: true, updatedAt: "2026-12-01T00:00:00.000Z", ...over }, null, 2)}\n`;
  const NOTE = `${DIR}/.git/novelai-received.json`;
  /** 2人が在り、あちらが2人とも直した。`mine` はこちらの直し。2人めを書くところで止まる */
  const stopped = async (mine: Record<string, string> = {}, first: string | null = person("char_001", { summary: "灯台を継いだ", role: "灯台守", authorNotes: "没にした案" })) => {
    const ctx = await setup();
    await ctx.commitAll({ [FIRST]: person("char_001"), [SECOND]: person("char_002") });
    const changes = { [FIRST]: first, [SECOND]: person("char_002", { summary: "姉" }) };
    const remote = await ctx.theirs(changes);
    for (const [path, content] of Object.entries(mine)) await writeWork(ctx.fs, path, content);
    const writeFile = ctx.store.writeFile.bind(ctx.store);
    ctx.store.writeFile = async (path, bytes, options) => (path.endsWith("char_002.json") ? Promise.reject(new Error("端末の部品の失敗")) : writeFile(path, bytes, options));
    // あちらの中身をそのまま書く途中なら投げ、合わせて書く途中なら「書き換わっていた」で止まる
    expect(await integrateIncoming(ctx.io).then((result) => result.kind, () => "stopped")).toMatch(/^(stopped|changed_meanwhile)$/);
    ctx.store.writeFile = writeFile;
    return { ...ctx, remote, changes };
  };
  const read = async (fs: Fs, path: string) => JSON.parse(textOf(await readWork(fs, path))!) as Record<string, unknown>;

  test("受け取った欄を前の値へ戻したら、次の受信で戻し直されない。ほかのあちらの直しは残る", async () => {
    const { fs, io, remote } = await stopped();
    await writeWork(fs, FIRST, person("char_001", { summary: "灯台を継いだ", role: "灯台守", authorNotes: "", updatedAt: "2026-12-02T00:00:00.000Z" }));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", head: remote, kept: [FIRST] });
    expect(await read(fs, FIRST)).toMatchObject({ summary: "灯台を継いだ", role: "灯台守", authorNotes: "" });
    expect(await read(fs, SECOND)).toMatchObject({ summary: "姉" });
    // 索引もそろい、戻した分だけが「送っていない変更」になる
    expect((await collectChanges(fs, DIR, [])).map((change) => change.path)).toEqual([FIRST]);
    await expect(fs.promises.readFile(NOTE)).rejects.toThrow();
  });

  test("中身が丸ごと前と同じになるまで戻しても、戻し直されない", async () => {
    const { fs, io } = await stopped();
    await writeWork(fs, FIRST, person("char_001"));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", kept: [FIRST] });
    expect(await read(fs, FIRST)).toMatchObject({ summary: "弟" });
  });

  test("合わせて書いた資料でも同じ。こちらの直しも残る", async () => {
    const { fs, io } = await stopped({ [FIRST]: person("char_001", { authorNotes: "第3話で明かす" }), [SECOND]: person("char_002", { authorNotes: "姉の話" }) }, person("char_001", { summary: "灯台を継いだ", role: "灯台守" }));
    expect(await read(fs, FIRST)).toMatchObject({ summary: "灯台を継いだ", authorNotes: "第3話で明かす" });
    await writeWork(fs, FIRST, person("char_001", { role: "灯台守", authorNotes: "第3話で明かす", autoGenerated: false, updatedAt: "2026-12-02T00:00:00.000Z" }));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await read(fs, FIRST)).toMatchObject({ summary: "弟", role: "灯台守", authorNotes: "第3話で明かす" });
    expect(await read(fs, SECOND)).toMatchObject({ summary: "姉", authorNotes: "姉の話" });
  });

  test("まだ書いていなかった資料は、今までどおりあちらの直しが入る", async () => {
    const { fs, io } = await stopped();
    await writeWork(fs, SECOND, person("char_002", { authorNotes: "止まったあとに書いた" }));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await read(fs, SECOND)).toMatchObject({ summary: "姉", authorNotes: "止まったあとに書いた" });
  });

  test("止まっているあいだにあちらが進んだら、受け取った版から数えて合わせる。取り下げられた直しも、こちらの直しにしない", async () => {
    const { fs, io, theirs, changes } = await stopped();
    await writeWork(fs, FIRST, person("char_001", { summary: "灯台を継いだ", role: "灯台守", authorNotes: "", updatedAt: "2026-12-02T00:00:00.000Z" }));
    await theirs({ ...changes, [FIRST]: person("char_001", { summary: "灯台を継いだ", role: "灯台守", authorNotes: "没にした案", appearance: "日に焼けた顔" }) });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await read(fs, FIRST)).toMatchObject({ role: "灯台守", appearance: "日に焼けた顔", authorNotes: "" });

    const back = await stopped();
    await back.theirs({ ...back.changes, [FIRST]: person("char_001") });
    expect(await integrateIncoming(back.io)).toMatchObject({ kind: "integrated", fastForward: true });
    expect(await read(back.fs, FIRST)).toMatchObject({ summary: "弟" });
    expect(await collectChanges(back.fs, DIR, [])).toEqual([]);
  });

  test("受け取った資料をこちらで消したなら、いつもどおり選ぶ", async () => {
    const { fs, io } = await stopped();
    await fs.promises.unlink(`${DIR}/${FIRST}`);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "conflicts", plan: { undecided: [{ path: FIRST, ours: null }] } });
  });

  test("消した資料を前に同期した中身で戻したときは、受け取った直しをもう一度入れる", async () => {
    const { fs, io, store } = await stopped();
    await fs.promises.unlink(`${DIR}/${FIRST}`);
    const at = { ...store, readFile: store.readFile.bind(store), createDirectory: (path: string) => store.createDirectory(`works/${path}`), writeFile: ((path, bytes, options) => store.writeFile(`works/${path}`, bytes, options)) as typeof store.writeFile };
    expect(await restoreDeleted({ store: at as unknown as typeof store, fs, root: "作品_確認用", base: "/works" }, [FIRST])).toMatchObject({ restored: [FIRST] });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await read(fs, FIRST)).toMatchObject({ summary: "灯台を継いだ" });
  });

  /** 1回目に受け取ったあと、こちらで直し、あちらも進んで競合した資料で［あちら］を選ぶ。話も競合していて、取り込みはまだ */
  const choseTheirs = async () => {
    const ctx = await stopped();
    await writeWork(ctx.fs, FIRST, person("char_001", { authorNotes: "この端末のメモ" }));
    await writeWork(ctx.fs, "本文/第1話.txt", "スマホで直した\n");
    await ctx.theirs({ ...ctx.changes, [FIRST]: person("char_001", { authorNotes: "GitHubのメモ" }), "本文/第1話.txt": "パソコンで直した\n" });
    const material = (await readConflict({ ...ctx.io, path: FIRST }))!;
    expect(await applyConflictChoice({ ...ctx.io, material, choice: "theirs" })).toMatchObject({ ok: true });
    return ctx;
  };

  test("［あちら］を選んだ資料は、選んだ中身から数える。あとであちらが取り下げても、取り下げた直しを送り返さない", async () => {
    const { fs, io, theirs, changes } = await choseTheirs();
    await theirs(changes);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await read(fs, FIRST)).toMatchObject({ authorNotes: "没にした案" });
    expect((await collectChanges(fs, DIR, [])).map((change) => change.path)).toEqual(["本文/第1話.txt"]);
  });

  test("［あちら］を選んだあと、1回目に受け取った中身へ戻しても、訊かずに上書きしない", async () => {
    const { fs, io, changes } = await choseTheirs();
    await writeWork(fs, FIRST, changes[FIRST]!);
    expect(kinds(await planIncoming(io))[FIRST]).toBe("ours_only");
  });

  test("控える前に止まった資料は、続きの受信で控える", async () => {
    const { fs, io, store } = await stopped();
    await fs.promises.unlink(NOTE);
    const writeFile = store.writeFile.bind(store);
    store.writeFile = async (path, bytes, options) => (path.endsWith("char_002.json") ? Promise.reject(new Error("端末の部品の失敗")) : writeFile(path, bytes, options));
    await expect(integrateIncoming(io)).rejects.toThrow("端末の部品の失敗");
    store.writeFile = writeFile;
    await writeWork(fs, FIRST, person("char_001"));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", kept: [FIRST] });
    expect(await read(fs, FIRST)).toMatchObject({ summary: "弟" });
  });

  test("新しい版を書いて控える前に止まっても、前の回の控えは残さない", async () => {
    const { fs, io, store, theirs, changes } = await stopped();
    await theirs({ ...changes, [FIRST]: person("char_001", { authorNotes: "GitHubのメモ" }) });
    const writeFile = store.writeFile.bind(store);
    let noted: unknown = "書いていない";
    store.writeFile = async (path, bytes, options) => {
      if (path.endsWith("char_001.json")) noted = JSON.parse((await fs.promises.readFile(NOTE, "utf8")) as string);
      return writeFile(path, bytes, options);
    };
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(noted).toMatchObject({ files: {} });
  });

  test("新しく増えた資料を受け取ったあとに消したら、黙って作り直さずに選ぶ", async () => {
    const ctx = await setup();
    await ctx.theirs({ [FIRST]: person("char_001"), [SECOND]: person("char_002") });
    const writeFile = ctx.store.writeFile.bind(ctx.store);
    ctx.store.writeFile = async (path, bytes, options) => (path.endsWith("char_002.json") ? Promise.reject(new Error("端末の部品の失敗")) : writeFile(path, bytes, options));
    await expect(integrateIncoming(ctx.io)).rejects.toThrow("端末の部品の失敗");
    ctx.store.writeFile = writeFile;
    await ctx.fs.promises.unlink(`${DIR}/${FIRST}`);
    expect(await integrateIncoming(ctx.io)).toMatchObject({ kind: "conflicts", plan: { undecided: [{ path: FIRST, ours: null }] } });
    const material = (await readConflict({ ...ctx.io, path: FIRST }))!;
    await applyConflictChoice({ ...ctx.io, material, choice: "ours" });
    expect(await integrateIncoming(ctx.io)).toMatchObject({ kind: "integrated" });
    expect(await readWork(ctx.fs, FIRST)).toBeUndefined();
  });

  test("別の版から始めた回の控えは使わない", async () => {
    const { fs, io } = await stopped();
    const note = JSON.parse((await fs.promises.readFile(NOTE, "utf8")) as string) as { base: string; files: Record<string, string> };
    expect(Object.keys(note.files)).toEqual([FIRST]);
    await fs.promises.writeFile(NOTE, JSON.stringify({ ...note, base: "0".repeat(40) }));
    await writeWork(fs, FIRST, person("char_001"));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await read(fs, FIRST)).toMatchObject({ summary: "灯台を継いだ" });
  });
});

describe("投稿の台帳がぶつかったら、話数で呼ばない話の印は両方残して合わせる（引継ぎ書 379章）", () => {
  const p1 = { episodePath: "本文/2026-11-01_灯台.txt", site: "kakuyomu", postedAt: "2026-11-01T00:00:00.000Z" };
  const mine = { episodePath: "本文/2026-11-28_霧笛.txt", site: "kakuyomu", postedAt: "2026-11-28T00:00:00.000Z" };
  const pc = { episodePath: "本文/2026-11-27_港.txt", site: "narou", postedAt: "2026-11-27T00:00:00.000Z" };

  const both = expect.arrayContaining([p1, pc, mine]);

  test("こちらが印を足し、あちらも印を足したら、選ばずに取り込み、こちらの印を足した台帳が送っていない変更として残る", async () => {
    const { fs, theirs, io } = await setup();
    const remote = await theirs({ [LEDGER]: ledgerText([p1, pc]), "本文/第1話.txt": "吾輩は猫である。\n名前はもう有る。\n" });
    await writeWork(fs, LEDGER, ledgerText([p1, mine]));
    const result = await integrateIncoming(io);
    expect(result).toMatchObject({ kind: "integrated", taken: ["本文/第1話.txt"], kept: [LEDGER] });
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(remote);
    expect(JSON.parse(textOf(await readWork(fs, LEDGER))!).posts).toEqual(both);
    // 送ると、合わせた台帳があちらへ届く
    expect((await collectChanges(fs, DIR, [])).map((change) => change.path)).toEqual([LEDGER]);
  });

  test("話の競合が残っているあいだは、台帳は「印を合わせる」と決めた扱いで一覧に出すだけで、作業の木は動かさない。話を選んで取り込むと合わせる", async () => {
    const { fs, store, theirs, io, base } = await setup();
    await theirs({ [LEDGER]: ledgerText([p1, pc]), "本文/第2話.txt": "パソコンで直した"+"\n" });
    const ours = ledgerText([p1, mine]);
    await writeWork(fs, LEDGER, ours);
    await writeWork(fs, "本文/第2話.txt", "スマホで直した"+"\n");
    const plan = await planIncoming(io);
    expect(plan.conflicts.map((entry) => [entry.path, entry.decision])).toEqual([
      ["本文/第2話.txt", undefined],
      [LEDGER, "merge"],
    ]);
    expect(plan.undecided.map((entry) => entry.path)).toEqual(["本文/第2話.txt"]);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "conflicts" });
    expect(textOf(await readWork(fs, LEDGER))).toBe(ours);
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(base);
    // 話を［こちら］で選ぶと取り込み、そのとき台帳を合わせる
    const material = (await readConflict({ ...io, path: "本文/第2話.txt" }))!;
    expect((await applyConflictChoice({ ...io, material, choice: "ours" })).ok).toBe(true);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(JSON.parse(textOf(await readWork(fs, LEDGER))!).posts).toEqual(both);
    expect(textOf(await readWork(fs, "本文/第2話.txt"))).toBe("スマホで直した"+"\n");
    void store;
  });

  test("台帳を自分で［あちら］と選んだら、そちらが勝つ（合わせない）", async () => {
    const { fs, theirs, io } = await setup();
    await theirs({ [LEDGER]: ledgerText([p1, pc]) });
    await writeWork(fs, LEDGER, ledgerText([p1, mine]));
    const material = (await readConflict({ ...io, path: LEDGER }))!;
    expect((await applyConflictChoice({ ...io, material, choice: "theirs" })).ok).toBe(true);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(JSON.parse(textOf(await readWork(fs, LEDGER))!).posts).toEqual([p1, pc]);
  });

  const at = (episodePath: string, site: string, extra: object = {}) => ({ episodePath, site, postedAt: "2026-11-28T00:00:00.000Z", ...extra });

  const story = (name: string) => [1, 2, 3].map((n) => `${name}の${n}行目の、少し長い文です。\n`).join("");
  const posts = async (fs: Fs, path = LEDGER) => JSON.parse(textOf(await readWork(fs, path))!).posts;

  test("話数で呼ぶ話の印を両側が足しても、選ばずに両方残す（380章）", async () => {
    const { fs, theirs, io } = await setup();
    await theirs({ [LEDGER]: ledgerText([p1, at("本文/第2話.txt", "narou")]) });
    await writeWork(fs, LEDGER, ledgerText([p1, at("本文/第3話.txt", "kakuyomu")]));
    expect(await hasIncoming(fs, DIR)).toBe(true);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await posts(fs)).toEqual([p1, at("本文/第2話.txt", "narou"), at("本文/第3話.txt", "kakuyomu")]);
    expect(await hasIncoming(fs, DIR)).toBe(false);
  });

  test("この端末だけの作品（.git が無い）には、取り込んでいない版は無い。調べられなければ投げる", async () => {
    const { fs } = await setup();
    expect(await hasIncoming(fs, `${DIR}/無い作品`)).toBe(false);
    const broken = { ...fs, promises: { ...fs.promises, stat: () => Promise.reject(Object.assign(new Error("読み込めない"), { code: "EIO" })) } } as unknown as Fs;
    await expect(hasIncoming(broken, DIR)).rejects.toThrow("読み込めない");
  });

  // 第2話の前へ差し込み：旧い第2話・第3話は、中身ごと1つずつ後ろへ動く
  const own = { "本文/第2話.txt": story("乙"), "本文/第3話.txt": story("丙") };
  const shifted = { "本文/第2話.txt": story("差し込み"), "本文/第3話.txt": story("乙"), "本文/第4話.txt": story("丙") };
  const setupShifted = async () => {
    const all = await setup();
    const from = await all.commitAll(own);
    await all.theirs(shifted, from);
    return { ...all, from };
  };

  test("こちらだけが印を足し、あちらが話を差し込んでいたら、印は話と一緒に動く。台帳を書いた直後に止まって、やり直しても、2度は動かない", async () => {
    const { fs, io, from } = await setupShifted();
    await writeWork(fs, LEDGER, ledgerText([p1, at("本文/第2話.txt", "kakuyomu", { siteEpisodeId: "22" })]));
    const moved = [p1, at("本文/第3話.txt", "kakuyomu", { siteEpisodeId: "22" })];
    // 台帳を書いたあと、HEAD を進める前に止まる
    const index = vi.spyOn(git, "resetIndex").mockRejectedValue(new Error("止まる（作り物）"));
    await expect(integrateIncoming(io)).rejects.toThrow("止まる");
    index.mockRestore();
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(from);
    expect(await posts(fs)).toEqual(moved);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await posts(fs)).toEqual(moved);
  });

  test("止まっているあいだに印を足した・話の名前を替えたら、どちらの並びか決められないので動かさず、番号を外して、次の話では訊く", async () => {
    const weak = (path: string, site = "kakuyomu") => at(path, site, { answeredAlone: true });
    // 台帳を書いたあとに止まった
    const after = await setupShifted();
    await writeWork(after.fs, LEDGER, ledgerText([p1, at("本文/第2話.txt", "kakuyomu", { siteEpisodeId: "22" })]));
    const index = vi.spyOn(git, "resetIndex").mockRejectedValue(new Error("止まる（作り物）"));
    await expect(integrateIncoming(after.io)).rejects.toThrow("止まる");
    index.mockRestore();
    await writeWork(after.fs, LEDGER, ledgerText([{ ...p1, episodePath: "本文/2026-11-01_題.txt" }, at("本文/第3話.txt", "kakuyomu", { siteEpisodeId: "22" })]));
    expect(await integrateIncoming(after.io)).toMatchObject({ kind: "integrated" });
    expect(await posts(after.fs)).toEqual([{ ...p1, answeredAlone: true }, { ...p1, episodePath: "本文/2026-11-01_題.txt", answeredAlone: true }, weak("本文/第3話.txt")]);
    // 話を書く途中で止まった（台帳はまだ）。第3話はもう「乙」になっている
    const middle = await setupShifted();
    const write = middle.store.writeFile.bind(middle.store);
    middle.store.writeFile = async (path, bytes, options) => (path.endsWith("第4話.txt") ? Promise.reject(new FileChangedError(path)) : write(path, bytes, options));
    expect((await integrateIncoming(middle.io)).kind).toBe("changed_meanwhile");
    middle.store.writeFile = write;
    await writeWork(middle.fs, LEDGER, ledgerText([p1, at("本文/第3話.txt", "kakuyomu")]));
    expect(await integrateIncoming(middle.io)).toMatchObject({ kind: "integrated" });
    expect(await posts(middle.fs)).toEqual([{ ...p1, answeredAlone: true }, weak("本文/第3話.txt")]);
    // 終わったら控えは残らない
    await expect(middle.fs.promises.readFile(`${DIR}/.git/novelai-taking.json`)).rejects.toThrow();
  });

  test("止まっているあいだに、あちらがもう1度動かしていても、そこからの分だけ動く", async () => {
    const { fs, theirs, io, from } = await setupShifted();
    await writeWork(fs, LEDGER, ledgerText([p1, at("本文/第2話.txt", "kakuyomu")]));
    const index = vi.spyOn(git, "resetIndex").mockRejectedValue(new Error("止まる（作り物）"));
    await expect(integrateIncoming(io)).rejects.toThrow("止まる");
    index.mockRestore();
    await theirs({ ...shifted, "本文/第3話.txt": story("もう1つ"), "本文/第4話.txt": story("乙"), "本文/第5話.txt": story("丙") }, from);
    // 途中まで取り込んだ話は「競合」に見える（前からの動き）。［あちら］を選ぶ
    for (const { path } of (await planIncoming(io)).undecided) {
      const material = (await readConflict({ ...io, path }))!;
      expect((await applyConflictChoice({ ...io, material, choice: "theirs" })).ok).toBe(true);
    }
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await posts(fs)).toEqual([p1, at("本文/第4話.txt", "kakuyomu")]);
  });

  test("あちらだけが変えた記録を書いたあとで止まり、やり直す前にあちらが差し込みを取り消しても、番号は隣の話に付かない", async () => {
    const { fs, theirs, io, commitAll } = await setup();
    const marks = (names: string[]) => ledgerText(names.map((name, n) => at(`本文/${name}.txt`, "kakuyomu", { importedBaseline: true, siteEpisodeId: String(101 + n) })));
    const from = await commitAll({ ...own, [LEDGER]: marks(["第1話", "第2話", "第3話"]) });
    await theirs({ ...shifted, [LEDGER]: marks(["第1話", "第3話", "第4話"]) }, from);
    const index = vi.spyOn(git, "resetIndex").mockRejectedValue(new Error("止まる（作り物）"));
    await expect(integrateIncoming(io)).rejects.toThrow("止まる");
    index.mockRestore();
    await theirs({ ...own, "本文/第1話.txt": story("甲"), [LEDGER]: marks(["第1話", "第2話", "第3話"]) }, from);
    for (const { path } of (await planIncoming(io)).undecided) {
      const material = (await readConflict({ ...io, path }))!;
      expect((await applyConflictChoice({ ...io, material, choice: "theirs" })).ok).toBe(true);
    }
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect((await posts(fs)).map((one: { episodePath: string; siteEpisodeId?: string }) => [one.episodePath, one.siteEpisodeId])).toEqual([["本文/第1話.txt", "101"], ["本文/第2話.txt", "102"], ["本文/第3話.txt", "103"]]);
  });

  test("台帳の書き込みが断られた回は、まだ合わせていないとみなし、やり直しで動かす（印を足していなければ）", async () => {
    const { fs, store, io } = await setupShifted();
    await writeWork(fs, LEDGER, ledgerText([p1, at("本文/第2話.txt", "kakuyomu")]));
    const write = store.writeFile.bind(store);
    store.writeFile = async (path, bytes, options) => (path.endsWith("投稿状態.json") ? Promise.reject(new FileChangedError(path)) : write(path, bytes, options));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "changed_meanwhile", path: LEDGER });
    store.writeFile = write;
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await posts(fs)).toEqual([p1, at("本文/第3話.txt", "kakuyomu")]);
  });

  test("スマホで話に題を付けてから印を付け、あちらが前に差し込んだ：どの話か決められないので、次の話では訊く印にする", async () => {
    const { fs, io, theirs } = await setupShifted();
    void theirs;
    await fs.promises.unlink(`${DIR}/本文/第2話.txt`);
    await writeWork(fs, "本文/第2話_霧.txt", story("乙"));
    await writeWork(fs, LEDGER, ledgerText([p1, at("本文/第2話_霧.txt", "kakuyomu")]));
    for (const { path } of (await planIncoming(io)).undecided) {
      const material = (await readConflict({ ...io, path }))!;
      expect((await applyConflictChoice({ ...io, material, choice: "ours" })).ok).toBe(true);
    }
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await posts(fs)).toEqual([{ ...p1, answeredAlone: true }, at("本文/第2話_霧.txt", "kakuyomu", { answeredAlone: true })]);
  });

  test("設定フォルダーが2段・書庫の中の作品でも、印は話と一緒に動く", async () => {
    for (const [root, settings] of [["", "資料/設定/"], ["", ""], ["書庫の作品/", "設定/"], ["書庫の作品/", "資料/設定/"]]) {
      const { fs, io, theirs, commitAll } = await setup();
      const ledger = `${root}${settings}投稿状態.json`;
      const files = { [`${root}.aiwriter/config.json`]: "{}\n", [`${root}本文/1.md`]: story("甲"), [`${root}本文/2.md`]: story("乙"), [ledger]: ledgerText([at("本文/1.md", "kakuyomu")]) };
      const from = await commitAll(files);
      await theirs({ ...files, [`${root}本文/2.md`]: story("丙"), [`${root}本文/3.md`]: story("乙") }, from);
      await writeWork(fs, ledger, ledgerText([at("本文/1.md", "kakuyomu"), at("本文/2.md", "narou")]));
      expect(await integrateIncoming(io), `${root}${settings}`).toMatchObject({ kind: "integrated" });
      expect(await posts(fs, ledger), `${root}${settings}`).toEqual([at("本文/1.md", "kakuyomu"), at("本文/3.md", "narou")]);
    }
  });

  test("投稿の記録は、話を書いたあとに書く：話の書き込みで止まったら、記録は前のまま", async () => {
    const { fs, store, theirs, io, base } = await setup();
    await theirs({ [LEDGER]: ledgerText([p1, pc]), "本文/第1話.txt": "GitHubの直し。\n" });
    const ours = ledgerText([p1, mine]);
    await writeWork(fs, LEDGER, ours);
    const write = store.writeFile.bind(store);
    store.writeFile = async (path, bytes, options) => (path.endsWith("第1話.txt") ? Promise.reject(new FileChangedError(path)) : write(path, bytes, options));
    expect(await integrateIncoming(io)).toMatchObject({ kind: "changed_meanwhile", path: "本文/第1話.txt" });
    expect(textOf(await readWork(fs, LEDGER))).toBe(ours);
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(base);
  });
});

// 統合の知らせ 2026-12-25：git の合わせは、名前を2台で別々に変えた話の両方に、2台の文と8文字の印を混ぜて書く（引継ぎ書 385章）
describe("同じ話を2台で別々の名前に変え、同じ行も両方で直した", () => {
  const mine = "吾輩は猫である。\n名前は甲とつけた。\n";
  const other = "吾輩は猫である。\n名前は乙とつけた。\n";
  const mixed = "吾輩は猫である。\n<<<<<<<< HEAD:本文/第1話甲.txt\n名前は甲とつけた。\n========\n名前は乙とつけた。\n>>>>>>>> b:本文/第1話乙.txt\n";
  test("モバイル版の合わせ：2つの話がそれぞれの文のまま残り、文も印も混ざらない", async () => {
    const { fs, theirs, io } = await setup();
    await fs.promises.unlink(`${DIR}/本文/第1話.txt`);
    await writeWork(fs, "本文/第1話甲.txt", mine);
    await theirs({ "本文/第1話.txt": null, "本文/第1話乙.txt": other });
    expect((await integrateIncoming(io)).kind).toBe("integrated");
    expect(textOf(await readWork(fs, "本文/第1話甲.txt"))).toBe(mine);
    expect(textOf(await readWork(fs, "本文/第1話乙.txt"))).toBe(other);
    expect(await readWork(fs, "本文/第1話.txt")).toBeUndefined();
  });
  test("もう混ざった原稿が GitHub に在る：受け取った話は競合と分かり、こちらの話へは［あちら］でも書かない", async () => {
    const { fs, store, theirs, io } = await setup();
    await fs.promises.unlink(`${DIR}/本文/第1話.txt`);
    await writeWork(fs, "本文/第1話甲.txt", mine);
    await theirs({ "本文/第1話.txt": null, "本文/第1話甲.txt": mixed, "本文/第1話乙.txt": mixed });
    const material = (await readConflict({ ...io, path: "本文/第1話甲.txt" }))!;
    expect(await applyConflictChoice({ ...io, material, choice: "theirs" })).toMatchObject({ ok: false, reason: "conflict_markers" });
    expect(textOf(await readWork(fs, "本文/第1話甲.txt"))).toBe(mine);
    expect(await applyConflictChoice({ ...io, material, choice: "ours" })).toMatchObject({ ok: true });
    expect((await integrateIncoming(io)).kind).toBe("integrated");
    expect(textOf(await readWork(fs, "本文/第1話甲.txt"))).toBe(mine);
    expect((await readTextFile(store, `${WORK}/本文/第1話乙.txt`)).hasConflictMarkers).toBe(true);
  });
});

describe("項目ごとに選んだ設定資料（D0414）", () => {
  const PERSON = "設定/characters/char_801_ヨネ.json";
  const person = (extra: object) => `${JSON.stringify({ schemaVersion: "0.1", id: "char_801", name: "ヨネ", authorNotes: "元船乗り", autoGenerated: true, ...extra }, null, 2)}\n`;
  const clash = async () => {
    const env = await setup();
    const base = await env.commitAll({ [PERSON]: person({}) });
    await env.theirs({ [PERSON]: person({ authorNotes: "五章", gender: "女性" }) }, base);
    await writeWork(env.fs, PERSON, person({ authorNotes: "三章", exportNote: "表紙" }));
    return { ...env, material: (await readConflict({ ...env.io, path: PERSON }))! };
  };
  const mixed = person({ authorNotes: "三章", exportNote: "表紙", gender: "女性" });

  test("合わせた中身を書き、取り込みで変わらない。送っていない直しとして残る", async () => {
    const { fs, io, material } = await clash();
    expect(await applyConflictText({ ...io, material, text: mixed })).toMatchObject({ ok: true });
    expect((await planIncoming(io)).undecided).toEqual([]);
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated", kept: [PERSON] });
    expect(textOf(await readWork(fs, PERSON))).toBe(mixed);
    expect((await collectChanges(fs, DIR, [])).map(({ path }) => path)).toContain(PERSON);
  });

  test("選んだあと、取り込む前にあちらがまた直した：選んだ項目は訊き直さず、新しい直しは入る", async () => {
    const { fs, io, material, theirs } = await clash();
    await applyConflictText({ ...io, material, text: mixed });
    await theirs({ [PERSON]: person({ authorNotes: "五章", gender: "女性", romaji: "Yone" }) });
    expect((await planIncoming(io)).undecided).toEqual([]);
    expect((await integrateIncoming(io)).kind).toBe("integrated");
    expect(JSON.parse(textOf(await readWork(fs, PERSON))!)).toMatchObject({ authorNotes: "三章", exportNote: "表紙", gender: "女性", romaji: "Yone" });
  });

  test("見たあとに、こちらかあちらが変わっていたら書かない", async () => {
    const { fs, io, material, theirs } = await clash();
    const now = person({ authorNotes: "四章" });
    await writeWork(fs, PERSON, now);
    expect(await applyConflictText({ ...io, material, text: mixed })).toMatchObject({ ok: false, reason: "modified_externally" });
    await theirs({ [PERSON]: person({ authorNotes: "六章" }) });
    expect(await applyConflictText({ ...io, material, text: mixed })).toMatchObject({ ok: false, reason: "stale" });
    expect(textOf(await readWork(fs, PERSON))).toBe(now);
  });

  test("片方と同じ中身になったら、その側を選んだのと同じ", async () => {
    const { fs, io, material } = await clash();
    expect(await applyConflictText({ ...io, material, text: material.theirs.text })).toMatchObject({ ok: true, choice: "theirs", exact: true });
    expect(textOf(await readWork(fs, PERSON))).toBe(material.theirs.text);
  });
});
