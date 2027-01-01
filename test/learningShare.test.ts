import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test, vi } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { checkLearningRepo, isLearningPath, learningPathOf, learningWorkUid, type LearningRepo } from "../src/platform/learningShare";
import { listDeleted } from "../src/platform/restoreDeleted";
import { collectChanges, pushWork } from "../src/platform/workPush";
import { integrateIncoming, planIncoming } from "../src/platform/syncConflict";
import { readWorkSync } from "../src/platform/workSync";
import { fetchWork, githubIdentity, sendLedger, sendWork } from "../src/platform/workSyncRun";
import { checkRemovable } from "../src/platform/workRemove";
import { listWorkFiles } from "../src/platform/workZip";
import { noteTouched } from "../src/platform/touchedPaths";
import type { ApiFetch } from "../src/platform/githubCommitApi";
import { steadyGitFsOptions } from "./support/steadyGitFs";
import { FakeGitHub, author } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";

/** 学習した文字変換の同期の守り（T0057）。作品・番号・合言葉は全部作り物 */
const ME = "0123456789abcdef";
const PC = "fedcba9876543210";
const WORK = "灯台守_確認用";
const BASE = "/works";
const DIR = `${BASE}/${WORK}`;
const MINE = `.aiwriter/ime/${ME}.jsonl`;
const THEIRS = `.aiwriter/ime/${PC}.jsonl`;
const STORY = "本文/第1話.txt";
const copy = (dev: string, lines = 1) => `#novel-ime-sync 2 dev=${dev} lines=${lines}\n${"{}\n".repeat(lines)}#end dev=${dev}\n`;
const utf8 = (text: string) => new TextEncoder().encode(text);

async function setup(files: Record<string, string> = { [STORY]: "一\n", ".aiwriter/config.json": "{}\n", [THEIRS]: copy(PC) }) {
  const gh = new FakeGitHub();
  const remote = await gh.init(files);
  const backend = new MemoryGitFsBackend(1_000);
  const fs = createGitFs(backend, steadyGitFsOptions());
  await fs.promises.mkdir(BASE);
  await fs.promises.mkdir(DIR);
  const write = async (path: string, text: string) => {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) await fs.promises.mkdir(`${DIR}/${parts.slice(0, i).join("/")}`).catch(() => undefined);
    await fs.promises.writeFile(`${DIR}/${path}`, utf8(text));
  };
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  for (const [path, text] of Object.entries(files)) {
    await write(path, text);
    await git.add({ fs, dir: DIR, filepath: path });
  }
  expect(await git.commit({ fs, dir: DIR, message: "はじめ\n", author, committer: author })).toBe(remote.commit);
  await git.setConfig({ fs, dir: DIR, path: "remote.origin.url", value: "https://github.com/sakka/toudai.git" });
  const copyCommit = async (oid: string) => {
    const put = async (type: "tree" | "commit", id: string) => {
      const { object } = await git.readObject({ fs: gh.fs, dir: gh.dir, oid: id, format: "content" });
      await git.writeObject({ fs, dir: DIR, type, object: object as Uint8Array, format: "content" });
    };
    const walk = async (tree: string) => {
      for (const entry of (await git.readTree({ fs: gh.fs, dir: gh.dir, oid: tree })).tree) {
        if (entry.type === "tree") await walk(entry.oid);
        else await git.writeBlob({ fs, dir: DIR, blob: (await git.readBlob({ fs: gh.fs, dir: gh.dir, oid: entry.oid })).blob });
      }
      await put("tree", tree);
    };
    await walk((await git.readCommit({ fs: gh.fs, dir: gh.dir, oid })).commit.tree);
    await put("commit", oid);
  };
  const fetchHead = async () => {
    await copyCommit(gh.head);
    await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: gh.head, force: true });
    return gh.head;
  };
  const store = new GitFsFileStore(backend);
  const common = { fs, root: WORK, base: BASE, token: "tkn" };
  const sending = { author: githubIdentity("sakka", 1234), message: "書いた", fetcher: gh.fetch, apiBase: "https://api.test", adopt: copyCommit };
  const push = (learningPath?: string) => pushWork({ fs, dir: DIR, owner: "sakka", repo: "toudai", branch: "main", token: "tkn", ...sending, ...(learningPath ? { prepareLearning: async () => [learningPath] } : {}) });
  const fetch = (extra: { fastForwardOnly?: boolean } = {}) => fetchWork({ ...common, store, storeDir: `works/${WORK}`, fetchHead, ...extra });
  const read = (path: string) => fs.promises.readFile(`${DIR}/${path}`, "utf8").catch(() => undefined);
  return { gh, fs, write, push, fetch, fetchHead, read, store, common, sending };
}

