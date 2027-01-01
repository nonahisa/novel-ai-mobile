import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { LearningFlow } from "../src/app/learningFlow";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import type { LearningRepo } from "../src/platform/learningShare";
import { readLearningSwitch, type LearningEngine } from "../src/platform/learningSync";
import { RittokuEngine, type RittokuBridge } from "../src/platform/rittoku";
import type { ApiFetch } from "../src/platform/githubCommitApi";
import { noteTouched, readTouched } from "../src/platform/touchedPaths";
import { collectChanges } from "../src/platform/workPush";
import { githubIdentity, sendWork } from "../src/platform/workSyncRun";
import { steadyGitFsOptions } from "./support/steadyGitFs";
import { FakeGitHub, author } from "./support/fakeGitHub";

/** 学習した文字変換を運ぶ所（T0057 の2つ目）。エンジン・作品・番号は全部作り物 */
const ME = "0123456789abcdef";
const PC = "fedcba9876543210";
const WORK = "灯台守_確認用";
const DIR = `/works/${WORK}`;
const MINE = `.aiwriter/ime/${ME}.jsonl`;
const THEIRS = `.aiwriter/ime/${PC}.jsonl`;
const STORY = "本文/第1話.txt";
const CONFIG = `{"workUid":"0f8fad5b-d9cb-469f-a165-70867728950e"}\n`;
const copy = (dev: string) => `#novel-ime-sync 2 dev=${dev}\n{}\n#end dev=${dev}\n`;

class FakeEngine implements LearningEngine {
  sync = true;
  lines = 1;
  taken: string[] = [];
  asked: string[] = [];
  canSync = async () => this.sync;
  exportWork = async (uid: string) => {
    this.asked.push(uid);
    return { device: ME, text: copy(ME), lines: this.lines };
  };
  importWork = async (_uid: string, text: string) => {
    this.taken.push(text);
  };
}

async function setup({ config = CONFIG, choice, recorded = true }: { config?: string; choice?: "on" | "off"; recorded?: boolean } = {}) {
  const files: Record<string, string> = { [STORY]: "一\n", ".aiwriter/config.json": config, ...(recorded ? { [THEIRS]: copy(PC) } : {}) };
  const gh = new FakeGitHub();
  await gh.init(files);
  const fs = createGitFs(new MemoryGitFsBackend(1_000), steadyGitFsOptions());
  const write = async (path: string, text: string) => {
    const parts = `${DIR}/${path}`.split("/").slice(1, -1);
    for (let i = 1; i <= parts.length; i++) await fs.promises.mkdir(`/${parts.slice(0, i).join("/")}`).catch(() => undefined);
    await fs.promises.writeFile(`${DIR}/${path}`, new TextEncoder().encode(text));
  };
  await write(STORY, files[STORY]!);
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  for (const [path, text] of Object.entries(files)) {
    await write(path, text);
    await git.add({ fs, dir: DIR, filepath: path });
  }
  await git.commit({ fs, dir: DIR, message: "はじめ\n", author, committer: author });
  await git.setConfig({ fs, dir: DIR, path: "remote.origin.url", value: "https://github.com/sakka/toudai.git" });

  const engine = new FakeEngine();
  const kept = new Map<string, string>(choice ? [["novelai.learningSync", choice]] : []);
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  const now = { repo: "private" as LearningRepo, checks: 0, answer: true, press: undefined as "stop" | "remove" | undefined, asks: 0, shown: [] as string[], removal: true, removals: [] as string[], removed: 0, removeOk: true };
  const flow = new LearningFlow({
    engine,
    fs: () => fs,
    token: async () => "tkn",
    storage,
    base: "/works",
    check: async () => (now.checks++, now.repo),
    remove: async () => (now.removed++, now.removeOk),
    windows: {
      ask: async () => (now.asks++, now.answer),
      show: async (_title, status, recorded) => (now.shown.push(recorded ? `${status}・記録あり` : status), now.press),
      remove: async (_title, reason) => (now.removals.push(reason), now.removal),
    },
  });
  const sent: string[] = [];
  const watch: ApiFetch = async (url, init) => {
    if (url.endsWith("/git/trees") && init?.method === "POST") sent.push(...(JSON.parse(String(init.body)) as { tree: { path: string }[] }).tree.map((entry) => entry.path));
    return gh.fetch(url, init);
  };
  const send = (extra: Partial<Parameters<typeof sendWork>[0]> = {}) => {
    const prepareLearning = flow.preparer("tkn", fs);
    return sendWork({ fs, root: WORK, base: "/works", token: "tkn", author: githubIdentity("sakka", 1), message: "書いた", fetcher: watch, apiBase: "https://api.test", adopt: async () => undefined, ...(prepareLearning ? { prepareLearning } : {}), ...extra });
  };
  /** 送った版を手元へ写す（端末では取得が置く） */
  const adopt = async (oid: string) => {
    const copyObject = async (type: "commit" | "tree" | "blob", id: string) => {
      const { object } = await git.readObject({ fs: gh.fs, dir: gh.dir, oid: id, format: "content" });
      await git.writeObject({ fs, dir: DIR, type, object: object as Uint8Array, format: "content" });
    };
    const walk = async (tree: string) => {
      for (const entry of (await git.readTree({ fs: gh.fs, dir: gh.dir, oid: tree })).tree) await (entry.type === "tree" ? walk(entry.oid) : copyObject("blob", entry.oid));
      await copyObject("tree", tree);
    };
    await walk((await git.readCommit({ fs: gh.fs, dir: gh.dir, oid })).commit.tree);
    await copyObject("commit", oid);
  };
  const has = (path: string) => fs.promises.stat(`${DIR}/${path}`).then(() => true, () => false);
  return { gh, fs, write, engine, storage, now, flow, sent, send, has, adopt };
}

