import "../src/platform/bufferShim";
import git, { Errors } from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import {
  fetchFailure,
  fetchWork,
  githubIdentity,
  outcomeText,
  chooseConflict,
  listConflicts,
  readConflictMaterial,
  parseGitHubUrl,
  pushMessage,
  readRepoTarget,
  sendLedger,
  sendWork,
} from "../src/platform/workSyncRun";
import { readWorkSync } from "../src/platform/workSync";
import { noteTouched, readTouched } from "../src/platform/touchedPaths";
import { steadyGitFsOptions } from "./support/steadyGitFs";
import { FakeGitHub, author } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";

/**
 * 同期の画面の［取ってくる］［送る］（`src/platform/workSyncRun.ts`。引継ぎ書 59章）。
 * GitHub は偽物（`FakeGitHub`）。作品は作り物（`_確認用`）だけ。合言葉も作り物
 */

const BASE = "/works";
const WORK = "灯台守_確認用";
const DIR = `${BASE}/${WORK}`;
const start = { "本文/第1話 手紙.txt": "一\n", "本文/第2話 灯.txt": "二\n", "設定/characters.json": "{}\n" };
const utf8 = (s: string) => new TextEncoder().encode(s);

async function setup(remoteUrl: string | null = "https://github.com/sakka/toudai.git", msPerWrite = 1_000, files: Record<string, string> = start) {
  const gh = new FakeGitHub();
  const remote = await gh.init(files);
  const backend = new MemoryGitFsBackend(msPerWrite);
  const fs = createGitFs(backend, steadyGitFsOptions());
  await fs.promises.mkdir(BASE);
  await fs.promises.mkdir(DIR);
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  for (const [path, s] of Object.entries(files)) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) await fs.promises.mkdir(`${DIR}/${parts.slice(0, i).join("/")}`).catch(() => undefined);
    await fs.promises.writeFile(`${DIR}/${path}`, utf8(s));
    await git.add({ fs, dir: DIR, filepath: path });
  }
  expect(await git.commit({ fs, dir: DIR, message: "はじめ\n", author, committer: author })).toBe(remote.commit);
  if (remoteUrl) await git.setConfig({ fs, dir: DIR, path: "remote.origin.url", value: remoteUrl });
  /** 偽の取得：向こうの版の物を手元へ写す */
  const copyCommit = async (oid: string) => {
    const { commit } = await git.readCommit({ fs: gh.fs, dir: gh.dir, oid });
    const walk = async (tree: string) => {
      for (const entry of (await git.readTree({ fs: gh.fs, dir: gh.dir, oid: tree })).tree) {
        if (entry.type === "tree") await walk(entry.oid);
        else {
          const { blob } = await git.readBlob({ fs: gh.fs, dir: gh.dir, oid: entry.oid });
          await git.writeBlob({ fs, dir: DIR, blob });
        }
      }
      const { object } = await git.readObject({ fs: gh.fs, dir: gh.dir, oid: tree, format: "content" });
      await git.writeObject({ fs, dir: DIR, type: "tree", object: object as Uint8Array, format: "content" });
    };
    await walk(commit.tree);
    const { object } = await git.readObject({ fs: gh.fs, dir: gh.dir, oid, format: "content" });
    await git.writeObject({ fs, dir: DIR, type: "commit", object: object as Uint8Array, format: "content" });
  };
  const fetchHead = async () => {
    await copyCommit(gh.head);
    await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: gh.head, force: true });
    return gh.head;
  };
  const deps = { fs, root: WORK, base: BASE, token: "tkn" };
  const send = (message = "モバイル版で書いた") =>
    sendWork({ ...deps, author: githubIdentity("sakka", 1234), message, fetcher: gh.fetch, apiBase: "https://api.test", adopt: copyCommit });
  const store = new GitFsFileStore(backend);
  const fetch = (extra: { fastForwardOnly?: boolean } = {}) => fetchWork({ ...deps, store, storeDir: `works/${WORK}`, fetchHead, ...extra });
  const read = async (path: string) => new TextDecoder().decode((await fs.promises.readFile(`${DIR}/${path}`)) as Uint8Array);
  return { gh, fs, send, fetch, read, store, copyCommit };
}

describe("送り先", () => {
  test("GitHub の https・ssh の名前だけを読む。ほかは分からない", () => {
    expect(parseGitHubUrl("https://github.com/sakka/灯台守.git")).toBeUndefined(); // 日本語のリポジトリ名は GitHub に無い
    expect(parseGitHubUrl("https://github.com/sakka/toudai.git")).toEqual({ owner: "sakka", repo: "toudai" });
    expect(parseGitHubUrl("https://github.com/sakka/toudai")).toEqual({ owner: "sakka", repo: "toudai" });
    expect(parseGitHubUrl("git@github.com:sakka/toudai.git")).toEqual({ owner: "sakka", repo: "toudai" });
    expect(parseGitHubUrl("https://x-access-token@github.com/sakka/toudai.git")).toEqual({ owner: "sakka", repo: "toudai" });
    expect(parseGitHubUrl("https://gitlab.com/sakka/toudai.git")).toBeUndefined();
    expect(parseGitHubUrl("https://github.com/sakka/../x")).toBeUndefined();
  });

  test("リポジトリの origin と今の枝。origin が無ければ分からない", async () => {
    const { fs } = await setup("https://github.com/sakka/toudai.git");
    expect(await readRepoTarget(fs, DIR)).toEqual({ owner: "sakka", repo: "toudai", branch: "main" });
    const none = await setup(null);
    expect(await readRepoTarget(none.fs, DIR)).toBeUndefined();
    expect(await none.send()).toEqual({ kind: "no_remote" });
  });
});

