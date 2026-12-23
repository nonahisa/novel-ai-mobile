import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** 引継ぎ書は「いま」だけ、章は月ごとの記録（2026-12-23 作者の答え）。「引継ぎ書 ○章」が必ず1つに決まることを見張る */
const records = readdirSync("docs").filter((name) => /^記録-\d{4}-\d{2}\.md$/.test(name.normalize("NFC"))).sort();
const chaptersOf = (name: string) => [...readFileSync(`docs/${name}`, "utf8").matchAll(/^## (\d+)\. /gm)].map((match) => Number(match[1]));

describe("引継ぎ書と月ごとの記録", () => {
  it("引継ぎ書は200行まで。章は置かない", () => {
    const text = readFileSync("docs/引継ぎ書.md", "utf8");
    expect(text.split("\n").length).toBeLessThanOrEqual(200);
    expect(text).not.toMatch(/^## \d+\. /m);
  });
  it("章の番号は0から続き、抜けも重なりも無い", () => {
    const all = records.flatMap(chaptersOf).sort((a, b) => a - b);
    expect(all.length).toBeGreaterThan(346);
    expect(all).toEqual(all.map((_, index) => index));
  });
});
