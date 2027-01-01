import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test, vi } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { collectChanges, pushWork, type WorkPushInput } from "../src/platform/workPush";
import { steadyGitFsOptions } from "./support/steadyGitFs";
import { FakeGitHub, author, text } from "./support/fakeGitHub";

/**
 * 手元の作品を GitHub の API で送る（引継ぎ書 11章）。偽の GitHub と手元のリポジトリは
 * 同じ中身・同じ署名で「はじめ」の版を作るので、同じ版の名前から始まる（取得のあとの状態）。
 */

const start = { "原稿/第1話.txt": "吾輩は猫である。\r\n", "原稿/第2話.txt": "名前はまだ無い。\n", "設定/characters.json": "{}\n" };

async function setup(msPerWrite = 1_000) {
  const gh = new FakeGitHub();
  const remote = await gh.init(start);
  const backend = new MemoryGitFsBackend(msPerWrite);
  const fs = createGitFs(backend, steadyGitFsOptions());
  const dir = "/works/作品";
  await fs.promises.mkdir("/works");
  await fs.promises.mkdir(dir);
  await git.init({ fs, dir, defaultBranch: "main" });
  for (const [path, s] of Object.entries(start)) {
    const folder = path.split("/")[0];
    await fs.promises.mkdir(`${dir}/${folder}`).catch(() => undefined);
    await fs.promises.writeFile(`${dir}/${path}`, s);
    await git.add({ fs, dir, filepath: path });
  }
  const local = await git.commit({ fs, dir, message: "はじめ\n", author, committer: author });
  expect(local).toBe(remote.commit);

  /** 偽の取得：向こうの版の物を手元へ写す（木と中身は手元にもうある） */
  const adopt = async (commit: string) => {
    const { object } = await git.readObject({ fs: gh.fs, dir: gh.dir, oid: commit, format: "content" });
    await git.writeObject({ fs, dir, type: "commit", object: object as Uint8Array, format: "content" });
  };
  const input = (extra: Partial<WorkPushInput> = {}): WorkPushInput => ({
    fs,
    dir,
    owner: "nonahisa",
    repo: "作品",
    branch: "main",
    token: "tkn",
    message: "スマホで書いた",
    author: { name: "作者", email: "author@example.invalid" },
    adopt,
    fetcher: gh.fetch,
    apiBase: "https://api.test",
    ...extra,
  });
  return { gh, fs, dir, backend, remote, input };
}

describe("変わった話を集める", () => {
  test("書き換え・新しい話・消した話を拾い、変わっていない話は拾わない", async () => {
    const { fs, dir } = await setup();
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "吾輩は猫である。名前はまだ無い。\r\n");
    await fs.promises.writeFile(`${dir}/原稿/第3話.txt`, "どこで生れたか\n");
    await fs.promises.unlink(`${dir}/原稿/第2話.txt`);
    const changes = await collectChanges(fs, dir);
    expect(changes.map((c) => [c.path, "deleted" in c ? "消した" : "書いた"])).toEqual([
      ["原稿/第1話.txt", "書いた"],
      ["原稿/第2話.txt", "消した"],
      ["原稿/第3話.txt", "書いた"],
    ]);
  });

  // パソコンの git は、道の `[2]` を「どれか1字」と読み、隣の話まで巻き込む（統合で見つかった形）。こちらの部品は字のとおりに比べる
  test("名前に半角の [ ]・* のある話は、その話だけを送る・消す（隣の話を巻き込まない）", async () => {
    const { fs, dir, input } = await setup();
    const paths = ["原稿/第[1]話.txt", "原稿/第*話.txt"];
    for (const path of paths) await fs.promises.writeFile(`${dir}/${path}`, `${path}\n`);
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "直しかけ\r\n");
    expect(await pushWork(input({ filter: (path: string) => path !== "原稿/第1話.txt", confirmMassDelete: async () => true }))).toMatchObject({ kind: "pushed" });
    const head = async () => (await git.listFiles({ fs, dir, ref: "HEAD" })).filter((path) => path.startsWith("原稿/")).sort();
    expect(await head()).toEqual(["原稿/第1話.txt", "原稿/第2話.txt", ...paths].sort());
    // 送らなかった第1話の直しは、そのまま「変わっている」に残る
    expect((await collectChanges(fs, dir)).map((change) => change.path)).toEqual(["原稿/第1話.txt"]);
    for (const path of paths) await fs.promises.unlink(`${dir}/${path}`);
    expect((await collectChanges(fs, dir)).filter((change) => "deleted" in change).map((change) => change.path).sort()).toEqual([...paths].sort());
    expect(await pushWork(input({ filter: (path: string) => path !== "原稿/第1話.txt", confirmMassDelete: async () => true }))).toMatchObject({ kind: "pushed" });
    expect(await head()).toEqual(["原稿/第1話.txt", "原稿/第2話.txt"]);
    expect(await fs.promises.readFile(`${dir}/原稿/第1話.txt`, "utf8")).toBe("直しかけ\r\n");
  });

  test("同じ秒に同じ大きさで書き換えても、アプリが名指しすれば拾う", async () => {
    const { fs, dir } = await setup(0);
    await fs.promises.writeFile(`${dir}/原稿/第2話.txt`, "名前はもう有る。\n"); // 同じバイト数
    expect(await collectChanges(fs, dir)).toEqual([]);
    const named = await collectChanges(fs, dir, ["原稿/第2話.txt"]);
    expect(named.map((c) => c.path)).toEqual(["原稿/第2話.txt"]);
  });

  test("名指ししても、中身が同じなら拾わない", async () => {
    const { fs, dir } = await setup();
    await fs.promises.writeFile(`${dir}/原稿/第2話.txt`, start["原稿/第2話.txt"]);
    expect(await collectChanges(fs, dir, ["原稿/第2話.txt"])).toEqual([]);
  });
});

