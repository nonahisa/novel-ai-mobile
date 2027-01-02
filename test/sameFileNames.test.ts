import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test, vi } from "vitest";
import { MemoryGitFsBackend, createGitFs, type GitFsStat } from "../src/platform/gitFs";
import { applyConflictChoice, integrateIncoming, planIncoming, readConflict } from "../src/platform/syncConflict";
import { collectChanges, pushWork } from "../src/platform/workPush";
import { renameEpisodeWithLedgers } from "../src/platform/episodeRename";
import { importWork } from "../src/platform/workImport";
import { noteDeleted } from "../src/platform/deletedPaths";
import { refreshWorks } from "../src/app/pullRefresh";
import { fetchWork, ledgerOutsideChanges, listConflicts, outcomeText, readIncomingView } from "../src/platform/workSyncRun";
import { readWorkSync } from "../src/platform/workSync";
import { buildUnsentExport } from "../src/platform/editorWorkExport";
import { importResultText } from "../src/app/importScreen";
import { FakeGitHub, author } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";

// 1件の中で、作り物の GitHub との往復を4回する物がある。CI の機械では、既定の5秒に届く
vi.setConfig({ testTimeout: 30_000 });

/**
 * **GitHub では別の2つの名前が、端末では同じ1つのファイルになる置き場の同期**（受付 T0113。記録 432章）。
 *
 * - iPhone・iPad：濁点の書き方（「が」1字と、「か」＋濁点の2字）を区別しない
 * - Mac のシミュレーター：そのうえ、大文字と小文字も区別しない（Mac の置き場の上で動くため）
 * - Android：どちらも区別する（エミュレーターの作品の置き場で、実際に2つずつ作って見た）
 *
 * 片方が GitHub で消された回の受信で、端末の1つだけのファイルを消してはいけない。作品は作り物だけ
 */
type Kind = "ios" | "simulator" | "android";
const fold = (kind: Kind, name: string) => (kind === "android" ? name : kind === "ios" ? name.normalize("NFC") : name.normalize("NFC").toLowerCase());

/** 名前の違いを区別しない置き場のまね。在る物は、どの書き方でも開く。一覧は、作ったときの名前（iOS は濁点を分けた形） */
class FoldingBackend extends MemoryGitFsBackend {
  readonly decomposesNames: boolean;
  constructor(private readonly kind: Kind) {
    super();
    this.decomposesNames = kind !== "android";
  }
  private async at(path: string): Promise<string> {
    let here = "";
    for (const part of path.split("/").filter(Boolean)) {
      const names = await super.readdir(here || "/").catch(() => [] as string[]);
      here += `/${names.find((name) => name === part) ?? names.find((name) => fold(this.kind, name) === fold(this.kind, part)) ?? (this.decomposesNames ? part.normalize("NFD") : part)}`;
    }
    return here || "/";
  }
  override async stat(path: string): Promise<GitFsStat | undefined> {
    return super.stat(await this.at(path));
  }
  override async readFile(path: string): Promise<Uint8Array> {
    return super.readFile(await this.at(path));
  }
  override async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    return super.writeFile(await this.at(path), bytes);
  }
  override async unlink(path: string): Promise<void> {
    return super.unlink(await this.at(path));
  }
  override async mkdir(path: string): Promise<void> {
    return super.mkdir(await this.at(path));
  }
  override async rmdir(path: string): Promise<void> {
    return super.rmdir(await this.at(path));
  }
  override async readdir(path: string): Promise<string[]> {
    return super.readdir(await this.at(path));
  }
  override async renameDirectory(from: string, to: string): Promise<void> {
    return super.renameDirectory(await this.at(from), await this.at(to));
  }
}

const WORK = "works/灯台_確認用";
const DIR = `/${WORK}`;
const utf8 = (text: string) => new TextEncoder().encode(text);
type Files = Record<string, string>;

async function setup(kind: Kind, head: Files, disk: Files = head) {
  const backend = new FoldingBackend(kind);
  const fs = createGitFs(backend, { steadyGitDir: true });
  const store = new GitFsFileStore(backend);
  await fs.promises.mkdir("/works");
  await fs.promises.mkdir(DIR);
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  /** 名前の違う2つは、置き場を通さず、版の木へ直に書く */
  const commit = async (files: Files, parent: string[]): Promise<string> => {
    const tree = async (prefix: string): Promise<string> => {
      const names = new Map<string, string | undefined>();
      for (const path of Object.keys(files)) {
        if (!path.startsWith(prefix)) continue;
        const [name, ...rest] = path.slice(prefix.length).split("/");
        names.set(name!, rest.length ? undefined : path);
      }
      const entries = [];
      for (const [name, path] of names) {
        entries.push(
          path === undefined
            ? { mode: "040000", path: name, oid: await tree(`${prefix}${name}/`), type: "tree" as const }
            : { mode: "100644", path: name, oid: await git.writeBlob({ fs, dir: DIR, blob: utf8(files[path]!) }), type: "blob" as const }
        );
      }
      return git.writeTree({ fs, dir: DIR, tree: entries });
    };
    return git.writeCommit({ fs, dir: DIR, commit: { message: "版\n", tree: await tree(""), parent, author, committer: author } });
  };
  const write = async (path: string, text: string) => {
    let folder = DIR;
    for (const part of path.split("/").slice(0, -1)) await fs.promises.mkdir((folder += `/${part}`)).catch(() => undefined);
    await fs.promises.writeFile(`${DIR}/${path}`, utf8(text));
  };
  const base = await commit(head, []);
  await git.writeRef({ fs, dir: DIR, ref: "refs/heads/main", value: base, force: true });
  await git.writeRef({ fs, dir: DIR, ref: "HEAD", value: "refs/heads/main", symbolic: true, force: true });
  for (const [path, text] of Object.entries(disk)) await write(path, text);
  for (const path of Object.keys(head)) await git.resetIndex({ fs, dir: DIR, filepath: path });
  const theirs = async (files: Files) => {
    const oid = await commit(files, [base]);
    await git.writeRef({ fs, dir: DIR, ref: "refs/remotes/origin/main", value: oid, force: true });
  };
  const text = async (path: string) => {
    try {
      return new TextDecoder().decode((await fs.promises.readFile(`${DIR}/${path}`)) as Uint8Array);
    } catch {
      return undefined;
    }
  };
  /** 端末に在る話の中身（名前は問わない） */
  const stories = async () => {
    const out: string[] = [];
    const walk = async (folder: string): Promise<void> => {
      for (const name of await backend.readdir(folder)) {
        if (name === ".git" || name.startsWith(".")) continue;
        const path = `${folder}/${name}`;
        if ((await backend.stat(path))!.type === "dir") await walk(path);
        else out.push(new TextDecoder().decode(await backend.readFile(path)));
      }
    };
    await walk(DIR);
    return out.sort();
  };
  return { backend, fs, io: { fs, dir: DIR, store, storeDir: WORK }, theirs, text, stories, write };
}

const NFC = "本文/第1話_がけの灯.txt".normalize("NFC");
const NFD = "本文/第1話_がけの灯.txt".normalize("NFD");
const OTHER = "本文/第2話.txt";
/** 置き場の種類ごとの、同じファイルになる2つの名前（話の名前・フォルダーの名前） */
const PAIRS: [string, Kind, string, string][] = [
  ["濁点の書き方（iPad）", "ios", NFC, NFD],
  ["大文字と小文字（シミュレーター）", "simulator", "本文/Ep1.txt", "本文/ep1.txt"],
  ["フォルダーの濁点（iPad）", "ios", "がけ/第1話.txt".normalize("NFC"), "がけ/第1話.txt".normalize("NFD")],
  ["フォルダーの大文字と小文字（シミュレーター）", "simulator", "Text/第1話.txt", "text/第1話.txt"],
];
const both = PAIRS.flatMap(([name, kind, a, b]) => [[name, kind, a, b], [`${name}・逆`, kind, b, a]] as [string, Kind, string, string][]);