describe("送る", () => {
  test("書き換えた話を送り、送ったあとは送っていない話が0になる。版の見出しは送った話", async () => {
    const { gh, fs, send } = await setup("https://github.com/sakka/toudai.git");
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("一。書き足した\n"));
    expect(await send("モバイル版で書いた：第1話 手紙")).toEqual({ kind: "pushed", adopted: true });
    expect((await gh.files())["本文/第1話 手紙.txt"]).toBe("一。書き足した\n");
    const { commit } = await git.readCommit({ fs: gh.fs, dir: gh.dir, oid: gh.head });
    expect(commit.message.trim()).toBe("モバイル版で書いた：第1話 手紙");
    expect(await readWorkSync(fs, WORK, BASE)).toEqual({ unsent: [], otherCount: 0 });
    expect(await send()).toEqual({ kind: "nothing_to_push" });
  });

  test("同じ秒に同じ大きさで書き換えた話も、アプリが控えていれば送る。送ったら控えを消す", async () => {
    const { gh, fs, send } = await setup("https://github.com/sakka/toudai.git", 0);
    await fs.promises.writeFile(`${DIR}/本文/第2話 灯.txt`, utf8("弐\n")); // 「二」と同じ3バイト
    // 控えが無いと見落として、何も送らない（送り漏れ）
    expect(await send()).toEqual({ kind: "nothing_to_push" });
    await noteTouched(fs, DIR, "本文/第2話 灯.txt");
    expect(await send()).toEqual({ kind: "pushed", adopted: true });
    expect((await gh.files())["本文/第2話 灯.txt"]).toBe("弐\n");
    expect(await readTouched(fs, DIR)).toEqual([]);
  });

  test("向こうが先へ進んでいたら送らず、先に取ってくるよう出す。取ってきて取り込めば送れる", async () => {
    const { gh, fs, send, fetch, read } = await setup("https://github.com/sakka/toudai.git");
    // もう1台が第2話を書き換えて送った
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("この端末で書いた\n"));
    const other = await gh.commitFiles({ "本文/第2話 灯.txt": "GitHubで書いた\n" });
    expect(other).toBe(gh.head);
    const behind = await send();
    expect(behind).toEqual({ kind: "behind" });
    expect(outcomeText(behind)).toContain("［GitHub から受信］");
    expect(await fetch()).toEqual({ kind: "fetched", taken: 1, kept: 1 });
    expect(await read("本文/第2話 灯.txt")).toBe("GitHubで書いた\n");
    expect(await read("本文/第1話 手紙.txt")).toBe("この端末で書いた\n");
    expect(await send()).toEqual({ kind: "pushed", adopted: true });
    expect(await gh.files()).toMatchObject({ "本文/第1話 手紙.txt": "この端末で書いた\n", "本文/第2話 灯.txt": "GitHubで書いた\n" });
  });

  test("合言葉が切れていれば（401）サインインし直すよう出す", async () => {
    const { gh, fs, send } = await setup("https://github.com/sakka/toudai.git");
    gh.failAt.ref = 401;
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("x\n"));
    const result = await send();
    expect(result).toEqual({ kind: "failed", reason: "sign_in_again" });
    expect(outcomeText(result)).toContain("サインインし直して");
  });
});