describe("送る", () => {
  test("送れたら、手元の枝が向こうの版になり、作業の木はそのまま・変わった話は0になる", async () => {
    const { gh, fs, dir, input } = await setup();
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "書き足した\r\n");
    await fs.promises.unlink(`${dir}/原稿/第2話.txt`);
    const result = await pushWork(input({ confirmMassDelete: async () => true }));
    expect(result).toMatchObject({ kind: "pushed", adopted: true });
    if (result.kind !== "pushed") return;
    expect(gh.head).toBe(result.commit);
    expect(await git.resolveRef({ fs, dir, ref: "HEAD" })).toBe(result.commit);
    expect(await git.resolveRef({ fs, dir, ref: "refs/remotes/origin/main" })).toBe(result.commit);
    expect(await collectChanges(fs, dir)).toEqual([]);
    expect(new TextDecoder().decode((await fs.promises.readFile(`${dir}/原稿/第1話.txt`)) as Uint8Array)).toBe("書き足した\r\n");
    expect(await gh.files()).toEqual({ "原稿/第1話.txt": "書き足した\r\n", "設定/characters.json": "{}\n" });
  });

  test("書き戻しの退避（.novelai-recovery）は、.gitignore で外していなくても送らない（作者の古い控えを外へ出さない）", async () => {
    const { gh, fs, dir, input } = await setup();
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "書き足した\r\n");
    await fs.promises.mkdir(`${dir}/原稿/.novelai-recovery`);
    await fs.promises.writeFile(`${dir}/原稿/.novelai-recovery/a-1-00000001-x.bak`, "吾輩は猫である。\r\n");
    expect((await collectChanges(fs, dir, ["原稿/.novelai-recovery/a-1-00000001-x.bak"])).map((c) => c.path)).toEqual(["原稿/第1話.txt"]);
    const result = await pushWork(input({ touched: ["原稿/.novelai-recovery/a-1-00000001-x.bak"] }));
    expect(result).toMatchObject({ kind: "pushed" });
    expect(await gh.files()).toEqual({ "原稿/第1話.txt": "書き足した\r\n", "原稿/第2話.txt": "名前はまだ無い。\n", "設定/characters.json": "{}\n" });
    // 端末には残す
    expect(await fs.promises.readFile(`${dir}/原稿/.novelai-recovery/a-1-00000001-x.bak`)).toBeDefined();
  });

  test("2回続けて送れる（2回目は1回目の版の上に積む）", async () => {
    const { gh, fs, dir, input } = await setup();
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "一回目\n");
    const first = await pushWork(input());
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "二回目の原稿\n");
    const second = await pushWork(input());
    expect(second).toMatchObject({ kind: "pushed", adopted: true });
    if (first.kind !== "pushed" || second.kind !== "pushed") return;
    const { commit } = await git.readCommit({ fs: gh.fs, dir: gh.dir, oid: second.commit });
    expect(commit.parent).toEqual([first.commit]);
    expect((await gh.files())["原稿/第1話.txt"]).toBe("二回目の原稿\n");
  });

  test("変わっていなければ何も送らない", async () => {
    const { gh, input } = await setup();
    expect(await pushWork(input())).toEqual({ kind: "nothing_to_push" });
    expect(gh.calls).toEqual([]);
  });

  test("向こうが先へ進んでいたら、手元の枝も作業の木も動かさない", async () => {
    const { gh, fs, dir, remote, input } = await setup();
    gh.head = await git.writeCommit({
      fs: gh.fs,
      dir: gh.dir,
      commit: { message: "パソコン\n", tree: remote.tree, parent: [remote.commit], author, committer: author },
    });
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "スマホ\n");
    expect(await pushWork(input())).toEqual({ kind: "behind", remoteHead: gh.head });
    expect(await git.resolveRef({ fs, dir, ref: "HEAD" })).toBe(remote.commit);
    expect((await collectChanges(fs, dir)).map((c) => c.path)).toEqual(["原稿/第1話.txt"]);
  });

  test("送れたが取り込めなかったら（取得が失敗）、手元の枝は前の版のまま adopted: false", async () => {
    const { fs, dir, remote, input } = await setup();
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "x\n");
    const result = await pushWork(
      input({
        adopt: async () => {
          throw new TypeError("Failed to fetch");
        },
      })
    );
    expect(result).toMatchObject({ kind: "pushed", adopted: false });
    expect(await git.resolveRef({ fs, dir, ref: "HEAD" })).toBe(remote.commit);
  });

  test("届いた中身が化けたら送らず、手元はそのまま", async () => {
    const { gh, fs, dir, remote, input } = await setup();
    gh.mangleBlob = (bytes) => text(new TextDecoder().decode(bytes).replace(/\n/g, "\r\n"));
    await fs.promises.writeFile(`${dir}/原稿/第2話.txt`, "直した\n");
    expect(await pushWork(input())).toMatchObject({ kind: "failed", error: { kind: "hash_mismatch" } });
    expect(gh.head).toBe(remote.commit);
    expect(await git.resolveRef({ fs, dir, ref: "HEAD" })).toBe(remote.commit);
  });
});

