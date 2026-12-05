import "../../src/platform/bufferShim";
import git from "isomorphic-git";
import { expect } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../../src/platform/gitFs";
import { base64ToBytes } from "../../src/platform/capacitorFileStore";
import type { ApiFetch } from "../../src/platform/githubCommitApi";

/**
 * 偽の GitHub（`api.github.com` の git の口のうち、送るのに使う所だけ）。
 * 中に isomorphic-git のリポジトリを持ち、中身・木・版を本物の git の名前（SHA-1）で作る。
 */

export const memoryFs = () => createGitFs(new MemoryGitFsBackend());
export const author = { name: "作者", email: "author@example.invalid", timestamp: 1_700_000_000, timezoneOffset: -540 };
export const text = (s: string) => new TextEncoder().encode(s);

export type Step = "ref" | "base" | "blob" | "tree" | "commit" | "update_ref" | "compare";

/** 偽の GitHub */
export class FakeGitHub {
  readonly fs = memoryFs();
  readonly dir = "/remote";
  head = "";
  readonly calls: { method: string; path: string }[] = [];
  /** 段ごとに返す状態の番号を差し替える */
  failAt: Partial<Record<Step, number>> = {};
  /** 中身を受け取ったとき、わざと形を変える（改行を CRLF にするなど） */
  mangleBlob?: (bytes: Uint8Array) => Uint8Array;
  /** 枝を進める直前に、もう1台が送ったことにする */
  raceBeforeUpdate?: () => Promise<void>;
  offline = false;

  async init(files: Record<string, string>): Promise<{ commit: string; tree: string }> {
    await this.fs.promises.mkdir(this.dir);
    await git.init({ fs: this.fs, dir: this.dir, defaultBranch: "main" });
    const tree = await this.buildTree(new Map(), Object.entries(files).map(([path, s]) => ({ path, bytes: text(s) })));
    this.head = await git.writeCommit({
      fs: this.fs,
      dir: this.dir,
      commit: { message: "はじめ\n", tree, parent: [], author, committer: author },
    });
    return { commit: this.head, tree };
  }

  /** 枝の今の版の、道 → 中身 */
  async files(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const { commit } = await git.readCommit({ fs: this.fs, dir: this.dir, oid: this.head });
    for (const [path, oid] of await this.flatten(commit.tree)) {
      const { blob } = await git.readBlob({ fs: this.fs, dir: this.dir, oid });
      out[path] = new TextDecoder().decode(blob);
    }
    return out;
  }

  /** もう1台が送ったことにする（枝の今の版の上に積む。null は消した） */
  async commitFiles(files: Record<string, string | null>): Promise<string> {
    const { commit } = await git.readCommit({ fs: this.fs, dir: this.dir, oid: this.head });
    const tree = await this.buildTree(
      await this.flatten(commit.tree),
      Object.entries(files).map(([path, s]) => (s === null ? { path, oid: null } : { path, bytes: text(s) }))
    );
    this.head = await git.writeCommit({
      fs: this.fs,
      dir: this.dir,
      commit: { message: "もう1台\n", tree, parent: [this.head], author, committer: author },
    });
    return this.head;
  }

  /** 歴史を書き換えて送った（force-push）ことにする。今の版を祖先に持たない版を枝にする */
  async forcePush(files: Record<string, string>): Promise<string> {
    const tree = await this.buildTree(new Map(), Object.entries(files).map(([path, s]) => ({ path, bytes: text(s) })));
    this.head = await git.writeCommit({
      fs: this.fs,
      dir: this.dir,
      commit: { message: "書き換えた歴史\n", tree, parent: [], author: { ...author, timestamp: author.timestamp + 7 }, committer: author },
    });
    return this.head;
  }

  /** 取得（git-upload-pack）の偽物で、最後に送った中身の数と深さ */
  lastFetch: { depth: number | undefined; sent: number } | undefined;
  readonly fetches: Array<{ depth: number | undefined; sent: number }> = [];

