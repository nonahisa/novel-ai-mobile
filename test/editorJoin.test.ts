import "../src/platform/bufferShim";
import { describe, expect, it } from "vitest";
import { MemoryGitFsBackend } from "../src/platform/gitFs";
import { joinAsEditor, joinResultText, readInvitations } from "../src/platform/editorJoin";
import { readEditorWorks } from "../src/platform/editorWorkspace";

/**
 * **招待から作品を追加**（設計書 13.4。本体の joinAsEditor と同じ順：受諾 → 取り寄せ → 覚える）。通信と取り寄せは作り物。
 * 作品は作り物（`_確認用`）だけ
 */
type Call = { url: string; method: string };

function fakeGithub(invited: boolean, readable = true) {
  const calls: Call[] = [];
  const fetcher = (async (url: string | URL, init?: RequestInit) => {
    const href = String(url);
    calls.push({ url: href, method: init?.method ?? "GET" });
    if (href.endsWith("/user/repository_invitations?per_page=100")) {
      return new Response(JSON.stringify(invited ? [{ id: 7, repository: { full_name: "nonahisa/kiteki-henshu_kakuninyou" } }] : []), { status: 200 });
    }
    if (href.endsWith("/user/repository_invitations/7")) return new Response(null, { status: 204 });
    if (href.endsWith("/repos/nonahisa/kiteki-henshu_kakuninyou")) {
      return readable ? new Response(JSON.stringify({ default_branch: "main", private: true }), { status: 200 }) : new Response("{}", { status: 404 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { fetcher, calls };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}

describe("招待から作品を追加", () => {
  it("招待を受けてから取り寄せ、受け取った作品を覚える", async () => {
    const { fetcher, calls } = fakeGithub(true);
    const backend = new MemoryGitFsBackend();
    const storage = memoryStorage();
    const cloned: string[] = [];
    const result = await joinAsEditor({
      link: "https://github.com/nonahisa/kiteki-henshu_kakuninyou",
      token: "t",
      backend,
      storage,
      fetcher,
      clone: async ({ dir, url }) => {
        cloned.push(`${dir} ${url}`);
        await backend.mkdir(dir);
      },
    });
    expect(result).toEqual({ kind: "joined", root: "kiteki-henshu_kakuninyou" });
    // 受諾が取り寄せより先
    expect(calls.findIndex((c) => c.method === "PATCH")).toBeGreaterThan(-1);
    expect(cloned.map((line) => line.replace(/^\/\.novelai-importing-\S+/, "（仕上げる場所）"))).toEqual(["（仕上げる場所） https://github.com/nonahisa/kiteki-henshu_kakuninyou.git"]);
    expect([...readEditorWorks(storage)]).toEqual(["kiteki-henshu_kakuninyou"]);
    expect(joinResultText(result)).toBe("編集部として作品を受け取りました");
  });

  it("招待が無く、読めもしなければ取り寄せない。覚えない", async () => {
    const { fetcher } = fakeGithub(false, false);
    const storage = memoryStorage();
    let cloned = false;
    const result = await joinAsEditor({ link: "nonahisa/kiteki-henshu_kakuninyou", token: "t", backend: new MemoryGitFsBackend(), storage, fetcher, clone: async () => void (cloned = true) });
    expect(result).toEqual({ kind: "not_invited" });
    expect(cloned).toBe(false);
    expect(readEditorWorks(storage).size).toBe(0);
  });

  it("同じ名前の作品がもう在れば、取り寄せ直さず受け取りへ案内する。読めないリンクは断る", async () => {
    const { fetcher } = fakeGithub(true);
    const backend = new MemoryGitFsBackend();
    await backend.mkdir("/kiteki-henshu_kakuninyou");
    const result = await joinAsEditor({ link: "nonahisa/kiteki-henshu_kakuninyou", token: "t", backend, storage: memoryStorage(), fetcher, clone: async () => undefined });
    expect(result).toEqual({ kind: "already", root: "kiteki-henshu_kakuninyou" });
    expect(joinResultText(result)).toContain("1. 最新原稿の受け取り");
    expect((await joinAsEditor({ link: "これはリンクではない", token: "t", backend, storage: memoryStorage(), fetcher })).kind).toBe("bad_link");
  });

  it("招待の一覧を読む。通信できなければ offline", async () => {
    expect(await readInvitations("t", fakeGithub(true).fetcher)).toEqual({ ok: true, invitations: [{ id: 7, fullName: "nonahisa/kiteki-henshu_kakuninyou" }] });
    expect(await readInvitations("t", (async () => { throw new TypeError("圏外"); }) as typeof fetch)).toEqual({ ok: false, offline: true });
  });
});
