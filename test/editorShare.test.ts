import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { copyRepositoryName, shareWithEditor } from "../src/platform/editorShare";
import { base64ToBytes, bytesToBase64 } from "../src/platform/capacitorFileStore";
import type { ApiFetch } from "../src/platform/githubCommitApi";
import { FakeGitHub, author } from "./support/fakeGitHub";

/**
 * 作者の側：編集部へ渡す（設計書 13.5.1。段 4-6。本体の `features/shareWithEditor.ts` と同じ写し）。
 * GitHub は偽物（git の口は `FakeGitHub`、リポジトリを作る・招く・木と中身を読む・最初の版は下の包み）。作品は作り物だけ
 */
const WORK = "灯台守_確認用";
const enc = (s: string) => new TextEncoder().encode(s);
const lock = (file: string) => `${JSON.stringify({ kind: "acquire", file, holder: "henshu", holderKind: "editor", time: "2026-12-08T05:00:00.000Z", note: "校閲中" })}\n`;

class CopyGitHub {
  readonly gh = new FakeGitHub();
  created = false;
  invited: string[] = [];
  empty = true;
  isPrivate = true;
  private get raw() {
    return this.gh as unknown as { flatten(tree: string): Promise<Map<string, string>>; buildTree(base: Map<string, string>, put: { path: string; bytes?: Uint8Array }[]): Promise<string> };
  }
  async setup(): Promise<void> {
    await this.gh.fs.promises.mkdir(this.gh.dir);
    await git.init({ fs: this.gh.fs, dir: this.gh.dir, defaultBranch: "main" });
  }
  readonly fetch: ApiFetch = async (url, init) => {
    const path = decodeURIComponent(new URL(url).pathname);
    const reply = (status: number, data: unknown = {}) => ({ status, json: async () => data });
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (init.method === "POST" && path === "/user/repos") {
      this.created = true;
      expect(body.private).toBe(true);
      return reply(201, { name: body.name, private: true, owner: { login: "sakka" } });
    }
    if (init.method === "PUT" && path.includes("/collaborators/")) {
      this.invited.push(path.split("/").pop()!);
      return reply(201);
    }
    if (init.method === "GET" && path.includes("/git/ref/") && this.empty) return reply(409, { message: "Git Repository is empty." });
    if (init.method === "PUT" && path.includes("/contents/")) {
      const file = path.replace(/^.*\/contents\//, "");
      const tree = await this.raw.buildTree(new Map(), [{ path: file, bytes: base64ToBytes(body.content as string) }]);
      this.gh.head = await git.writeCommit({ fs: this.gh.fs, dir: this.gh.dir, commit: { message: `${body.message as string}\n`, tree, parent: [], author, committer: author } });
      this.empty = false;
      return reply(201, {});
    }
    if (init.method === "GET" && /^\/repos\/[^/]+\/[^/]+$/.test(path)) return reply(200, { private: this.isPrivate });
    const trees = /\/git\/trees\/([0-9a-f]+)$/.exec(path);
    if (init.method === "GET" && trees) {
      const flat = await this.raw.flatten(trees[1]!);
      return reply(200, { tree: [...flat].map(([p, sha]) => ({ path: p, type: "blob", sha })) });
    }
    const blobs = /\/git\/blobs\/([0-9a-f]+)$/.exec(path);
    if (init.method === "GET" && blobs) {
      const { blob } = await git.readBlob({ fs: this.gh.fs, dir: this.gh.dir, oid: blobs[1]! });
      return reply(200, { content: bytesToBase64(blob), encoding: "base64" });
    }
    return this.gh.fetch(url, init);
  };
}

async function workStore(files: Record<string, string>): Promise<MemoryFileStore> {
  const store = new MemoryFileStore();
  for (const [path, text] of Object.entries(files)) store.putExternally(`${WORK}/${path}`, enc(text));
  return store;
}

const base = {
  token: "tkn",
  author: { name: "sakka", email: "sakka@users.noreply.github.com" },
  editorLogin: "henshu",
  apiBase: "https://api.test",
  now: new Date("2026-12-08T05:00:00Z"),
};

describe("写しの名前", () => {
  it("英数字の題はその名前、日本語の題は novel-年月日。末尾は -editing", () => {
    expect(copyRepositoryName("Lighthouse Letters", new Date("2026-12-08T05:00:00Z"))).toBe("lighthouse-letters-editing");
    expect(copyRepositoryName("灯台守の手紙", new Date("2026-12-08T05:00:00Z"))).toBe("novel-20261208-editing");
  });
});

describe("編集部へ渡す", () => {
  it("初めて：非公開の写しを作り、本文・設定資料・共有のファイル・目録を送り、招いて、editing.json に覚える", async () => {
    const copy = new CopyGitHub();
    await copy.setup();
    const store = await workStore({
      ".aiwriter/config.json": JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
      "本文/第1話 手紙.txt": "姉から手紙が届いた。\n",
      "設定/characters.json": "{}\n",
      "本文/.novelai-recovery/古い控え.txt": "控え\n",
      // IME の辞書と覚えた語は、編集部へ渡さない（作者の決定 2026-12-27）
      ".aiwriter/ime/0123456789abcdef.jsonl": "{}\n",
      "本文/別の作品/.aiwriter/ime/0123456789abcdef.jsonl": "{}\n",
      ".aiwriter/exports/ime/novel-ime.tsv": "風見\tかざみ\n",
    });
    const result = await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: true, fetcher: copy.fetch });
    expect(result).toMatchObject({ ok: true, sent: true, created: true, invite: "invited", ref: { owner: "sakka", repo: "novel-20261208-editing" } });
    expect(copy.invited).toEqual(["henshu"]);
    const files = await copy.gh.files();
    expect(files["本文/第1話 手紙.txt"]).toBe("姉から手紙が届いた。\n");
    expect(files["設定/characters.json"]).toBe("{}\n");
    expect(files[".aiwriter/config.json"]).toContain("灯台守の手紙_確認用");
    expect(Object.keys(files).some((path) => path.includes(".novelai-recovery"))).toBe(false);
    expect(Object.keys(files).filter((path) => /\bime\b/.test(path))).toEqual([]);
    expect(JSON.parse(files[".aiwriter/editor-share-manifest.json"]!)).toEqual({ files: [] });
    const site = JSON.parse(new TextDecoder().decode(await store.readFile(`${WORK}/.aiwriter/editing.json`)));
    expect(site).toEqual({ remoteUrl: "https://github.com/sakka/novel-20261208-editing.git", editorLogin: "henshu" });
  });