describe("取ってくる", () => {
  test("向こうに新しい版が無ければ「新しい変更はありません」", async () => {
    const { fetch } = await setup();
    expect(await fetch()).toEqual({ kind: "up_to_date" });
  });

  test("両方で同じ話を書き換えていたら、何も動かさずに競合の話を返す", async () => {
    const { gh, fs, fetch, read } = await setup("https://github.com/sakka/toudai.git");
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("この端末\n"));
    await gh.commitFiles({ "本文/第1話 手紙.txt": "GitHub\n" });
    const head = await git.resolveRef({ fs, dir: DIR, ref: "HEAD" });
    const result = await fetch();
    expect(result).toEqual({ kind: "conflicts", paths: ["本文/第1話 手紙.txt"] });
    expect(outcomeText(result)).toContain("1話");
    expect(await read("本文/第1話 手紙.txt")).toBe("この端末\n");
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(head);
  });

  test("競合の話を並べ、選び終えたら取り込む。そのあと送れる", async () => {
    const { gh, fs, fetch, send, read, store } = await setup("https://github.com/sakka/toudai.git");
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("この端末\n"));
    await fs.promises.writeFile(`${DIR}/本文/第2話 灯.txt`, utf8("この端末二\n"));
    await gh.commitFiles({ "本文/第1話 手紙.txt": "GitHub\n", "本文/第2話 灯.txt": "GitHub二\n" });
    expect(await fetch()).toMatchObject({ kind: "conflicts" });
    expect(await listConflicts(fs, WORK, BASE)).toEqual([{ path: "本文/第1話 手紙.txt" }, { path: "本文/第2話 灯.txt" }]);
    const io = { fs, root: WORK, base: BASE, store, storeDir: `works/${WORK}` };
    const first = (await readConflictMaterial({ ...io, path: "本文/第1話 手紙.txt" }))!;
    expect([first.ours.text, first.theirs.text]).toEqual(["この端末\n", "GitHub\n"]);
    // 1つ目を選んだだけでは取り込まない
    expect(await chooseConflict({ ...io, material: first, choice: "ours" })).toEqual({ applied: { ok: true, choice: "ours" } });
    expect(await listConflicts(fs, WORK, BASE)).toEqual([{ path: "本文/第1話 手紙.txt", decision: "ours" }, { path: "本文/第2話 灯.txt" }]);
    const second = (await readConflictMaterial({ ...io, path: "本文/第2話 灯.txt" }))!;
    const done = await chooseConflict({ ...io, material: second, choice: "theirs" });
    expect(done).toEqual({ applied: { ok: true, choice: "theirs", exact: true }, outcome: { kind: "fetched", taken: 0, kept: 1 } });
    expect(await read("本文/第2話 灯.txt")).toBe("GitHub二\n");
    expect(await listConflicts(fs, WORK, BASE)).toEqual([]);
    expect(await send()).toEqual({ kind: "pushed", adopted: true });
    expect(await gh.files()).toMatchObject({ "本文/第1話 手紙.txt": "この端末\n", "本文/第2話 灯.txt": "GitHub二\n" });
  });

  test("選んだあとの受信だけが失敗したら、「選べなかった」と言わない。もう一度受信すれば済む", async () => {
    const { gh, fs, fetch, read, store } = await setup("https://github.com/sakka/toudai.git");
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("この端末\n"));
    await gh.commitFiles({ "本文/第1話 手紙.txt": "GitHub\n", "本文/第2話 灯.txt": "GitHub二\n" });
    await fetch();
    const io = { fs, root: WORK, base: BASE, store, storeDir: `works/${WORK}` };
    const material = (await readConflictMaterial({ ...io, path: "本文/第1話 手紙.txt" }))!;
    const real = store.writeFile.bind(store);
    store.writeFile = async (path, ...rest) => {
      if (path.endsWith("第2話 灯.txt")) throw new Error("書けない（作り物）");
      return real(path, ...rest);
    };
    const done = await chooseConflict({ ...io, material, choice: "both" });
    expect(done.applied).toMatchObject({ ok: true, choice: "both" });
    expect(done.outcome).toBeUndefined();
    expect(done.unfinished).toBeInstanceOf(Error);
    store.writeFile = real;
    expect(await fetch()).toMatchObject({ kind: "fetched" });
    expect([await read("本文/第1話 手紙.txt"), await read("本文/第2話 灯.txt")]).toEqual(["この端末\n", "GitHub二\n"]);
    expect((await store.listFiles(`works/${WORK}/本文`)).filter((name) => name.includes(".conflict-"))).toHaveLength(1);
  });

  test("自動の取得（早送りだけ）：こちらに送っていない変更が無ければ取り込み、あれば取ってくるだけで原稿に触れない", async () => {
    const clean = await setup();
    await clean.gh.commitFiles({ "本文/第2話 灯.txt": "GitHubで書いた\n" });
    expect(await clean.fetch({ fastForwardOnly: true })).toEqual({ kind: "fetched", taken: 1, kept: 0 });
    expect(await clean.read("本文/第2話 灯.txt")).toBe("GitHubで書いた\n");
    expect(await clean.fetch({ fastForwardOnly: true })).toEqual({ kind: "up_to_date" });

    const dirty = await setup();
    await dirty.fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("この端末で書いた\n"));
    await dirty.gh.commitFiles({ "本文/第2話 灯.txt": "GitHubで書いた\n" });
    const head = await git.resolveRef({ fs: dirty.fs, dir: DIR, ref: "HEAD" });
    expect(await dirty.fetch({ fastForwardOnly: true })).toEqual({ kind: "held" });
    expect(await dirty.read("本文/第2話 灯.txt")).toBe("二\n");
    expect(await dirty.read("本文/第1話 手紙.txt")).toBe("この端末で書いた\n");
    expect(await git.resolveRef({ fs: dirty.fs, dir: DIR, ref: "HEAD" })).toBe(head);
    // 押した［取ってくる］なら取り込む
    expect(await dirty.fetch()).toEqual({ kind: "fetched", taken: 1, kept: 1 });
  });

  /*
    2026-12-05 iPad：自動の受信が novels を3分半確かめた。取り込むかを決める下調べ（planIncoming。作業の木を全部たどる）を、
    決めるときと取り込むときに2回していた（引継ぎ書 264章）。決めた下調べをそのまま取り込みに使う
  */
  test("自動の取得：作業の木をたどる下調べは1回だけ", async () => {
    const env = await setup();
    await env.gh.commitFiles({ "本文/第2話 灯.txt": "GitHubで書いた\n" });
    let walks = 0;
    const readdir = env.fs.promises.readdir.bind(env.fs.promises);
    env.fs.promises.readdir = (async (path: string) => {
      if (path === DIR) walks += 1;
      return readdir(path);
    }) as typeof env.fs.promises.readdir;
    expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "fetched", taken: 1, kept: 0 });
    expect(walks).toBe(1);
  });

  test("自動の取得：こちらの変更が字数の記録の基準を置き直しただけなら止めずに取り込む（2026-11-20 夜 作者の答え）", async () => {
    const env = await setup();
    const stats = `${JSON.stringify({ schemaVersion: "1", deviceId: "phone1", days: [], baseline: { net: 3, gross: 3, fileCount: 2, conflictedCount: 0, measuredAt: "2026-11-20T10:00:00.000Z" } }, null, 2)}\n`;
    await env.fs.promises.mkdir(`${DIR}/.aiwriter`).catch(() => undefined);
    await env.fs.promises.mkdir(`${DIR}/.aiwriter/stats`).catch(() => undefined);
    await env.fs.promises.writeFile(`${DIR}/.aiwriter/stats/phone1.json`, utf8(stats));
    await env.gh.commitFiles({ "本文/第2話 灯.txt": "GitHubで書いた\n" });
    expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "fetched", taken: 1, kept: 1 });
    expect(await env.read("本文/第2話 灯.txt")).toBe("GitHubで書いた\n");
    expect(await env.read(".aiwriter/stats/phone1.json")).toBe(stats);
  });

  describe("自動の取得：書庫は、送っていない分がある作品だけを止める（2026-12-04 作者の答え A。引継ぎ書 251章）", () => {
    const MINATO = "港_確認用";
    const MISAKI = "岬_確認用";
    const library = {
      [`${MINATO}/.aiwriter/config.json`]: "{}\n",
      [`${MINATO}/本文/第1話.txt`]: "港一\n",
      [`${MINATO}/本文/第2話.txt`]: "港二\n",
      [`${MISAKI}/.aiwriter/config.json`]: "{}\n",
      [`${MISAKI}/本文/第1話.txt`]: "岬一\n",
      "README.md": "書庫\n",
    };

    test("港に送っていない話があり、あちらが岬だけを変えたら、岬を取り込み、港はそのまま残す", async () => {
      const env = await setup(undefined, undefined, library);
      await env.fs.promises.writeFile(`${DIR}/${MINATO}/本文/第1話.txt`, utf8("港でこの端末が書いた\n"));
      await env.gh.commitFiles({ [`${MISAKI}/本文/第1話.txt`]: "岬でGitHubが書いた\n" });
      expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "fetched", taken: 1, kept: 1 });
      expect(await env.read(`${MISAKI}/本文/第1話.txt`)).toBe("岬でGitHubが書いた\n");
      expect(await env.read(`${MINATO}/本文/第1話.txt`)).toBe("港でこの端末が書いた\n");
      // 港の「送っていない話」は、取り込んだあとも同じに数える（送れば港の1話だけが届く）
      const state = await readWorkSync(env.fs, `${WORK}/${MINATO}`, BASE);
      expect(state?.unsent.map((file) => file.path)).toEqual([`${WORK}/${MINATO}/本文/第1話.txt`]);
      expect(await readWorkSync(env.fs, `${WORK}/${MISAKI}`, BASE)).toEqual({ unsent: [], otherCount: 0 });
    });

    test("あちらが港（送っていない話がある作品）の別の話も変えていたら、書庫ごと止める（HEAD は1つなので、港だけを残して進められない）", async () => {
      const env = await setup(undefined, undefined, library);
      await env.fs.promises.writeFile(`${DIR}/${MINATO}/本文/第1話.txt`, utf8("港でこの端末が書いた\n"));
      await env.gh.commitFiles({ [`${MINATO}/本文/第2話.txt`]: "港二をGitHubが書いた\n", [`${MISAKI}/本文/第1話.txt`]: "岬でGitHubが書いた\n" });
      const head = await git.resolveRef({ fs: env.fs, dir: DIR, ref: "HEAD" });
      expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "held" });
      expect(await env.read(`${MINATO}/本文/第2話.txt`)).toBe("港二\n");
      expect(await env.read(`${MISAKI}/本文/第1話.txt`)).toBe("岬一\n");
      expect(await git.resolveRef({ fs: env.fs, dir: DIR, ref: "HEAD" })).toBe(head);
    });

    test("書庫の直下のファイルに送っていない変更があっても、あちらが岬だけを変えたなら取り込む。直下をあちらも変えたら止める", async () => {
      const env = await setup(undefined, undefined, library);
      await env.fs.promises.writeFile(`${DIR}/README.md`, utf8("書庫（この端末）\n"));
      await env.gh.commitFiles({ [`${MISAKI}/本文/第1話.txt`]: "岬でGitHubが書いた\n" });
      expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "fetched", taken: 1, kept: 1 });
      await env.gh.commitFiles({ "NOTES.md": "GitHubの覚え書き\n" });
      expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "held" });
      expect(await env.read("README.md")).toBe("書庫（この端末）\n");
    });

    test("両方が同じに書き換えた話（同じ）は、送っていない分に数えず止めない", async () => {
      const env = await setup(undefined, undefined, library);
      await env.fs.promises.writeFile(`${DIR}/${MINATO}/本文/第1話.txt`, utf8("同じ文\n"));
      await env.gh.commitFiles({ [`${MINATO}/本文/第1話.txt`]: "同じ文\n", [`${MISAKI}/本文/第1話.txt`]: "岬でGitHubが書いた\n" });
      expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "fetched", taken: 1, kept: 0 });
      expect(await readWorkSync(env.fs, `${WORK}/${MINATO}`, BASE)).toEqual({ unsent: [], otherCount: 0 });
    });

    test("ほかの機械の字数の記録だけが、送っていない話のある作品で変わっていても止めずに取り込む（2026-12-04 作者の答え A'。引継ぎ書 252章）", async () => {
      const other = `${MINATO}/.aiwriter/stats/note-pc.json`;
      const env = await setup(undefined, undefined, { ...library, [other]: "{\"days\":[]}\n" });
      await env.fs.promises.writeFile(`${DIR}/${MINATO}/本文/第1話.txt`, utf8("港でこの端末が書いた\n"));
      await env.gh.commitFiles({ [other]: "{\"days\":[1]}\n", [`${MISAKI}/本文/第1話.txt`]: "岬でGitHubが書いた\n" });
      expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "fetched", taken: 2, kept: 1 });
      expect(await env.read(other)).toBe("{\"days\":[1]}\n");
      expect(await env.read(`${MISAKI}/本文/第1話.txt`)).toBe("岬でGitHubが書いた\n");
      expect(await env.read(`${MINATO}/本文/第1話.txt`)).toBe("港でこの端末が書いた\n");
      const state = await readWorkSync(env.fs, `${WORK}/${MINATO}`, BASE);
      expect(state?.unsent.map((file) => file.path)).toEqual([`${WORK}/${MINATO}/本文/第1話.txt`]);
      expect(state?.otherCount).toBe(0);
    });

    test("字数の記録でも、こちらも書き換えていれば（競合）止める", async () => {
      const mine = `${MINATO}/.aiwriter/stats/note-pc.json`;
      const env = await setup(undefined, undefined, { ...library, [mine]: "{\"days\":[]}\n" });
      await env.fs.promises.writeFile(`${DIR}/${mine}`, utf8("{\"days\":[2]}\n"));
      await env.gh.commitFiles({ [mine]: "{\"days\":[1]}\n", [`${MISAKI}/本文/第1話.txt`]: "岬でGitHubが書いた\n" });
      expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "held" });
      expect(await env.read(`${MISAKI}/本文/第1話.txt`)).toBe("岬一\n");
    });

    test("競合が1つでもあれば、書庫ごと止める（選ぶのは同期の画面）", async () => {
      const env = await setup(undefined, undefined, library);
      await env.fs.promises.writeFile(`${DIR}/${MINATO}/本文/第1話.txt`, utf8("港でこの端末が書いた\n"));
      await env.gh.commitFiles({ [`${MINATO}/本文/第1話.txt`]: "港でGitHubが書いた\n", [`${MISAKI}/本文/第1話.txt`]: "岬でGitHubが書いた\n" });
      expect(await env.fetch({ fastForwardOnly: true })).toEqual({ kind: "held" });
      expect(await env.read(`${MISAKI}/本文/第1話.txt`)).toBe("岬一\n");
    });
  });

  test("取得の失敗の分け方（401・404・届かない）", () => {
    expect(fetchFailure(new Errors.HttpError(401, "Unauthorized", ""))).toBe("sign_in_again");
    expect(fetchFailure(new Errors.HttpError(404, "Not Found", ""))).toBe("no_access");
    expect(fetchFailure(new TypeError("Failed to fetch"))).toBe("offline");
  });
});