describe("送る", () => {
  test("入で、自分だけの非公開なら、原稿と一緒にこの端末の写しだけを送る", async () => {
    const s = await setup({ choice: "on" });
    await s.write(STORY, "一\n二\n");
    await s.write(THEIRS, "書き換えた\n");
    expect(await s.send()).toMatchObject({ kind: "pushed" });
    expect(s.sent.sort()).toEqual([MINE, STORY].sort());
    expect(s.engine.asked).toEqual(["0f8fad5b-d9cb-469f-a165-70867728950e"]);
  });

  test("原稿が変わっていなければ、GitHub にも訊かず、何も送らない", async () => {
    const s = await setup({ choice: "on" });
    expect(await s.send()).toEqual({ kind: "nothing_to_push" });
    expect([s.now.checks, await s.has(MINE)]).toEqual([0, false]);
  });

  for (const choice of ["off", undefined] as const)
    test(`${choice ?? "まだ訊いていない"}：訊かず、書かず、原稿だけ送る`, async () => {
      const s = await setup(choice ? { choice } : {});
      await s.write(STORY, "一\n二\n");
      expect(await s.send()).toMatchObject({ kind: "pushed" });
      expect([s.sent, s.now.checks, await s.has(MINE)]).toEqual([[STORY], 0, false]);
    });

  for (const repo of ["public", "shared", "editor_copy", "unknown"] as const)
    test(`${repo}：作品のフォルダーに写しを書かず、原稿だけ送る`, async () => {
      const s = await setup({ choice: "on" });
      s.now.repo = repo;
      await s.write(STORY, "一\n二\n");
      expect(await s.send()).toMatchObject({ kind: "pushed" });
      expect([s.sent, await s.has(MINE), s.engine.asked]).toEqual([[STORY], false, []]);
    });

  test("作品の番号が無い・書き出せないエンジン・学習がまだ無い：どれも原稿だけ送る", async () => {
    const noUid = await setup({ choice: "on", config: "{}\n" });
    const old = await setup({ choice: "on" });
    old.engine.sync = false;
    const empty = await setup({ choice: "on" });
    empty.engine.lines = 0;
    for (const s of [noUid, old, empty]) {
      await s.write(STORY, "一\n二\n");
      expect(await s.send()).toMatchObject({ kind: "pushed" });
      expect([s.sent, await s.has(MINE)]).toEqual([[STORY], false]);
    }
  });

  test("書き出しが失敗しても、原稿は送る", async () => {
    const s = await setup({ choice: "on" });
    s.engine.exportWork = async () => {
      throw new Error("読めない");
    };
    await s.write(STORY, "一\n二\n");
    expect(await s.send()).toMatchObject({ kind: "pushed" });
    expect(s.sent).toEqual([STORY]);
  });

  test("書庫：中の作品ごとに、自分の番号で写しを送る。番号の無い作品は飛ばし、公開範囲は1回だけ訊く", async () => {
    const s = await setup({ choice: "on", config: "{}\n" });
    const uid = (n: number) => `0f8fad5b-d9cb-469f-a165-70867728950${n}`;
    await s.write("い/.aiwriter/config.json", `{"workUid":"${uid(1)}"}\n`);
    await s.write("ろ/.aiwriter/config.json", `{"workUid":"${uid(2)}"}\n`);
    await s.write("は/.aiwriter/config.json", "{}\n");
    const run = s.engine.exportWork;
    s.engine.exportWork = async (id) => {
      if (id === uid(2)) throw new Error("読めない");
      return run(id);
    };
    expect(await s.send()).toMatchObject({ kind: "pushed" });
    expect([s.engine.asked, s.now.checks]).toEqual([[uid(1)], 1]);
    expect(s.sent.filter((path) => path.includes("/ime/"))).toEqual([`い/${MINE}`]);
    expect(s.sent).toContain("ろ/.aiwriter/config.json");
  });

  test("消えた話の確かめの窓を出しているあいだに公開したら、学習は送らず、原稿は送る", async () => {
    const s = await setup({ choice: "on" });
    await s.write("本文/第2話.txt", "新しい話\n");
    await s.fs.promises.unlink(`${DIR}/${STORY}`);
    const confirmMassDelete = async () => {
      expect(s.now.checks).toBe(0);
      s.now.repo = "public";
      return true;
    };
    expect(await s.send({ askDeleted: [STORY], confirmMassDelete })).toMatchObject({ kind: "pushed" });
    expect([s.now.checks > 0, s.sent.includes(MINE), s.sent.includes("本文/第2話.txt")]).toEqual([true, false, true]);
  });

  test("学習を用意しているあいだに話が消えたら、確かめずには送らない", async () => {
    const s = await setup({ choice: "on" });
    await s.write("本文/第2話.txt", "新しい話\n");
    const run = s.engine.exportWork;
    s.engine.exportWork = async (uid) => {
      await s.fs.promises.unlink(`${DIR}/${STORY}`);
      return run(uid);
    };
    expect(await s.send({ askDeleted: [STORY] })).toMatchObject({ kind: "mass_delete" });
    expect(s.sent).toEqual([]);
  });

  test("用意したあとで窓が出て、そのあいだに公開しても、学習は送らない", async () => {
    const s = await setup({ choice: "on" });
    await s.write("本文/第2話.txt", "新しい話\n");
    const run = s.engine.exportWork;
    s.engine.exportWork = async (uid) => {
      await s.fs.promises.unlink(`${DIR}/${STORY}`).catch(() => undefined);
      return run(uid);
    };
    const confirmMassDelete = async () => {
      expect(s.now.checks).toBe(1);
      s.now.repo = "public";
      return true;
    };
    expect(await s.send({ askDeleted: [STORY], confirmMassDelete })).toMatchObject({ kind: "pushed" });
    expect([s.sent.includes(MINE), s.sent.includes("本文/第2話.txt")]).toEqual([false, true]);
  });
});