  it("持ち主自身で招待が断られ、名前を覚えていなくても、採否を返せる（招き直さない。2026-12-19 本物の試しで止まった形）", async () => {
    const copy = new CopyGitHub();
    await copy.setup();
    const store = await workStore({ ".aiwriter/config.json": JSON.stringify({ workTitle: "灯台守の手紙_確認用" }), "本文/第1話 手紙.txt": "姉から手紙が届いた。\n" });
    // GitHub は持ち主自身の招待を 422 で断る
    const refusing: ApiFetch = async (url, init) =>
      init.method === "PUT" && url.includes("/collaborators/") ? { status: 422, json: async () => ({ message: "Repository owner cannot be a collaborator" }) } : copy.fetch(url, init);
    const shared = await shareWithEditor({ ...base, editorLogin: "sakka", store, workRoot: WORK, allowCreate: true, fetcher: refusing });
    expect(shared.ok && typeof shared.invite === "object").toBe(true);
    const site = JSON.parse(new TextDecoder().decode(await store.readFile(`${WORK}/.aiwriter/editing.json`))) as Record<string, unknown>;
    expect(site.editorLogin).toBeUndefined();
    // 編集部の提案を採った作者が、採否を返す（相手の名前なし）
    const decision = `${JSON.stringify({ kind: "decision", proposalId: "p1", time: "t", decidedBy: "sakka", status: "accepted", note: "" })}\n`;
    store.putExternally(`${WORK}/.aiwriter/proposals/proposals.jsonl`, enc(decision));
    store.putExternally(`${WORK}/本文/第1話 手紙.txt`, enc("姉からてがみが届いた。\n"));
    const result = await shareWithEditor({ ...base, editorLogin: undefined, store, workRoot: WORK, allowCreate: false, fetcher: copy.fetch });
    expect(result).toMatchObject({ ok: true, sent: true, created: false });
    expect(result.ok && result.invite).toBeFalsy();
    expect(copy.invited).toEqual([]);
    const files = await copy.gh.files();
    expect(files[".aiwriter/proposals/proposals.jsonl"]).toBe(decision);
    expect(files["本文/第1話 手紙.txt"]).toBe("姉からてがみが届いた。\n");
  });