test("置き場の中だけを見分ける。辞書の書き出し（.aiwriter/exports/ime/）や、似た名前は別", () => {
  for (const path of [MINE, `作品A/${MINE}`]) expect(isLearningPath(path)).toBe(true);
  for (const path of [".aiwriter/exports/ime/novel-ime.tsv", ".aiwriter/config.json", "本文/ime/第1話.txt", "x.aiwriter/ime/a.jsonl", ".aiwriter/ime"]) expect(isLearningPath(path)).toBe(false);
  expect(learningPathOf("作品A/", ME)).toBe(`作品A/${MINE}`);
  for (const id of ["", "../../本文/x", "0123", "g".repeat(16)]) expect(learningPathOf("", id)).toBeUndefined();
});

test("作品の番号は config.json に在るものだけ。無い・壊れている・試しの作品は運ばない", () => {
  expect(learningWorkUid('{"workUid":"c-0123456789"}')).toBe("c-0123456789");
  for (const text of ["{}", '{"createdAt":"2026-12-01T00:00:00Z"}', '{"workUid":"題"}', '{"workUid":"test-0123456789"}', "{", "null"]) expect(learningWorkUid(text)).toBeUndefined();
});

describe("送る前の確かめ", () => {
  const repo = { name: "toudai", private: true, has_pages: false, fork: false, owner: { login: "sakka", type: "User" }, permissions: { admin: true } };
  const ask = async (answers: { repo?: unknown; people?: unknown; invited?: unknown; status?: Record<string, number> }, name = "toudai") => {
    const seen: string[] = [];
    const fetcher = vi.fn(async (url: string, init: { method: string; cache?: string }) => {
      const key = url.includes("/collaborators") ? "people" : url.includes("/invitations") ? "invited" : "repo";
      seen.push(`${init.method} ${init.cache} ${key}`);
      const body = { repo, people: [{ login: "sakka" }], invited: [], ...answers }[key];
      return { status: answers.status?.[key] ?? 200, json: async () => body } as unknown as Response;
    });
    return { result: await checkLearningRepo({ owner: "sakka", repo: name, token: "tkn" }, fetcher as unknown as ApiFetch, "https://api.test"), seen };
  };

  test("自分だけの非公開のリポジトリなら送ってよい。3つとも、覚えた答えを使わずに読むだけ", async () => {
    const { result, seen } = await ask({});
    expect(result).toBe("private");
    expect(seen).toEqual(["GET no-store repo", "GET no-store people", "GET no-store invited"]);
  });

  test.each<[string, Parameters<typeof ask>[0], LearningRepo]>([
    ["公開", { repo: { ...repo, private: false } }, "public"],
    ["非公開でも GitHub Pages を出している", { repo: { ...repo, has_pages: true } }, "public"],
    ["フォーク", { repo: { ...repo, fork: true } }, "shared"],
    ["フォークかが書かれていない", { repo: { ...repo, fork: undefined } }, "unknown"],
    ["組織の物", { repo: { ...repo, owner: { login: "kumi", type: "Organization" } } }, "shared"],
    ["ほかの人の物に招かれている", { repo: { ...repo, permissions: { admin: false } } }, "shared"],
    ["ほかの人がいる", { people: [{ login: "sakka" }, { login: "henshu" }] }, "shared"],
    ["返事待ちの招待がある", { invited: [{ id: 1 }] }, "shared"],
    ["編集部へ渡した写し", { repo: { ...repo, name: "toudai-editing" } }, "editor_copy"],
    ["編集部へ渡した写し（2つ目）", { repo: { ...repo, name: "toudai-editing-2" } }, "editor_copy"],
    ["公開かが書かれていない", { repo: { ...repo, private: undefined } }, "unknown"],
    ["答えが空", { repo: null }, "unknown"],
    ["人の一覧が空", { people: [] }, "unknown"],
    ["人の一覧の形が違う", { people: {} }, "unknown"],
    ["招待の一覧の形が違う", { invited: {} }, "unknown"],
    ["リポジトリを読み込めない", { status: { repo: 404 } }, "unknown"],
    ["人の一覧を読み込めない", { status: { people: 403 } }, "unknown"],
    ["招待を読み込めない", { status: { invited: 500 } }, "unknown"],
  ])("%s", async (_, answers, expected) => expect((await ask(answers)).result).toBe(expected));

  test("名前を替えた写し（前の名前でつないだまま）も、通信できないときも送らない", async () => {
    expect((await ask({}, "toudai-editing")).result).toBe("editor_copy");
    expect(await checkLearningRepo({ owner: "sakka", repo: "toudai", token: "tkn" }, async () => Promise.reject(new TypeError("offline")))).toBe("unknown");
  });
});

