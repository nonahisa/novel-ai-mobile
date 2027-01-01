import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test, vi } from "vitest";
import { removeTree } from "../src/platform/git";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { createDeletedRecorder, readDeleted } from "../src/platform/deletedPaths";
import { noteTouched } from "../src/platform/touchedPaths";
import { isHalfImported } from "../src/platform/halfImport";
import { ASIDE_PREFIX, IMPORTING_PREFIX, importWork, importedRoots, restoreAsides, settleAsides, type CloneFn } from "../src/platform/workImport";
import { createNewWork } from "../src/platform/newWork";
import { fetchWork, githubIdentity, outcomeText, sendWork } from "../src/platform/workSyncRun";
import { FakeGitHub } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";
import { steadyGitFsOptions } from "./support/steadyGitFs";

/** 取り寄せの途中で止まった作品（引継ぎ書 377章）。GitHub は偽物、作品は作り物だけ */
const ROOT = "toudai";
const DIR = `/${ROOT}`;
const utf8 = (text: string) => new TextEncoder().encode(text);
const FILES: Record<string, string> = { ".aiwriter/config.json": "{}\n", "設定/plot.md": "筋\n" };
for (let n = 1; n <= 12; n++) FILES[`本文/第${String(n).padStart(2, "0")}話.txt`] = `${n}話の字\n`;
const ALL = Object.keys(FILES);

/**
 * 部品（isomorphic-git）の clone と同じ順に置く：init（HEAD は master）→ origin → 取得 → 枝の印 → ファイル → 索引 → HEAD。
 * `placed` を渡すと、その分のファイルを置いた所で止まる（索引と HEAD はまだ）
 */