describe("受け取る・訊く", () => {
  test("HEAD の版の写しを1度だけ渡す。作業の木の中身は読まない", async () => {
    const s = await setup({ choice: "on" });
    await s.write(THEIRS, "作業の木だけの古い中身\n");
    await s.flow.opened(WORK, () => true);
    await s.flow.opened(WORK, () => true);
    expect(s.engine.taken).toEqual([copy(PC)]);
    expect([s.now.asks, s.now.checks]).toEqual([0, 0]);
  });

  test("読み込めなかった写しは、次に開いたときにもう一度渡す", async () => {
    const s = await setup({ choice: "on" });
    const take = s.engine.importWork;
    s.engine.importWork = async () => {
      throw new Error("読めない");
    };
    await s.flow.opened(WORK, () => true);
    s.engine.importWork = take;
    await s.flow.opened(WORK, () => true);
    expect(s.engine.taken).toEqual([copy(PC)]);
  });

  test("はじめに1度だけ訊く。［同期する］で入になり、その場で読み込む", async () => {
    const s = await setup();
    await s.flow.opened(WORK, () => true);
    await s.flow.opened(WORK, () => true);
    expect([s.now.asks, readLearningSwitch(s.storage), s.engine.taken.length]).toEqual([1, "on", 1]);
  });

  test("［あとで］なら切のまま、もう訊かない。［形］の行からは入れられる", async () => {
    const s = await setup();
    s.now.answer = false;
    await s.flow.opened(WORK, () => true);
    await s.flow.opened(WORK, () => true);
    expect([s.now.asks, readLearningSwitch(s.storage), s.engine.taken.length]).toEqual([1, "off", 0]);
    expect(await s.flow.label()).toBe("学習した文字変換の同期（切）");
    s.now.answer = true;
    await s.flow.open(WORK, "灯台守");
    expect(await s.flow.label()).toBe("学習した文字変換の同期（入）");
  });

  test("公開・招待あり・打ち始めたあとでは訊かず、1度だけの問いも使わない", async () => {
    const s = await setup();
    for (const repo of ["public", "shared", "unknown"] as const) {
      s.now.repo = repo;
      await s.flow.opened(WORK, () => true);
    }
    s.now.repo = "private";
    await s.flow.opened(WORK, () => false);
    expect([s.now.asks, readLearningSwitch(s.storage)]).toEqual([0, undefined]);
    await s.flow.opened(WORK, () => true);
    expect(s.now.asks).toBe(1);
  });

  test("入の窓：いまの状態を出し、［同期の停止］で切になる", async () => {
    const s = await setup({ choice: "on" });
    s.now.repo = "shared";
    await s.flow.open(WORK, "灯台守");
    expect([s.now.shown, readLearningSwitch(s.storage)]).toEqual([["shared・記録あり"], "on"]);
    s.now.press = "stop";
    await s.flow.open(WORK, "灯台守");
    expect(readLearningSwitch(s.storage)).toBe("off");
  });
});