describe("送信", () => {
  test("ファイルが在るだけでは、未送信に数えず、原稿と一緒にも送らない", async () => {
    const { gh, fs, write, common, sending } = await setup();
    await write(MINE, copy(ME));
    await write(THEIRS, copy(PC, 9));
    await noteTouched(fs, DIR, MINE);
    expect(await readWorkSync(fs, WORK, BASE)).toEqual({ unsent: [], otherCount: 0 });
    expect(await sendWork({ ...common, ...sending })).toEqual({ kind: "nothing_to_push" });
    await write(STORY, "一。書き足した\n");
    expect(await sendWork({ ...common, ...sending })).toEqual({ kind: "pushed", adopted: true });
    expect(await gh.files()).toEqual({ [STORY]: "一。書き足した\n", ".aiwriter/config.json": "{}\n", [THEIRS]: copy(PC) });
  });

  test("編集部の返却（台帳だけの送信）にも入れない", async () => {
    const { gh, write, common, sending } = await setup();
    await write(MINE, copy(ME));
    await write(".aiwriter/proposals/proposals.jsonl", "{}\n");
    expect(await sendLedger({ ...common, ...sending })).toMatchObject({ kind: "pushed" });
    expect(Object.keys(await gh.files()).filter(isLearningPath)).toEqual([THEIRS]);
  });

  test("名指しした自分の端末の分だけ、原稿と一緒に送る。ほかの端末の分は書き換わっていても送らない", async () => {
    const { gh, write, push } = await setup();
    await write(MINE, copy(ME));
    await write(THEIRS, "壊れた");
    await write(STORY, "二\n");
    expect(await push(MINE)).toMatchObject({ kind: "pushed", adopted: true });
    expect(await gh.files()).toMatchObject({ [STORY]: "二\n", [MINE]: copy(ME), [THEIRS]: copy(PC) });
    // 次に確かめに落ちたとき（名指ししない）は、増えた分を送らない。前に送った分は消さない
    await write(MINE, copy(ME, 5));
    await write(STORY, "三\n");
    expect(await push()).toMatchObject({ kind: "pushed", adopted: true });
    expect(await gh.files()).toMatchObject({ [STORY]: "三\n", [MINE]: copy(ME) });
  });

  test("学習だけが変わったときは、名指ししても送らない（学習だけの版を作らない）", async () => {
    const { gh, write, push } = await setup();
    const before = gh.head;
    await write(MINE, copy(ME));
    expect(await push(MINE)).toEqual({ kind: "nothing_to_push" });
    expect(gh.head).toBe(before);
  });

  test("作品の .gitignore で外してあるときは、名指ししても送らず、原稿は送れる", async () => {
    const { gh, write, fs, sending } = await setup({ [STORY]: "一\n", ".gitignore": ".aiwriter/ime/\n" });
    await write(MINE, copy(ME));
    await write(STORY, "二\n");
    expect(await pushWork({ fs, dir: DIR, owner: "sakka", repo: "toudai", branch: "main", token: "tkn", ...sending, prepareLearning: async () => [MINE], touched: [MINE] })).toMatchObject({ kind: "pushed", adopted: true });
    expect(await gh.files()).toEqual({ [STORY]: "二\n", ".gitignore": ".aiwriter/ime/\n" });
  });

  test("送った写しが端末から無くなったあと名指ししても、確かめで止まらず原稿を送り、GitHub の写しは消さない", async () => {
    const { gh, fs, write, push } = await setup();
    await write(MINE, copy(ME));
    await write(STORY, "二\n");
    await push(MINE);
    await fs.promises.unlink(`${DIR}/${MINE}`);
    await write(STORY, "三\n");
    expect(await push(MINE)).toMatchObject({ kind: "pushed", adopted: true });
    expect(await gh.files()).toMatchObject({ [STORY]: "三\n", [MINE]: copy(ME) });
  });

  test("前の送信が途中で止まって写しが索引に残っていても、名指ししない次の送信は1回で通り、写しは出ない", async () => {
    const { gh, fs, write, push } = await setup();
    await write(MINE, copy(ME));
    await write(THEIRS, copy(PC, 4));
    for (const filepath of [MINE, THEIRS]) await git.add({ fs, dir: DIR, filepath });
    await write(STORY, "二\n");
    expect(await push()).toMatchObject({ kind: "pushed", adopted: true });
    expect(await gh.files()).toEqual({ [STORY]: "二\n", ".aiwriter/config.json": "{}\n", [THEIRS]: copy(PC) });
  });

  test("端末から無くなっていても、GitHub から消さず、［無くなった話を戻す］にも出さない", async () => {
    const { gh, fs, write, push } = await setup();
    await fs.promises.unlink(`${DIR}/${THEIRS}`);
    await write(STORY, "二\n");
    expect(await push()).toMatchObject({ kind: "pushed" });
    expect((await gh.files())[THEIRS]).toBe(copy(PC));
    const store = new MemoryFileStore();
    for (const path of [STORY, ".aiwriter/config.json"]) store.putExternally(`${WORK}/${path}`, utf8("x"));
    expect(await listDeleted({ store, fs, root: WORK, base: BASE })).toEqual([]);
    expect(await collectChanges(fs, DIR)).toEqual([]);
  });
});

