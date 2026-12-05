import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { describe, expect, test } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { lastCommitTimeCached } from "../src/platform/git";

/**
 * **書庫の最後に書いた日を、描くたびに版から読み直さない**（2026-12-06。0.4.0 で書庫の見出しに最後の版の日を出した。
 * 版の日は pack を読むので、［作品］を描くたびに読むと遅い〔引継ぎ書 261章と同じ種類〕）。手元の版（HEAD）が同じなら覚えた日を返す。
 * 作品は作り物（`_確認用`）だけ
 */
const DIR = "/works/書庫_確認用";

describe("最後の版の日を覚える", () => {
  test("HEAD が同じなら版を読み直さず、新しい版ができたら読み直す", async () => {
    const backend = new MemoryGitFsBackend();
    const fs = createGitFs(backend);
    await fs.promises.mkdir("/works");
    await fs.promises.mkdir(DIR);
    await git.init({ fs, dir: DIR, defaultBranch: "main" });
    await fs.promises.writeFile(`${DIR}/a.txt`, new TextEncoder().encode("一"));
    await git.add({ fs, dir: DIR, filepath: "a.txt" });
    const author = { name: "試し", email: "t@example.com" };
    await git.commit({ fs, dir: DIR, message: "1", author: { ...author, timestamp: 1_700_000_000, timezoneOffset: 0 } });
    let logs = 0;
    const counted = Object.create(backend) as MemoryGitFsBackend;
    counted.readFile = async (path: string) => {
      if (/\/objects\//.test(path)) logs += 1;
      return backend.readFile(path);
    };
    expect(await lastCommitTimeCached(DIR, counted)).toBe(1_700_000_000_000);
    const first = logs;
    expect(first).toBeGreaterThan(0);
    expect(await lastCommitTimeCached(DIR, counted)).toBe(1_700_000_000_000);
    expect(logs).toBe(first);
    await fs.promises.writeFile(`${DIR}/a.txt`, new TextEncoder().encode("二"));
    await git.add({ fs, dir: DIR, filepath: "a.txt" });
    await git.commit({ fs, dir: DIR, message: "2", author: { ...author, timestamp: 1_700_000_100, timezoneOffset: 0 } });
    expect(await lastCommitTimeCached(DIR, counted)).toBe(1_700_000_100_000);
  });
});
