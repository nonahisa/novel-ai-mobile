import git from "isomorphic-git";
import { describe, expect, it } from "vitest";
import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { planChapter, saveChapter } from "../src/app/newChapter";
import { replaceViaTemp, type ReplaceOps } from "../src/platform/atomicReplace";
import { mergeCopyLedgers } from "../src/platform/editorCopy";
import { appendLedger } from "../src/platform/editorLedger";
import { renameEpisodeWithLedgers } from "../src/platform/episodeRename";
import { FileChangedError, type WriteOptions } from "../src/platform/fileStore";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { integrateIncoming } from "../src/platform/syncConflict";
import { deleteTextFileWithRecovery, readTextFile, writeTextFilePreservingFormat } from "../src/platform/textFile";
import { author } from "./support/fakeGitHub";
import { GitFsFileStore } from "./support/gitFsFileStore";

/** 書く直前の照らし：読んでから置くまでに、別の道が書いた分を潰さない（引継ぎ書 367章）。作品は作り物 */
const utf8 = (text: string) => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array | undefined) => (bytes ? new TextDecoder().decode(bytes) : undefined);
const STORY = "作品/本文/第1話.txt";

/** 置き場が置き換える・消す、その直前に、別の道が書いたことにする */
class RacyStore extends MemoryFileStore {
  race: { path: string; text: string } | undefined;
  private strike(path: string): void {
    if (this.race?.path !== path) return;
    this.putExternally(path, utf8(this.race.text));
    this.race = undefined;
  }
  override async writeFile(path: string, bytes: Uint8Array, options: WriteOptions): Promise<void> {
    if (options.mode === "overwrite") this.strike(path);
    return super.writeFile(path, bytes, options);
  }
  override async deleteFile(path: string, options?: { expectedHash?: string }): Promise<void> {
    this.strike(path);
    return super.deleteFile(path, options);
  }
}

describe("置き場の約束", () => {
  it("ハッシュが違えば、置き換えも消しもせずに投げる。添えなければ今までどおり", async () => {
    const store = new MemoryFileStore();
    store.putExternally(STORY, utf8("前"));
    await expect(store.writeFile(STORY, utf8("後"), { mode: "overwrite", expectedHash: hashBytes(utf8("別")) })).rejects.toBeInstanceOf(FileChangedError);
    await expect(store.deleteFile(STORY, { expectedHash: hashBytes(utf8("別")) })).rejects.toBeInstanceOf(FileChangedError);
    expect(textOf(store.peek(STORY))).toBe("前");
    await store.writeFile(STORY, utf8("後"), { mode: "overwrite", expectedHash: hashBytes(utf8("前")) });
    await store.writeFile(STORY, utf8("その後"), { mode: "overwrite" });
    expect(textOf(store.peek(STORY))).toBe("その後");
  });
  it("一時ファイルを書いているあいだに変わったら、置かずにやめ、一時ファイルも残さない", async () => {
    const files = new Map([[STORY, "前"]]);
    const ops: ReplaceOps = {
      mkdir: async () => undefined,
      write: async (path, bytes) => {
        files.set(path, textOf(bytes)!);
        files.set(STORY, "外で書いた字"); // 書いているあいだに
      },
      read: async (path) => utf8(files.get(path)!),
      place: async (from, to) => void (files.set(to, files.get(from)!), files.delete(from)),
      remove: async (path) => void files.delete(path),
    };
    const check = async () => {
      if (files.get(STORY) !== "前") throw new FileChangedError(STORY);
    };
    await expect(replaceViaTemp(ops, STORY, utf8("後"), check)).rejects.toBeInstanceOf(FileChangedError);
    expect([...files]).toEqual([[STORY, "外で書いた字"]]);
  });
});