/** 話のファイル名を変えた（2026-11-21 サブタイトル案でファイル名を変える）：古い名前を消し、新しい名前を足す、の2つで送る */
describe("名前を変えた話", () => {
  test("古い名前は消した話、新しい名前は新しい話として拾う（中身は同じ）", async () => {
    const { fs, dir } = await setup();
    await fs.promises.writeFile(`${dir}/原稿/第2話_名前.txt`, "名前はまだ無い。\n");
    await fs.promises.unlink(`${dir}/原稿/第2話.txt`);
    const changes = await collectChanges(fs, dir);
    expect(changes.map((change) => [change.path, "deleted" in change])).toEqual([
      ["原稿/第2話.txt", true],
      ["原稿/第2話_名前.txt", false],
    ]);
  });
});

/** 端末が在る話を「無い」と言い切ると、作者が消したのと見分けられない（2026-12-24）。多すぎるときは、作者に確かめるまで送らない */
describe("消える物が多すぎるとき", () => {
  const push = async (extra: Partial<WorkPushInput>) => {
    const ctx = await setup();
    const before = ctx.gh.head;
    await ctx.fs.promises.unlink(`${ctx.dir}/原稿/第1話.txt`);
    await ctx.fs.promises.unlink(`${ctx.dir}/原稿/第2話.txt`);
    return { ...ctx, before, result: await pushWork(ctx.input(extra)) };
  };
  test("確かめる口が無い（全体同期など）・［消していない］なら、GitHub へ何も頼まず、手元も動かさない", async () => {
    for (const extra of [{}, { confirmMassDelete: async () => false }] as Partial<WorkPushInput>[]) {
      let asked = 0;
      const { gh, before, result, fs, dir } = await push({ ...extra, fetcher: async () => (asked++, Promise.reject(new Error("呼ばない"))) });
      expect(result).toEqual({ kind: "mass_delete", found: { stories: ["原稿/第1話.txt", "原稿/第2話.txt"], others: [] } });
      expect([asked, gh.head]).toEqual([0, before]);
      // 索引も前のまま（戻せば、変わった話は0になる）
      await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, start["原稿/第1話.txt"]);
      await fs.promises.writeFile(`${dir}/原稿/第2話.txt`, start["原稿/第2話.txt"]);
      expect((await git.statusMatrix({ fs, dir })).every(([, head, work, stage]) => head === 1 && work === 1 && stage === 1)).toBe(true);
    }
  });
  test("確かめて［自分で消した］なら、今までどおり送る", async () => {
    const { gh, result } = await push({ confirmMassDelete: async (found) => found.stories.length === 2 });
    expect(result).toMatchObject({ kind: "pushed" });
    expect(await gh.files()).toEqual({ "設定/characters.json": "{}\n" });
  });
  test("窓を出しているあいだに話が戻ったら、戻った話は消さない。消える物が見せた物と違えば、もう一度訊く", async () => {
    let shown = 0;
    const { gh, result } = await (async () => {
      const ctx = await setup();
      for (const name of ["第1話", "第2話"]) await ctx.fs.promises.unlink(`${ctx.dir}/原稿/${name}.txt`);
      const result = await pushWork(
        ctx.input({
          confirmMassDelete: async (found) => {
            if (++shown === 1) await ctx.fs.promises.writeFile(`${ctx.dir}/原稿/第1話.txt`, start["原稿/第1話.txt"]);
            else expect(found.stories).toEqual(["原稿/第2話.txt"]);
            return true;
          },
        })
      );
      return { ...ctx, result };
    })();
    expect(result).toMatchObject({ kind: "pushed" });
    expect(shown).toBe(2);
    expect(Object.keys(await gh.files())).toEqual(["原稿/第1話.txt", "設定/characters.json"]);
  });
  test("名前を替えただけなら訊かない", async () => {
    const { fs, dir, input } = await setup();
    for (const name of ["第1話", "第2話"] as const) {
      await fs.promises.writeFile(`${dir}/原稿/${name}_題.txt`, start[`原稿/${name}.txt`]);
      await fs.promises.unlink(`${dir}/原稿/${name}.txt`);
    }
    const ask = vi.fn(async () => false);
    expect(await pushWork(input({ confirmMassDelete: ask }))).toMatchObject({ kind: "pushed" });
    expect(ask).not.toHaveBeenCalled();
  });
});