test("版の見出しは送る話の名前（3話より多ければ ほかN話）。書き手は GitHub の返信しないアドレス", () => {
  expect(githubIdentity("sakka", 1234)).toEqual({ name: "sakka", email: "1234+sakka@users.noreply.github.com" });
  expect(githubIdentity("sakka")).toEqual({ name: "sakka", email: "sakka@users.noreply.github.com" });
  expect(pushMessage([])).toBe("モバイル版で書いた");
  expect(pushMessage(["灯台守_確認用/本文/第1話 手紙.txt"])).toBe("モバイル版で書いた：第1話 手紙");
  expect(pushMessage(["a/1.txt", "a/2.txt", "a/3.txt", "a/4.txt", "a/5.txt"])).toBe("モバイル版で書いた：1・2・3 ほか2話");
});

describe("GitHub の枝が、前に同期した版より古い版へ戻された（引継ぎ書 371章）", () => {
  const rewind = async () => {
    const env = await setup();
    const old = await git.resolveRef({ fs: env.fs, dir: DIR, ref: "HEAD" });
    // 2つめの版まで同期してから、GitHub の枝だけが1つめへ戻る
    await env.fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("一\nあとから書いた分\n"));
    await env.fs.promises.writeFile(`${DIR}/本文/第3話 舟.txt`, utf8("三\n"));
    for (const filepath of ["本文/第1話 手紙.txt", "本文/第3話 舟.txt"]) await git.add({ fs: env.fs, dir: DIR, filepath });
    const synced = await git.commit({ fs: env.fs, dir: DIR, message: "2つめ\n", author, committer: author });
    const story = async () => new TextDecoder().decode((await env.fs.promises.readFile(`${DIR}/本文/第1話 手紙.txt`)) as Uint8Array);
    const fetch = (extra: object) => fetchWork({ fs: env.fs, root: WORK, base: BASE, token: "t", store: env.store, storeDir: `works/${WORK}`, rewoundRecheckMs: 0, fetchHead: async () => {
      await git.writeRef({ fs: env.fs, dir: DIR, ref: "refs/remotes/origin/main", value: old, force: true });
      return old;
    }, ...extra });
    return { ...env, old, synced, story, fetch };
  };
  test("自動の受信・全体同期・引き下げは取り込まない。本文も手元の版もそのまま", async () => {
    const { fs, synced, story, fetch } = await rewind();
    for (const extra of [{ fastForwardOnly: true }, {}, { confirmRewound: async () => false }]) {
      const outcome = await fetch(extra);
      expect(outcome).toEqual({ kind: "rewound" });
      expect(outcomeText(outcome)).toContain("古くなっている");
    }
    expect(await story()).toBe("一\nあとから書いた分\n");
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(synced);
  });
  test("同期の画面で［GitHub の内容に合わせる］を選んだときだけ取り込む", async () => {
    const { story, fetch } = await rewind();
    expect((await fetch({ confirmRewound: async () => true })).kind).toBe("fetched");
    expect(await story()).toBe("一\n");
  });
  test("取り込まなければ、取ってきた版の印も戻す。書きかけのある話が「競合」にならず、競合の画面から古い版が入らない", async () => {
    const { fs, synced, fetch } = await rewind();
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("一\nあとから書いた分\n書きかけ\n"));
    expect(await fetch({ fastForwardOnly: true })).toEqual({ kind: "rewound" });
    expect(await git.resolveRef({ fs, dir: DIR, ref: "refs/remotes/origin/main" })).toBe(synced);
    expect(await listConflicts(fs, WORK, BASE)).toEqual([]);
  });
  test("聞き直しで通信が切れても・窓が出ているあいだに落ちても、古い版の印を残さない", async () => {
    const { fs, synced, old, fetch } = await rewind();
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("一\nあとから書いた分\n書きかけ\n"));
    const mark = () => git.resolveRef({ fs, dir: DIR, ref: "refs/remotes/origin/main" });
    let times = 0;
    const cut = async () => {
      if (times++ > 0) throw new TypeError("Failed to fetch");
      await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: old, force: true });
      return old;
    };
    expect((await fetch({ fetchHead: cut, confirmRewound: async () => true })).kind).toBe("failed");
    expect([await mark(), await listConflicts(fs, WORK, BASE)]).toEqual([synced, []]);
    let during: string | undefined;
    await fetch({ confirmRewound: async () => ((during = await mark()), false) });
    expect(during).toBe(synced);
  });
  test("手元の歴史が途切れていても、GitHub が「古い」と答えれば取り込まない。「新しい」なら取り込む", async () => {
    const { story, fetch, old } = await rewind();
    const answer = (relation: string) => ({ fetchHead: async (_target: unknown, onRelation: (one: string) => void) => (onRelation(relation), old) });
    expect(await fetch(answer("behind"))).toEqual({ kind: "rewound" });
    expect(await story()).toBe("一\nあとから書いた分\n");
    expect((await fetch(answer("ahead"))).kind).toBe("fetched");
  });
  test("続きでない版に作り直されていたら（diverged）、取り込まない。同期の画面で選んだときだけ取り込む。印も戻す", async () => {
    const { fs, synced, story, fetch, old } = await rewind();
    const answer = { fetchHead: async (_target: unknown, onRelation: (one: string) => void) => {
      onRelation("diverged");
      await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: old, force: true });
      return old;
    } };
    const outcome = await fetch({ ...answer, fastForwardOnly: true });
    expect(outcome).toEqual({ kind: "rewritten" });
    expect(outcomeText(outcome)).toContain("続きになっていない");
    expect(await git.resolveRef({ fs, dir: DIR, ref: "refs/remotes/origin/main" })).toBe(synced);
    const asked: string[] = [];
    expect(await fetch({ ...answer, confirmRewound: async (kind: string) => (asked.push(kind), false) })).toEqual({ kind: "rewritten" });
    expect(await story()).toBe("一\nあとから書いた分\n");
    expect((await fetch({ ...answer, confirmRewound: async (kind: string) => (asked.push(kind), true) })).kind).toBe("fetched");
    expect(asked).toEqual(["rewritten", "rewritten"]);
  });
  test("続きの版か、GitHub にも手元にも聞けないとき：どの受信も黙って取り込まず、印も戻す。窓で選んだときだけ取り込む", async () => {
    const { fs, synced, story, fetch } = await rewind();
    const tree = (await git.readCommit({ fs, dir: DIR, oid: (await git.readCommit({ fs, dir: DIR, oid: synced })).commit.parent[0]! })).commit.tree;
    // 親の版が手元に無い（浅い取得）
    const lone = await git.writeCommit({ fs, dir: DIR, commit: { message: "つながらない\n", tree, parent: ["0".repeat(39) + "1"], author, committer: author } });
    const unknown = { fetchHead: async () => (await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: lone, force: true }), lone) };
    for (const extra of [{ fastForwardOnly: true }, {}, { confirmRewound: async () => false }]) expect(await fetch({ ...unknown, ...extra })).toEqual({ kind: "unchecked" });
    expect(await git.resolveRef({ fs, dir: DIR, ref: "refs/remotes/origin/main" })).toBe(synced);
    expect(await story()).toBe("一\nあとから書いた分\n");
    const asked: string[] = [];
    expect((await fetch({ ...unknown, confirmRewound: async (kind: string) => (asked.push(kind), true) })).kind).toBe("fetched");
    expect(asked).toEqual(["unchecked"]);
  });
  test("聞き直しだけが失敗しても、1回目の答え（続きでない）で訊く", async () => {
    const { fs, synced, story, fetch } = await rewind();
    const lone = await git.writeCommit({ fs, dir: DIR, commit: { message: "つながらない\n", tree: (await git.readCommit({ fs, dir: DIR, oid: synced })).commit.tree, parent: [], author, committer: author } });
    let times = 0;
    const asked: string[] = [];
    const outcome = await fetch({
      fetchHead: async (_target: unknown, onRelation: (one: string) => void) => {
        if (times++ === 0) onRelation("diverged");
        await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: lone, force: true });
        return lone;
      },
      confirmRewound: async (kind: string) => (asked.push(kind), false),
    });
    expect([times, asked, outcome]).toEqual([2, ["rewritten"], { kind: "rewritten" }]);
    expect(await story()).toBe("一\nあとから書いた分\n");
  });
  test("合わせると答えたのは、その1回だけ：取り込み終えた・途中でやめたあとに、また古い版へ戻されたら、もう一度止める", async () => {
    const point = (env: Awaited<ReturnType<typeof rewind>>, oid: string) => ({ fetchHead: async () => (await git.writeRef({ fs: env.fs, dir: DIR, ref: "refs/remotes/origin/main", value: oid, force: true }), oid) });
    // 取り込み終えたあと：新しい版へ戻り、また古い版に見えた
    const done = await rewind();
    expect((await done.fetch({ confirmRewound: async () => true })).kind).toBe("fetched");
    expect((await done.fetch(point(done, done.synced))).kind).toBe("fetched");
    expect(await done.story()).toBe("一\nあとから書いた分\n");
    expect(await done.fetch({ fastForwardOnly: true })).toEqual({ kind: "rewound" });
    expect(await done.story()).toBe("一\nあとから書いた分\n");
    // 競合を選ばないうちに GitHub が元へ戻り、書きかけも元へ戻した
    const left = await rewind();
    const file = `${DIR}/本文/第1話 手紙.txt`;
    await left.fs.promises.writeFile(file, utf8("一\nあとから書いた分\n書きかけ\n"));
    expect((await left.fetch({ confirmRewound: async () => true })).kind).toBe("conflicts");
    expect((await left.fetch(point(left, left.synced))).kind).toBe("up_to_date");
    await left.fs.promises.writeFile(file, utf8("一\nあとから書いた分\n"));
    expect(await left.fetch({ fastForwardOnly: true })).toEqual({ kind: "rewound" });
    expect(await left.story()).toBe("一\nあとから書いた分\n");
  });
  test("合わせると答えて競合を選んでいるあいだは、自動の受信が印を戻さず、もう一度訊かない", async () => {
    const { fs, old, fetch } = await rewind();
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("一\nあとから書いた分\n書きかけ\n"));
    const mark = () => git.resolveRef({ fs, dir: DIR, ref: "refs/remotes/origin/main" });
    expect((await fetch({ confirmRewound: async () => true })).kind).toBe("conflicts");
    expect(await mark()).toBe(old);
    expect((await fetch({ fastForwardOnly: true })).kind).toBe("held");
    expect(await mark()).toBe(old);
    expect((await listConflicts(fs, WORK, BASE)).length).toBe(1);
    let asked = 0;
    expect((await fetch({ confirmRewound: async () => (asked++, false) })).kind).toBe("conflicts");
    expect(asked).toBe(0);
  });
  test("受け取れなかったときに「送れませんでした」と言わない", async () => {
    const { fetch } = await rewind();
    const outcome = await fetch({ fetchHead: async () => Promise.reject(new Error("分からない失敗")) });
    expect(outcomeText(outcome)).toContain("受信できませんでした");
    expect(outcomeText({ kind: "failed", reason: "unknown" })).toContain("送信できませんでした");
  });
  test("送った直後の古い答えなら、もう一度聞いて新しい版に替わっていれば、訊かない", async () => {
    const { synced, old, fetch } = await rewind();
    let asked = 0;
    const heads = [old, synced];
    expect(await fetch({ fetchHead: async () => heads.shift()!, confirmRewound: async () => (asked++, true) })).toEqual({ kind: "up_to_date" });
    expect(asked).toBe(0);
  });
  test("送るときは「GitHub のほうが新しい」と言わない", async () => {
    const { fs, send, story } = await rewind();
    await fs.promises.writeFile(`${DIR}/本文/第2話 灯.txt`, utf8("二\n続き\n"));
    expect(await send()).toEqual({ kind: "rewound" });
    expect(await story()).toBe("一\nあとから書いた分\n");
  });
});

