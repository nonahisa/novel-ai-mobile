import "../src/platform/bufferShim";
import git from "isomorphic-git";
import { expect, test } from "vitest";
import { MemoryGitFsBackend, createGitFs } from "../src/platform/gitFs";
import { isRewound } from "../src/platform/rewoundRemote";
import { author } from "./support/fakeGitHub";

test("前に同期した版の先祖なら「戻された」。新しい版・枝分かれした版・知らない版は違う", async () => {
  const fs = createGitFs(new MemoryGitFsBackend(1_000));
  const dir = "/作品";
  await fs.promises.mkdir(dir);
  await git.init({ fs, dir, defaultBranch: "main" });
  const commit = (message: string, parent?: string[]) => git.commit({ fs, dir, message, author, ...(parent ? { parent, ref: `refs/heads/${message}` } : {}) });
  const [first, second, third] = [await commit("1"), await commit("2"), await commit("3")];
  const side = await commit("side", [first]);
  expect(await isRewound(fs, dir, third, first)).toBe(true);
  expect(await isRewound(fs, dir, third, second)).toBe(true);
  expect(await isRewound(fs, dir, second, third)).toBe(false);
  expect(await isRewound(fs, dir, third, third)).toBe(false);
  expect(await isRewound(fs, dir, third, side)).toBe(false);
  expect(await isRewound(fs, dir, third, "0".repeat(40))).toBe(false);
});
