import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * 編集部の作品を外す前の、送っていない提案の書き出し（2026-12-10 作者の答え。引継ぎ書 291章）。
 * 消す前の最後の写しなので、落とさないこと・置けていないのに「置けた」と言わないことを見る。作品は作り物（`_確認用`）だけ
 */
const disk = vi.hoisted(() => ({ files: new Map<string, string>(), damage: false, share: async (): Promise<{ activityType?: string }> => ({ activityType: "save" }) }));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Cache: "CACHE", Documents: "DOCUMENTS" },
  Encoding: { UTF8: "utf8" },
  Filesystem: {
    writeFile: async (o: { path: string; directory: string; data: string }) => void disk.files.set(`${o.directory}/${o.path}`, disk.damage ? o.data.slice(1) : o.data),
    readFile: async (o: { path: string; directory: string }) => ({ data: disk.files.get(`${o.directory}/${o.path}`)! }),
    getUri: async (o: { path: string; directory: string }) => ({ uri: `file:///${o.directory}/${o.path}` }),
  },
}));
vi.mock("@capacitor/share", () => ({ Share: { share: () => disk.share() } }));

import { placeTextFile } from "../src/app/placeTextFile";
import { buildUnsentExport, unsentExportName } from "../src/platform/editorWorkExport";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { checkRemovable } from "../src/platform/workRemove";
import { author } from "./support/fakeGitHub";

const ROOT = "灯台守_確認用";
const DIR = `/works/${ROOT}`;
const PROPOSALS = ".aiwriter/proposals/proposals.jsonl";
const LOCKS = ".aiwriter/locks/locks.jsonl";
const utf8 = (s: string) => new TextEncoder().encode(s);
const proposal = (id: string, target: string, suggestion: string, reason = "") =>
  `${JSON.stringify({ kind: "proposal", id, time: "2026-12-10T05:00:00Z", proposer: "henshu", file: "本文/第1話.txt", line: 3, original: "姉から手紙が届いた。", target, suggestion, reason, category: "編集部の直し" })}\n`;
const SENT = proposal("sent", "届いた", "着いた");
const NEW_FIX = proposal("fix", "姉", "兄", "前の話と合わない");
const NEW_MEMO = proposal("memo", "手紙", "", "ここは良い");

async function setup() {
  const fs = createGitFs(new MemoryGitFsBackend(1_000));
  const write = async (path: string, body: string | Uint8Array) => {
    let folder = "/works";
    await fs.promises.mkdir(folder).catch(() => undefined);
    for (const part of [ROOT, ...path.split("/").slice(0, -1)]) await fs.promises.mkdir((folder = `${folder}/${part}`)).catch(() => undefined);
    await fs.promises.writeFile(`${DIR}/${path}`, typeof body === "string" ? utf8(body) : body);
  };
  await write("本文/第1話.txt", "姉から手紙が届いた。");
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  await write(PROPOSALS, SENT);
  for (const filepath of ["本文/第1話.txt", PROPOSALS]) await git.add({ fs, dir: DIR, filepath });
  await git.commit({ fs, dir: DIR, message: "はじめ\n", author, committer: author });
  return { fs, write, build: () => buildUnsentExport(fs, ROOT, "灯台守", "/works") };
}

describe("送っていない提案の文書", () => {
  test("送っていない提案・メモだけが読む形で並び、台帳の行もそのまま入る。送った提案は入らない", async () => {
    const { write, build } = await setup();
    await write(PROPOSALS, SENT + NEW_FIX + NEW_MEMO);
    await write(LOCKS, '{"kind":"acquire","file":"本文/第1話.txt"}\n');
    const made = await build();
    if (made.kind !== "ready") throw new Error(made.kind);
    expect(made.proposals).toBe(2);
    expect(made.body).toContain("本文/第1話.txt 3行目");
    expect(made.body).toContain("直す所：姉");
    expect(made.body).toContain("直した案：兄");
    expect(made.body).toContain("理由・意見：前の話と合わない");
    expect(made.body).toContain("意見のある所：手紙");
    for (const line of [NEW_FIX, NEW_MEMO, '{"kind":"acquire","file":"本文/第1話.txt"}']) expect(made.body).toContain(line.trim());
    expect(made.body).not.toContain("着いた");
    // 同じ中身なら同じ文書（外す直前の照らし）。足せば変わる
    expect(await build()).toEqual(made);
    await write(PROPOSALS, SENT + NEW_FIX + NEW_MEMO + proposal("late", "から", "より"));
    expect(await build()).not.toEqual(made);
  });

  test("送っていない物が無ければ none。本文が変わっている・台帳が消えた・字として読めないときは作らない", async () => {
    const env = await setup();
    expect(await env.build()).toEqual({ kind: "none" });
    await env.write(PROPOSALS, new Uint8Array([0x7b, 0xff, 0xfe, 0x7d, 0x0a]));
    expect((await env.build()).kind).toBe("refused");
    await env.fs.promises.unlink(`${DIR}/${PROPOSALS}`);
    expect((await env.build()).kind).toBe("refused");
    const other = await setup();
    await other.write(PROPOSALS, SENT + NEW_FIX);
    await other.write("本文/第1話.txt", "書き換えた。");
    expect((await other.build()).kind).toBe("refused");
  });

  test("外せるかの確かめは断ったまま、送っていない変更だけが理由だと印を付ける。話が変わっていれば印は無い", async () => {
    const { fs, write } = await setup();
    await write(PROPOSALS, SENT + NEW_FIX);
    expect(await checkRemovable(new MemoryFileStore(), fs, ROOT, "/works")).toMatchObject({ ok: false, unsentOnly: true });
    await write("本文/第1話.txt", "書き換えた。");
    const check = await checkRemovable(new MemoryFileStore(), fs, ROOT, "/works");
    expect(check.ok).toBe(false);
    expect(check).not.toHaveProperty("unsentOnly");
  });

  test("ファイルの名前に、使えない字を入れない", () => {
    expect(unsentExportName('灯台/守:"春"?', new Date(2026, 11, 10, 9, 5, 7))).toBe("送っていない提案_灯台守春_20261210-090507.txt");
    expect(unsentExportName("///", new Date(2026, 11, 10))).toContain("_作品_");
  });
});

describe("置けたのを確かめる", () => {
  beforeEach(() => {
    disk.files.clear();
    disk.damage = false;
    disk.share = async () => ({ activityType: "com.apple.DocumentManagerUICore.SaveToFiles" });
  });
  test("Android は Documents/小説執筆 に置き、読み戻して同じなら置けた。違えば置けていない", async () => {
    expect((await placeTextFile("a.txt", "提案", "android")).ok).toBe(true);
    expect(disk.files.get("DOCUMENTS/小説執筆/a.txt")).toBe("提案");
    disk.damage = true;
    expect(await placeTextFile("b.txt", "提案", "android")).toEqual({ ok: false, cancelled: false });
  });
  test("iOS は共有の画面で済ませたときだけ置けた。閉じた・写しただけは置けていない", async () => {
    expect((await placeTextFile("a.txt", "提案", "ios")).ok).toBe(true);
    disk.share = async () => Promise.reject(new Error("Share canceled"));
    expect(await placeTextFile("a.txt", "提案", "ios")).toEqual({ ok: false, cancelled: true });
    disk.share = async () => ({ activityType: "com.apple.UIKit.activity.CopyToPasteboard" });
    expect(await placeTextFile("a.txt", "提案", "ios")).toEqual({ ok: false, cancelled: true });
  });
});