  /**
   * 取得の偽物（GitHub の git-upload-pack の振る舞いだけをまねる）。
   * - 深さ1（`depth: 1`）：枝の版と、その木の中身を**全部**送る（本物の GitHub も、浅い取得では手元の版を見ずに木を丸ごと送る。
   *   2026-12-05 iPad の novels で、取得のたびに約 4.4MB の pack が増えた）
   * - 深さなし：手元の枝の版（have）から届く中身は送らず、新しい分だけを送る
   * 手元の `refs/remotes/origin/main` を枝の版にする
   */
  async serveFetch(localFs: ReturnType<typeof memoryFs>, localDir: string, depth: number | undefined): Promise<void> {
    const reachable = async (start: string, deep: boolean): Promise<Set<string>> => {
      const out = new Set<string>();
      const walkTree = async (oid: string): Promise<void> => {
        if (out.has(oid)) return;
        out.add(oid);
        for (const entry of (await git.readTree({ fs: this.fs, dir: this.dir, oid })).tree) {
          if (entry.type === "tree") await walkTree(entry.oid);
          else out.add(entry.oid);
        }
      };
      const walkCommit = async (oid: string): Promise<void> => {
        if (out.has(oid)) return;
        let body;
        try {
          body = (await git.readCommit({ fs: this.fs, dir: this.dir, oid })).commit;
        } catch {
          return; // 偽の GitHub が持たない版（手元にしか無い版）
        }
        out.add(oid);
        await walkTree(body.tree);
        if (deep) for (const parent of body.parent) await walkCommit(parent);
      };
      await walkCommit(start);
      return out;
    };
    let send: Set<string>;
    if (depth === 1) send = await reachable(this.head, false);
    else {
      send = await reachable(this.head, true);
      let have: string | undefined;
      try {
        have = await git.resolveRef({ fs: localFs, dir: localDir, ref: "refs/heads/main" });
      } catch {
        have = undefined;
      }
      if (have) for (const oid of await reachable(have, true)) send.delete(oid);
    }
    for (const oid of send) {
      const { object, type } = await git.readObject({ fs: this.fs, dir: this.dir, oid, format: "content" });
      await git.writeObject({ fs: localFs, dir: localDir, type: type as "blob" | "tree" | "commit", object: object as Uint8Array, format: "content" });
    }
    await git.writeRef({ fs: localFs, dir: localDir, ref: "refs/remotes/origin/main", value: this.head, force: true });
    this.lastFetch = { depth, sent: send.size };
    this.fetches.push(this.lastFetch);
  }

  /** 版どうしの関係（GitHub の compare の status）。`head` が `base` の子孫なら ahead */
  private async relation(base: string, head: string): Promise<"ahead" | "behind" | "identical" | "diverged" | undefined> {
    if (base === head) return "identical";
    const ancestors = async (start: string): Promise<Set<string> | undefined> => {
      const out = new Set<string>();
      const queue = [start];
      while (queue.length > 0) {
        const oid = queue.shift()!;
        if (out.has(oid)) continue;
        let body;
        try {
          body = (await git.readCommit({ fs: this.fs, dir: this.dir, oid })).commit;
        } catch {
          if (oid === start) return undefined;
          continue;
        }
        out.add(oid);
        queue.push(...body.parent);
      }
      return out;
    };
    const fromHead = await ancestors(head);
    const fromBase = await ancestors(base);
    if (!fromHead || !fromBase) return undefined;
    if (fromHead.has(base)) return "ahead";
    if (fromBase.has(head)) return "behind";
    return "diverged";
  }

  private async flatten(tree: string, prefix = "", out = new Map<string, string>()): Promise<Map<string, string>> {
    const { tree: entries } = await git.readTree({ fs: this.fs, dir: this.dir, oid: tree });
    for (const entry of entries) {
      const path = prefix + entry.path;
      if (entry.type === "tree") await this.flatten(entry.oid, `${path}/`, out);
      else out.set(path, entry.oid);
    }
    return out;
  }

