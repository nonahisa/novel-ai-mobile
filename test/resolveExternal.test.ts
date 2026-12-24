import { describe, expect, test } from "vitest";
import iconv from "iconv-lite";
import { decodeBytes } from "../src/shared";
import { isCutUtf8 } from "../src/platform/textFile";
import { mergeRestoredDraft, renderMergeChoices, resolveExternal, suspiciousShrink, type RegionChoice } from "../src/app/externalMerge";

/** 外で変わった本文との合わせ：書いている途中の半分の本文・書く直前にまた変わった形（引継ぎ書 378章） */
const BASE = `${Array.from({ length: 40 }, (_, n) => `${n + 1}行目。${"霧の中を歩いた。".repeat(4)}`).join("\n")}\n`;
const LINES = BASE.trimEnd().split("\n");

/** `files`：読むたびに返す本文（最後の物は続けて返す）。`refuse`：はじめの何回か、書く直前にまた変わったことにする */
function setup({ files, ours = BASE, refuse = 0, answers = [] }: { files: (string | Uint8Array | undefined)[]; ours?: string; refuse?: number; answers?: ("ours" | "theirs" | undefined)[] }) {
  const log = { waited: 0, writes: [] as string[], keepOurs: [] as boolean[], asked: [] as (readonly RegionChoice[])[] };
  let reads = 0;
  const run = resolveExternal({
    base: BASE,
    ours: async () => ours,
    read: async () => {
      const file = files[Math.min(reads++, files.length - 1)];
      if (file === undefined) throw new Error("無い（作り物）");
      if (typeof file === "string") return { text: file, hash: file, hasConflictMarkers: false };
      const content = decodeBytes(file);
      return { ...content, cut: isCutUtf8(file, content.encoding) };
    },
    write: async (text: string, external, keepOurs) => {
      if (refuse-- > 0) return { ok: false as const, reason: "modified_externally" };
      log.writes.push(text);
      log.keepOurs.push(keepOurs);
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
    expect(keep.log.asked[0]).toEqual([{ ours: { option: 0, lines: mine.trimEnd().split("\n").slice(20) }, theirs: { option: 1, lines: [] } }]);
    expect(keep.log.writes).toEqual([mine]);
    const take = setup({ files: [half], answers: ["theirs"] });
    await take.run;
    expect(take.log.writes).toEqual([half]);
    // 書きかけのままにするときは、切れたファイルの形でなく、開いたときの形で書く
    expect([keep.log.keepOurs, take.log.keepOurs]).toEqual([[true], [false]]);
  });
  test("やめたら書かない", async () => {
    const { log, run } = setup({ files: [half], answers: [undefined] });
    expect(await run).toMatchObject({ kind: "cancelled", hash: half });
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
  // やめたら、前と同じくふつうに合わせる（書きかけも、外の変更も残る）
  expect(await mergeRestoredDraft({ base: BASE, draft: mine.replace("30行目に書き足した。", "30行目。").replace("3行目。", "3行目を直した。"), file: half }, async () => undefined)).toBe(half.replace("3行目。", "3行目を直した。"));
  expect(renderMergeChoices([{ ours: { option: 0, lines: ["一"] } }], [undefined], "外の本文が減った")).toContain("外の本文が減った");
});
describe("字の途中で切れた本文（バイトから）", () => {
  const near = BASE.replace("8行目。", "8行目を直した。");
  const encodings = {
    "Shift_JIS": (text: string) => new Uint8Array(iconv.encode(text, "Shift_JIS")),
    "BOM つき UTF-8": (text: string) => new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]),
    "UTF-8": (text: string) => new TextEncoder().encode(text),
  };
  test("どの文字コード・どの切れ目でも、訊かずに後ろを消さない。書き終われば、ふつうに合わせる", async () => {
    for (const [name, encode] of Object.entries(encodings)) {
      const whole = encode(BASE);
      for (const ratio of [0.1, 0.5, 0.75, 0.9]) {
        for (const shift of [0, 1, 2, 3, 4, 5]) {
          const cut = whole.slice(0, Math.floor(whole.length * ratio) + shift);
          const label = `${name}・${ratio}・${shift}`;
          const stuck = setup({ files: [cut], ours: near, answers: [undefined] });
          expect(["cancelled", "unmergeable"], label).toContain((await stuck.run).kind);
          expect(stuck.log.writes, label).toEqual([]);
          expect(stuck.log.waited, label).toBe(10_000);
          const done = setup({ files: [cut, cut, encode(edited)], ours: near });
          expect((await done.run).kind, label).toBe("written");
          expect(done.log.writes, label).toEqual([near.replace("2行目。", "2行目を直した。")]);
        }
      }
    }
  });
  test("全部が Shift_JIS の話・ふつうの UTF-8 の話を、切れた物と取り違えない", () => {
    for (const [name, encode] of Object.entries(encodings)) expect(isCutUtf8(encode(BASE), decodeBytes(encode(BASE)).encoding), name).toBe(false);
  });
});
test("消してから作る道具：読めないあいだは待ち、読めたら合わせる。ずっと読めない・書き続けられているなら、書かずにそう答える", async () => {
  const late = setup({ files: [undefined, undefined, edited], ours: mine });
  expect((await late.run).kind).toBe("written");
  expect(await setup({ files: [undefined] }).run).toEqual({ kind: "unreadable" });
  const growing = setup({ files: LINES.map((_, n) => LINES.slice(0, n + 1).join("\n")), ours: mine });
  expect(await growing.run).toEqual({ kind: "busy" });
  expect(growing.log.writes).toEqual([]);
});
test("書きかけでも同じ後ろを消していたら訊かない。後ろを書き直していたら、書きかけの字を見せる", async () => {
  const half = `${LINES.slice(0, 20).join("\n")}\n`;
  const same = setup({ files: [half], ours: half });
  expect((await same.run).kind).toBe("written");
  expect(same.log.asked).toEqual([]);
  const rewritten = `${LINES.slice(0, 39).join("\n")}\n終わりを書き直した。\n`;
  const shown = setup({ files: [half], ours: rewritten, answers: ["ours"] });
  await shown.run;
  expect(shown.log.asked[0]![0]!.ours!.lines.at(-1)).toBe("終わりを書き直した。");
  expect(shown.log.writes).toEqual([rewritten]);
});
