import { describe, expect, test } from "vitest";
import { mergeRestoredDraft, renderMergeChoices, resolveExternal, suspiciousShrink, type RegionChoice } from "../src/app/externalMerge";

/** 外で変わった本文との合わせ：書いている途中の半分の本文・書く直前にまた変わった形（引継ぎ書 378章） */
const BASE = `${Array.from({ length: 40 }, (_, n) => `${n + 1}行目。${"霧の中を歩いた。".repeat(4)}`).join("\n")}\n`;
const LINES = BASE.trimEnd().split("\n");

/** `files`：読むたびに返す本文（最後の物は続けて返す）。`refuse`：はじめの何回か、書く直前にまた変わったことにする */
function setup({ files, ours = BASE, refuse = 0, answers = [] }: { files: string[]; ours?: string; refuse?: number; answers?: ("ours" | "theirs" | undefined)[] }) {
  const log = { waited: 0, writes: [] as string[], asked: [] as (readonly RegionChoice[])[] };
  let reads = 0;
  const run = resolveExternal({
    base: BASE,
    ours: async () => ours,
    read: async () => {
      const text = files[Math.min(reads++, files.length - 1)]!;
      return { text, hash: text, hasConflictMarkers: false };
    },
    write: async (text: string, external) => {
      if (refuse-- > 0) return { ok: false as const, reason: "modified_externally" };
      log.writes.push(text);
      return { ok: true as const, on: external.text };
    },
    changedAgain: (result) => !result.ok,
    gone: () => false,
    sleep: async (ms) => void (log.waited += ms),
    choose: async (choices) => {
      log.asked.push(choices);
      const answer = answers.shift();
      return answer && choices.map(() => answer);
    },
  });
  return { log, run };
}
const edited = BASE.replace("2行目。", "2行目を直した。");
const mine = BASE.replace("30行目。", "30行目に書き足した。");

test("減り方の見分け：後ろだけ無いのは少しでも、ほかは3割以上かつ500字以上。末尾の改行・増えた・少し消したは普通", () => {
  expect(suspiciousShrink(BASE, LINES.slice(0, 39).join("\n"))).toBe("tail");
  expect(suspiciousShrink(BASE, "")).toBe("tail");
  expect(suspiciousShrink(BASE, LINES.slice(20).join("\n"))).toBe("shrunk");
  expect(suspiciousShrink(BASE, BASE.trimEnd())).toBeUndefined();
  expect(suspiciousShrink(BASE, `${BASE}続き\n`)).toBeUndefined();
  expect(suspiciousShrink(BASE, LINES.filter((_, n) => n !== 5).join("\n"))).toBeUndefined();
  expect(suspiciousShrink("短い話。\n二行目。\n三行目。\n", "二行目。\n")).toBeUndefined();
});
test("ふつうの変更は、0.2秒あけて2度読み、訊かずに合わせる", async () => {
  const { log, run } = setup({ files: [edited], ours: mine });
  expect(await run).toMatchObject({ kind: "written", asked: false, ours: mine });
  expect([log.waited, log.asked]).toEqual([200, []]);
  expect(log.writes).toEqual([mine.replace("2行目。", "2行目を直した。")]);
});
test("書いている途中の半分の本文は使わない。書き終わるのを待って合わせる", async () => {
  const { log, run } = setup({ files: [LINES.slice(0, 10).join("\n"), LINES.slice(0, 10).join("\n"), LINES.slice(0, 25).join("\n"), edited], ours: mine });
  expect((await run).kind).toBe("written");
  expect(log.asked).toEqual([]);
  expect(log.writes).toEqual([mine.replace("2行目。", "2行目を直した。")]);
});
describe("10秒待っても減ったまま", () => {
  const half = `${LINES.slice(0, 20).join("\n")}\n`;
  test("自動で当てずに、無くなった所を見せて訊く。［こちら］なら書きかけのまま、［あちら］なら減ったほうへ合わせる", async () => {
    const keep = setup({ files: [half], ours: mine, answers: ["ours"] });
    expect(await keep.run).toMatchObject({ kind: "written", asked: true });
    expect(keep.log.waited).toBe(10_000);
    expect(keep.log.asked[0]).toEqual([{ ours: { option: 0, lines: LINES.slice(20) }, theirs: { option: 1, lines: [] } }]);
    expect(keep.log.writes).toEqual([mine]);
    const take = setup({ files: [half], answers: ["theirs"] });
    await take.run;
    expect(take.log.writes).toEqual([half]);
  });
  test("やめたら書かない", async () => {
    const { log, run } = setup({ files: [half], answers: [undefined] });
    expect(await run).toEqual({ kind: "cancelled" });
    expect(log.writes).toEqual([]);
  });
});
test("書く直前にまた外で変わったら、読むところからやり直す。変わり続けるなら、少しおいてからと答える", async () => {
  const again = setup({ files: [edited], ours: mine, refuse: 2 });
  expect((await again.run).kind).toBe("written");
  expect(again.log.writes).toHaveLength(1);
  const busy = setup({ files: [edited], ours: mine, refuse: 99 });
  expect(await busy.run).toEqual({ kind: "busy" });
  expect(busy.log.writes).toEqual([]);
});
test("控えを戻すときも、ファイルの後ろだけ無ければ、合わせる前に訊く", async () => {
  const half = LINES.slice(0, 20).join("\n");
  let asked = 0;
  const merged = await mergeRestoredDraft({ base: BASE, draft: mine, file: half }, async (choices) => (asked++, choices.map(() => "ours" as const)));
  expect([asked, merged]).toEqual([1, mine]);
  expect(await mergeRestoredDraft({ base: BASE, draft: mine, file: half }, async () => undefined)).toBeUndefined();
  expect(renderMergeChoices([{ ours: { option: 0, lines: ["一"] } }], [undefined], "外の本文が減った")).toContain("外の本文が減った");
});
