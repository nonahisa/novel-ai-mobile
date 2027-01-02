import { MemoryGitFsBackend, type GitFsStat } from "../../src/platform/gitFs";

/**
 * 名前を区別しない置き場の印だけを立てる（`sameFileNames.ts`）。同期の試験を、iPad・Mac のシミュレーターと同じ枝でもう一度まるごと流し、
 * 同じファイルになる名前の組が1つも無い作品では、結果が変わらないことを見張る（`*Folded.test.ts`）
 */
export function foldNames(ignoreCase: boolean): void {
  const memory = MemoryGitFsBackend.prototype as MemoryGitFsBackend & { decomposesNames?: boolean };
  Object.defineProperty(memory, "decomposesNames", { value: true, writable: true, configurable: true });
  if (!ignoreCase) return;
  const stat = memory.stat;
  memory.stat = async function (this: MemoryGitFsBackend, path: string): Promise<GitFsStat | undefined> {
    return stat.call(this, path.endsWith("/.git/head") ? path.replace(/head$/, "HEAD") : path);
  };
}