  it("送るたびに写しのほうが新しければ、「返しました」「もう最新です」と言わずに失敗として返す", async () => {
    const store = await workStore({ ".aiwriter/config.json": JSON.stringify({ workTitle: "灯台守の手紙_確認用" }), "本文/第1話.txt": "一\n" });
    const copy = new CopyGitHub();
    await copy.setup();
    expect((await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: true, fetcher: copy.fetch })).ok).toBe(true);
    store.putExternally(`${WORK}/本文/第1話.txt`, enc("直した\n"));
    const moving: typeof copy.fetch = async (url, init) => (init.method === "PATCH" ? { status: 422, json: async () => ({}) } : copy.fetch(url, init));
    const result = await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: false, fetcher: moving });
    expect(result).toMatchObject({ ok: false, failure: { kind: "unknown" } });
  });

  it("2回目：同じ写しへ送り、作らず招かない。消した話は写しからも消し、校閲中の話は置き換えない。写しの提案は残し、作者の行を足す", async () => {
    const copy = new CopyGitHub();
    await copy.setup();
    const store = await workStore({
      ".aiwriter/config.json": JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
      "本文/第1話 手紙.txt": "一\n",
      "本文/第2話 灯.txt": "二\n",
      "本文/第3話 霧笛.txt": "三\n",
    });
    expect((await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: true, fetcher: copy.fetch })).ok).toBe(true);
    copy.created = false;
    copy.invited = [];
    // 編集部が第2話を校閲中にし、提案を1件置いた
    const proposal = `${JSON.stringify({ kind: "proposal", id: "e1", time: "t", proposer: "henshu", file: "本文/第2話 灯.txt", line: 1, original: "二", target: "二", suggestion: "弐", reason: "", category: "編集部の直し" })}\n`;
    await copy.gh.commitFiles({ ".aiwriter/locks/locks.jsonl": lock("本文/第2話 灯.txt"), ".aiwriter/proposals/proposals.jsonl": proposal });
    // 作者は第1話を書き換え、第2話も書き換え（校閲中なので送らない）、第3話を消した
    store.putExternally(`${WORK}/本文/第1話 手紙.txt`, enc("一。書き足した\n"));
    store.putExternally(`${WORK}/本文/第2話 灯.txt`, enc("二。作者が直した\n"));
    await store.deleteFile(`${WORK}/本文/第3話 霧笛.txt`);
    const result = await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: false, fetcher: copy.fetch });
    expect(result).toMatchObject({ ok: true, sent: true, created: false, skipped: 1 });
    expect(result.ok && result.invite).toBeFalsy();
    expect(copy.created).toBe(false);
    expect(copy.invited).toEqual([]);
    const files = await copy.gh.files();
    expect(files["本文/第1話 手紙.txt"]).toBe("一。書き足した\n");
    expect(files["本文/第2話 灯.txt"]).toBe("二\n");
    expect(files["本文/第3話 霧笛.txt"]).toBeUndefined();
    expect(files[".aiwriter/proposals/proposals.jsonl"]).toBe(proposal);
  });

  it("原稿が作品の直下にある作品（設定は本文フォルダーのまま）：話の一覧の原稿を1件ずつ写し、目録に載せる。前回の目録にあって消した話は写しからも消す", async () => {
    const copy = new CopyGitHub();
    await copy.setup();
    const store = await workStore({
      ".aiwriter/config.json": JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
      "第1話 手紙.txt": "一\n",
      "第2話 灯.txt": "二\n",
    });
    expect((await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: true, fetcher: copy.fetch })).ok).toBe(true);
    let files = await copy.gh.files();
    expect(files["第1話 手紙.txt"]).toBe("一\n");
    expect(JSON.parse(files[".aiwriter/editor-share-manifest.json"]!).files.sort()).toEqual(["第1話 手紙.txt", "第2話 灯.txt"]);
    await store.deleteFile(`${WORK}/第2話 灯.txt`);
    expect((await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: false, fetcher: copy.fetch })).ok).toBe(true);
    files = await copy.gh.files();
    expect(files["第2話 灯.txt"]).toBeUndefined();
    expect(JSON.parse(files[".aiwriter/editor-share-manifest.json"]!).files).toEqual(["第1話 手紙.txt"]);
  });

  it("覚えていた写しが公開になっていたら、本文を送らずに止める", async () => {
    const copy = new CopyGitHub();
    await copy.setup();
    const store = await workStore({ "本文/第1話 手紙.txt": "一\n", ".aiwriter/editing.json": JSON.stringify({ remoteUrl: "https://github.com/sakka/x-editing.git", editorLogin: "henshu" }) });
    copy.isPrivate = false;
    expect(await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: true, fetcher: copy.fetch })).toEqual({ ok: false, failure: { kind: "not_private" } });
    expect(copy.created).toBe(false);
    expect(copy.empty).toBe(true);
  });

  it("本文のフォルダーが空の一覧で返っても、端末に在る話を写しから消さずに止める（引継ぎ書 393章）", async () => {
    const copy = new CopyGitHub();
    await copy.setup();
    const store = await workStore({ ".aiwriter/config.json": JSON.stringify({ workTitle: "灯台守の手紙_確認用" }), "本文/第1話.txt": "一\n", "本文/続き/第2話.txt": "二\n" });
    expect((await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: true, fetcher: copy.fetch })).ok).toBe(true);
    const real = store.listEntries.bind(store);
    store.listEntries = async (path) => (path.endsWith("続き") ? [] : real(path));
    expect(await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: false, fetcher: copy.fetch })).toEqual({ ok: false, failure: { kind: "unlisted" } });
    expect((await copy.gh.files())["本文/続き/第2話.txt"]).toBe("二\n");
  });

  it("覚えた写しの記録を1回読めなくても、写しを2つ作らない（引継ぎ書 393章）", async () => {
    const copy = new CopyGitHub();
    await copy.setup();
    const store = await workStore({ "本文/第1話.txt": "一\n" });
    expect((await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: true, fetcher: copy.fetch })).ok).toBe(true);
    const real = store.readFile.bind(store);
    for (const failAt of [1, 2]) {
      copy.created = false;
      let count = 0;
      store.readFile = async (path) => {
        if (path.endsWith("/editing.json") && ++count === failAt) throw new Error("読み込めない（作り物）");
        return real(path);
      };
      await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: true, fetcher: copy.fetch }).catch(() => undefined);
      expect(copy.created).toBe(false);
    }
  });

  it("写しが無く、作らない（採否を返す）ときは止める", async () => {
    const copy = new CopyGitHub();
    await copy.setup();
    const store = await workStore({ "本文/第1話 手紙.txt": "一\n" });
    expect(await shareWithEditor({ ...base, store, workRoot: WORK, allowCreate: false, fetcher: copy.fetch })).toEqual({ ok: false, failure: { kind: "no_copy" } });
    expect(copy.created).toBe(false);
  });
});