describe("台帳だけを送る（編集者メニューの「6. 校閲終了・作者へ返却」。設計書 13.4）", () => {
  test("台帳（.aiwriter）だけが変わっていれば、それだけを送る", async () => {
    const { gh, fs } = await setup("https://github.com/sakka/toudai.git");
    await fs.promises.mkdir(`${DIR}/.aiwriter`).catch(() => undefined);
    await fs.promises.mkdir(`${DIR}/.aiwriter/locks`).catch(() => undefined);
    await fs.promises.writeFile(`${DIR}/.aiwriter/locks/locks.jsonl`, utf8('{"kind":"acquire"}\n'));
    const outcome = await sendLedger({ fs, root: WORK, base: BASE, token: "tkn", author: githubIdentity("henshu", 99), message: "校閲終了", fetcher: gh.fetch, apiBase: "https://api.test" });
    expect(outcome.kind).toBe("pushed");
    expect((await gh.files())[".aiwriter/locks/locks.jsonl"]).toBe('{"kind":"acquire"}\n');
  });

  test("本文が変わっていれば、台帳も含めて何も送らずに止め、変わった道を返す", async () => {
    const { gh, fs } = await setup("https://github.com/sakka/toudai.git");
    const before = gh.head;
    await fs.promises.mkdir(`${DIR}/.aiwriter`).catch(() => undefined);
    await fs.promises.writeFile(`${DIR}/.aiwriter/note.jsonl`, utf8("{}\n"));
    await fs.promises.writeFile(`${DIR}/本文/第1話 手紙.txt`, utf8("編集部が書き換えた\n"));
    const outcome = await sendLedger({ fs, root: WORK, base: BASE, token: "tkn", author: githubIdentity("henshu", 99), message: "校閲終了", fetcher: gh.fetch, apiBase: "https://api.test" });
    expect(outcome).toEqual({ kind: "outside_ledger", files: ["本文/第1話 手紙.txt"] });
    expect(gh.head).toBe(before);
  });

  /*
    手順を通しで見る（引継ぎ書 287章の不具合1）：2. 校閲範囲の選択（鍵を取って台帳を送る）→ 4. 提案を置く → 6. 校閲終了・作者へ返却。
    2. と 6. のあいだに受信は無い。2. のあと手元へ取り込めなかったときも、6. が GitHub に届くこと
  */
  describe("2. → 4. → 6. を続けて（あいだに受信を挟まない）", () => {
    const LOCKS = ".aiwriter/locks/locks.jsonl";
    const PROPOSALS = ".aiwriter/proposals/proposals.jsonl";
    const acquire = '{"kind":"acquire","file":"本文/第1話 手紙.txt","holder":"henshu"}\n';
    const release = '{"kind":"release","file":"本文/第1話 手紙.txt","holder":"henshu"}\n';
    const proposal = '{"id":"p1","file":"本文/第1話 手紙.txt","before":"一","after":"壱"}\n';

    async function walk(adoptOf: (copyCommit: (oid: string) => Promise<void>) => (commit: string) => Promise<void>, receiveAtSecond = true) {
      const env = await setup("https://github.com/sakka/toudai.git");
      const adopt = adoptOf(env.copyCommit);
      const { fs } = env;
      const write = async (path: string, s: string) => {
        const parts = path.split("/");
        for (let i = 1; i < parts.length; i++) await fs.promises.mkdir(`${DIR}/${parts.slice(0, i).join("/")}`).catch(() => undefined);
        await fs.promises.writeFile(`${DIR}/${path}`, utf8(s));
      };
      // 受信は shell と同じく、早送りに限らない取り込み（台帳の .jsonl は両側の行を残す）
      const ledger = (message: string, receive = true) =>
        sendLedger({
          fs,
          root: WORK,
          base: BASE,
          token: "tkn",
          author: githubIdentity("henshu", 99),
          message,
          fetcher: env.gh.fetch,
          apiBase: "https://api.test",
          adopt,
          ...(receive ? { receive: () => env.fetch() } : {}),
        });
      // 2. 鍵を取って知らせる
      await write(LOCKS, acquire);
      const second = await ledger("校閲範囲：第1話", receiveAtSecond);
      // 4. 提案を置く（台帳に1行）
      await write(PROPOSALS, proposal);
      // 6. 鍵を外して返す
      await write(LOCKS, acquire + release);
      const sixth = await ledger("校閲終了");
      const head = await git.resolveRef({ fs, dir: DIR, ref: "HEAD" });
      const sync = await readWorkSync(fs, WORK, BASE);
      return { ...env, second, sixth, head, sync };
    }

    test("取り込めたとき：6. で提案と鍵を外した行が届く", async () => {
      const { gh, second, sixth, head, sync } = await walk((copyCommit) => copyCommit);
      expect(second).toEqual({ kind: "pushed", adopted: true });
      expect(sixth).toEqual({ kind: "pushed", adopted: true });
      expect(head).toBe(gh.head);
      expect(sync).toEqual({ unsent: [], otherCount: 0 });
      const files = await gh.files();
      expect(files[LOCKS]).toBe(acquire + release);
      expect(files[PROPOSALS]).toBe(proposal);
    });

    test("取り込めなかったとき（取得が失敗）：それでも 6. で提案と鍵を外した行が届く", async () => {
      const { gh, second, sixth, head, sync } = await walk(() => async () => {
        throw new Error("偽の取得の失敗");
      });
      // 送れたが取り込めなかった。その場で受信して手元をそろえる
      expect(second.kind).toBe("pushed");
      expect(sixth.kind).toBe("pushed");
      // 6. のあと、手元の版は向こうと同じで、送っていない変更は無い（登録の解除を止めない。287章の不具合5）
      expect(head).toBe(gh.head);
      expect(sync).toEqual({ unsent: [], otherCount: 0 });
      const files = await gh.files();
      expect(files[LOCKS]).toBe(acquire + release);
      expect(files[PROPOSALS]).toBe(proposal);
    });

    test("0.9.1 が残した形（2. のあと手元が1つ遅れたまま）から：6. は受信してから送り直して届く", async () => {
      // 2. は受信の口を持たない前の作り。手元は1つ遅れ、台帳はステージされたまま（Mac のシミュレーターに残した形）
      const { gh, second, sixth, head, sync } = await walk(
        () => async () => {
          throw new Error("偽の取得の失敗");
        },
        false
      );
      expect(second).toEqual({ kind: "pushed", adopted: false });
      expect(sixth.kind).toBe("pushed");
      expect(head).toBe(gh.head);
      expect(sync).toEqual({ unsent: [], otherCount: 0 });
      const files = await gh.files();
      expect(files[LOCKS]).toBe(acquire + release);
      expect(files[PROPOSALS]).toBe(proposal);
    });
  });
});