describe("受信", () => {
  test("書庫で、パソコンの分だけが届いたときは、送っていない話のある作品でも自動で受け取る。件数には数えない", async () => {
    const story = `作品A/${STORY}`;
    const learned = `作品A/${THEIRS}`;
    const { gh, write, fetch, read } = await setup({ [story]: "一\n", "作品A/.aiwriter/config.json": "{}\n", [learned]: copy(PC), "作品B/.aiwriter/config.json": "{}\n" });
    await write(story, "この端末の直し\n");
    await gh.commitFiles({ [learned]: copy(PC, 3) });
    expect(await fetch({ fastForwardOnly: true })).toEqual({ kind: "fetched", taken: 0, kept: 1 });
    expect(await read(learned)).toBe(copy(PC, 3));
    expect(await read(story)).toBe("この端末の直し\n");
  });

  test("受信の最中に写しが書き換わっても、原稿の受信は止めない", async () => {
    const { gh, fs, write, fetchHead, read, store } = await setup();
    await gh.commitFiles({ [THEIRS]: copy(PC, 3), [STORY]: "GitHubの直し\n" });
    await fetchHead();
    const input = { fs, dir: DIR, store, storeDir: `works/${WORK}` };
    const plan = await planIncoming(input);
    await write(THEIRS, "途中で変わった");
    expect(await integrateIncoming({ ...input, plan })).toMatchObject({ kind: "integrated", taken: [STORY] });
    expect(await read(STORY)).toBe("GitHubの直し\n");
    expect(await collectChanges(fs, DIR)).toEqual([]);
  });

  test("両方で変わっても競合にせず、あちらの中身にする（自分の分が GitHub で消されたときも）", async () => {
    const { gh, fs, write, push, fetch, fetchHead, read } = await setup();
    await write(MINE, copy(ME));
    await write(STORY, "二\n");
    await push(MINE);
    await write(MINE, copy(ME, 7));
    await write(THEIRS, "この端末で変わった");
    await gh.commitFiles({ [THEIRS]: copy(PC, 2), [MINE]: null });
    await fetchHead();
    expect((await planIncoming({ fs, dir: DIR })).conflicts).toEqual([]);
    expect(await fetch()).toMatchObject({ kind: "fetched" });
    expect(await read(THEIRS)).toBe(copy(PC, 2));
    expect(await read(MINE)).toBeUndefined();
    expect(await collectChanges(fs, DIR)).toEqual([]);
    // そのあとも、ふつうに送れる（索引がそろっている）
    await write(STORY, "三\n");
    expect(await push()).toMatchObject({ kind: "pushed", adopted: true });
  });
});

test("ZIP の書き出しに入れない", async () => {
  const store = new MemoryFileStore();
  for (const path of [STORY, ".aiwriter/config.json", MINE]) store.putExternally(`${WORK}/${path}`, utf8("x"));
  expect(await listWorkFiles(store, WORK, 0)).toEqual({ files: [".aiwriter/config.json", STORY].sort(), empty: [] });
});

test(".gitignore で外した写しが在っても、作品の登録の解除を止めない", async () => {
  const { fs, write, common } = await setup({ [STORY]: "一\n", ".gitignore": ".aiwriter/ime/\n" });
  await write(MINE, copy(ME));
  const store = new MemoryFileStore();
  store.putExternally(`${WORK}/${STORY}`, utf8("一\n"));
  expect(await checkRemovable(store, common.fs, WORK, BASE)).toEqual({ ok: true });
  expect(await readWorkSync(fs, WORK, BASE)).toEqual({ unsent: [], otherCount: 0 });
});
