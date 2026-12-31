import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { expect, test } from "vitest";
import { removeTree } from "../src/platform/git";
import { MemoryGitFsBackend, createGitFs, type GitFsBackend } from "../src/platform/gitFs";
import { LINKING_PREFIX, createLocalWork, linkWorkToGithub, localFolderName } from "../src/platform/localWork";
import { importedRoots, type CloneFn } from "../src/platform/workImport";
import { checkRemovable } from "../src/platform/workRemove";
import { readWorkSync } from "../src/platform/workSync";
import { GitFsFileStore } from "./support/gitFsFileStore";

/** この端末だけの作品と、あとからつなぐ道（引継ぎ書 374章）。GitHub は偽物、作品は作り物だけ */
const TITLE = "港の灯_確認用";
const STORY = `${TITLE}/本文/001.txt`;
const utf8 = (text: string) => new TextEncoder().encode(text);

/** リポジトリを作った直後の形（README だけの版が1つ） */
const clone: CloneFn = async ({ fs, dir, url }) => {
  await git.init({ fs, dir, defaultBranch: "main" });
  await git.setConfig({ fs, dir, path: "remote.origin.url", value: url });
  await fs.promises.writeFile(`${dir}/README.md`, utf8("# minato\n"));
  await git.add({ fs, dir, filepath: "README.md" });
  const head = await git.commit({ fs, dir, message: "Initial commit", author: { name: "作り物", email: "a@example.invalid" } });
  await git.writeRef({ fs, dir, ref: "refs/remotes/origin/main", value: head, force: true });
};
const createRepo = async () => ({ kind: "created" as const, repo: { owner: "sakka", name: "minato", private: true, defaultBranch: "main" } });

async function setup() {
  const memory = new MemoryGitFsBackend(1_000);
  const backend = Object.assign(memory, {
    renameDirectory: async (from: string, to: string) => {
      const copy = async (path: string): Promise<void> => {
        const target = to + path.slice(from.length);
        if ((await memory.stat(path))?.type === "dir") {
          await memory.mkdir(target);
          for (const name of await memory.readdir(path)) await copy(`${path}/${name}`);
        } else await memory.writeFile(target, await memory.readFile(path));
      };
      await copy(from);
      await removeTree(memory, from);
    },
  });
  const store = new GitFsFileStore(backend);
  expect(await createLocalWork({ backend, store, title: TITLE })).toEqual({ kind: "created", root: TITLE });
  await backend.writeFile(`/${STORY}`, utf8("灯がともった。\n"));
  const link = (extra: object = {}) => linkWorkToGithub({ backend, store, root: TITLE, title: TITLE, token: "t", repoName: "minato", createRepo, clone, ...extra });
  return { backend, store, link };
}
/** `.git` のほかの中身 */
async function contents(backend: GitFsBackend, dir = `/${TITLE}`): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of await backend.readdir(dir)) {
    if (name === ".git") continue;
    const path = `${dir}/${name}`;
    if ((await backend.stat(path))?.type === "dir") Object.assign(out, await contents(backend, path));
    else out[path] = new TextDecoder().decode(await backend.readFile(path));
  }
  return out;
}