describe.each(both)("受信：%s", (_name, kind, gone, left) => {
  test("同じ中身の2つのうち、片方が消された：端末の話を消さない", async () => {
    const { io, theirs, text, stories } = await setup(kind, { [gone]: "一話。\n", [left]: "一話。\n", [OTHER]: "二話。\n" });
    await theirs({ [left]: "一話。\n", [OTHER]: "二話の直し。\n" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await text(left)).toBe("一話。\n");
    expect(await stories()).toEqual(["一話。\n", "二話の直し。\n"].sort());
    expect(await collectChanges(io.fs, DIR)).toEqual([]);
  });

  test("名前だけが替わった：端末の話を消さず、次に送る物も無い", async () => {
    const { io, theirs, stories } = await setup(kind, { [gone]: "一話。\n" });
    await theirs({ [left]: "一話。\n" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["一話。\n"]);
    expect(await collectChanges(io.fs, DIR)).toEqual([]);
  });

  test("名前と中身が替わった：訊かずに、あちらの中身になる", async () => {
    const { io, theirs, stories } = await setup(kind, { [gone]: "一話。\n" });
    await theirs({ [left]: "一話の直し。\n" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["一話の直し。\n"]);
  });

  test("名前が替わり、こちらにも書きかけがある：書きかけが残る", async () => {
    const { io, theirs, stories, write } = await setup(kind, { [gone]: "一話。\n" });
    await write(gone, "一話の続き。\n");
    await theirs({ [left]: "一話。\n" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["一話の続き。\n"]);
  });

  test("両方が直した：新しい名前の競合として訊く。［こちら］を選んでも［あちら］を選んでも、話は1つ残る", async () => {
    for (const choice of ["ours", "theirs"] as const) {
      const { io, theirs, stories, write } = await setup(kind, { [gone]: "一話。\n" });
      await write(gone, "こちらの直し。\n");
      await theirs({ [left]: "あちらの直し。\n" });
      expect((await planIncoming(io)).undecided.map((entry) => entry.path)).toEqual([left]);
      const material = (await readConflict({ ...io, path: left }))!;
      expect(await applyConflictChoice({ ...io, material, choice })).toMatchObject({ ok: true });
      expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
      expect(await stories()).toEqual([choice === "ours" ? "こちらの直し。\n" : "あちらの直し。\n"]);
    }
  });

  test("中身の違う2つのうち、端末に在るほうが消された：残ったほうの中身になる", async () => {
    const { io, theirs, stories } = await setup(kind, { [gone]: "消される話。\n", [left]: "残る話。\n" }, { [gone]: "消される話。\n" });
    await theirs({ [left]: "残る話。\n" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["残る話。\n"]);
  });

  test("中身の違う2つのうち、端末に無いほうが消された：端末の話はそのまま", async () => {
    const { io, theirs, stories } = await setup(kind, { [gone]: "消される話。\n", [left]: "残る話。\n" }, { [left]: "残る話。\n" });
    await theirs({ [left]: "残る話。\n" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["残る話。\n"]);
  });

  test("両方とも消された：端末からも消える。書きかけがあれば1回だけ訊き、［こちら］なら残る", async () => {
    const same = { [gone]: "一話。\n", [left]: "一話。\n", [OTHER]: "二話。\n" };
    const plain = await setup(kind, same);
    await plain.theirs({ [OTHER]: "二話。\n" });
    expect(await integrateIncoming(plain.io)).toMatchObject({ kind: "integrated" });
    expect(await plain.stories()).toEqual(["二話。\n"]);

    const edited = await setup(kind, same);
    await edited.write(gone, "書きかけ。\n");
    await edited.theirs({ [OTHER]: "二話。\n" });
    const asked = (await planIncoming(edited.io)).undecided;
    expect(asked).toHaveLength(1);
    const material = (await readConflict({ ...edited.io, path: asked[0]!.path }))!;
    expect(await applyConflictChoice({ ...edited.io, material, choice: "ours" })).toMatchObject({ ok: true });
    expect(await integrateIncoming(edited.io)).toMatchObject({ kind: "integrated" });
    expect(await edited.stories()).toEqual(["二話。\n", "書きかけ。\n"].sort());
  });

  test("ふつうに消された話は、今までどおり消える", async () => {
    const { io, theirs, stories } = await setup(kind, { [gone]: "一話。\n", [OTHER]: "二話。\n" });
    await theirs({ [OTHER]: "二話。\n" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["二話。\n"]);
  });

  test("中身の違う2つが、新しく並んだ：何も書かずに止めて、どの2つかを返す", async () => {
    const { io, theirs, stories } = await setup(kind, { [gone]: "一話。\n" });
    await theirs({ [gone]: "一話。\n", [left]: "別の話。\n" });
    const result = await integrateIncoming(io);
    expect(result.kind).toBe("same_names");
    expect((result as { paths: string[] }).paths.slice().sort()).toEqual([gone, left].sort());
    expect(await stories()).toEqual(["一話。\n"]);
  });
});

test("Android では、2つとも別の話のまま。片方が消されたら、その話だけが消える", async () => {
  for (const [a, b] of [[NFC, NFD], ["本文/Ep1.txt", "本文/ep1.txt"]] as const) {
    const { io, theirs, stories } = await setup("android", { [a]: "一つめ。\n", [b]: "二つめ。\n" });
    expect(await stories()).toEqual(["一つめ。\n", "二つめ。\n"].sort());
    await theirs({ [b]: "二つめ。\n" });
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["二つめ。\n"]);
  }
});

describe.each(both)("送信：%s", (_name, kind, inHead, onDisk) => {
  const send = (fs: ReturnType<typeof createGitFs>, touched: string[] = []) =>
    pushWork({ fs, dir: DIR, owner: "o", repo: "r", branch: "main", token: "t", message: "送る", author, touched, fetcher: async () => { throw new Error("GitHub へは届かないはず"); }, confirmMassDelete: async () => true });

  test("GitHub と書き方だけが違う名前で書いても、GitHub に在る名前で1つだけ送る", async () => {
    const { fs, write } = await setup(kind, { [inHead]: "一話。\n" }, {});
    await write(onDisk, "一話。\n");
    expect(await collectChanges(fs, DIR, [onDisk])).toEqual([]);
    await write(onDisk, "一話の続き。\n");
    expect((await collectChanges(fs, DIR, [onDisk])).map((change) => change.path)).toEqual([inHead]);
  });

  test("中身の違う2つが並んだ作品では、片方の中身をもう片方へ送らずに止める", async () => {
    const { fs, write } = await setup(kind, { [inHead]: "一つめ。\n", [onDisk]: "二つめ。\n" }, { [onDisk]: "二つめ。\n" });
    await write(onDisk, "二つめの続き。\n");
    const result = await send(fs);
    expect(result.kind).toBe("same_names");
    expect((result as { paths: string[] }).paths.slice().sort()).toEqual([inHead, onDisk].sort());
  });
});
test.each(both)("消す直前の見張り：分け方を誤った計画を渡されても、残る話のファイルは消さない（%s）", async (_name, kind, gone, left) => {
  const { io, theirs, stories } = await setup(kind, { [gone]: "一話。\n", [left]: "一話。\n" });
  await theirs({ [left]: "一話。\n" });
  const plan = await planIncoming(io);
  const oid = plan.entries.find((entry) => entry.path === left)!.ours;
  const wrong = { ...plan, entries: [{ path: gone, kind: "theirs_only" as const, base: oid, ours: oid, theirs: null }] };
  expect(await integrateIncoming({ ...io, plan: wrong })).toEqual({ kind: "changed_meanwhile", path: gone });
  expect(await stories()).toEqual(["一話。\n"]);
});

test.each(both.filter(([name]) => !name.startsWith("フォルダー")))("話の名前の変更：書き方だけの変更は、断られるか話が残る（%s）", async (_name, kind, from, to) => {
  const { io, stories } = await setup(kind, { [from]: "一話。\n" });
  const name = to.slice(to.lastIndexOf("/") + 1).replace(/\.txt$/, "");
  const result = await renameEpisodeWithLedgers({ store: io.store, root: WORK, path: `${WORK}/${from}`, rename: { name } });
  expect(result).toMatchObject({ ok: false });
  expect(await stories()).toEqual(["一話。\n"]);
});

test.each(both)("GitHub から追加：%s。中身の違う2つが並んでいれば、何も置かずに止める。同じ中身なら追加できる", async (_name, kind, a, b) => {
  for (const [second, want] of [["二つめ。\n", "same_names"], ["一つめ。\n", "imported"]] as const) {
    const { backend } = await setup(kind, {});
    const result = await importWork({
      backend,
      repo: { owner: "o", name: "追加_確認用", defaultBranch: "main" } as never,
      token: "t",
      base: "/works",
      clone: async ({ fs, dir }) => {
        await git.init({ fs, dir, defaultBranch: "main" });
        let tree: { mode: string; path: string; oid: string; type: "blob" | "tree" }[] = [];
        for (const [path, text] of [[a, "一つめ。\n"], [b, second]] as const) {
          const [folder, name] = path.split("/") as [string, string];
          const entry = { mode: "100644", path: name, oid: await git.writeBlob({ fs, dir, blob: utf8(text) }), type: "blob" as const };
          const same = tree.find((one) => one.path === folder);
          const inside = same ? (await git.readTree({ fs, dir, oid: same.oid })).tree : [];
          tree = [...tree.filter((one) => one.path !== folder), { mode: "040000", path: folder, oid: await git.writeTree({ fs, dir, tree: [...inside, entry] }), type: "tree" as const }];
        }
        const commit = await git.writeCommit({ fs, dir, commit: { message: "版\n", tree: await git.writeTree({ fs, dir, tree }), parent: [], author, committer: author } });
        await git.writeRef({ fs, dir, ref: "refs/heads/main", value: commit, force: true });
      },
    });
    expect(result.kind).toBe(want);
    expect((await backend.readdir("/works")).sort()).toEqual(want === "imported" ? ["灯台_確認用", "追加_確認用"].map((name) => name.normalize("NFD")).sort() : ["灯台_確認用".normalize("NFD")]);
  }
});

test.each(both)("受信が途中で止まっても、やり直せば済み、話は減らない：%s", async (_name, kind, gone, left) => {
  const { io, theirs, stories } = await setup(kind, { [gone]: "一話。\n", "本文/第9話.txt": "九話。\n" });
  await theirs({ [left]: "一話の直し。\n", "本文/第9話.txt": "九話の直し。\n" });
  const write = io.store.writeFile.bind(io.store);
  io.store.writeFile = async (path, bytes, options) => {
    if (path.includes("第9話")) throw new Error("止まった");
    return write(path, bytes, options);
  };
  await expect(integrateIncoming(io)).rejects.toThrow("止まった");
  expect(await stories()).toHaveLength(2);
  io.store.writeFile = write;
  expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
  expect(await stories()).toEqual(["一話の直し。\n", "九話の直し。\n"].sort());
});

test("でたらめな組み合わせ400通り：取り込めたら、GitHub に残る話は端末にも在り、こちらの書きかけは消えない", async () => {
  let seed = 7;
  const pick = <T,>(from: readonly T[]): T => from[(seed = (seed * 1103515245 + 12345) % 2147483648) % from.length]!;
  for (let n = 0; n < 400; n++) {
    const [, kind, a, b] = pick(both);
    const some = (): Files => Object.fromEntries([a, b, OTHER].flatMap((path) => (pick([true, true, false]) ? [[path, pick(["い\n", "ろ\n"])]] : [])));
    const head = some();
    const mine = pick([a, b]);
    const onDisk = a in head || b in head ? (mine in head ? mine : mine === a ? b : a) : undefined;
    const { io, theirs, text, write, stories } = await setup(kind, head, { ...(OTHER in head ? { [OTHER]: head[OTHER]! } : {}), ...(onDisk ? { [onDisk]: head[onDisk]! } : {}) });
    const edited = pick([true, false, false]);
    if (edited) await write(mine, "書きかけ\n");
    const next = some();
    await theirs(next);
    const label = JSON.stringify({ n, kind, head, onDisk, edited, mine, next });
    const result = await integrateIncoming(io);
    const after = await stories();
    if (edited) expect(after, label).toContain("書きかけ\n");
    if (result.kind !== "integrated") {
      expect(["conflicts", "same_names", "up_to_date"], label).toContain(result.kind);
      continue;
    }
    for (const path of Object.keys(next)) expect(await text(path), label).toBeDefined();
    if (!edited && !(a in next && b in next && next[a] !== next[b])) for (const [path, want] of Object.entries(next)) expect(await text(path), label).toBe(want);
  }
}, 60_000);

/** 偽の GitHub と同じ版から始め、送信を最後まで通せる形 */
async function withGitHub(kind: Kind, head: Files, disk: Files) {
  const env = await setup(kind, head, disk);
  const gh = new FakeGitHub();
  await gh.init(head);
  const { fs } = env;
  const fetch = () => gh.serveFetch(fs, DIR, undefined);
  await fetch();
  await git.writeRef({ fs, dir: DIR, ref: "refs/heads/main", value: gh.head, force: true });
  let asked = 0;
  const send = (touched: string[] = [], filter?: (path: string) => boolean) =>
    pushWork({ fs, dir: DIR, owner: "o", repo: "r", branch: "main", token: "tkn", message: "送る", author, touched, ...(filter ? { filter } : {}), fetcher: gh.fetch, apiBase: "https://api.test", adopt: fetch, confirmMassDelete: async () => (asked++, true) });
  return { ...env, gh, fetch, send, asked: () => asked };
}

/**
 * **送信が止まったあと、知らせのとおりに GitHub で片方の名前を変更した（消した）とき**。書きかけが2つのどちらから書かれたかは、
 * 端末では分からない。もう片方の話を、訊かずに上書きしない・消さない
 */
describe.each(both)("止まったあと GitHub で直して、受信して送信：%s", (_name, kind, a, b) => {
  const cases = [a, b].flatMap((onDisk) =>
    (["そのまま", "書き足す", "消す"] as const).flatMap((here) => [a, b].flatMap((moved) => (["別名", "削除"] as const).map((there) => ({ onDisk, here, moved, there }))))
  );
  test.each(cases)("端末は $onDisk を「$here」、GitHub は $moved を「$there」", async ({ onDisk, here, moved, there }) => {
    const text: Files = { [a]: "あ\n", [b]: "び\n" };
    const { fs, io, gh, fetch, send, write, asked } = await withGitHub(kind, text, { [onDisk]: text[onDisk]! });
    const draft = `${text[onDisk]}書き足し\n`;
    if (here === "書き足す") await write(onDisk, draft);
    if (here === "消す") {
      await fs.promises.unlink(`${DIR}/${onDisk}`);
      await noteDeleted(fs, DIR, onDisk);
    }
    // 触っていなければ、送る物に数えない
    expect((await send([onDisk])).kind).toBe(here === "そのまま" ? "nothing_to_push" : "same_names");
    await gh.commitFiles({ [moved]: null, ...(there === "別名" ? { "本文/別名.txt": text[moved]! } : {}) });
    await fetch();

    let result = await integrateIncoming(io);
    // どちらから書いた・どちらを消したのかは決められないので、必ず訊く
    expect(result.kind).toBe(here === "そのまま" ? "integrated" : "conflicts");
    if (result.kind === "conflicts") {
      for (const { path } of result.plan.undecided) {
        const material = (await readConflict({ ...io, path }))!;
        expect(await applyConflictChoice({ ...io, material, choice: here === "消す" ? "theirs" : "both" })).toMatchObject({ ok: true });
      }
      result = await integrateIncoming(io);
      expect(result.kind).toBe("integrated");
    }
    expect(["pushed", "nothing_to_push"]).toContain((await send([onDisk])).kind);
    expect(asked()).toBe(0);
    const left = Object.values(await gh.files());
    const other = moved === a ? b : a;
    expect(left).toContain(text[other]);
    if (there === "別名") expect(left).toContain(text[moved]);
    if (here === "書き足す") expect(left).toContain(draft);
    expect((await send()).kind).toBe("nothing_to_push");
  });
});

test.each(both)("同じ中身の2つの片方だけを名指しして送っても、もう片方を古いまま残さない（%s）", async (_name, kind, a, b) => {
  const { gh, send, write } = await withGitHub(kind, { [a]: "一話。\n", [b]: "一話。\n" }, { [a]: "一話。\n" });
  await write(a, "一話の続き。\n");
  expect((await send([a], (path) => path === a)).kind).toBe("pushed");
  expect(await gh.files()).toEqual({ [a]: "一話の続き。\n", [b]: "一話の続き。\n" });
  expect((await send([a])).kind).toBe("nothing_to_push");
});

test.each(both)("自動の受信も引き下げの更新も、区別できない名前で止まったことを言う（%s）", async (_name, kind, a, b) => {
  const { fs, gh, io } = await withGitHub(kind, { [a]: "一話。\n" }, { [a]: "一話。\n" });
  await git.addRemote({ fs, dir: DIR, remote: "origin", url: "https://github.com/o/r.git" });
  await gh.commitFiles({ [b]: "別の話。\n" });
  const fetchOne = (fastForwardOnly: boolean) =>
    fetchWork({ fs, root: "灯台_確認用", base: "/works", token: "t", store: io.store, storeDir: WORK, fastForwardOnly, rewoundRecheckMs: 0, fetchHead: async (_target, onRelation) => (await gh.serveFetch(fs, DIR, undefined), onRelation("ahead"), gh.head) });
  expect((await fetchOne(true)).kind).toBe("same_names");
  const result = await refreshWorks({ listRepos: async () => ["灯台_確認用"], token: async () => "t", fetchOne: () => fetchOne(false), canRun: () => true });
  expect(result.message).toContain("区別できない名前のファイルが2つあり");
  expect(result.failures).toMatchObject([{ kind: "same_names" }]);
});

test("途中で止まった受信のあとでも、2つの設定を訊かずに混ぜない", async () => {
  const [a, b] = ["設定/が.json".normalize("NFC"), "設定/が.json".normalize("NFD")];
  const { io, gh, fetch, stories, write } = await withGitHub("ios", { [a]: '{"b":2}', [b]: '{"a":1}', [OTHER]: "二話。\n" }, { [b]: '{"a":1}', [OTHER]: "二話。\n" });
  // 両方とも消えた版を受信している途中で止まる（消したことは控えた）
  await gh.commitFiles({ [a]: null, [b]: null, "設定/ん.json": '{"z":1}' });
  await fetch();
  const create = io.store.writeFile.bind(io.store);
  io.store.writeFile = async (path, bytes, options) => {
    if (path.includes("ん.json")) throw new Error("止まった");
    return create(path, bytes, options);
  };
  await expect(integrateIncoming(io)).rejects.toThrow("止まった");
  io.store.writeFile = create;
  await write(a, '{"a":1,"x":9}');
  await gh.commitFiles({ [a]: '{"b":2}' });
  await fetch();
  expect((await integrateIncoming(io)).kind).toBe("conflicts");
  expect(await stories()).toContain('{"a":1,"x":9}');
});

describe("途中で止まった受信のあと、GitHub で設定が前の中身に戻った", () => {
  const [a, b, late] = ["設定/が.json".normalize("NFC"), "設定/が.json".normalize("NFD"), "設定/ん.json"];
  /** `first` を受信している途中（`late` を書くところ）で止める */
  const stopped = async (head: Files, first: Record<string, string | null>) => {
    const env = await withGitHub("ios", head, head);
    await env.gh.commitFiles({ ...first, [late]: '{"z":1}' });
    await env.fetch();
    const write = env.io.store.writeFile.bind(env.io.store);
    env.io.store.writeFile = async (path, bytes, options) => {
      if (path.includes("ん.json")) throw new Error("止まった");
      return write(path, bytes, options);
    };
    await expect(integrateIncoming(env.io)).rejects.toThrow("止まった");
    env.io.store.writeFile = write;
    return env;
  };

  test("端末で何も書いていなければ、取り下げられた中身を送り返さない", async () => {
    const { io, gh, fetch, send, text } = await stopped({ [a]: '{"a":1}', [b]: '{"a":1}' }, { [a]: null, [b]: '{"b":2}' });
    expect(await text(a)).toBe('{"b":2}');
    await gh.commitFiles({ [a]: '{"a":1}', [b]: null });
    await fetch();
    expect((await integrateIncoming(io)).kind).toBe("integrated");
    expect(await text(a)).toBe('{"a":1}');
    expect((await send([a])).kind).toBe("nothing_to_push");
  });

  test.each([["2つあった", true, a], ["2つあった・逆", true, b], ["1つだけで、別の書き方で戻った", false, b]] as const)("消えたあと端末で作り直していれば、訊く（%s）", async (_name, two, back) => {
    const { io, gh, fetch, write, stories } = await stopped({ [a]: '{"a":1}', ...(two ? { [b]: '{"a":1}' } : {}) }, { [a]: null, ...(two ? { [b]: null } : {}) });
    expect(await stories()).toEqual([]);
    await write(a, '{"x":9}');
    await gh.commitFiles({ [back]: '{"a":1}' });
    await fetch();
    expect((await integrateIncoming(io)).kind).toBe("conflicts");
    expect(await stories()).toEqual(['{"x":9}']);
  });
});

test("3つの名前のうち1つだけを GitHub で直した：残る2つの中身が違えば、何も動かさずに止める", async () => {
  const [a, b, c] = ["本文/Ep1.txt", "本文/ep1.txt", "本文/EP1.txt"];
  for (const draft of [undefined, "書きかけ\n"]) {
    const { io, gh, fetch, stories, write } = await withGitHub("simulator", { [a]: "一\n", [b]: "二\n", [c]: "三\n" }, { [a]: "一\n" });
    if (draft) await write(a, draft);
    await gh.commitFiles({ [a]: null, "本文/別名.txt": "一\n" });
    await fetch();
    expect((await integrateIncoming(io)).kind).toBe("same_names");
    expect(await stories()).toEqual([draft ?? "一\n"]);
  }
});

test("追記だけの台帳は、どちらに書き足したか分からなくても訊かず、両方の行を残す", async () => {
  const [a, b] = ["がけ/.aiwriter/proposals/proposals.jsonl".normalize("NFC"), "がけ/.aiwriter/proposals/proposals.jsonl".normalize("NFD")];
  const { io, gh, fetch, text, write } = await withGitHub("ios", { [a]: '{"id":"a"}\n', [b]: '{"id":"b"}\n' }, { [a]: '{"id":"a"}\n' });
  await write(a, '{"id":"a"}\n{"id":"c"}\n');
  await gh.commitFiles({ [a]: null });
  await fetch();
  expect((await integrateIncoming(io)).kind).toBe("integrated");
  for (const id of ["a", "b", "c"]) expect(await text(b)).toContain(`{"id":"${id}"}`);
});

test("濁点を分けた名前の話でも、［両方残す］の別ファイルの名前は、在る名前を避ける", async () => {
  const { io, gh, fetch, stories, write } = await withGitHub("ios", { [NFD]: "一話。\n" }, { [NFD]: "一話。\n" });
  // 本物の置き場（`capacitorFileStore.ts`）は、一覧を1字の形にそろえて返す
  const list = io.store.listFiles.bind(io.store);
  io.store.listFiles = async (path) => (await list(path)).map((name) => name.normalize("NFC"));
  const now = new Date("2027-01-02T00:00:00Z");
  for (const n of [1, 2]) {
    await write(NFD, `こちら${n}\n`);
    await gh.commitFiles({ [NFD]: `あちら${n}\n` });
    await fetch();
    const material = (await readConflict({ ...io, path: NFD }))!;
    expect(await applyConflictChoice({ ...io, material, choice: "both", now })).toMatchObject({ ok: true });
    expect((await integrateIncoming(io)).kind).toBe("integrated");
  }
  expect(await stories()).toEqual(["こちら2\n", "あちら1\n", "あちら2\n"].sort());
});

test("濁点を分けた名前の話でも、送信した写しは使い回さない（パソコンで削除されていると、受信で一緒に消える）", async () => {
  const sent = NFD.replace(/\.txt$/, ".conflict-2027-01-01-0100.txt");
  const { io, gh, fetch, stories, write } = await withGitHub("ios", { [NFD]: "一話。\n", [sent]: "あちら\n" }, { [NFD]: "一話。\n", [sent]: "あちら\n" });
  const list = io.store.listFiles.bind(io.store);
  io.store.listFiles = async (path) => (await list(path)).map((name) => name.normalize("NFC"));
  await write(NFD, "こちら\n");
  await gh.commitFiles({ [NFD]: "あちら\n", [sent]: null });
  await fetch();
  const material = (await readConflict({ ...io, path: NFD }))!;
  const applied = await applyConflictChoice({ ...io, material, choice: "both", now: new Date(2027, 0, 2, 8, 59) });
  expect(applied).toMatchObject({ ok: true, sidePath: expect.stringContaining(".conflict-2027-01-02-0859.txt") });
  expect((await integrateIncoming(io)).kind).toBe("integrated");
  expect(await stories()).toEqual(["あちら\n", "こちら\n"].sort());
});

/** アプリの置き場は、消した物を控える（控えの在る物は、消した数が少なければ訊かずに送る） */
const recordDeletes = (env: Awaited<ReturnType<typeof withGitHub>>): void => {
  const remove = env.io.store.deleteFile.bind(env.io.store);
  env.io.store.deleteFile = async (path, options) => {
    await remove(path, options);
    await noteDeleted(env.fs, DIR, path.slice(WORK.length + 1));
  };
};
const MANY: Files = Object.fromEntries([2, 3, 4, 5].map((n) => [`本文/第${n}話.txt`, `${n}話。\n`]));

test.each(both)("話の多い作品でも、片方が消された受信と次の送信で、残る話が端末からも GitHub からも消えない（%s）", async (_name, kind, gone, left) => {
  const files: Files = { [gone]: "一話。\n", [left]: "一話。\n", ...MANY };
  const env = await withGitHub(kind, files, files);
  recordDeletes(env);
  await env.gh.commitFiles({ [gone]: null });
  await env.fetch();
  expect((await integrateIncoming(env.io)).kind).toBe("integrated");
  expect(await env.stories()).toContain("一話。\n");
  expect((await env.send()).kind).toBe("nothing_to_push");
  expect(Object.keys(await env.gh.files()).sort()).toEqual([left, ...Object.keys(MANY)].sort());
  expect(env.asked()).toBe(0);
});

describe.each(both)("2つ並んでいない作品へ、同じファイルになる名前の話が新しく届く：%s", (_name, kind, mine, added) => {
  test.each(["そのまま", "書き足す", "消す"] as const)("端末は「%s」：端末の話も GitHub の話も変えずに止まり、選んでも選ばなくても消えない。GitHub で名前を変更すれば、どの話も残る", async (here) => {
    const env = await withGitHub(kind, { [mine]: "一話。\n", ...MANY }, { [mine]: "一話。\n", ...MANY });
    const { io, gh, fetch, send, write, stories, text } = env;
    recordDeletes(env);
    const draft = "一話。\n書き足し\n";
    if (here === "書き足す") await write(mine, draft);
    if (here === "消す") await io.store.deleteFile(`${WORK}/${mine}`, {});
    await gh.commitFiles({ [added]: "届いた話。\n" });
    await fetch();
    const before = await stories();
    const remote = await gh.files();
    expect((await integrateIncoming(io)).kind).toBe("same_names");
    // 競合の画面を開いても、どれも選べない（選ばずに閉じても同じ）
    for (const { path } of (await planIncoming(io)).undecided) {
      const material = (await readConflict({ ...io, path }))!;
      for (const choice of material.choices) expect(await applyConflictChoice({ ...io, material, choice })).toMatchObject({ ok: false, reason: "not_offered" });
    }
    expect(await stories()).toEqual(before);
    // 次の送信：GitHub が先へ進んでいるので、何も送らない
    expect(["behind", "nothing_to_push"]).toContain((await send([mine])).kind);
    expect(await gh.files()).toEqual(remote);

    await gh.commitFiles({ [added]: null, "本文/別名.txt": "届いた話。\n" });
    await fetch();
    expect((await integrateIncoming(io)).kind).toBe("integrated");
    expect((await send([mine])).kind).toBe(here === "そのまま" ? "nothing_to_push" : "pushed");
    const left = Object.values(await gh.files());
    expect(left).toContain("届いた話。\n");
    if (here === "消す") expect(await text(mine)).toBeUndefined();
    else expect(left).toContain(here === "書き足す" ? draft : "一話。\n");
  });

  test("端末の話が、まだ GitHub に無い：1つの競合として訊き、閉じても何も変わらず、選んだとおりに残る", async () => {
    for (const choice of ["none", "ours", "theirs", "both"] as const) {
      const env = await withGitHub(kind, MANY, MANY);
      recordDeletes(env);
      await env.write(mine, "端末の話。\n");
      await env.gh.commitFiles({ [added]: "届いた話。\n" });
      await env.fetch();
      const result = await integrateIncoming(env.io);
      expect(result.kind).toBe("conflicts");
      expect(result.kind === "conflicts" && result.plan.undecided.map((entry) => entry.path)).toEqual([added]);
      if (choice === "none") {
        expect((await env.send([mine])).kind).toBe("behind");
        expect(await env.stories()).toContain("端末の話。\n");
        continue;
      }
      const material = (await readConflict({ ...env.io, path: added }))!;
      expect(await applyConflictChoice({ ...env.io, material, choice })).toMatchObject({ ok: true });
      expect((await integrateIncoming(env.io)).kind).toBe("integrated");
      expect((await env.send([mine])).kind).toBe(choice === "theirs" ? "nothing_to_push" : "pushed");
      const left = Object.values(await env.gh.files());
      if (choice !== "ours") expect(left).toContain("届いた話。\n");
      if (choice !== "theirs") expect(left).toContain("端末の話。\n");
      expect(left).toHaveLength(choice === "both" ? 6 : 5);
      expect(env.asked()).toBe(0);
    }
  });

  test("両方で直した話の名前が、書き方だけ替わって届く：「消した」とは言わず、どれを選んでも選んだとおりに残る", async () => {
    for (const choice of ["ours", "theirs", "both"] as const) {
      const env = await withGitHub(kind, { [mine]: "一話。\n", ...MANY }, { [mine]: "一話。\n", ...MANY });
      recordDeletes(env);
      await env.write(mine, "こちらの直し。\n");
      await env.gh.commitFiles({ [mine]: null, [added]: "あちらの直し。\n" });
      await env.fetch();
      expect((await planIncoming(env.io)).undecided.map((entry) => entry.path)).toEqual([added]);
      const material = (await readConflict({ ...env.io, path: added }))!;
      expect([material.ours.exists, material.theirs.exists, material.choices.length]).toEqual([true, true, 3]);
      expect(await applyConflictChoice({ ...env.io, material, choice })).toMatchObject({ ok: true });
      expect((await integrateIncoming(env.io)).kind).toBe("integrated");
      expect((await env.send([mine])).kind).toBe(choice === "theirs" ? "nothing_to_push" : "pushed");
      const left = Object.values(await env.gh.files());
      if (choice !== "ours") expect(left).toContain("あちらの直し。\n");
      if (choice !== "theirs") expect(left).toContain("こちらの直し。\n");
      expect(left).toHaveLength(choice === "both" ? 6 : 5);
      expect(env.asked()).toBe(0);
    }
  });
});

test.each(both)("中身の違う2つが残る作品でも、触っていなければ、ほかの話を送れる。触った話だけを止める（%s）", async (_name, kind, a, b) => {
  for (const onDisk of [a, b]) {
    const text: Files = { [a]: "あ\n", [b]: "び\n", ...MANY };
    const { fs, gh, send, write } = await withGitHub(kind, text, { [onDisk]: text[onDisk]!, ...MANY });
    expect(await readWorkSync(fs, "灯台_確認用", "/works")).toEqual({ unsent: [], otherCount: 0 });
    expect(await ledgerOutsideChanges(fs, "灯台_確認用", "/works")).toEqual([]);
    await write(OTHER, "二話の続き。\n");
    expect((await send([OTHER, onDisk])).kind).toBe("pushed");
    expect(await gh.files()).toEqual({ ...text, [OTHER]: "二話の続き。\n" });
    expect((await send([onDisk])).kind).toBe("nothing_to_push");

    await write(onDisk, "書き足し\n");
    const counted = (await readWorkSync(fs, "灯台_確認用", "/works"))!;
    expect(counted.unsent.length + counted.otherCount).toBe(1);
    expect((await send([onDisk])).kind).toBe("same_names");
    expect(await gh.files()).toEqual({ ...text, [OTHER]: "二話の続き。\n" });
  }
});

test("濁点を分けた名前の話の「未送信の話」は、一覧と同じ名前で1つだけ出す", async () => {
  const { fs, write } = await withGitHub("ios", { [NFD]: "一話。\n" }, { [NFD]: "一話。\n" });
  await write(NFD, "一話の続き。\n");
  expect((await readWorkSync(fs, "灯台_確認用", "/works"))!.unsent.map((one) => one.path)).toEqual([`灯台_確認用/${NFC}`]);
});

test.each(both.filter(([name]) => !name.startsWith("フォルダー")))("止まる組の話の名前を、端末で変更した：送信は止まり、GitHub で直したあと訊き、［GitHub の内容］でどの話も残る（%s）", async (_name, kind, a, b) => {
  for (const [onDisk, moved] of [[a, a], [a, b], [b, a], [b, b]] as const) {
    const text: Files = { [a]: "あ\n", [b]: "び\n", ...MANY };
    const env = await withGitHub(kind, text, { [onDisk]: text[onDisk]!, ...MANY });
    const { io, gh, fetch, send, stories } = env;
    recordDeletes(env);
    expect(await renameEpisodeWithLedgers({ store: io.store, root: WORK, path: `${WORK}/${onDisk}`, rename: { name: "第1話 新しい名前" } })).toMatchObject({ ok: true });
    expect((await send([onDisk])).kind).toBe("same_names");
    await gh.commitFiles({ [moved]: null, "本文/別名.txt": text[moved]! });
    await fetch();
    const asked = (await planIncoming(io)).undecided;
    expect(asked.map((entry) => entry.path)).toEqual([moved === a ? b : a]);
    const material = (await readConflict({ ...io, path: asked[0]!.path }))!;
    expect(material.ours.exists).toBe(false);
    expect(await applyConflictChoice({ ...io, material, choice: "theirs" })).toMatchObject({ ok: true });
    expect((await integrateIncoming(io)).kind).toBe("integrated");
    expect((await send([onDisk])).kind).toBe("pushed");
    const left = [...Object.values(MANY), "あ\n", "び\n", text[onDisk]!].sort();
    expect(Object.values(await gh.files()).sort()).toEqual(left);
    expect(await stories()).toEqual(left);
    expect(env.asked()).toBe(0);
  }
});

test.each(both)("区別できない名前で受信が止まっている：画面には競合と出さず、止まっている名前を返す。書く前の守りには、今までどおり数える（%s）", async (_name, kind, mine, added) => {
  const env = await withGitHub(kind, { [mine]: "一話。\n", ...MANY }, { [mine]: "一話。\n", ...MANY });
  await env.write(mine, "一話。\n書き足し\n");
  await env.gh.commitFiles({ [added]: "届いた話。\n", [mine]: "GitHub で直した話。\n" });
  await env.fetch();
  const view = await readIncomingView(env.fs, "灯台_確認用", "/works");
  expect([...view.sameNames!].sort()).toEqual([mine, added].sort());
  expect(await listConflicts(env.fs, "灯台_確認用", "/works", true)).toEqual(view.conflicts);
  expect(view.conflicts.length).toBeGreaterThan(0);

  await env.gh.commitFiles({ [added]: null, "本文/別名.txt": "届いた話。\n" });
  await env.fetch();
  const after = await readIncomingView(env.fs, "灯台_確認用", "/works");
  expect(after).toEqual({ conflicts: [{ path: mine }] });
});

test.each(both)("中身の違う2つの話を、端末で消した：「消した」は1つだけ並ぶ（%s）", async (_name, kind, a, b) => {
  const { fs, io } = await withGitHub(kind, { [a]: "あ\n", [b]: "び\n", ...MANY }, { [a]: "あ\n", ...MANY });
  await io.store.deleteFile(`${WORK}/${a}`, {});
  const counted = (await readWorkSync(fs, "灯台_確認用", "/works"))!;
  expect(counted.unsent.length + counted.otherCount).toBe(1);
});

test.each(both)("送信で止まったあと GitHub で直したら、知らせのとおり受信すれば、次の送信が通る（%s）", async (_name, kind, a, b) => {
  const env = await withGitHub(kind, { [a]: "あ\n", [b]: "び\n", ...MANY }, { [a]: "あ\n", ...MANY });
  await env.write(a, "あ\n書き足し\n");
  await env.gh.commitFiles({ [b]: null, "本文/別名.txt": "び\n" });
  // 受信するまでは、何度送信しても同じ所で止まる
  expect((await env.send([a])).kind).toBe("same_names");
  await env.fetch();
  const asked = (await planIncoming(env.io)).undecided;
  for (const { path } of asked) expect(await applyConflictChoice({ ...env.io, material: (await readConflict({ ...env.io, path }))!, choice: "ours" })).toMatchObject({ ok: true });
  expect((await integrateIncoming(env.io)).kind).toBe("integrated");
  expect((await env.send([a])).kind).toBe("pushed");
  expect(Object.values(await env.gh.files()).sort()).toEqual([...Object.values(MANY), "あ\n書き足し\n", "び\n"].sort());
});

test("別に残した内容をアプリで削除して送る：話が1つのフォルダーでも訊かずに GitHub から消え、話は残る。アプリの外で無くなったときは訊く", async () => {
  const story = "本文/第1話.txt";
  const side = "本文/第1話.conflict-2027-01-02-0859.txt";
  for (const recorded of [true, false]) {
    const files = { [story]: "一話。\n", [side]: "残した。\n" };
    const env = await withGitHub("android", files, files);
    if (recorded) recordDeletes(env);
    await env.io.store.deleteFile(`${WORK}/${side}`, {});
    expect((await env.send()).kind).toBe("pushed");
    expect(env.asked()).toBe(recorded ? 0 : 1);
    expect(await env.gh.files()).toEqual({ [story]: "一話。\n" });
  }
  // 話も一緒に消したときは、残した内容のほかを数えて、今までどおり訊く
  const files = { [story]: "一話。\n", [side]: "残した。\n", "本文/第2話.txt": "二話。\n" };
  const env = await withGitHub("android", files, files);
  recordDeletes(env);
  for (const path of [side, story]) await env.io.store.deleteFile(`${WORK}/${path}`, {});
  await env.send();
  expect(env.asked()).toBe(1);
});

test("知らせは、どの話かと次の操作を言う", () => {
  const paths = [NFC, NFD];
  const head = "GitHub に、この端末では区別できない名前のファイルが2つあり（第1話_がけの灯）、内容が違うため、同期していません。GitHub の2つも、この端末の内容も、変えていません。パソコンか GitHub で、どちらか片方を別の名前に変更してから（どちらでもかまいません）、";
  expect(outcomeText({ kind: "same_names", paths }, true)).toBe(`${head}［GitHub から受信］を押してください`);
  expect(outcomeText({ kind: "same_names", paths })).toBe(`${head}同期の画面で［GitHub から受信］を押してください`);
  // 3つ並んだ組・ほかの組・書庫の中の作品
  const three = ["甲/本文/Ep1.txt", "甲/本文/ep1.txt", "甲/本文/EP1.txt", "甲/本文/Ep2.txt", "甲/本文/ep2.txt"];
  expect(outcomeText({ kind: "same_names", paths: three }, true)).toContain("ファイルが3つあり（甲/本文 の Ep1）、内容が違うため、同期していません。GitHub の3つも、");
  expect(importResultText({ kind: "same_names", paths })).toBe("GitHub に、この端末では区別できない名前のファイルが2つあり（第1話_がけの灯）、内容が違うため、追加できませんでした。パソコンか GitHub で、どちらか片方を別の名前に変更してから（どちらでもかまいません）、もう一度お試しください。");
});

/**
 * **同じ中身で2つ並んだ話の片方だけが、2つの名前を区別する所（Windows・Android・GitHub の画面）で直された**（受付 T0113・T0119。`sameStory.ts`）。
 * 前は受信が毎回止まり、ほかの話も入らなかった
 */
describe.each(both)("同じ中身の2つの片方だけが直って届く：%s", (_name, kind, a, b) => {
  const same: Files = { [a]: "一話。\n", [b]: "一話。\n", [OTHER]: "二話。\n" };
  const disk: Files = { [a]: "一話。\n", [OTHER]: "二話。\n" };

  test.each([a, b])("止めずに取り込み、ほかの話も入る。次の送信で、古いほうも同じ中身になる（直されたのは %s）", async (edited) => {
    const { io, gh, fetch, send, stories } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [edited]: "一話の直し。\n", [OTHER]: "二話の直し。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["一話の直し。\n", "二話の直し。\n"]);
    // 「未送信」には数えず、送信が要ることだけを言う。送ると消える
    expect(await readWorkSync(io.fs, "灯台_確認用", "/works")).toEqual({ unsent: [], otherCount: 0, toAlign: 1 });
    expect((await send()).kind).toBe("pushed");
    expect(await readWorkSync(io.fs, "灯台_確認用", "/works")).toEqual({ unsent: [], otherCount: 0 });
    expect(await gh.files()).toEqual({ [a]: "一話の直し。\n", [b]: "一話の直し。\n", [OTHER]: "二話の直し。\n" });
    expect((await send()).kind).toBe("nothing_to_push");
    expect(await stories()).toEqual(["一話の直し。\n", "二話の直し。\n"]);
  });

  test("そろえて送る前に、同じほうがもう一度直って届いても、止めない", async () => {
    const { io, gh, fetch, send, stories } = await withGitHub(kind, same, disk);
    for (const text of ["一回目。\n", "二回目。\n"]) {
      await gh.commitFiles({ [b]: text });
      await fetch();
      expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
      expect(await stories()).toEqual([text, "二話。\n"].sort());
    }
    // 間に、この話に触れない版が届いても忘れない
    await gh.commitFiles({ [OTHER]: "二話の直し。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect((await send()).kind).toBe("pushed");
    expect(await gh.files()).toEqual({ [a]: "二回目。\n", [b]: "二回目。\n", [OTHER]: "二話の直し。\n" });
  });

  test("そろえて送る前に端末で書き足しても、送信は止まらず、両方が書き足した中身になる", async () => {
    const { io, gh, fetch, send, write } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [b]: "一話の直し。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    await write(a, "一話の直し。続き。\n");
    expect((await send([a])).kind).toBe("pushed");
    expect(await gh.files()).toEqual({ [a]: "一話の直し。続き。\n", [b]: "一話の直し。続き。\n", [OTHER]: "二話。\n" });
  });

  test("そろえて送る前に、古いほうが別に直って届いた：先の直しを訊かずに消さないよう、止める", async () => {
    const { io, gh, fetch, send, write, stories } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [b]: "一回目。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    await gh.commitFiles({ [a]: "別の直し。\n" });
    await fetch();
    expect((await integrateIncoming(io)).kind).toBe("same_names");
    expect(await stories()).toEqual(["一回目。\n", "二話。\n"].sort());
    await write(a, "一回目。続き。\n");
    expect((await send([a])).kind).toBe("behind");
    expect(await gh.files()).toEqual({ [a]: "別の直し。\n", [b]: "一回目。\n", [OTHER]: "二話。\n" });
  });

  test("受信しただけでは「未送信」に数えない。登録の解除も、編集部の送信も、書き出しも止めない。書き足せば数える", async () => {
    const { fs, io, gh, fetch, write } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [b]: "一話の直し。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await readWorkSync(fs, "灯台_確認用", "/works")).toEqual({ unsent: [], otherCount: 0, toAlign: 1 });
    expect(await ledgerOutsideChanges(fs, "灯台_確認用", "/works")).toEqual([]);
    expect(await buildUnsentExport(fs, "灯台_確認用", "灯台", "/works")).toEqual({ kind: "none" });
    await write(a, "書き足し。\n");
    // 「本文」でないフォルダーの話は、ほかの変更に数える
    const counted = (await readWorkSync(fs, "灯台_確認用", "/works"))!;
    expect(counted.unsent.length + counted.otherCount).toBe(1);
    expect(counted).not.toHaveProperty("toAlign");
    expect(await ledgerOutsideChanges(fs, "灯台_確認用", "/works")).not.toEqual([]);
  });

  test("編集部の送信：本文の名前は、そろえ待ちでも送らない", async () => {
    const { io, gh, fetch, send, write } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [b]: "一話の直し。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    await write(".aiwriter/proposals/proposals.jsonl", "{}\n");
    expect((await send([], (path) => path.startsWith(".aiwriter/"))).kind).toBe("pushed");
    expect(await gh.files()).toMatchObject({ [a]: "一話。\n", [b]: "一話の直し。\n" });
    // 忘れていないので、次の受信も止まらない
    await gh.commitFiles({ [b]: "二回目。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
  });

  test("開いている話が、GitHub の別の書き方の名前で書き換わっても、読み直す話に入る", async () => {
    const { io, gh, fetch } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [b]: "一話の直し。\n" });
    await fetch();
    const open = `${WORK}/${a}`;
    const result = await integrateIncoming({ ...io, openStories: [{ path: open, flush: async () => "保存済み" }, { path: `${WORK}/${OTHER}`, flush: async () => "保存済み" }] });
    expect(result).toMatchObject({ kind: "integrated", reopen: [open] });
  });

  test("そろえて送る前に、ほかの話だけを送っても忘れない", async () => {
    const { io, gh, fetch, send, write, stories } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [b]: "一回目。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    await write(OTHER, "二話の続き。\n");
    expect((await send([OTHER], (path) => path === OTHER)).kind).toBe("pushed");
    await gh.commitFiles({ [b]: "二回目。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["二回目。\n", "二話の続き。\n"].sort());
  });

  test("そろえて送る前に、GitHub で新しいほうが削除されても、古い中身へ戻さない。残った名前へ、新しい中身を送る", async () => {
    const { io, gh, fetch, send, stories } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [b]: "一話の直し。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    await gh.commitFiles({ [b]: null });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual(["一話の直し。\n", "二話。\n"].sort());
    expect((await send()).kind).toBe("pushed");
    expect(await gh.files()).toEqual({ [a]: "一話の直し。\n", [OTHER]: "二話。\n" });
  });

  test("端末にも書きかけがある：1回だけ訊き、選んだほうが両方の名前に入る。［両方残す］なら、どちらの文も残る", async () => {
    for (const choice of ["ours", "theirs", "both"] as const) {
      const { io, gh, fetch, send, write, stories } = await withGitHub(kind, same, disk);
      await write(a, "こちらの直し。\n");
      await gh.commitFiles({ [b]: "あちらの直し。\n" });
      await fetch();
      const asked = (await planIncoming(io)).undecided;
      expect(asked.map((entry) => entry.path)).toEqual([b]);
      expect((await integrateIncoming(io)).kind).toBe("conflicts");
      const material = (await readConflict({ ...io, path: b }))!;
      expect([material.base.text, material.ours.text, material.theirs.text]).toEqual(["一話。\n", "こちらの直し。\n", "あちらの直し。\n"]);
      expect(await applyConflictChoice({ ...io, material, choice })).toMatchObject({ ok: true });
      expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
      const want = choice === "theirs" ? "あちらの直し。\n" : "こちらの直し。\n";
      expect((await send([a])).kind).toBe("pushed");
      const left = await gh.files();
      expect([left[a], left[b]]).toEqual([want, want]);
      expect(await stories()).toContain(want);
      if (choice === "both") expect(Object.values(left)).toContain("あちらの直し。\n");
    }
  });

  test("端末で消した話の片方が直って届く：黙って消さずに訊く", async () => {
    const { fs, io, gh, fetch } = await withGitHub(kind, same, disk);
    await fs.promises.unlink(`${DIR}/${a}`);
    await noteDeleted(fs, DIR, a);
    await gh.commitFiles({ [b]: "一話の直し。\n" });
    await fetch();
    const result = await integrateIncoming(io);
    expect(result.kind).toBe("conflicts");
    expect(await gh.files()).toMatchObject({ [b]: "一話の直し。\n" });
  });

  test("別々に直された・もともと違う・増えた名前だけが違う：今までどおり、何も動かさずに止める", async () => {
    for (const [head, next] of [
      [same, { ...same, [a]: "甲の直し。\n", [b]: "乙の直し。\n" }],
      [{ ...same, [b]: "別の話。\n" }, { ...same, [a]: "一話の直し。\n", [b]: "別の話。\n" }],
      [disk, { ...disk, [b]: "別の話。\n" }],
    ] as [Files, Files][]) {
      const { io, theirs, stories } = await setup(kind, head, disk);
      await theirs({ ...next, [OTHER]: "二話の直し。\n" });
      expect((await integrateIncoming(io)).kind).toBe("same_names");
      expect(await stories()).toEqual(["一話。\n", "二話。\n"]);
    }
  });

  test("控えが読めなければ、片方の中身をもう片方へ送らずに止める", async () => {
    const { fs, io, gh, fetch, send, write } = await withGitHub(kind, same, disk);
    await gh.commitFiles({ [b]: "一話の直し。\n" });
    await fetch();
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    await fs.promises.writeFile(`${DIR}/.git/novelai-same-stories.json`, "{");
    expect((await send()).kind).toBe("nothing_to_push");
    await write(a, "続き。\n");
    expect((await send([a])).kind).toBe("same_names");
  });
});

test.each(both)("もう在る話の別の書き方が、同じ中身で新しく届く：訊くのは1回だけ。書きかけが無ければ訊かない（%s）", async (_name, kind, mine, added) => {
  for (const [there, draft, asked] of [["一話。\n", false, 0], ["一話。\n", true, 0], ["直し。\n", false, 0], ["直し。\n", true, 1]] as const) {
    const { io, gh, fetch, write, stories } = await withGitHub(kind, { [mine]: "一話。\n" }, { [mine]: "一話。\n" });
    if (draft) await write(mine, "書きかけ。\n");
    await gh.commitFiles({ [mine]: there, [added]: there });
    await fetch();
    expect((await planIncoming(io)).undecided).toHaveLength(asked);
    if (asked) continue;
    expect(await integrateIncoming(io)).toMatchObject({ kind: "integrated" });
    expect(await stories()).toEqual([draft ? "書きかけ。\n" : there]);
  }
});

test("自動の受信：そろえて送るのを待つ名前だけなら、止めずに受信し続ける。端末の書きかけがあれば、今までどおり待つ", async () => {
  const text = { [NFC]: "一話。\n", [NFD]: "一話。\n" };
  const { fs, io, gh, fetch, write, stories } = await withGitHub("ios", text, { [NFC]: "一話。\n" });
  const auto = async () => {
    await fetch();
    return fetchWork({ fs, root: "灯台_確認用", base: "/works", token: "t", store: io.store, storeDir: WORK, fastForwardOnly: true, rewoundRecheckMs: 0, fetchHead: async (_target, onRelation) => (onRelation("ahead"), gh.head) });
  };
  await git.addRemote({ fs, dir: DIR, remote: "origin", url: "https://github.com/o/r.git" });
  await gh.commitFiles({ [NFD]: "一回目。\n" });
  expect((await auto()).kind).toBe("fetched");
  await gh.commitFiles({ [NFD]: "二回目。\n" });
  expect((await auto()).kind).toBe("fetched");
  expect(await stories()).toEqual(["二回目。\n"]);
  await write(NFC, "書きかけ。\n");
  await gh.commitFiles({ [NFD]: "三回目。\n" });
  expect((await auto()).kind).toBe("held");
  expect(await stories()).toEqual(["書きかけ。\n"]);
});

test("でたらめな順で直す・消す・書く・受信・送信を続けても、端末の書きかけも、まだ見ていない GitHub の文も消えない", async () => {
  let seed = 11;
  const pick = <T,>(from: readonly T[]): T => from[(seed = (seed * 48271) % 2147483647) % from.length]!;
  const seenKinds = new Set<string>();
  for (let n = 0; n < 250; n++) {
    const [, kind, a, b] = pick(both);
    const { io, gh, fetch, write, send, stories } = await withGitHub(kind, { [a]: "初め\n", [b]: "初め\n", [OTHER]: "二話\n" }, { [a]: "初め\n", [OTHER]: "二話\n" });
    const log: string[] = [];
    /** 端末に一度でも在った文（GitHub で上書きされてもよい文） */
    const seen = new Set(await stories());
    let draft: string | undefined;
    for (let step = 0; step < 10; step++) {
      const text = `文${n}-${step}\n`;
      const act = pick(["直す", "直す", "消す", "書く", "受信", "受信", "送信"] as const);
      const at = pick([a, b]);
      log.push(`${act}:${at === a ? "a" : "b"}`);
      const label = JSON.stringify({ n, kind, a, b, log });
      if (act === "直す") await gh.commitFiles({ [at]: text });
      else if (act === "消す") {
        if (at in (await gh.files())) await gh.commitFiles({ [at]: null });
      } else if (act === "書く") {
        await write(a, text);
        draft = text;
      } else if (act === "受信") {
        await fetch();
        let result = await integrateIncoming(io);
        if (result.kind === "conflicts") {
          for (const { path } of result.plan.undecided) {
            const material = (await readConflict({ ...io, path }))!;
            expect(await applyConflictChoice({ ...io, material, choice: material.choices.includes("both") ? "both" : "ours", now: new Date(2027, 0, 1, 0, n * 10 + step) }), label).toMatchObject({ ok: true });
          }
          result = await integrateIncoming(io);
        }
        seenKinds.add(result.kind);
        expect(["integrated", "up_to_date", "same_names"], label).toContain(result.kind);
      } else {
        const before = Object.values(await gh.files());
        const result = await send([a]);
        seenKinds.add(result.kind);
        expect(["pushed", "nothing_to_push", "behind", "same_names"], label).toContain(result.kind);
        const after = Object.values(await gh.files());
        for (const gone of before.filter((one) => !after.includes(one))) expect([...seen], label).toContain(gone);
        if (result.kind === "pushed") {
          if (draft) expect(after, label).toContain(draft);
          draft = undefined;
        }
      }
      for (const one of await stories()) seen.add(one);
      if (draft) expect(await stories(), label).toContain(draft);
    }
  }
  expect([...seenKinds].sort()).toEqual(["behind", "integrated", "nothing_to_push", "pushed", "same_names", "up_to_date"]);
}, 120_000);