describe("使う側", () => {
  it("原稿の保存（退避あり・なし）と、退避してから消す道は「外で変わった」で止まり、外の字が残る", async () => {
    for (const how of ["退避あり", "退避なし", "消す"]) {
      const store = new RacyStore();
      store.putExternally(STORY, utf8("前\n"));
      const original = await readTextFile(store, STORY);
      store.race = { path: STORY, text: "外で書いた字\n" };
      const result =
        how === "消す"
          ? await deleteTextFileWithRecovery(store, STORY, original.hash)
          : await writeTextFilePreservingFormat(store, STORY, "後\n", original, original.hash, { skipRecovery: how === "退避なし" });
      expect(result).toMatchObject({ ok: false, reason: "modified_externally" });
      expect(textOf(store.peek(STORY))).toBe("外で書いた字\n");
    }
  });
  it("話の名前替え：写したあとに書かれた字を、旧い名前ごと消さない。新しいほうを片づけて止まる", async () => {
    const store = new RacyStore();
    store.putExternally("作品/.aiwriter/config.json", utf8("{}"));
    store.putExternally(STORY, utf8("前\n"));
    store.race = { path: STORY, text: "外で書いた字\n" };
    const outcome = await renameEpisodeWithLedgers({ store, root: "作品", path: STORY, rename: { subtitle: "灯台" } }).catch(() => ({ ok: false }));
    expect(outcome.ok).toBe(false);
    expect(await store.listFiles("作品/本文")).toEqual(["第1話.txt"]);
    expect(textOf(store.peek(STORY))).toBe("外で書いた字\n");
  });
  it("編集部の写しを混ぜる：そのあいだに足された作者の行を潰さない", async () => {
    const store = new RacyStore();
    const ledger = "作品/.aiwriter/proposals/proposals.jsonl";
    store.putExternally(ledger, utf8('{"id":"1"}\n'));
    store.race = { path: ledger, text: '{"id":"1"}\n{"id":"作者の採否"}\n' };
    await expect(mergeCopyLedgers(store, "作品", { proposals: '{"id":"2"}\n', locks: "", history: "" }, "editor")).rejects.toBeInstanceOf(FileChangedError);
    expect(textOf(store.peek(ledger))).toContain("作者の採否");
  });
  it("台帳の書き足しは、1度だけ読み直して両方の行を残す。続けて変わったら投げる。章立ては投げて止まる", async () => {
    const store = new RacyStore();
    const ledger = "作品/.aiwriter/proposals.jsonl";
    store.putExternally(ledger, utf8('{"id":1}\n'));
    store.race = { path: ledger, text: '{"id":1}\n{"id":2}\n' };
    await appendLedger(store, "作品", ".aiwriter/proposals.jsonl", [{ id: 3 }]);
    expect(textOf(store.peek(ledger))).toBe('{"id":1}\n{"id":2}\n{"id":3}\n');
    const write = store.writeFile.bind(store);
    let n = 3;
    store.writeFile = async (path, bytes, options) => (store.putExternally(ledger, utf8(`{"id":${++n}}\n`)), write(path, bytes, options));
    await expect(appendLedger(store, "作品", ".aiwriter/proposals.jsonl", [{ id: 9 }])).rejects.toBeInstanceOf(FileChangedError);
    expect(textOf(store.peek(ledger))).toBe('{"id":5}\n');
    store.writeFile = write;

    store.putExternally("作品/.aiwriter/config.json", utf8("{}"));
    store.putExternally(STORY, utf8("一\n"));
    const plan0 = await planChapter(store, "作品", STORY);
    await saveChapter(store, plan0, "一章");
    const plan = await planChapter(store, "作品", STORY);
    store.race = { path: plan.path, text: "外" };
    await expect(saveChapter(store, plan, "改名")).rejects.toBeInstanceOf(FileChangedError);
    expect(textOf(store.peek(plan.path))).toBe("外");
  });
  it("受信：照らしたあと、置く直前に書かれた話を潰さず「途中で書き換わった」で止まる。HEAD は動かない", async () => {
    for (const gone of [false, true]) {
      const backend = new MemoryGitFsBackend(1_000);
      const fs = createGitFs(backend);
      const store = new GitFsFileStore(backend);
      const dir = "/作品";
      await fs.promises.mkdir(dir);
      await git.init({ fs, dir, defaultBranch: "main" });
      await store.createDirectory("作品/本文");
      const commit = async (text: string | null) => {
        if (text === null) await git.remove({ fs, dir, filepath: "本文/第1話.txt" });
        else {
          await backend.writeFile(`/${STORY}`, utf8(text));
          await git.add({ fs, dir, filepath: "本文/第1話.txt" });
        }
        return git.commit({ fs, dir, message: "版", author });
      };
      const base = await commit("前\n");
      const theirs = await commit(gone ? null : "GitHubの文\n");
      await git.writeRef({ fs, dir, ref: "refs/heads/main", value: base, force: true });
      await git.checkout({ fs, dir, ref: "main", force: true });
      const [write, remove] = [store.writeFile.bind(store), store.deleteFile.bind(store)];
      const strike = () => backend.writeFile(`/${STORY}`, utf8("いま打った字\n"));
      store.writeFile = async (path, bytes, options) => (await strike(), write(path, bytes, options));
      store.deleteFile = async (path, options) => (await strike(), remove(path, options));
      expect(await integrateIncoming({ fs, dir, theirs, store, storeDir: "作品" })).toEqual({ kind: "changed_meanwhile", path: "本文/第1話.txt" });
      expect(textOf(await store.readFile(STORY))).toBe("いま打った字\n");
      expect(await git.resolveRef({ fs, dir, ref: "HEAD" })).toBe(base);
    }
  });
});