test("題からフォルダーの名前を作る：使えない字を替え、頭の「.」と長すぎる分を落とす", () => {
  expect(localFolderName("港/灯：序章?")).toBe("港／灯：序章？");
  expect(localFolderName("...")).toBe("作品");
  expect([...localFolderName("あ".repeat(200))]).toHaveLength(60);
  expect(new TextEncoder().encode(localFolderName("が".repeat(60)).normalize("NFD")).length).toBeLessThanOrEqual(200);
  expect(localFolderName("50%20の恋")).toBe("50％20の恋");
  // アプリが別の用に使う名前とは重ねない
  for (const name of ["編集部", "確認_git", "試し"]) expect(localFolderName(name)).toBe(`${name}（作品）`);
});
test("この端末だけの作品は git を持たず、同じ名前があれば作らない。登録の解除も断る", async () => {
  const { backend, store } = await setup();
  expect(await backend.stat(`/${TITLE}/.git`)).toBeUndefined();
  expect(await createLocalWork({ backend, store, title: TITLE })).toEqual({ kind: "local_exists" });
  expect(await checkRemovable(store, createGitFs(backend), TITLE)).toMatchObject({ ok: false });
});
test("前に止まった作りかけの隠しフォルダーは、次に作るときに片づける", async () => {
  const { backend, store } = await setup();
  await backend.mkdir("/.novelai-making-tukurimono");
  await backend.writeFile("/.novelai-making-tukurimono/plot.md", utf8("空の形\n"));
  expect(await createLocalWork({ backend, store, title: "別の題_確認用" })).toEqual({ kind: "created", root: "別の題_確認用" });
  expect((await backend.readdir("/")).sort()).toEqual(["別の題_確認用", TITLE].sort());
});
test("つなぐ：在るファイルは1字も変わらず、足すのは README だけ。全部の話が「送っていない」になり、「消した」は無い", async () => {
  const { backend, link } = await setup();
  const before = await contents(backend);
  expect(await link()).toEqual({ kind: "linked", repo: "sakka/minato" });
  expect(await contents(backend)).toEqual({ ...before, [`/${TITLE}/README.md`]: "# minato\n" });
  const state = (await readWorkSync(createGitFs(backend), TITLE))!;
  expect(state.unsent.map((file) => [file.path, file.deleted === true])).toEqual([[STORY, false]]);
  expect(await git.statusMatrix({ fs: createGitFs(backend), dir: `/${TITLE}` }).then((rows) => rows.filter(([, , workdir]) => workdir === 0))).toEqual([]);
  expect((await backend.readdir("/")).filter((name) => name.startsWith(LINKING_PREFIX))).toEqual([]);
  // 取り寄せの一覧でも、二重に取り寄せない
  expect(await importedRoots(backend)).toContain("sakka/minato");
  expect(await link()).toEqual({ kind: "already" });
});
test("取り寄せ・置くところで止まっても、作品は「この端末だけ」のまま。中身も変わらない", async () => {
  for (const [how, broken] of [
    ["取り寄せ", { clone: async () => Promise.reject(new TypeError("Failed to fetch")) }],
    ["置く", {}],
  ] as const) {
    const { backend, link } = await setup();
    if (how === "置く") backend.renameDirectory = async () => Promise.reject(new Error("替えられない（作り物）"));
    const before = await contents(backend);
    expect(await link(broken), how).toEqual({ kind: "half", repo: "sakka/minato" });
    expect(await backend.stat(`/${TITLE}/.git`), how).toBeUndefined();
    expect(await contents(backend), how).toMatchObject(before);
    expect((await backend.readdir("/")).filter((name) => name.startsWith(LINKING_PREFIX)), how).toEqual([]);
  }
});
test("書庫・書庫の中の作品はつながない。GitHub に何も作らない", async () => {
  const { backend, link } = await setup();
  let made = 0;
  const count = { createRepo: async () => (made++, createRepo()) };
  await backend.mkdir("/書庫");
  for (const name of ["甲", "乙"]) for (const dir of [`/書庫/${name}`, `/書庫/${name}/.aiwriter`]) await backend.mkdir(dir);
  for (const root of ["書庫", "書庫/甲", "無い作品"]) expect(await link({ ...count, root }), root).toEqual({ kind: "not_single" });
  expect(made).toBe(0);
});
test("つなぐのは一度に1つ。前からある .gitignore には触れず、作業用の物は送らない", async () => {
  const { backend, link } = await setup();
  await backend.writeFile(`/${TITLE}/.gitignore`, utf8("メモ/\n"));
  await backend.mkdir(`/${TITLE}/.aiwriter/logs`);
  await backend.writeFile(`/${TITLE}/.aiwriter/logs/a.log`, utf8("記録\n"));
  const [first, second] = await Promise.all([link(), link()]);
  expect([first.kind, second.kind]).toEqual(["linked", "busy"]);
  expect((await contents(backend))[`/${TITLE}/.gitignore`]).toBe("メモ/\n");
  const rows = await git.statusMatrix({ fs: createGitFs(backend), dir: `/${TITLE}` });
  expect(rows.map(([path]) => path).filter((path) => path.includes("logs"))).toEqual([]);
});
test("取り寄せた物が欠けていたら、置かない。写しかけた .git も残さない", async () => {
  const noOrigin = await setup();
  const bare: CloneFn = async (input) => {
    await clone(input);
    await git.deleteRemote({ fs: input.fs, dir: input.dir, remote: "origin" });
  };
  expect((await noOrigin.link({ clone: bare })).kind).toBe("half");
  expect(await noOrigin.backend.stat(`/${TITLE}/.git`)).toBeUndefined();
  const torn = await setup();
  torn.backend.renameDirectory = async (_from, to) => {
    await torn.backend.mkdir(to);
    await torn.backend.writeFile(`${to}/HEAD`, utf8("ref: refs/heads/main\n"));
    throw new Error("写しかけで止まった（作り物）");
  };
  expect((await torn.link()).kind).toBe("half");
  expect(await torn.backend.stat(`/${TITLE}/.git`)).toBeUndefined();
});
