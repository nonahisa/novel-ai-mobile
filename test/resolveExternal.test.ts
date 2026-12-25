import { describe, expect, test } from "vitest";
import iconv from "iconv-lite";
import { decodeBytes } from "../src/shared";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { isCutUtf8, readTextFile, writeTextFilePreservingFormat } from "../src/platform/textFile";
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
  expect(suspiciousShrink(BASE, `${LINES.slice(20).join("\n")}\n`)).toBe("shrunk");
  expect(suspiciousShrink(BASE, BASE.trimEnd())).toBeUndefined();
  expect(suspiciousShrink(BASE, `${BASE}続き\n`)).toBeUndefined();
  expect(suspiciousShrink(BASE, `${LINES.filter((_, n) => n !== 5).join("\n")}\n`)).toBeUndefined();
  expect(suspiciousShrink("短い話。\n二行目。\n三行目。\n", "三行目。\n")).toBeUndefined();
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
test("前のほうを直した新しい本文が途中で切れても見分ける。ふつうの直し・段落の入れ替え・区切りの多い話は、怪しまない", () => {
  const next = BASE.replace("10行目。", "10行目を、パソコンで大きく書き直した。").trimEnd();
  for (const ratio of [0.3, 0.5, 0.7, 0.85, 0.95]) expect(suspiciousShrink(BASE, next.slice(0, Math.floor(next.length * ratio))), String(ratio)).toBe("tail");
  // 後ろのほうを大きく直した・段落を足した本文が、行の途中で切れたとき
  const tailRewritten = LINES.map((line, n) => (n >= 20 ? `書き直した${line}` : line)).join("\n");
  const added = [...LINES.slice(0, 38), "足した一。", "足した二。", "足した三。", ...LINES.slice(38)].join("\n");
  for (const text of [tailRewritten.slice(0, -30), added.slice(0, added.indexOf("足した三") + 2)]) expect(suspiciousShrink(BASE, text)).toBe("tail");
  // うしろに足した1字目の途中で切れた
  expect(suspiciousShrink(BASE, `${BASE}\ufffd`)).toBe("tail");
  // 書き足して長くなった本文が切れたとき
  const longer = BASE.replace("5行目。", `5行目。\n${"長く書き足した段落。\n".repeat(150)}`);
  expect(suspiciousShrink(BASE, longer.slice(0, Math.floor(longer.length * 0.9)))).toBe("tail");
  const scenes = LINES.map((line, n) => (n % 7 === 6 ? "◇" : line));
  expect(suspiciousShrink(scenes.join("\n"), scenes.slice(0, 30).join("\n").replace("3行目。", "3行目を直した。"))).toBe("tail");
  for (const [name, text] of Object.entries({
    直した: `${next}\n`,
    終わりを直した: BASE.replace("40行目。", "最後を書き直した。"),
    終わりに足した: `${BASE}もう一段落。\n`,
    途中を消した: `${LINES.filter((_, n) => n < 10 || n > 13).join("\n")}\n`,
    入れ替えた: `${[...LINES.slice(0, 5), ...LINES.slice(6), LINES[5]!].join("\n")}\n`,
    区切りの話を直した: scenes.join("\n").replace("3行目。", "3行目を直した。"),
  }))
    expect(suspiciousShrink(name === "区切りの話を直した" ? scenes.join("\n") : BASE, text), name).toBeUndefined();
});
test("［こちら］で書いたファイルは、外の文字コード・先頭の印が違っていても、読み直すと書きかけと同じ", async () => {
  const forms = {
    "utf8-bom": (text: string) => new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]),
    utf8: (text: string) => new TextEncoder().encode(text),
    shift_jis: (text: string) => new Uint8Array(iconv.encode(text, "Shift_JIS")),
  };
  for (const [from, encode] of Object.entries(forms)) {
    for (const [to, other] of Object.entries(forms)) {
      const store = new MemoryFileStore();
      const path = "作品/本文/第1話.txt";
      store.putExternally(path, other(LINES.slice(0, 20).join("\n")));
      const own = decodeBytes(encode(BASE));
      const now = await readTextFile(store, path);
      const written = await writeTextFilePreservingFormat(store, path, mine, own, now.hash, own.encoding !== now.encoding ? { whole: true } : {});
      expect(written.ok, `${from}→${to}`).toBe(true);
      const back = await readTextFile(store, path);
      expect([back.text, back.encoding], `${from}→${to}`).toEqual([mine, from]);
    }
  }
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
    // 英数字で始まり、日本語で終わる短い Shift_JIS
    const memo = new Uint8Array(iconv.encode("Memo 灯台", "Shift_JIS"));
    expect(isCutUtf8(memo, decodeBytes(memo).encoding)).toBe(false);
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
test("書けなかったときは、訊いたあとか・どの本文に対してかを添えて返す（同じ窓を繰り返さないため）", async () => {
  const half = `${LINES.slice(0, 20).join("\n")}\n`;
  const fail = async (file: string) =>
    resolveExternal({
      base: BASE,
      ours: async () => mine,
      read: async () => ({ text: file, hash: `印${file.length}`, hasConflictMarkers: false }),
      write: async () => ({ ok: false as const, reason: "encoding_error" }),
      changedAgain: () => false,
      gone: () => false,
      sleep: async () => undefined,
      choose: async (choices) => choices.map(() => "ours" as const),
    });
  expect(await fail(half)).toMatchObject({ kind: "failed", asked: true, hash: `印${half.length}` });
  expect(await fail(edited)).toMatchObject({ kind: "failed", asked: false });
});
// 2026-12-25 Mac のシミュレーター：外は1行足しただけ（終わりに改行が無い）なのに「減っています」と訊き、［こちら］で足した行が捨てられた（引継ぎ書 384章）
describe("前の本文が1行も欠けていなければ、訊かずに両方を残す", () => {
  test("終わりに改行の無い1行を足した・途中にも足した：書き足している途中かもしれないので待ってから、合わせる", async () => {
    for (const file of [`${BASE}外で足した行`, `${BASE.replace("\n6行目。", "\n外で挟んだ行。\n6行目。")}外で足した行`]) {
      const { log, run } = setup({ files: [file], ours: mine });
      expect(await run).toMatchObject({ kind: "written", asked: false });
      expect([log.waited, log.asked]).toEqual([10_000, []]);
      expect(log.writes).toEqual([file.replace("30行目。", "30行目に書き足した。")]);
    }
    const draft = await mergeRestoredDraft({ base: BASE, draft: mine, file: `${BASE}外で足した行` }, async () => { throw new Error("訊いた"); });
    expect(draft).toBe(`${mine}外で足した行`);
  });
  test("最後の行の続きを書き足した（終わりに改行が無い）ときも、訊かずに残す", async () => {
    const { log, run } = setup({ files: [`${BASE.trimEnd()}外で続けた字`], ours: mine });
    expect(await run).toMatchObject({ kind: "written", asked: false });
    expect(log.writes).toEqual([`${mine.trimEnd()}外で続けた字`]);
  });
  test("続いた同じ行が1つ減った・最後の行が途中の行の頭に在るだけなら、訊く", async () => {
    const asks = async (base: string, file: string) => {
      let asked = 0;
      await mergeRestoredDraft({ base, draft: `書きかけ。\n${base}`, file }, async () => void asked++);
      return asked > 0;
    };
    expect(await asks("一。\nはい\nはい\n二。\n", "一。\nはい\n二。\n足した")).toBe(true);
    expect(await asks("一。\n二。\n灯\n", "一。\n二。\n灯台の話。\n足した")).toBe(true);
  });
  test("前の行が1つでも無い・終わりの字が壊れているなら、今までどおり訊く", async () => {
    const files = [`${LINES.slice(0, 39).join("\n")}\n外で足した行`, `${BASE.replace("5行目。", "5行目を直した。")}外で足した行`, `${BASE}外\ufffd`, `${[...LINES.slice(1), LINES[0]].join("\n")}\n外で足した行`];
    for (const file of files) {
      const { log, run } = setup({ files: [file], ours: mine, answers: [undefined] });
      expect((await run).kind).toBe("cancelled");
      expect([log.asked.length, log.writes]).toEqual([1, []]);
    }
  });
});