describe("台帳を両側が足したときの受信（編集部と作者が同じ .jsonl に行を足す。段 4-3〜）", () => {
  test("手元と向こうが同じ台帳に別の行を足していても、受信で両方の行が残る", async () => {
    const files = { ...start, ".aiwriter/proposals/proposals.jsonl": '{"kind":"proposal","id":"a"}\n' };
    const { gh, fs, fetch, read } = await setup("https://github.com/sakka/toudai.git", 1_000, files);
    await fs.promises.writeFile(`${DIR}/.aiwriter/proposals/proposals.jsonl`, utf8('{"kind":"proposal","id":"a"}\n{"kind":"decision","proposalId":"a"}\n'));
    await gh.commitFiles({ ".aiwriter/proposals/proposals.jsonl": '{"kind":"proposal","id":"a"}\n{"kind":"proposal","id":"b"}\n' });
    const outcome = await fetch();
    const text = await read(".aiwriter/proposals/proposals.jsonl");
    expect({ outcome: outcome.kind, text }).toEqual({ outcome: "fetched", text: expect.stringContaining('"id":"b"') });
    expect(text).toContain('"proposalId":"a"');
  });
  test("手元の台帳が字の途中で切れていても、無事な行を化けさせずに両方の行を残す。UTF-8・改行で終わる", async () => {
    const LEDGER = ".aiwriter/proposals/proposals.jsonl";
    const line = (id: string) => `{"kind":"proposal","id":"${id}","reason":"霧笛"}\n`;
    const { gh, fs, fetch, read } = await setup("https://github.com/sakka/toudai.git", 1_000, { ...start, [LEDGER]: line("a") });
    const cut = utf8('{"kind":"proposal","id":"c","reason":"灯');
    await fs.promises.writeFile(`${DIR}/${LEDGER}`, new Uint8Array([...utf8(line("a") + line("mine")), ...cut.slice(0, cut.length - 1)]));
    await gh.commitFiles({ [LEDGER]: line("a") + line("b") });
    expect((await fetch()).kind).toBe("fetched");
    const text = await read(LEDGER);
    expect(text.startsWith(line("a") + line("b") + line("mine"))).toBe(true);
    expect([text.split("\n").length, text.endsWith("\n")]).toEqual([5, true]);
  });
  test("手元の台帳に競合の印が入っていても、印を外して両方の行を残す。受信が止まり続けない", async () => {
    const LEDGER = ".aiwriter/history/external.jsonl";
    const { gh, fs, fetch, read } = await setup("https://github.com/sakka/toudai.git", 1_000, { ...start, [LEDGER]: '{"id":"a"}\n' });
    await fs.promises.writeFile(`${DIR}/${LEDGER}`, utf8('{"id":"a"}\n<<<<<<< HEAD\n{"id":"mine"}\n=======\n{"id":"other"}\n>>>>>>> theirs\n'));
    await gh.commitFiles({ [LEDGER]: '{"id":"a"}\n{"id":"b"}\n' });
    expect((await fetch()).kind).toBe("fetched");
    expect(await read(LEDGER)).toBe('{"id":"a"}\n{"id":"b"}\n{"id":"mine"}\n{"id":"other"}\n');
  });
  test("提案と鍵のほか、history の記録も両側の行を残す（見分けは本体と同じ）", async () => {
    const LEDGER = ".aiwriter/history/ai-verdicts.jsonl";
    const { gh, fs, fetch, read } = await setup("https://github.com/sakka/toudai.git", 1_000, { ...start, [LEDGER]: '{"id":"a"}\n' });
    await fs.promises.writeFile(`${DIR}/${LEDGER}`, utf8('{"id":"a"}\n{"id":"mine"}\n'));
    await gh.commitFiles({ [LEDGER]: '{"id":"a"}\n{"id":"b"}\n' });
    expect((await fetch()).kind).toBe("fetched");
    expect(await read(LEDGER)).toBe('{"id":"a"}\n{"id":"b"}\n{"id":"mine"}\n');
  });
});

