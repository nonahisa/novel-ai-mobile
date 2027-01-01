import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** エンジンの部品を替えたのに、アプリの［ライセンス］が古いまま、を止める（`node scripts/rittokuLicenses.mjs` で作り直す） */
describe("変換のエンジンの許諾", () => {
  const notice = readFileSync("public/licenses/rittoku.txt", "utf8");
  it("エンジンのコミットが、組むときの物と同じ", () => {
    const revision = readFileSync("native/rittoku/Cargo.toml", "utf8").match(/rittoku-ime", rev = "([0-9a-f]+)"/)![1]!;
    expect(notice.split("\n")[0]).toContain(revision);
  });
  it("並んでいる部品は、どれも Cargo.lock の版のまま", () => {
    const lock = new Set([...readFileSync("native/rittoku/Cargo.lock", "utf8").matchAll(/name = "([^"]+)"\r?\nversion = "([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`));
    const listed = [...notice.slice(notice.indexOf("エンジンに組み込まれている部品")).matchAll(/^([\w-]+ [\w.+-]+)：/gm)].map((m) => m[1]!);
    expect(listed.length).toBeGreaterThan(100);
    expect(listed.filter((name) => !lock.has(name))).toEqual([]);
  });
});