  private async buildTree(
    base: Map<string, string>,
    put: { path: string; bytes?: Uint8Array; oid?: string | null }[]
  ): Promise<string> {
    const flat = new Map(base);
    for (const item of put) {
      if (item.oid === null) flat.delete(item.path);
      else if (item.oid) flat.set(item.path, item.oid);
      else flat.set(item.path, await git.writeBlob({ fs: this.fs, dir: this.dir, blob: item.bytes! }));
    }
    const write = async (prefix: string): Promise<string> => {
      const names = new Map<string, { type: "blob" | "tree"; oid?: string }>();
      for (const [path, oid] of flat) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash < 0) names.set(rest, { type: "blob", oid });
        else names.set(rest.slice(0, slash), { type: "tree" });
      }
      const tree = [];
      for (const [name, entry] of names) {
        const oid = entry.type === "tree" ? await write(`${prefix}${name}/`) : entry.oid!;
        tree.push({ mode: entry.type === "tree" ? "040000" : "100644", path: name, oid, type: entry.type });
      }
      return git.writeTree({ fs: this.fs, dir: this.dir, tree });
    };
    return write("");
  }

  readonly fetch: ApiFetch = async (url, init) => {
    if (this.offline) throw new TypeError("Failed to fetch");
    const path = decodeURIComponent(new URL(url).pathname);
    this.calls.push({ method: init.method, path });
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    expect(init.headers.authorization).toBe("Bearer tkn");
    const reply = (status: number, data: unknown = {}) => ({ status, json: async () => data });
    const step: Step | undefined =
      init.method === "GET" && path.includes("/git/ref/")
        ? "ref"
        : init.method === "GET" && path.includes("/git/commits/")
          ? "base"
          : path.endsWith("/git/blobs")
            ? "blob"
            : path.endsWith("/git/trees")
              ? "tree"
              : path.endsWith("/git/commits")
                ? "commit"
                : init.method === "PATCH"
                  ? "update_ref"
                  : undefined;
    if (step && this.failAt[step]) return reply(this.failAt[step]!, { message: "偽の失敗" });
    // 版どうしの関係（GET /repos/{o}/{r}/compare/{base}...{head}）
    const compare = /\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/.exec(path);
    if (init.method === "GET" && compare) {
      if (this.failAt.compare) return reply(this.failAt.compare, { message: "偽の失敗" });
      const status = await this.relation(compare[1]!, compare[2]!);
      return status ? reply(200, { status }) : reply(404, { message: "No common ancestor" });
    }

    switch (step) {
      case "ref":
        return reply(200, { object: { sha: this.head } });
      case "base": {
        const oid = path.split("/").pop()!;
        const { commit } = await git.readCommit({ fs: this.fs, dir: this.dir, oid });
        return reply(200, { tree: { sha: commit.tree } });
      }
      case "blob": {
        expect(body.encoding).toBe("base64");
        let bytes = base64ToBytes(body.content as string);
        if (this.mangleBlob) bytes = this.mangleBlob(bytes);
        return reply(201, { sha: await git.writeBlob({ fs: this.fs, dir: this.dir, blob: bytes }) });
      }
      case "tree": {
        const base = await this.flatten(body.base_tree as string);
        const entries = body.tree as { path: string; sha: string | null }[];
        return reply(201, { sha: await this.buildTree(base, entries.map((e) => ({ path: e.path, oid: e.sha }))) });
      }
      case "commit": {
        const sha = await git.writeCommit({
          fs: this.fs,
          dir: this.dir,
          commit: {
            message: body.message as string,
            tree: body.tree as string,
            parent: body.parents as string[],
            // GitHub は自分の時刻を付けうるので、手元の版と名前が変わる形にしておく
            author: { ...author, timestamp: author.timestamp + 99 },
            committer: { ...author, timestamp: author.timestamp + 99 },
          },
        });
        return reply(201, { sha });
      }
      case "update_ref": {
        if (this.raceBeforeUpdate) await this.raceBeforeUpdate();
        expect(body.force).toBe(false);
        const { commit } = await git.readCommit({ fs: this.fs, dir: this.dir, oid: body.sha as string });
        if (!commit.parent.includes(this.head)) return reply(422, { message: "Update is not a fast forward" });
        this.head = body.sha as string;
        return reply(200, { object: { sha: this.head } });
      }
    }
    return reply(404);
  };
}

