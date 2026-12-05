import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { createWritingRecorder, isBaselineOnlyStatsChange, statsFilePath } from "../src/platform/writingStatsRecord";
import { readWorkWritingDays } from "../src/platform/writingStatsRead";

/**
 * **この端末で書いた字数の記録**（2026-11-20 夜 作者の答え「パソコンと同じく基準も記録のファイルに」。`writingStatsRecord.ts`）。
 * 決まりは本体の `core/writingStats.ts` をそのまま使うので、ここでは流れ（開いた・保存した・取り込んだ）と、置き場の形を見る。
 * 作品は作り物（`_確認用`）だけ
 */
const ROOT = "灯台守_確認用";
const enc = (text: string) => new TextEncoder().encode(text);

async function setup(body: string) {
  const store = new MemoryFileStore();
  for (const dir of [ROOT, `${ROOT}/.aiwriter`, `${ROOT}/本文`]) await store.createDirectory(dir);
  await store.writeFile(`${ROOT}/.aiwriter/config.json`, enc(JSON.stringify({ workTitle: "灯台守の手紙_確認用" })), { mode: "create" });
  await store.writeFile(`${ROOT}/本文/第1話.txt`, enc(body), { mode: "create" });
  let clock = new Date(2026, 10, 20, 12, 0, 0);
  const recorder = createWritingRecorder({ store, deviceId: async () => "phone1", now: () => clock });
  const read = async () => JSON.parse(new TextDecoder().decode(await store.readFile(statsFilePath(ROOT, "phone1"))));
  return { store, recorder, read, setClock: (at: Date) => (clock = at) };
}

describe("この端末の字数の記録", () => {
  it("開いたときに基準を置き（数えない）、保存したら差をその日に積む。本体と同じ形のファイル", async () => {
    const { store, recorder, read } = await setup("姉から手紙が届いた。");
    await recorder.noteOpened(ROOT, `${ROOT}/本文/第1話.txt`);
    const opened = await read();
    expect(opened).toMatchObject({ schemaVersion: "1", deviceId: "phone1", days: [] });
    expect(opened.baseline.files).toEqual({ "本文/第1話.txt": { net: 10, gross: 10 } });

    await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("姉から手紙が届いた。霧が出た。"), { mode: "overwrite" });
    expect(await recorder.record(ROOT)).toBe(5);
    const saved = await read();
    expect(saved.days).toEqual([expect.objectContaining({ date: "2026-11-20", net: 5, gross: 5, saves: 1 })]);
    // 統計の画面の読み方でも読める
    expect(await readWorkWritingDays(store, ROOT)).toEqual([{ date: "2026-11-20", net: 5 }]);
  });

  it("取り込んだあとは基準だけ置き直し（取り込んだ字を数えない）、その変更は基準だけの変更と見分ける", async () => {
    const { store, recorder, read } = await setup("一。");
    await recorder.record(ROOT); // 初回は基準だけ
    const before = new TextDecoder().decode(await store.readFile(statsFilePath(ROOT, "phone1")));
    // パソコンで書いた分が届いた
    await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("一。パソコンで書き足した。"), { mode: "overwrite" });
    await recorder.rebaseline(ROOT);
    const after = new TextDecoder().decode(await store.readFile(statsFilePath(ROOT, "phone1")));
    expect((await read()).days).toEqual([]);
    expect(isBaselineOnlyStatsChange(before, after)).toBe(true);
    // そのあと保存しても、届いた字は数えない
    expect(await recorder.record(ROOT)).toBe(0);
  });

  it("字数が同じなら書き直さない（測った時刻だけ変わったファイルを作らない）", async () => {
    const { store, recorder, setClock } = await setup("一。");
    await recorder.record(ROOT);
    const first = await store.readFile(statsFilePath(ROOT, "phone1"));
    setClock(new Date(2026, 10, 20, 18, 0, 0));
    await recorder.rebaseline(ROOT);
    await recorder.record(ROOT);
    expect(await store.readFile(statsFilePath(ROOT, "phone1"))).toEqual(first);
  });

  it("基準だけの変更か：日の字数が変わった・端末が違う・壊れている・消えたなら違う", () => {
    const file = (days: unknown[], net: number, device = "phone1") =>
      JSON.stringify({ schemaVersion: "1", deviceId: device, days, baseline: { net, gross: net, fileCount: 1, conflictedCount: 0, measuredAt: "2026-11-20T03:00:00.000Z" } });
    const day = { date: "2026-11-20", net: 1, gross: 1, saves: 1 };
    expect(isBaselineOnlyStatsChange(file([day], 1), file([day], 9))).toBe(true);
    expect(isBaselineOnlyStatsChange(undefined, file([], 9))).toBe(true);
    expect(isBaselineOnlyStatsChange(undefined, file([day], 9))).toBe(false);
    expect(isBaselineOnlyStatsChange(file([day], 1), file([{ ...day, net: 2, gross: 2, saves: 2 }], 2))).toBe(false);
    expect(isBaselineOnlyStatsChange(file([day], 1), file([day], 9, "phone2"))).toBe(false);
    expect(isBaselineOnlyStatsChange(file([day], 1), "<<<<<<<")).toBe(false);
    expect(isBaselineOnlyStatsChange(file([day], 1), undefined)).toBe(false);
  });

  /*
    2026-12-05 iPad：同期の確かめ用の作品の第1話に「あ」を書いて保存し、すぐ消して保存したら、話は元どおりなのに
    「ほかの変更：1」が出た（今日の行が {増減 0・打った字 0・保存 2回} で足されたため）。作者の答え B「PC も揃えてください」：
    日ごとの記録で、増減も打った字も 0 で、保存の回数だけ増えた変更は、送っていない変更に数えない
  */
  it("書いてすぐ消しただけ（増減も打った字も0で、保存の回数だけ増えた）なら、送っていない変更に数えない", async () => {
    const text = async (store: MemoryFileStore) => new TextDecoder().decode(await store.readFile(statsFilePath(ROOT, "phone1")));
    // 今日の行がまだ無い日
    {
      const { store, recorder } = await setup("霧が出た。");
      await recorder.record(ROOT); // 初回は基準だけ（これが最後にそろえた版）
      const head = await text(store);
      await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("霧が出た。あ"), { mode: "overwrite" });
      await recorder.record(ROOT);
      await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("霧が出た。"), { mode: "overwrite" });
      await recorder.record(ROOT);
      expect(JSON.parse(await text(store)).days).toEqual([expect.objectContaining({ net: 0, gross: 0, saves: 2 })]);
      expect(isBaselineOnlyStatsChange(head, await text(store))).toBe(true);
    }
    // 今日もう書いて送ってある日（今日の行の字数は変わらず、保存の回数だけ増える）
    {
      const { store, recorder } = await setup("霧が出た。");
      await recorder.record(ROOT);
      await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("霧が出た。姉が来た。"), { mode: "overwrite" });
      await recorder.record(ROOT);
      const head = await text(store);
      await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("霧が出た。姉が来た。あ"), { mode: "overwrite" });
      await recorder.record(ROOT);
      await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("霧が出た。姉が来た。"), { mode: "overwrite" });
      await recorder.record(ROOT);
      expect(isBaselineOnlyStatsChange(head, await text(store))).toBe(true);
    }
    // 書いた字が残れば、今までどおり数える
    {
      const { store, recorder } = await setup("霧が出た。");
      await recorder.record(ROOT);
      const head = await text(store);
      await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("霧が出た。あ"), { mode: "overwrite" });
      await recorder.record(ROOT);
      expect(isBaselineOnlyStatsChange(head, await text(store))).toBe(false);
    }
  });
});