test("同期の画面の中では、いまいる画面の名前を言わない（引継ぎ書 392章）", () => {
  const outcomes = [{ kind: "rewritten" }, { kind: "mass_delete", found: { stories: ["本文/第1話.txt"], others: [] } }] as unknown as Parameters<typeof outcomeText>[0][];
  for (const outcome of outcomes) {
    expect(outcomeText(outcome)).toContain("同期の画面");
    expect(outcomeText(outcome, true)).not.toContain("同期の画面");
    expect(outcomeText(outcome, true)).toContain("もう一度［GitHub");
  }
});

test("受信の下調べで話を1回読めなかったら、何も動かさずに止まる（自動の受信も）。もう一度で受け取れる（引継ぎ書 392章）", async () => {
  for (const extra of [{}, { fastForwardOnly: true }]) {
    const { gh, fs, fetch, read } = await setup();
    await gh.commitFiles({ "本文/第1話 手紙.txt": "一。パソコンで\n", "新しい章/第3話.txt": "三\n" });
    const head = await git.resolveRef({ fs, dir: DIR, ref: "HEAD" });
    const real = fs.promises.readFile.bind(fs.promises);
    let left = 1;
    fs.promises.readFile = (async (...args: Parameters<typeof real>) => {
      if (args[0] === `${DIR}/本文/第1話 手紙.txt` && left-- > 0) throw new Error("読み込めない（作り物）");
      return real(...args);
    }) as typeof fs.promises.readFile;
    await expect(fetch(extra)).rejects.toThrow("読み込めない");
    expect(await git.resolveRef({ fs, dir: DIR, ref: "HEAD" })).toBe(head);
    expect(await read("本文/第1話 手紙.txt")).toBe("一\n");
    expect(await fetch(extra)).toMatchObject({ kind: "fetched", taken: 2 });
    // こちらに親のフォルダーが無い、新しい話も入る
    expect(await read("新しい章/第3話.txt")).toBe("三\n");
  }
});
