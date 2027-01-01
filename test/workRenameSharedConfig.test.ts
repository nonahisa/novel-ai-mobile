import { beforeAll, describe, expect, test, vi } from "vitest";
import { FileNotFoundError } from "../src/platform/fileStore";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { renameWork } from "../src/platform/workRename";
import { scanWorkFolder } from "../src/platform/workScan";
import { writeWorkKind } from "../src/platform/workSettings";

/**
 * **題の変更が作る設定ファイルを、統合（パソコン版）の本物の読み口に通す**（2026-12-23）。
 *
 * 題だけの設定ファイル（`schemaVersion`・`workTitle` の2欄）を作っていたので、統合の `parseWorkConfig` が
 * `manuscriptDir` などを求めて断り、同期したあとパソコンでその作品を開けなかった（1.32.3 からは補って読むが、前の版を使う会員のために、
 * モバイル版は今までどおり全部の欄を書く）。
 *
 * 統合の `core/workRegistry.ts` は vscode に頼るので、アプリからは借りられない。試験でだけ、統合の単体テストが使う
 * vscode の代役（`test/unit/support/vscodeStub.ts`）を当てて、`readWorkConfig`（読む・確かめる）をそのまま動かす。
 * 型検査に vscode の部品を巻き込まないよう、`vi.importActual` で読む。作品は作り物（`_確認用`）だけ
 */
vi.mock("vscode", () => vi.importActual("novel-ai-assistant/test/unit/support/vscodeStub.ts"));

interface SharedConfig {
  schemaVersion: string;
  workTitle: string;
  manuscriptDir: string;
  settingsDir: string;
  createdAt: string;
}
interface SharedRegistry {
  readWorkConfig(work: { id: string; title: string; folderPath: string; registeredAt: string }): Promise<SharedConfig | undefined>;
}
interface SharedFileRead {
  setFileReaderForTests(reader: { readFile(path: string): Promise<Uint8Array> }): void;
}

const ROOT = "灯台守_確認用";
const CONFIG = `${ROOT}/.aiwriter/config.json`;
const NOW = new Date("2026-12-23T03:00:00.000Z");
const utf8 = (s: string) => new TextEncoder().encode(s);
const textOf = (store: MemoryFileStore, path: string) => new TextDecoder().decode(store.peek(path)!);

let registry: SharedRegistry;
let fileRead: SharedFileRead;
beforeAll(async () => {
  registry = await vi.importActual<SharedRegistry>("novel-ai-assistant/src/core/workRegistry.ts");
  fileRead = await vi.importActual<SharedFileRead>("novel-ai-assistant/src/core/fileRead.ts");
}, 60_000);

/** 統合の本物の `readWorkConfig` に、置き場のファイルを読ませる */
function readByShared(store: MemoryFileStore): Promise<SharedConfig | undefined> {
  fileRead.setFileReaderForTests({
    readFile: async (path) => {
      const bytes = store.peek(path.replace(/\\/g, "/").replace(/^\/works\//, ""));
      if (!bytes) throw Object.assign(new Error("無い"), { code: "ENOENT" });
      return bytes;
    },
  });
  return registry.readWorkConfig({ id: "work_確認用", title: ROOT, folderPath: `/works/${ROOT}`, registeredAt: "" });
}

describe("統合の本物の読み口（readWorkConfig）", () => {
  test("設定ファイルが無ければ undefined。2欄だけのファイルは、足りない欄を既定で補って読む（統合 1.32.3 から。1.26.1 までは断っていた）", async () => {
    const store = new MemoryFileStore();
    expect(await readByShared(store)).toBeUndefined();
    store.putExternally(CONFIG, utf8(JSON.stringify({ schemaVersion: "0.1", workTitle: "霧笛の灯台" })));
    expect(await readByShared(store)).toEqual({ schemaVersion: "0.1", workTitle: "霧笛の灯台", manuscriptDir: "本文", settingsDir: "設定", createdAt: "" });
  });

  test("設定ファイルの無い作品で題を変えたあと、統合が読める", async () => {
    const store = new MemoryFileStore();
    expect((await renameWork(store, ROOT, "霧笛の灯台", NOW)).kind).toBe("renamed");
    expect(await readByShared(store)).toEqual({
      schemaVersion: "0.1",
      workTitle: "霧笛の灯台",
      manuscriptDir: "本文",
      settingsDir: "設定",
      createdAt: "2026-12-23T03:00:00.000Z",
    });
  });

  test("そのあと作品の種類を足しても、統合が読める", async () => {
    const store = new MemoryFileStore();
    await renameWork(store, ROOT, "霧笛の灯台", NOW);
    expect(await writeWorkKind(store, ROOT, "script")).toEqual({ ok: true });
    expect(await readByShared(store)).toMatchObject({ workTitle: "霧笛の灯台", kind: "script" });
  });
});

describe("置き場を書いても、読む話は変わらない（前は「既定で固定される」のを避けて書いていなかった）", () => {
  const cases: Record<string, Record<string, string>> = {
    "本文フォルダーがある": { "本文/第1話.txt": "霧が出た。", "README.md": "説明" },
    "本文フォルダーが無く、作品の根に話がある": { "第1話.txt": "霧が出た。", "第2話.txt": "姉が来た。", "README.md": "説明", "設定/plot.md": "# 別の見出し\n" },
  };
  for (const [name, files] of Object.entries(cases)) {
    test(name, async () => {
      const store = new MemoryFileStore();
      await store.createDirectory(ROOT);
      for (const [path, body] of Object.entries(files)) store.putExternally(`${ROOT}/${path}`, utf8(body));
      const listOf = async () => (await scanWorkFolder(store, ROOT)).episodes.map((episode) => episode.filePath);
      const before = await listOf();
      expect(before.length).toBeGreaterThan(0);
      expect((await renameWork(store, ROOT, "霧笛の灯台", NOW)).kind).toBe("renamed");
      expect(await listOf()).toEqual(before);
    });
  }
});

describe("在る設定ファイルを壊さない", () => {
  test("在るのに読めないときは「無い」と取らず、書かずに止める", async () => {
    const before = '{ "schemaVersion": "0.1", "workTitle": "灯台守" }';
    class Unreadable extends MemoryFileStore {
      writes: string[] = [];
      override async readFile(path: string): Promise<Uint8Array> {
        if (path === CONFIG) throw new Error("読み込めない（作り物）");
        return super.readFile(path);
      }
      override async writeFile(path: string, bytes: Uint8Array, options: { mode: "create" | "overwrite" }): Promise<void> {
        this.writes.push(path);
        return super.writeFile(path, bytes, options);
      }
    }
    const store = new Unreadable();
    store.putExternally(CONFIG, utf8(before));
    expect((await renameWork(store, ROOT, "霧笛の灯台", NOW)).kind).toBe("failed");
    expect(store.writes).toEqual([]);
    expect(textOf(store, CONFIG)).toBe(before);
  });

  test("読んだときは無く、書くまでに外でできていたら上書きしない", async () => {
    class Late extends MemoryFileStore {
      override async readFile(path: string): Promise<Uint8Array> {
        if (path === CONFIG) throw new FileNotFoundError(path);
        return super.readFile(path);
      }
    }
    const store = new Late();
    store.putExternally(CONFIG, utf8("外でできた"));
    expect(await renameWork(store, ROOT, "霧笛の灯台", NOW)).toEqual({ kind: "failed", message: "作品の設定ファイルがほかで作成されたため、題を変えませんでした" });
    expect(textOf(store, CONFIG)).toBe("外でできた");
  });
});