async function place(gh: FakeGitHub, fs: ReturnType<typeof createGitFs>, dir: string, branch: string, placed?: readonly string[]) {
  await fs.promises.mkdir(dir).catch(() => undefined);
  await git.init({ fs, dir });
  await git.addRemote({ fs, dir, remote: "origin", url: "https://github.com/sakka/toudai.git" });
  await gh.serveFetch(fs as never, dir, 1);
  if (branch !== "main") await git.deleteRef({ fs, dir, ref: "refs/remotes/origin/main" });
  for (const ref of [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`]) await git.writeRef({ fs, dir, ref, value: gh.head, force: true });
  const files = await gh.files();
  for (const path of placed ?? Object.keys(files)) {
    const parts = path.split("/");
    for (let depth = 1; depth < parts.length; depth++) await fs.promises.mkdir(`${dir}/${parts.slice(0, depth).join("/")}`).catch(() => undefined);
    await fs.promises.writeFile(`${dir}/${path}`, utf8(files[path]!));
    if (!placed) await git.add({ fs, dir, filepath: path });
  }
  if (!placed) await git.writeRef({ fs, dir, ref: "HEAD", value: `refs/heads/${branch}`, symbolic: true, force: true });
}
async function setup(branch: string, placed?: readonly string[]) {
  const gh = new FakeGitHub();
  await gh.init(FILES);
  const backend = new MemoryGitFsBackend(1_000);
  const fs = createGitFs(backend, steadyGitFsOptions());
  await place(gh, fs, DIR, branch, placed);
  const deps = { fs, root: ROOT, base: "", token: "tkn" };
  const send = (confirmMassDelete?: () => Promise<boolean>) =>
    sendWork({ ...deps, author: githubIdentity("sakka", 1), message: "送る", fetcher: gh.fetch, apiBase: "https://api.test", adopt: async () => gh.serveFetch(fs as never, DIR, 1), ...(confirmMassDelete ? { confirmMassDelete } : {}) });
  const clone: CloneFn = async ({ fs: target, dir }) => place(gh, target as typeof fs, dir, branch);
  const repo = { owner: "sakka", name: ROOT, private: true, defaultBranch: branch };
  const read = async (path: string) => new TextDecoder().decode(await backend.readFile(`${DIR}/${path}`));
  return { gh, backend, fs, deps, send, read, takeInput: { backend, repo, token: "tkn", clone }, take: (extra: object = {}) => importWork({ backend, repo, token: "tkn", clone, ...extra }) };
}
const shapes = [
  ["main・半分", "main", ALL.slice(0, 7)],
  ["master・半分", "master", ALL.slice(0, 7)],
  ["master・残り1話", "master", ALL.slice(0, -1)],
  ["master・設定1つだけ無い", "master", ALL.filter((path) => path !== "設定/plot.md")],
  ["master・全部置いて索引だけ無い", "master", ALL],
] as const;

describe("途中で止まった作品", () => {
  test("索引まで書いて HEAD だけ替わっていない形も途中。枝が読めないだけの作品は、途中と言わない", async () => {
    const { fs } = await setup("main");
    expect(await isHalfImported(fs, DIR)).toBe(false);
    await git.writeRef({ fs, dir: DIR, ref: "HEAD", value: "refs/heads/master", symbolic: true, force: true });
    expect(await isHalfImported(fs, DIR)).toBe(true);
    await git.deleteRef({ fs, dir: DIR, ref: "refs/heads/main" });
    expect(await isHalfImported(fs, DIR)).toBe(false);
  });
  test("送信も受信もしない。何度押しても GitHub から何も消えない", async () => {
    for (const [name, branch, placed] of shapes) {
      const { gh, fs, deps, send, backend } = await setup(branch, placed);
      expect(await isHalfImported(fs, DIR), name).toBe(true);
      for (let press = 0; press < 3; press++) expect(await send(async () => true), name).toEqual({ kind: "half_import" });
      const fetched = await fetchWork({ ...deps, store: new GitFsFileStore(backend), storeDir: ROOT, fetchHead: async () => gh.head });
      expect(fetched, name).toEqual({ kind: "half_import" });
      expect(outcomeText(fetched)).toContain("もう一度追加してください");
      expect(Object.keys(await gh.files()), name).toHaveLength(ALL.length);
    }
  });
  test("取り寄せの一覧では「取り寄せ済み」に数えず、取り直すとふつうの作品になる", async () => {
    for (const [name, branch, placed] of shapes) {
      const { backend, fs, take, send, read } = await setup(branch, placed);
      expect([...(await importedRoots(backend))], name).toEqual([]);
      expect(await take(), name).toEqual({ kind: "imported", root: ROOT });
      expect(await isHalfImported(fs, DIR), name).toBe(false);
      for (const path of ALL) expect(await read(path)).toBe(FILES[path]);
      expect(await send(), name).toEqual({ kind: "nothing_to_push" });
      expect((await backend.readdir("/")).filter((left) => left.startsWith(IMPORTING_PREFIX)), name).toEqual([]);
    }
  });
  test("端末で書き足した分は残す。取り寄せた中身のまま・切れた頭の部分・GitHub で進んだ話は、残さない", async () => {
    const { gh, backend, take, read } = await setup("master", ALL.slice(0, 9));
    await backend.writeFile(`${DIR}/本文/第01話.txt`, utf8("1話の字\n端末で書き足した。\n"));
    await backend.writeFile(`${DIR}/本文/第02話.txt`, utf8("2話"));
    await backend.writeFile(`${DIR}/本文/新しい話.txt`, utf8("端末だけの話\n"));
    await backend.writeFile(`${DIR}/設定/plot.md`, utf8("筋を替えた\n"));
    await backend.writeFile(`${DIR}/.aiwriter/config.json`, utf8('{"端末":1}\n'));
    await gh.commitFiles({ "本文/第03話.txt": "3話の字を GitHub で直した\n" });
    const result = await take();
    const kept = result.kind === "imported" ? result.kept! : [];
    expect(kept).toHaveLength(4);
    expect(await read("本文/第01話.txt")).toBe(FILES["本文/第01話.txt"]);
    const side = kept.find((path) => path.startsWith("本文/第01話.conflict-"))!;
    expect(await read(side)).toBe("1話の字\n端末で書き足した。\n");
    expect(await read("本文/新しい話.txt")).toBe("端末だけの話\n");
    expect(await read("本文/第02話.txt")).toBe(FILES["本文/第02話.txt"]);
    expect(await read("本文/第03話.txt")).toBe("3話の字を GitHub で直した\n");
    expect(await read(kept.find((path) => path.startsWith("設定/plot.conflict-"))!)).toBe("筋を替えた\n");
    expect(await read(kept.find((path) => path.startsWith(".aiwriter/.novelai-recovery/config.json."))!)).toBe('{"端末":1}\n');
  });
  test("取り直しがしくじったら、元の物はそのまま（取り寄せ・読めない・名前の変更）", async () => {
    for (const how of ["取り寄せ", "読み込めない", "名前"]) {
      const { backend, take, read } = await setup("master", ALL.slice(0, 7));
      await backend.writeFile(`${DIR}/本文/第01話.txt`, utf8("端末の字\n"));
      const readFile = backend.readFile.bind(backend);
      const rename = backend.renameDirectory.bind(backend);
      let extra = {};
      if (how === "取り寄せ") extra = { clone: async () => Promise.reject(new TypeError("Failed to fetch")) };
      if (how === "読み込めない") backend.readFile = async (path) => (path === `${DIR}/本文/第01話.txt` ? Promise.reject(new Error("読み込めない（作り物）")) : readFile(path));
      if (how === "名前") backend.renameDirectory = async (from, to) => (to === DIR && !(await backend.stat(`${from}/本文/第01話.txt`).then(async () => (await readFile(`${from}/本文/第01話.txt`)).length === utf8("端末の字\n").length)) ? Promise.reject(new Error("替えられない（作り物）")) : rename(from, to));
      expect((await take(extra)).kind, how).toBe("failed");
      backend.readFile = readFile;
      expect(await read("本文/第01話.txt"), how).toBe("端末の字\n");
    }
  });
});

describe("取り寄せ", () => {
  test("途中でアプリが止まっても、作品の場所には何も出ない。残った物は次の取り寄せで片づく", async () => {
    const { backend, take } = await setup("main");
    const clone: CloneFn = async ({ fs, dir }) => {
      await fs.promises.mkdir(dir);
      await fs.promises.writeFile(`${dir}/半分.txt`, "途中");
      return new Promise<never>(() => undefined); // ここで止まる
    };
    const repo = { owner: "sakka", name: "minato", private: true, defaultBranch: "main" };
    void importWork({ backend, repo, token: "tkn", clone });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await backend.stat("/minato")).toBeUndefined();
    const left = (await backend.readdir("/")).filter((name) => name.startsWith(IMPORTING_PREFIX));
    expect(left).toHaveLength(1);
    // 起こし直したあとの残り物（いまの取り寄せの物ではない名前）
    await backend.renameDirectory(`/${left[0]}`, `/${IMPORTING_PREFIX}old`);
    expect(await take()).toEqual({ kind: "exists", root: ROOT });
    await importWork({ backend, repo, token: "tkn", clone: async ({ fs, dir }) => void (await fs.promises.mkdir(dir)) });
    expect(await backend.stat(`/${IMPORTING_PREFIX}old`)).toBeUndefined();
  });
});

test("置き終えた作品で、索引に無い物が端末にも無ければ、1つでも訊く。止まったあと、もう一度送っても訊く", async () => {
  const { gh, fs, backend, send } = await setup("main");
  await git.remove({ fs, dir: DIR, filepath: "本文/第12話.txt" });
  await backend.unlink(`${DIR}/本文/第12話.txt`);
  for (let press = 0; press < 3; press++) expect((await send()).kind).toBe("mass_delete");
  expect(Object.keys(await gh.files())).toHaveLength(ALL.length);
  // 作者が消したと答えたら送る
  expect((await send(async () => true)).kind).toBe("pushed");
});

test("無くなった物は、アプリで消した控えが無ければ1つでも訊く。控えが在れば訊かずに送り、送ったら控えを片づける", async () => {
  for (const branch of ["main", "master"]) {
    for (const [name, lost] of [["1話", ["本文/第12話.txt"]], ["設定だけ", ["設定/plot.md"]], ["半分以上", ALL.slice(5)]] as const) {
      const label = `${branch}・${name}`;
      const { gh, fs, backend, send } = await setup(branch);
      for (const path of lost) await backend.unlink(`${DIR}/${path}`);
      for (let press = 0; press < 3; press++) expect((await send()).kind, label).toBe("mass_delete");
      expect(Object.keys(await gh.files()), label).toHaveLength(ALL.length);
      if (name === "半分以上") continue; // 控えが在っても、多すぎるときは訊く
      for (const path of lost) await backend.writeFile(`${DIR}/${path}`, utf8(FILES[path]!));
      const record = createDeletedRecorder(() => fs).deleted;
      for (const path of lost) {
        await backend.unlink(`${DIR}/${path}`);
        await record(`${ROOT}/${path}`);
      }
      expect((await send()).kind, label).toBe("pushed");
      expect(Object.keys(await gh.files()), label).toHaveLength(ALL.length - lost.length);
    }
  }
}, 30_000);
test("消した控えは、作り直して送った物には効かない（あとで勝手に無くなったら訊く）", async () => {
  const { fs, backend, send } = await setup("main");
  const path = "本文/第12話.txt";
  await backend.unlink(`${DIR}/${path}`);
  await createDeletedRecorder(() => fs).deleted(`${ROOT}/${path}`);
  await backend.writeFile(`${DIR}/${path}`, utf8("書き直した\n"));
  await noteTouched(fs, DIR, path);
  const kept = await readDeleted(fs, DIR);
  expect((await send()).kind).toBe("pushed");
  await fs.promises.writeFile(`${DIR}/.git/novelai-deleted.json`, JSON.stringify(kept)); // 片づけられなかったことにする
  await backend.unlink(`${DIR}/${path}`);
  expect((await send()).kind).toBe("mass_delete");
});

test("消して戻した物の控えは、書いたときに消える（あとで勝手に無くなったら訊く）。控えの在る物は、送信の途中で止まっていても訊かない", async () => {
  const path = "本文/第12話.txt";
  const { gh, fs, backend, send } = await setup("main");
  const record = createDeletedRecorder(() => fs);
  await backend.unlink(`${DIR}/${path}`);
  await record.deleted(`${ROOT}/${path}`);
  await backend.writeFile(`${DIR}/${path}`, utf8(FILES[path]!));
  await createDeletedRecorder(() => fs).written(`${ROOT}/${path}`); // 起こし直したあとでも効く
  expect(await readDeleted(fs, DIR)).toEqual({});
  await backend.unlink(`${DIR}/${path}`);
  expect((await send()).kind).toBe("mass_delete");
  expect(Object.keys(await gh.files())).toHaveLength(ALL.length);
  await record.deleted(`${ROOT}/${path}`);
  await git.remove({ fs, dir: DIR, filepath: path });
  expect((await send()).kind).toBe("pushed");
  // 退避の片づけは控えない
  await record.deleted(`${ROOT}/本文/.novelai-recovery/a.bak`);
  expect(await readDeleted(fs, DIR)).toEqual({});
});

describe("レビューで見つかった形", () => {
  const LAST = "本文/第12話.txt";
  test("前のバージョンで送って、索引だけができた途中の作品：受信をはさんで何度送っても、訊かずに消さない", async () => {
    // 0.9.49 が残す、欠けた索引／0.9.69〜0.9.78 が残す、全部そろった索引
    for (const whole of [false, true]) {
      const { gh, fs, deps, send, backend } = await setup("master", ALL.slice(0, -1));
      await git.add({ fs, dir: DIR, filepath: "設定/plot.md" });
      if (whole) for (const path of ALL) await git.resetIndex({ fs, dir: DIR, filepath: path });
      expect(await isHalfImported(fs, DIR)).toBe(false);
      await gh.commitFiles({ "本文/第01話.txt": "パソコンで進んだ\n" });
      const fetchHead = async () => {
        await gh.serveFetch(fs as never, DIR, 1);
        await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/master", value: gh.head, force: true });
        return gh.head;
      };
      await fetchWork({ ...deps, store: new GitFsFileStore(backend), storeDir: ROOT, fetchHead });
      for (let press = 0; press < 3; press++) expect((await send()).kind, `${whole}・${press}`).toBe("mass_delete");
      expect(await gh.files()).toHaveProperty([LAST]);
    }
  }, 30_000);
  test("退けた作品は、途中で止まっても戻せなくても消さない。次に起こしたとき・取り寄せるときに戻る", async () => {
    for (const how of ["止まる", "戻せない"]) {
      const { backend, takeInput, read } = await setup("master", ALL.slice(0, 7));
      vi.resetModules(); // 止まった入れ替えの列が、ほかの試験に残らないように
      const app = await import("../src/platform/workImport");
      await backend.writeFile(`${DIR}/本文/書き下ろし.txt`, utf8("端末だけの話\n"));
      const rename = backend.renameDirectory.bind(backend);
      backend.renameDirectory = async (from, to) => (to === DIR ? (how === "止まる" ? new Promise<never>(() => undefined) : Promise.reject(new Error("替えられない（作り物）"))) : rename(from, to));
      const run = app.importWork(takeInput);
      if (how === "止まる") await vi.waitUntil(async () => (await backend.readdir("/")).some((name) => name.startsWith(ASIDE_PREFIX)), { timeout: 10_000 });
      else expect((await run).kind).toBe("failed");
      backend.renameDirectory = rename;
      const aside = (await backend.readdir("/")).filter((name) => name.startsWith(ASIDE_PREFIX));
      expect(aside, how).toHaveLength(1);
      if (how === "止まる") {
        // 終わらない入れ替えの後ろでは、進まずに投げる（あとから動き出した1つ目が、置いた作品を消さないように）
        await expect(app.importWork({ backend, repo: { owner: "sakka", name: "minato", private: true, defaultBranch: "main" }, token: "tkn", clone: async ({ fs, dir }) => void (await fs.promises.mkdir(dir)) })).resolves.toMatchObject({ kind: "failed" });
        expect(await backend.stat("/minato")).toBeUndefined();
        vi.resetModules(); // アプリを起こし直す
      }
      const fresh = await import("../src/platform/workImport");
      expect(await fresh.restoreAsides(backend), how).toEqual([ROOT]);
      expect(await read("本文/書き下ろし.txt")).toBe("端末だけの話\n");
      // もう一度取り直すと、書き下ろしは残る
      expect(await fresh.importWork(takeInput), how).toEqual({ kind: "imported", root: ROOT, kept: ["本文/書き下ろし.txt"] });
      expect(await read("本文/書き下ろし.txt")).toBe("端末だけの話\n");
      expect((await backend.readdir("/")).filter((name) => name.startsWith(ASIDE_PREFIX)), how).toEqual([]);
    }
  }, 60_000);
  test("取り寄せがしくじっても、前の物の片づけで残した分は返す", async () => {
    const { backend, take } = await setup("master", ALL.slice(0, 7));
    await backend.writeFile(`${DIR}/本文/第01話.txt`, utf8("端末で書いた\n"));
    const rename = backend.renameDirectory.bind(backend);
    backend.renameDirectory = async (from, to) => (from.includes(ASIDE_PREFIX) ? Promise.reject(new Error("止まる（作り物）")) : rename(from, to));
    await take();
    backend.renameDirectory = rename;
    expect(await take()).toEqual({ kind: "exists", root: ROOT, kept: [expect.stringMatching(/^本文\/第01話\.conflict-/)] });
  });
  test("取り直したあとに退けた物が残っていても、照らしてから消す。同じ写しは増やさない", async () => {
    const { backend, take, read } = await setup("master", ALL.slice(0, 7));
    await backend.writeFile(`${DIR}/本文/第01話.txt`, utf8("端末で書いた\n"));
    const rename = backend.renameDirectory.bind(backend);
    backend.renameDirectory = async (from, to) => (from.includes(ASIDE_PREFIX) ? Promise.reject(new Error("替えられない（作り物）")) : rename(from, to));
    const first = await take();
    expect(first.kind === "imported" && first.kept).toHaveLength(1);
    backend.renameDirectory = rename;
    const aside = (await backend.readdir("/")).find((name) => name.startsWith(ASIDE_PREFIX))!;
    await backend.writeFile(`/${aside}/本文/あとから.txt`, utf8("消す前に保存された\n"));
    const other = { owner: "sakka", name: "minato", private: true, defaultBranch: "main" };
    const result = await importWork({ backend, repo: other, token: "tkn", clone: async ({ fs, dir }) => void (await fs.promises.mkdir(dir)) });
    // 前に残した写しも、知らせる前に止まったのかもしれないので、もう一度返す
    expect(result).toEqual({ kind: "imported", root: "minato", kept: expect.arrayContaining(["本文/あとから.txt", ...(first.kind === "imported" ? first.kept! : [])]) });
    expect(await read("本文/あとから.txt")).toBe("消す前に保存された\n");
    expect((await backend.readdir(`${DIR}/本文`)).filter((name) => name.includes(".conflict-"))).toHaveLength(1);
  });
  test("写しているあいだに保存された字も残る。持ち主の違う同じ名前のリポジトリでは取り直さない", async () => {
    const { backend, take, read } = await setup("master", ALL.slice(0, 7));
    const rename = backend.renameDirectory.bind(backend);
    backend.renameDirectory = async (from, to) => {
      if (from === DIR) await backend.writeFile(`${DIR}/本文/第02話.txt`, utf8("写したあとで保存\n"));
      return rename(from, to);
    };
    expect((await take({ repo: { owner: "betsu", name: ROOT, private: true, defaultBranch: "master" } })).kind).toBe("exists");
    const result = await take();
    const kept = result.kind === "imported" ? result.kept! : [];
    expect(kept).toHaveLength(1);
    expect(await read(kept[0]!)).toBe("写したあとで保存\n");
  });
  test("片づけの途中で止まった残りは、作品として戻らない。戻す先が在れば、在る物を消さない", async () => {
    const { backend, take } = await setup("master", ALL.slice(0, 7));
    const unlink = backend.unlink.bind(backend);
    let removed = 0;
    // 退けた物を消し始めて、少ししたら止まる
    backend.unlink = async (path) => (path.includes(IMPORTING_PREFIX) && removed++ > 5 ? Promise.reject(new Error("止まる（作り物）")) : unlink(path));
    expect((await take()).kind).toBe("imported");
    backend.unlink = unlink;
    expect((await backend.readdir("/")).filter((name) => name.startsWith(ASIDE_PREFIX))).toEqual([]);
    await backend.renameDirectory(DIR, "/外した");
    expect(await restoreAsides(backend)).toEqual([]);
    await backend.renameDirectory("/外した", DIR);
    // 端末の部品のように、置き先を消してから替える
    const rename = backend.renameDirectory.bind(backend);
    backend.renameDirectory = async (from, to) => {
      if (await backend.stat(to)) await removeTree(backend, to);
      return rename(from, to);
    };
    await backend.mkdir(`/${ASIDE_PREFIX}${crypto.randomUUID()}-${ROOT}`);
    expect(await restoreAsides(backend)).toEqual([]);
    expect(await backend.stat(`${DIR}/本文/第12話.txt`)).toBeDefined();
  });
  test("一覧を読めずに空と返っても、先に残した写しに重ねない", async () => {
    const { backend, take, read } = await setup("master", ALL.slice(0, 7));
    await backend.writeFile(`${DIR}/本文/第01話.txt`, utf8("先の字\n"));
    const rename = backend.renameDirectory.bind(backend);
    const readdir = backend.readdir.bind(backend);
    backend.renameDirectory = async (from, to) => {
      if (from === DIR) {
        await backend.writeFile(`${DIR}/本文/第01話.txt`, utf8("あとの字\n"));
        backend.readdir = async (path) => (path === `${DIR}/本文` ? [] : readdir(path));
      }
      return rename(from, to);
    };
    const result = await take();
    backend.readdir = readdir;
    const kept = result.kind === "imported" ? result.kept! : [];
    expect(new Set(kept).size).toBe(2);
    expect(await Promise.all(kept.map(read))).toEqual(["先の字\n", "あとの字\n"]);
  });
  test("ほかの作品を新しく作るときの片づけで残した物も、呼んだ側へ知らせる", async () => {
    const { backend, take } = await setup("master", ALL.slice(0, 7));
    await backend.writeFile(`${DIR}/本文/第01話.txt`, utf8("端末で書いた\n"));
    const rename = backend.renameDirectory.bind(backend);
    backend.renameDirectory = async (from, to) => (from.includes(ASIDE_PREFIX) ? Promise.reject(new Error("止まる（作り物）")) : rename(from, to));
    await take();
    backend.renameDirectory = rename;
    const kept: string[] = [];
    const made = await createNewWork({
      backend,
      store: new GitFsFileStore(backend),
      token: "t",
      title: "別の題",
      repoName: "betsu",
      createRepo: async () => ({ kind: "created" as const, repo: { owner: "sakka", name: "betsu", private: true, defaultBranch: "main" } }),
      clone: () => Promise.reject(new Error("届かない（作り物）")),
      onKept: (paths) => kept.push(...paths),
    });
    expect(made.kind).toBe("half");
    expect(kept).toEqual([expect.stringMatching(/^本文\/第01話\.conflict-/)]);
  });
  test("起こしたとき：作品が在るなら、退けた物を照らして片づけ、残した物を返す。作品を外したあとに、古い物が戻らない", async () => {
    const { backend, take, read } = await setup("master", ALL.slice(0, 7));
    await backend.writeFile(`${DIR}/本文/第01話.txt`, utf8("端末で書いた\n"));
    // 入れ替えたすぐあとでアプリが止まる（退けた物が残る）
    const rename = backend.renameDirectory.bind(backend);
    backend.renameDirectory = async (from, to) => (from.includes(ASIDE_PREFIX) ? Promise.reject(new Error("止まる（作り物）")) : rename(from, to));
    await take();
    backend.renameDirectory = rename;
    expect(await restoreAsides(backend)).toEqual([]);
    const kept = await settleAsides(backend);
    expect(kept).toEqual([{ root: ROOT, path: expect.stringMatching(/^本文\/第01話\.conflict-/) }]);
    expect(await read(kept[0]!.path)).toBe("端末で書いた\n");
    expect((await backend.readdir("/")).filter((name) => name.startsWith(".novelai-"))).toEqual([]);
    await removeTree(backend, DIR);
    expect(await restoreAsides(backend)).toEqual([]);
    expect(await settleAsides(backend)).toEqual([]);
  });
});
