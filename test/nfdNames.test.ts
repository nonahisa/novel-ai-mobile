import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { MemoryGitFsBackend, createGitFs, type GitFsStat } from "../src/platform/gitFs";
import { noteTouched } from "../src/platform/touchedPaths";
import { collectChanges } from "../src/platform/workPush";
import { readWorkSync } from "../src/platform/workSync";

/**
 * **iPad が返すファイルの名前の形（NFD）**（2026-12-05 iPad 0.2.62。引継ぎ書 263章）。
 *
 * iPad で［全体同期］の途中に、書庫 novels の見出しに「送っていない話：141」が出た。作者は何も書いていない。
 * Mac に写した novels を数えると、濁点・半濁点のある名前のファイルが、版の木（NFC。例「ダ」1字）と違って
 * NFD（「タ」と濁点の2字）で置かれていた。iOS はファイルを作るとき名前を NFD にし、一覧でもその形で返す。
 * 開くときは形を問わない（NFC の名前でも同じファイルが開く）。
 *
 * 数える部品は作業の木の一覧から NFD の名前を拾い、その名前で版の木を探して見つからないので「新しい話」と数えていた。
 * そのまま［送信］すると、見た目が同じ名前の話が GitHub に2つずつできる。
 * 作品は作り物（`_確認用`）だけ
 */

const DIR = "/works/書庫_確認用";
const enc = (text: string) => new TextEncoder().encode(text);
const nfc = (path: string) => path.normalize("NFC");

/** iPad の置き場のまね：名前の形を問わずに開き、一覧では NFD で返す */
class DecomposingBackend extends MemoryGitFsBackend {
  constructor(readonly decomposesNames: boolean) {
    super();
  }
  override stat(path: string): Promise<GitFsStat | undefined> {
    return super.stat(nfc(path));
  }
  override readFile(path: string): Promise<Uint8Array> {
    return super.readFile(nfc(path));
  }
  override writeFile(path: string, bytes: Uint8Array): Promise<void> {
    return super.writeFile(nfc(path), bytes);
  }
  override unlink(path: string): Promise<void> {
    return super.unlink(nfc(path));
  }
  override mkdir(path: string): Promise<void> {
    return super.mkdir(nfc(path));
  }
  override rmdir(path: string): Promise<void> {
    return super.rmdir(nfc(path));
  }
  override async readdir(path: string): Promise<string[]> {
    return (await super.readdir(nfc(path))).map((name) => name.normalize("NFD"));
  }
  override async readdirStats(path: string): Promise<{ name: string; stat: GitFsStat }[]> {
    return (await super.readdirStats(nfc(path))).map((entry) => ({ ...entry, name: entry.name.normalize("NFD") }));
  }
}

const EPISODE = "現代ダンジョン_確認用/本文/第2話_ゲートの向こう.txt";

async function library(decomposesNames: boolean) {
  const backend = new DecomposingBackend(decomposesNames);
  const fs = createGitFs(backend);
  await fs.promises.mkdir("/works");
  await fs.promises.mkdir(DIR);
  await git.init({ fs, dir: DIR, defaultBranch: "main" });
  let folder = DIR;
  for (const part of ["現代ダンジョン_確認用", "本文"]) {
    folder = `${folder}/${part}`;
    await fs.promises.mkdir(folder);
  }
  await fs.promises.mkdir(`${DIR}/現代ダンジョン_確認用/.aiwriter`);
  await fs.promises.writeFile(`${DIR}/現代ダンジョン_確認用/.aiwriter/config.json`, enc("{}"));
  await fs.promises.writeFile(`${DIR}/${EPISODE}`, enc("ゲートが開いた。\n"));
  // 版の木の名前は NFC（PC から来た名前）
  await git.add({ fs, dir: DIR, filepath: "現代ダンジョン_確認用/.aiwriter/config.json" });
  await git.add({ fs, dir: DIR, filepath: EPISODE });
  await git.commit({ fs, dir: DIR, message: "PC", author: { name: "試し", email: "t@example.com" } });
  return backend;
}

describe("iPad の NFD の名前を、送っていない話に数えない（2026-12-05 iPad の「送っていない話：141」）", () => {
  test("まね：直す前の置き場（名前をそろえない）では、何も書いていないのに送っていない話に数えてしまう", async () => {
    const backend = await library(false);
    const fs = createGitFs(backend, { snapshot: true });
    // 濁点のあるフォルダー・ファイルが、版の木に無い新しいファイルに見える（2つとも NFD の名前）
    const changes = await collectChanges(fs, DIR);
    expect(changes.map((change) => change.path).sort()).toEqual(
      ["現代ダンジョン_確認用/.aiwriter/config.json", EPISODE].map((path) => path.normalize("NFD")).sort()
    );
    // 書庫の見出しの札（書庫ぜんぶを数える）にも出る
    const state = await readWorkSync(fs, "書庫_確認用", "/works");
    expect((state?.unsent.length ?? 0) + (state?.otherCount ?? 0)).toBe(2);
  });

  test("一覧の名前を NFC にそろえる置き場なら、数えるときも送るときも、何も変わっていない", async () => {
    const backend = await library(true);
    for (const options of [{ snapshot: true }, { steadyGitDir: true }, {}]) {
      const fs = createGitFs(backend, options);
      for (const root of ["書庫_確認用", "書庫_確認用/現代ダンジョン_確認用"]) {
        expect(await readWorkSync(fs, root, "/works")).toEqual({ unsent: [], otherCount: 0 });
      }
      expect(await collectChanges(fs, DIR)).toEqual([]);
    }
  });

  test("書き換えた話は、NFC の名前（版の木と同じ名前）で1つだけ数える", async () => {
    const backend = await library(true);
    const fs = createGitFs(backend);
    await fs.promises.writeFile(`${DIR}/${EPISODE.normalize("NFD")}`, enc("ゲートが開いた。霧が出た。\n"));
    const changes = await collectChanges(fs, DIR);
    expect(changes.map((change) => change.path)).toEqual([EPISODE]);
    expect(changes[0]!.path).toBe(EPISODE.normalize("NFC"));
  });

  test("アプリが書いた道の控えに NFD の名前が残っていても、別の話として数えない", async () => {
    const backend = await library(true);
    const fs = createGitFs(backend);
    await noteTouched(fs, DIR, EPISODE.normalize("NFD"));
    expect(await collectChanges(fs, DIR, [EPISODE.normalize("NFD")])).toEqual([]);
    const state = await readWorkSync(fs, "書庫_確認用/現代ダンジョン_確認用", "/works");
    expect(state).toEqual({ unsent: [], otherCount: 0 });
  });
});
