import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";

/** 画面の試験を足しても、`package.json` の `e2e` の並びに書かないと CI で流れない（4つが流れていなかった。2027-01-01）。写真の撮影（shots）は入れない */
test("画面の試験は、どれも CI で流す並びに入っている", () => {
  const script = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts["e2e"]!;
  const listed = new Set(script.split(/\s+/));
  const files = readdirSync("e2e").filter((name) => name.endsWith(".e2e.ts")).map((name) => name.replace(/\.e2e\.ts$/, ""));
  expect(files.filter((name) => name !== "shots" && !listed.has(name))).toEqual([]);
});