/** 台帳の形の関所（2026-11-21 作者の答え「台帳の形が変わったときだけ止める」）：知らない新しい形の記録を、空から始め直して上書きしない */
describe("この端末の字数の記録：新しい形なら書かない", () => {
  it("記録のファイルがモバイル版の知らない形の版なら、開いても保存しても取り込んでも書き換えない", async () => {
    const { store, recorder } = await setup("姉から手紙が届いた。");
    await store.createDirectory(`${ROOT}/.aiwriter/stats`);
    const newer = JSON.stringify({ schemaVersion: "2", deviceId: "phone1", days: [{ date: "2026-11-19", net: 900 }], future: true });
    await store.writeFile(statsFilePath(ROOT, "phone1"), enc(newer), { mode: "create" });
    await recorder.noteOpened(ROOT, `${ROOT}/本文/第1話.txt`);
    await store.writeFile(`${ROOT}/本文/第1話.txt`, enc("姉から手紙が届いた。霧笛が鳴った。"), { mode: "overwrite" });
    expect(await recorder.record(ROOT)).toBe(0);
    await recorder.rebaseline(ROOT);
    expect(new TextDecoder().decode(await store.readFile(statsFilePath(ROOT, "phone1")))).toBe(newer);
  });
});

/** 話の名前を変えた（2026-11-21 サブタイトル案でファイル名を変える）：名前だけでは字は増えない。基準を置き直さなくても +0 */
describe("この端末の字数の記録：話の名前を変えた", () => {
  it("開いたあとで話の名前を変えて保存しても、今日の字数は増えない", async () => {
    const { store, recorder, read } = await setup("姉から手紙が届いた。");
    await recorder.noteOpened(ROOT, `${ROOT}/本文/第1話.txt`);
    const bytes = await store.readFile(`${ROOT}/本文/第1話.txt`);
    await store.writeFile(`${ROOT}/本文/第1話_手紙.txt`, bytes, { mode: "create" });
    await store.deleteFile(`${ROOT}/本文/第1話.txt`);
    expect(await recorder.record(ROOT)).toBe(0);
    expect((await read()).days.every((day: { net: number }) => day.net === 0)).toBe(true);
  });
});