test("消した話の送信が失敗したあと、同じ中身で戻しても、次の話を送れる（索引にだけ「消した」を残さない）", async () => {
  const { gh, fs, dir, input } = await setup();
  await fs.promises.unlink(`${dir}/原稿/第2話.txt`);
  const offline = await pushWork(input({ confirmMassDelete: async () => true, fetcher: async () => Promise.reject(new TypeError("Failed to fetch")) }));
  expect(offline.kind).toBe("failed");
  await fs.promises.writeFile(`${dir}/原稿/第2話.txt`, start["原稿/第2話.txt"]);
  await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "書き足した\r\n");
  expect(await pushWork(input())).toMatchObject({ kind: "pushed", adopted: true });
  expect(await gh.files()).toEqual({ ...start, "原稿/第1話.txt": "書き足した\r\n" });
});

test("索引をそろえる途中で投げても、同じ中身で戻せば次の話を送れる", async () => {
  const { backend, gh, fs, dir, input } = await setup();
  await fs.promises.unlink(`${dir}/原稿/第1話.txt`);
  await fs.promises.writeFile(`${dir}/設定/characters.json`, "{ }\n");
  const readFile = backend.readFile.bind(backend);
  let reads = 0;
  // 変更を集める1回は通し、索引へ足す回で失敗させる
  backend.readFile = async (path) => (path.endsWith("characters.json") && ++reads === 2 ? Promise.reject(new Error("端末の部品の失敗")) : readFile(path));
  await expect(pushWork(input({ confirmMassDelete: async () => true }))).rejects.toThrow();
  backend.readFile = readFile;
  await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, start["原稿/第1話.txt"]);
  expect(await pushWork(input())).toMatchObject({ kind: "pushed", adopted: true });
  expect(await gh.files()).toEqual({ ...start, "設定/characters.json": "{ }\n" });
});