describe("記録の削除", () => {
  test("全部の端末の記録だけを GitHub から消し、送っていない原稿は送らず、送っていないまま残す", async () => {
    const s = await setup({ choice: "on" });
    await s.write(STORY, "一\n二\n");
    await s.write("本文/第2話.txt", "新しい話\n");
    await noteTouched(s.fs, DIR, STORY);
    expect(await s.send({ prepareLearning: undefined, removeLearning: true, adopt: s.adopt })).toEqual({ kind: "pushed", adopted: true });
    expect(Object.keys(await s.gh.files()).sort()).toEqual([STORY, ".aiwriter/config.json"].sort());
    // 書いた控えも残す（同じ秒・同じ大きさの書き換えを、あとで送り漏らさない）
    expect(await readTouched(s.fs, DIR)).toEqual([STORY]);
    expect(s.sent).toEqual([THEIRS]);
    expect((await collectChanges(s.fs, DIR)).map((change) => change.path).sort()).toEqual([STORY, "本文/第2話.txt"].sort());
    expect(new TextDecoder().decode((await s.fs.promises.readFile(`${DIR}/${STORY}`)) as Uint8Array)).toBe("一\n二\n");
  });

  test("話が消えていても、その削除は送らない（確かめの窓も出さない）", async () => {
    const s = await setup({ choice: "on" });
    await s.fs.promises.unlink(`${DIR}/${STORY}`);
    expect(await s.send({ prepareLearning: undefined, removeLearning: true })).toMatchObject({ kind: "pushed" });
    expect(s.sent).toEqual([THEIRS]);
  });

  test("［GitHub の記録の削除］：消せたら切、消せなければ入のまま、やめれば何もしない", async () => {
    const s = await setup({ choice: "on" });
    s.now.press = "remove";
    s.now.removal = false;
    await s.flow.open(WORK, "灯台守");
    expect([s.now.removals, s.now.removed, readLearningSwitch(s.storage)]).toEqual([["asked"], 0, "on"]);
    s.now.removal = true;
    s.now.removeOk = false;
    await s.flow.open(WORK, "灯台守");
    expect([s.now.removed, readLearningSwitch(s.storage)]).toEqual([1, "on"]);
    s.now.removeOk = true;
    await s.flow.open(WORK, "灯台守");
    expect([s.now.removed, readLearningSwitch(s.storage)]).toEqual([2, "off"]);
  });

  test("［同期の停止］のあと、記録が在れば消すかを訊く", async () => {
    const s = await setup({ choice: "on" });
    s.now.press = "stop";
    await s.flow.open(WORK, "灯台守");
    expect([s.now.removals, s.now.removed, readLearningSwitch(s.storage)]).toEqual([["stopped"], 1, "off"]);
  });

  test("公開・共有に変わったら、切でも1度知らせる。［残す］は状態が変わるまで覚え、ほかの作品の同期は止めない", async () => {
    const s = await setup({ choice: "on" });
    s.now.removal = false;
    await s.flow.synced(WORK, "灯台守");
    s.now.repo = "unknown";
    await s.flow.synced(WORK, "灯台守");
    expect(s.now.removals).toEqual([]);
    s.now.repo = "shared";
    await s.flow.synced(WORK, "灯台守");
    await s.flow.synced(WORK, "灯台守");
    s.storage.setItem("novelai.learningSync", "off");
    s.now.repo = "public";
    await s.flow.synced(WORK, "灯台守");
    expect([s.now.removals, s.now.removed]).toEqual([["shared", "public"], 0]);
    s.now.repo = "private";
    await s.flow.synced(WORK, "灯台守");
    s.now.repo = "public";
    s.now.removal = true;
    s.storage.setItem("novelai.learningSync", "on");
    await s.flow.synced(WORK, "灯台守");
    expect([s.now.removals.length, s.now.removed, readLearningSwitch(s.storage)]).toEqual([3, 1, "on"]);
  });

  test("記録の無い作品・書き出せないエンジンでは、GitHub に訊かず、何も出さない", async () => {
    const none = await setup({ choice: "on", recorded: false });
    const old = await setup({ choice: "on" });
    old.engine.sync = false;
    for (const s of [none, old]) {
      s.now.repo = "public";
      await s.flow.synced(WORK, "灯台守");
      expect([s.now.checks, s.now.removals]).toEqual([0, []]);
    }
  });
});

test("いま組み込んでいるエンジン（頼みを知らない）では、行も問いも出ず、GitHub にも訊かない", async () => {
  const s = await setup();
  const bridge = { call: async () => ({ answer: `{"error":"起きていない"}` }) } as unknown as RittokuBridge;
  s.engine.canSync = () => new RittokuEngine(bridge).canSync();
  await s.flow.opened(WORK, () => true);
  expect([await s.flow.label(), s.now.asks, s.now.checks, readLearningSwitch(s.storage)]).toEqual([undefined, 0, 0, undefined]);
});