test("前に止まった分の古い索引が残っていても、1度止まればそろえ直され、次は送れる", async () => {
  const { backend, gh, fs, dir, input } = await setup();
  await git.remove({ fs, dir, filepath: "原稿/第2話.txt" });
  await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "書き足した\r\n");
  // そろえ直すのは違う所だけ：違わない物（設定）の中身は読まない
  const reads: string[] = [];
  const readFile = backend.readFile.bind(backend);
  const watched: typeof gh.fetch = async (url, init) => {
    backend.readFile = async (path) => (reads.push(path), readFile(path));
    return gh.fetch(url, init);
  };
  expect(await pushWork(input({ fetcher: watched }))).toMatchObject({ kind: "failed", error: { kind: "hash_mismatch" } });
  backend.readFile = readFile;
  expect(reads.some((path) => path.endsWith("第2話.txt"))).toBe(true);
  expect(reads.some((path) => path.endsWith("characters.json"))).toBe(false);
  expect(await pushWork(input())).toMatchObject({ kind: "pushed", adopted: true });
  expect(await gh.files()).toEqual({ ...start, "原稿/第1話.txt": "書き足した\r\n" });
});

describe("競合の印の、送る直前の見張り", () => {
  const MARKED = "<<<<<<< ours\n船\n=======\n舟\n>>>>>>> theirs\n";
  test("印が新しく入った話があれば、GitHub へ何も頼まずに止める", async () => {
    const { gh, fs, dir, input } = await setup();
    const before = gh.head;
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, MARKED);
    expect(await pushWork(input())).toEqual({ kind: "conflict_markers", paths: ["原稿/第1話.txt"] });
    expect(gh.head).toBe(before);
  });
  // 名前を2台で別々に変えた話を git が合わせると、印は8文字以上になる（引継ぎ書 385章）
  test("8文字の印でも止める。場面の区切りの長い線では止めない", async () => {
    const { gh, fs, dir, input } = await setup();
    const before = gh.head;
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "<<<<<<<< HEAD:原稿/第1話甲.txt\n船\n========\n舟\n>>>>>>>> b:原稿/第1話乙.txt\n");
    expect(await pushWork(input())).toEqual({ kind: "conflict_markers", paths: ["原稿/第1話.txt"] });
    expect(gh.head).toBe(before);
    // 長さを変えてある置き場（.gitattributes）では、札が短い
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "<<<<<<<<<<<< HEAD\n船\n============\n舟\n>>>>>>>>>>>> origin/main\n");
    expect((await pushWork(input())).kind).toBe("conflict_markers");
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "前半\n==========\n中\n<<<<<<<<<<\n>>>>>>>>>>\n後半\n");
    expect(await pushWork(input())).toMatchObject({ kind: "pushed" });
  });
  test("GitHub から受け取った印入りの文を、［両方残す］で別ファイルに置いた物では止めない（モバイル版では直せず、抜け出せなくなる）", async () => {
    const { fs, dir, input } = await setup();
    await git.writeBlob({ fs, dir, blob: new TextEncoder().encode(MARKED) });
    await fs.promises.writeFile(`${dir}/原稿/第1話_GitHub.txt`, MARKED);
    expect(await pushWork(input())).toMatchObject({ kind: "pushed" });
  });
  test("前の版からある印と、区切りの線だけ（=======）では止めない", async () => {
    const { fs, dir, input } = await setup();
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, "前半\n=======\n後半\n");
    expect(await pushWork(input())).toMatchObject({ kind: "pushed" });
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, MARKED);
    await git.add({ fs, dir, filepath: "原稿/第1話.txt" });
    await git.commit({ fs, dir, message: "x", author, committer: author });
    await fs.promises.writeFile(`${dir}/原稿/第1話.txt`, `${MARKED}続き\n`);
    expect((await pushWork(input({ fetcher: async () => Promise.reject(new TypeError("Failed to fetch")) }))).kind).toBe("failed");
  });
});
