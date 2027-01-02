import { describe, expect, it } from "vitest";
import { AIError } from "novel-ai-assistant/src/ai/types";
import { emptyAbility } from "novel-ai-assistant/src/models/ability";
import { emptyCharacter, parseCharacter, type Character } from "novel-ai-assistant/src/models/character";
import { emptyLocation, type Location } from "novel-ai-assistant/src/models/location";
import { emptyOrganization } from "novel-ai-assistant/src/models/organization";
import { emptyWorldItem } from "novel-ai-assistant/src/models/world";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { estimateExtract, extractResultText, prepareExtract, runExtract, type ExtractOutcome } from "../src/platform/materialExtract";
import { NEW_RECORDS_WAITING_TEXT, authorDataTouched, newRecordId, writeExtraction, type WriteExtractionInput, type ExtractProposal } from "../src/platform/materialMerge";
import { createExtractAnswerStore } from "../src/platform/extractAnswers";
import type { ModelCall } from "../src/platform/typoCheck";
import { readWorkLayout, scanWorkFolder } from "../src/platform/workScan";

/**
 * 資料の抽出（画面なし。`docs/資料の抽出の調べ.md`）。AI は作り物（本物の AI は呼ばない）。作品も作り物（`_確認用`）だけ。
 * いちばん見たいのは、作者の書いた設定資料を壊さないこと
 */
const enc = (text: string) => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const ROOT = "灯台守_確認用";
const SET = `${ROOT}/設定`;
const NOW = "2026-12-23T05:00:00.000Z";
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const EP1 = "　ミナトは灯台の階段を上がった。銀色の髪が風に揺れる。\n　「わたしが火を守る」とミナトは言った。\n　灯台守組合の紋が、扉に彫ってある。\n";
const EP2 = "　トウジは港町へ舟を出した。\n　灯火術を使うと、指先が冷える。\n　この国では、霧の夜に鐘を鳴らしてはならない。\n";

const MINATO = `${SET}/characters/char_001_ミナト.json`;

/** 話はどれも 6,000字にまとめると1回に入ってしまう。1話ずつ頼ませたいときは long で水増しする */
const long = (text: string) => text + "　波の音がした。\n".repeat(500);

function storeWith(extra: Record<string, string | null> = {}): MemoryFileStore {
  const store = new MemoryFileStore();
  const files: Record<string, string | null> = {
    [`${ROOT}/.aiwriter/config.json`]: JSON.stringify({ workTitle: "灯台守の手紙_確認用" }),
    [`${ROOT}/本文/第1話 灯台.txt`]: long(EP1),
    [`${ROOT}/本文/第2話 港町.txt`]: long(EP2),
    ...extra,
  };
  for (const [path, text] of Object.entries(files)) if (text !== null) store.putExternally(path, enc(text));
  return store;
}

const person = (values: Record<string, unknown>) => ({ entityType: "person", aliases: [], isMob: false, relations: [], addressTerms: [], ...values });
const answer = (values: Record<string, unknown> = {}) => JSON.stringify({ characters: [], abilities: [], organizations: [], locations: [], worldview: [], abilitySystem: {}, ...values });

const ANSWER1 = answer({
  characters: [person({ name: "ミナト", summary: "灯台の火を守る人", appearance: "銀色の髪", firstPerson: "わたし", evidence: "ミナトは灯台の階段を上がった" })],
  organizations: [{ name: "灯台守組合", summary: "灯台守の集まり", evidence: "灯台守組合の紋が、扉に彫ってある" }],
});
const ANSWER2 = answer({
  characters: [person({ name: "トウジ", summary: "舟を出す人", evidence: "トウジは港町へ舟を出した" })],
  abilities: [{ name: "灯火術", description: "火をともす術", cost: "指先が冷える", evidence: "灯火術を使うと、指先が冷える" }],
  locations: [{ name: "港町", summary: "舟の着く町", evidence: "トウジは港町へ舟を出した" }],
  worldview: [{ name: "霧の夜の鐘", category: "culture", description: "霧の夜に鐘を鳴らしてはならない", evidence: "霧の夜に鐘を鳴らしてはならない" }],
});

/** 作り物の AI：話の字を見て答えを選ぶ */
function fakeAi(answers: [mark: string, reply: string | Error][] = [["銀色の髪", ANSWER1], ["トウジは", ANSWER2]]) {
  const seen: { system: string; user: string; schema: unknown; temperature?: number }[] = [];
  const call: ModelCall = async (request) => {
    seen.push(request);
    const body = request.user.slice(0, request.user.indexOf("【既知の登場人物】"));
    const reply = answers.find(([mark]) => body.includes(mark))?.[1] ?? answer();
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { call, seen };
}

async function prepare(store: MemoryFileStore, options: { episodes?: Set<string>; undecidedConflicts?: Set<string> } = {}) {
  const [work, layout] = await Promise.all([scanWorkFolder(store, ROOT), readWorkLayout(store, ROOT)]);
  return prepareExtract({ store, work, settingsDir: layout.settings, memoMarkers: layout.memoMarkers, ...options });
}
const run = async (store: MemoryFileStore, ai = fakeAi()) => runExtract(await prepare(store), ai.call);
const write = (store: MemoryFileStore, proposals: readonly ExtractProposal[], keys: string[], newId?: WriteExtractionInput["newId"]) =>
  writeExtraction({ store, root: ROOT, settingsDir: SET, proposals, chosen: new Set(keys), now: NOW, ...(newId ? { newId } : {}) });
/** 試験だけの番号の決め方（本物は {@link newRecordId}）。仮の番号と取り違えないよう、離れた番号にする */
const testId: NonNullable<WriteExtractionInput["newId"]> = (_kind, record, taken) => {
  const head = record.id.split("_")[0]!;
  let number = 501;
  while (taken.has(`${head}_${number}`)) number++;
  return `${head}_${number}`;
};
const named = (outcome: ExtractOutcome, name: string) => outcome.proposals.find((proposal) => proposal.name === name)!;
const changesOf = (proposal: ExtractProposal) => Object.fromEntries(proposal.changes.map((change) => [change.label, change.after]));
const minato = (values: Partial<Character>): string => json({ ...emptyCharacter("char_001", "ミナト"), ...values });
const filesIn = async (store: MemoryFileStore, directory: string) => store.listFiles(`${SET}/${directory}`).catch(() => [] as string[]);

describe("資料の抽出：頼む・確かめる・案にする", () => {
  it("話の順に頼み、1回の答えから5種類の案を作る。まだ何も書かない", async () => {
    const store = storeWith();
    const ai = fakeAi();
    const outcome = await run(store, ai);
    expect(ai.seen).toHaveLength(2);
    expect(ai.seen[0]!.temperature).toBe(0.2);
    expect(JSON.stringify(ai.seen[0]!.schema)).toContain("worldview");
    expect(outcome.proposals.map((proposal) => [proposal.kind, proposal.name, proposal.status])).toEqual([
      ["character", "ミナト", "new"],
      ["character", "トウジ", "new"],
      ["ability", "灯火術", "new"],
      ["organization", "灯台守組合", "new"],
      ["location", "港町", "new"],
      ["world", "霧の夜の鐘", "new"],
    ]);
    expect(changesOf(named(outcome, "ミナト"))).toMatchObject({ 紹介: "灯台の火を守る人", 外見: "銀色の髪", 一人称: "わたし", 登場話: "1" });
    expect(outcome.proposals.every((proposal) => proposal.preselected)).toBe(true);
    expect(await filesIn(store, "characters")).toEqual([]);
    expect(extractResultText(outcome)).toBe("新しい資料 6件");
  });

  it("前の区切りで見つかった名前を、次の頼みに添える", async () => {
    const ai = fakeAi();
    await run(storeWith(), ai);
    const known = (user: string) => user.slice(user.indexOf("【既知の登場人物】"), user.indexOf("【既知の能力】"));
    expect(known(ai.seen[0]!.user)).not.toContain("ミナト");
    expect(known(ai.seen[1]!.user)).toContain("ミナト");
  });

  it("短い話はまとめて1回で送る。登場話は中の話のものになる", async () => {
    const store = storeWith({ [`${ROOT}/本文/第1話 灯台.txt`]: EP1, [`${ROOT}/本文/第2話 港町.txt`]: EP2 });
    const material = await prepare(store);
    expect(material.chunks.map((entry) => entry.label)).toEqual(["第1〜2話"]);
    expect(estimateExtract(material)).toMatchObject({ calls: 1, episodes: 2 });
    const both = answer({ characters: [...JSON.parse(ANSWER1).characters, ...JSON.parse(ANSWER2).characters] });
    const outcome = await runExtract(material, fakeAi([["銀色の髪", both]]).call);
    expect(changesOf(named(outcome, "ミナト")).登場話).toBe("1");
    expect(changesOf(named(outcome, "トウジ")).登場話).toBe("2");
  });

  it("本文に無い人物は案にしない。外した数を言う", async () => {
    const outcome = await run(storeWith(), fakeAi([["銀色の髪", answer({ characters: [person({ name: "ゲンゾウ", summary: "本文にいない", evidence: "ゲンゾウは笑った" })] })]]));
    expect(outcome.proposals).toEqual([]);
    expect(outcome.rejected).toBe(1);
    expect(outcome.excluded).toEqual([{ name: "ゲンゾウ", reason: "本文に見つからない" }]);
    expect(extractResultText(outcome)).toBe("新しい資料も、追加できる項目もありませんでした（本文と合わないなどの 1件は除外しました）");
  });

  it("見積もりは、実際に頼む回数と字数に合う（名前が増える前の1回ぶんは同じ字数）", async () => {
    const material = await prepare(storeWith(), { episodes: new Set([`${ROOT}/本文/第1話 灯台.txt`]) });
    const estimate = estimateExtract(material);
    const ai = fakeAi();
    await runExtract(material, ai.call);
    expect(ai.seen).toHaveLength(estimate.calls);
    expect(ai.seen[0]!.system.length + ai.seen[0]!.user.length).toBe(estimate.sendChars);
    expect(estimate.episodes).toBe(1);
  });

  it("競合の印のある話・選んでいない話の本文は送らず、外した話を言う", async () => {
    const store = storeWith({ [`${ROOT}/本文/第2話 港町.txt`]: "<<<<<<< ours\nトウジは舟にいた。\n=======\nトウジは海にいた。\n>>>>>>> theirs\n" });
    const material = await prepare(store);
    expect(material.skipped).toEqual(["第2話"]);
    expect(material.chunks.map((entry) => entry.label)).toEqual(["第1話"]);
    const undecided = await prepare(storeWith(), { undecidedConflicts: new Set([`${ROOT}/本文/第1話 灯台.txt`]) });
    expect(undecided.skipped).toEqual(["第1話"]);
  });
});

describe("資料の抽出：失敗を「0件」にしない", () => {
  it("読めない答え・断りは、その区切りの失敗。読めた区切りの案は残る", async () => {
    for (const [reply, reason] of [
      ["すみません、できません", "AI の回答を読み込めませんでした"],
      [new Error("AI の回答が途中で終了しました"), "AI の回答が途中で終了しました"],
    ] as const) {
      const outcome = await run(storeWith(), fakeAi([["銀色の髪", ANSWER1], ["トウジは", reply]]));
      expect(outcome.failures).toEqual([{ label: "第2話", reason }]);
      expect(named(outcome, "ミナト").status).toBe("new");
      expect(extractResultText(outcome)).toBe(`新しい資料 2件。2か所のうち1か所は AI で処理できませんでした（第2話）：${reason}`);
    }
  });

  it("全部失敗なら「無かった」と言わない", async () => {
    const bad = new Error("AI がこの本文の処理を拒否しました");
    const outcome = await run(storeWith(), fakeAi([["銀色の髪", bad], ["トウジは", bad]]));
    expect(extractResultText(outcome)).toBe("AI に見てもらえませんでした：AI がこの本文の処理を拒否しました");
  });

  it("鍵や残高の失敗は、続けても同じなので止める。残りは「まだ頼んでいない」に数える", async () => {
    const ai = fakeAi([["銀色の髪", new AIError("APIキーが正しくありません", "authentication_failed")]]);
    const outcome = await run(storeWith(), ai);
    expect(ai.seen).toHaveLength(1);
    expect(outcome.unsent).toEqual(["第2話"]);
  });

  it("失敗した区切りだけを頼み直せる。読めた答えは使い回し、案は両方そろう", async () => {
    const store = storeWith();
    const first = await run(store, fakeAi([["銀色の髪", ANSWER1], ["トウジは", new Error("混み合っています")]]));
    const material = await prepare(store);
    expect(estimateExtract(material, first.answers).calls).toBe(1);
    const ai = fakeAi();
    const second = await runExtract(material, ai.call, { answers: first.answers });
    expect(ai.seen).toHaveLength(1);
    expect(ai.seen[0]!.user).toContain("トウジは港町へ舟を出した");
    expect(second.proposals).toHaveLength(6);
    expect(second.failures).toEqual([]);
  });

  it("端末に控えた答えは、本文が変わった話には使わない（その話だけ読み直す）。資料が変われば、いまの資料と比べ直す", async () => {
    const store = storeWith();
    const answers = createExtractAnswerStore(store, ROOT);
    await runExtract(await prepare(store), fakeAi().call, { onAnswer: (hash, one) => void answers.add("claude|a", hash, one) });
    store.putExternally(`${ROOT}/本文/第2話 港町.txt`, enc(long(EP2.replace("指先が冷える", "指先が熱くなる"))));
    store.putExternally(MINATO, enc(minato({ summary: "作者があとで書いた紹介", autoGenerated: false })));
    const material = await prepare(store);
    const known = await answers.load("claude|a");
    expect(known.size).toBe(2);
    expect(estimateExtract(material, known).calls).toBe(1);
    const ai = fakeAi([["トウジは", answer({ characters: [person({ name: "トウジ", summary: "読み直した紹介", evidence: "トウジは港町へ舟を出した" })] })]]);
    const again = await runExtract(material, ai.call, { answers: known });
    expect(ai.seen).toHaveLength(1);
    expect(ai.seen[0]!.user).toContain("指先が熱くなる");
    expect(changesOf(named(again, "トウジ"))["紹介"]).toBe("読み直した紹介");
    // 前の答えにだけ在る物は出ない
    expect(named(again, "灯火術")).toBeUndefined();
    expect(named(again, "ミナト")).toMatchObject({ status: "update", byAuthor: true });
    expect(Object.keys(changesOf(named(again, "ミナト")))).toEqual(["登場話"]);
  });

  it("途中で止めたら、読めた分の案を返し、残りは頼んでいないと言う", async () => {
    const abort = new AbortController();
    const ai = fakeAi();
    const call: ModelCall = async (request) => {
      const text = await ai.call(request);
      abort.abort();
      return text;
    };
    const outcome = await runExtract(await prepare(storeWith()), call, { signal: abort.signal });
    expect(outcome.read).toBe(1);
    expect(outcome.unsent).toEqual(["第2話"]);
    expect(extractResultText(outcome)).toContain("1か所は未処理です");
  });
});

describe("守り：作者の書いた設定資料を変えない", () => {
  const authored = { summary: "作者が書いた紹介", authorNotes: "実は双子", exportNote: "公開用の一言", customFields: { hobby: "釣り" } };

  it("作者の資料は、登場話のほか1字も変わらない（同じ中身で作者の印だけ外すと、空の欄が埋まる）", async () => {
    const store = storeWith({ [MINATO]: minato({ ...authored, autoGenerated: false }) });
    const outcome = await run(store);
    const proposal = named(outcome, "ミナト");
    expect(proposal).toMatchObject({ status: "update", byAuthor: true, preselected: true });
    expect(proposal.changes.map((change) => change.label)).toEqual(["登場話"]);
    await write(store, outcome.proposals, [proposal.key]);
    const before = parseCharacter(JSON.parse(minato({ ...authored, autoGenerated: false })));
    const after = parseCharacter(JSON.parse(dec(store.peek(MINATO)!)));
    expect(after).toEqual({ ...before, appearedChapters: [1], updatedAt: NOW });

    // 対になる形：作者の印が無ければ、同じ答えで外見が入る（上の検査が空振りしていない）
    const auto = await run(storeWith({ [MINATO]: minato({ ...authored, autoGenerated: true }) }));
    expect(changesOf(named(auto, "ミナト")).外見).toBe("銀色の髪");
  });

  it("AI が作った資料でも、空の欄だけ埋め、入っている紹介・作者メモ・補足・足した項目は変えない", async () => {
    const store = storeWith({ [MINATO]: minato({ ...authored, appearedChapters: [1] }) });
    const outcome = await run(store);
    const proposal = named(outcome, "ミナト");
    expect(outcome.conflicts).toBe(1);
    expect(proposal.replaces).toEqual([]);
    expect(proposal.changes.map((change) => change.label)).not.toContain("紹介");
    await write(store, outcome.proposals, [proposal.key]);
    const after = JSON.parse(dec(store.peek(MINATO)!)) as Character;
    expect(after).toMatchObject({ ...authored, appearance: "銀色の髪", autoGenerated: true });
    // 違う紹介は、消さずに食い違いとして残る
    expect(after.conflicts.find((entry) => entry.field === "summary")?.values).toEqual(["作者が書いた紹介", "灯台の火を守る人"]);
  });

  it("人物のほかの4種類も、作者の資料は登場話だけ・AI の資料は入っている欄を変えない", async () => {
    const files = (autoGenerated: boolean) => ({
      [`${SET}/abilities/abil_001_灯火術.json`]: json({ ...emptyAbility("abil_001", "灯火術"), description: "作者の説明", autoGenerated }),
      [`${SET}/organizations/org_001_灯台守組合.json`]: json({ ...emptyOrganization("org_001", "灯台守組合"), description: "作者の説明", autoGenerated }),
      [`${SET}/locations/loc_001_港町.json`]: json({ ...emptyLocation("loc_001", "港町"), description: "作者の説明", autoGenerated }),
      [`${SET}/world/world_001_霧の夜の鐘.json`]: json({ ...emptyWorldItem("world_001", "霧の夜の鐘", "culture"), description: "作者の説明", autoGenerated }),
    });
    for (const autoGenerated of [false, true]) {
      const store = storeWith(files(autoGenerated));
      const outcome = await run(store);
      const updates = outcome.proposals.filter((proposal) => proposal.status === "update");
      expect(updates.map((proposal) => proposal.name).sort()).toEqual(["港町", "灯台守組合", "灯火術", "霧の夜の鐘"].sort());
      if (!autoGenerated) for (const proposal of updates) expect(proposal.changes.map((change) => change.label), proposal.name).toEqual(["登場話"]);
      else expect(changesOf(named(outcome, "灯火術")).代償).toBe("指先が冷える");
      const result = await write(store, outcome.proposals, updates.map((proposal) => proposal.key));
      expect(result.refused).toEqual([]);
      for (const path of Object.keys(files(autoGenerated))) {
        const after = JSON.parse(dec(store.peek(path)!)) as { description: string; autoGenerated: boolean; appearedChapters: number[] };
        expect(after, path).toMatchObject({ description: "作者の説明", autoGenerated });
        expect(after.appearedChapters.length, path).toBe(1);
      }
    }
  });

  it("今入っている字を別の字に替える案は、初めから選ばず、前と後を並べる", async () => {
    // 第1話で「黒い髪」と読んであり、第2話で「白い髪」になる（本体の決まりで、引用のある新しい話の値が今の値になる）
    const store = storeWith({
      [`${ROOT}/本文/第2話 港町.txt`]: long("　ミナトは白い髪になっていた。\n"),
      [MINATO]: minato({
        appearance: "黒い髪",
        appearedChapters: [1],
        changes: [{ field: "appearance", value: "黒い髪", chapters: [1], timeLabel: null, evidence: "黒い髪", confirmed: false }] as unknown as Character["changes"],
      }),
    });
    const outcome = await run(store, fakeAi([["白い髪", answer({ characters: [person({ name: "ミナト", appearance: "白い髪", evidence: "ミナトは白い髪になっていた" })] })]]));
    const proposal = named(outcome, "ミナト");
    expect(proposal.replaces).toEqual([expect.objectContaining({ label: "外見", before: "黒い髪", after: "白い髪" })]);
    expect(proposal.preselected).toBe(false);
    expect(proposal.blocked).toBeUndefined();
  });

  it("今ある関係が1つにまとまって消えるなら、足すだけとは数えず、初めから選ばない", async () => {
    // 本体は、敬称ちがいの同じ相手（ばあさん・おばあさん）の同じ関係を1つにまとめる
    const relation = (name: string) => ({ name, relation: "祖母" });
    const of = async (names: string[]) =>
      named(await run(storeWith({ [MINATO]: minato({ relations: names.map(relation), appearedChapters: [1] } as unknown as Partial<Character>) }), fakeAi([["銀色の髪", answer({ characters: [person({ name: "ミナト", relations: [{ name: "トウジ", relation: "友人" }], evidence: "ミナトは灯台の階段を上がった" })] })]])), "ミナト");
    const merged = await of(["ばあさん", "おばあさん"]);
    expect(merged.replaces.map((change) => change.label)).toEqual(["関係"]);
    expect(merged.preselected).toBe(false);
    const added = await of(["ばあさん"]);
    expect(added.changes.map((change) => change.label)).toContain("関係");
    expect(added.preselected).toBe(true);
  });

  it("書く直前の検め：作者だけの欄が変わった記録は、書かずに訳を返す", async () => {
    const store = storeWith({ [MINATO]: minato({ ...authored, appearedChapters: [1] }) });
    const proposal = named(await run(store), "ミナト");
    const before = dec(store.peek(MINATO)!);
    for (const [broken, label] of [
      [{ authorNotes: "" }, "作者メモ"],
      [{ exportNote: "別の一言" }, "資料用の補足"],
      [{ customFields: {} }, "作者が足した項目"],
      [{ name: "別の名" }, "名前"],
      [{ autoGenerated: false }, "作者の印"],
      [{ isProtagonist: true }, "主人公の印"],
      [{ appearedChapters: [] }, "登場話"],
      [{ summary: null }, "summary"],
    ] as const) {
      const result = await write(store, [{ ...proposal, record: { ...proposal.record, ...broken } as Character }], [proposal.key]);
      expect(result.written, label).toEqual([]);
      expect(result.refused[0]!.reason, label).toContain(label);
      expect(dec(store.peek(MINATO)!), label).toBe(before);
    }
  });

  it("まとめた性格を使うかは、作者だけが決める。印が付いても外れても見つける", () => {
    const before = { ...emptyCharacter("char_001", "ミナト"), personalitySummaryUse: "declined" } as Character;
    expect(authorDataTouched(before, { ...before, personalitySummaryUse: undefined } as Character)).toEqual(["まとめた性格を使うか"]);
    const { personalitySummaryUse: _dropped, ...without } = before as unknown as Record<string, unknown>;
    expect(authorDataTouched(before, without as unknown as Character)).toEqual(["まとめた性格を使うか"]);
  });

  it("容姿の細目は、1つでも空になれば見つける。埋まる・言い換わるだけなら通す", () => {
    const physical = { age: null, height: null, build: null, hair: "銀色", eyes: "青", skin: null, distinctive: null, clothing: null };
    const before = { ...emptyCharacter("char_001", "ミナト"), physical } as unknown as Character;
    for (const after of [null, undefined, { ...physical, hair: null }, { ...physical, eyes: " " }]) {
      expect(authorDataTouched(before, { ...before, physical: after } as unknown as Character), JSON.stringify(after)).toEqual(["容姿の細目"]);
    }
    expect(authorDataTouched(before, { ...before, physical: { ...physical, build: "細身" } } as unknown as Character)).toEqual([]);
    expect(authorDataTouched({ ...before, physical: null } as Character, before)).toEqual([]);
  });

  it("容姿の細目の入った資料に、読み書きの道を全部通して足しても、細目は残る。書く前の中身も退避に残る", async () => {
    const physical = { age: null, height: null, build: null, hair: "銀色", eyes: "青", skin: null, distinctive: null, clothing: null };
    const original = minato({ physical, appearedChapters: [] } as unknown as Partial<Character>);
    const store = storeWith({ [MINATO]: original });
    const outcome = await run(store);
    const result = await write(store, outcome.proposals, [named(outcome, "ミナト").key]);
    expect(result.refused).toEqual([]);
    expect(JSON.parse(dec(store.peek(MINATO)!))).toMatchObject({ physical, appearance: "銀色の髪" });
    // 今ある資料に書く前の中身（D0385 の説明「元の内容のバックアップを残す」）
    const recovery = `${SET}/characters/.novelai-recovery`;
    const kept = (await store.listFiles(recovery)).map((name) => dec(store.peek(`${recovery}/${name}`)!));
    expect(kept).toContain(original);
  });

  it("性格のまとめの欄（統合 1.39.0）がある資料は、欄を落とさずに書く", async () => {
    const personalitySummary = { text: "静かで頑固", throughChapter: 1, materialKey: "a1", sourceKeys: ["b1"], model: "gemma4:26b", promptVersion: "1" };
    const original = json({ ...JSON.parse(minato({ appearedChapters: [] })), personalitySummary, personalitySummaryUse: "declined" });
    const store = storeWith({ [MINATO]: original });
    const outcome = await run(store);
    const result = await write(store, outcome.proposals, [named(outcome, "ミナト").key]);
    const after = JSON.parse(dec(store.peek(MINATO)!)) as Record<string, unknown>;
    expect(after).toMatchObject({ personalitySummary, personalitySummaryUse: "declined" });
    expect(result.written).toHaveLength(1);
  });

  it("作者が固定した呼び名・位置関係が変わった記録も見つける", () => {
    const base = emptyLocation("loc_001", "港町");
    const relation = { kind: "adjacent" as const, target: "灯台", targetId: null, value: null, chapters: [1], evidence: null, authorLocked: true };
    const before: Location = { ...base, relations: [relation] };
    expect(authorDataTouched(before, { ...before, relations: [relation, { ...relation, target: "岬", authorLocked: false }] })).toEqual([]);
    expect(authorDataTouched(before, { ...before, relations: [{ ...relation, chapters: [1, 2] }] })).toEqual(["固定した位置関係"]);
    const person = { ...emptyCharacter("char_001", "ミナト"), addressTerms: [{ targetName: "トウジ", forms: [], authorLocked: true }] } as unknown as Character;
    expect(authorDataTouched(person, { ...person, addressTerms: [] })).toEqual(["固定した呼び名"]);
  });

  it("読めない資料が1件でもあれば、AI を呼ぶ前に止める。書く前にも見る", async () => {
    const broken = { [`${SET}/locations/loc_009_灯台.json`]: "{ 壊れた" };
    await expect(prepare(storeWith(broken))).rejects.toThrow("読み込めない設定資料があるため、抽出しません：locations/loc_009_灯台.json");
    // 番号の決め方を渡し、在る資料への追加も選ぶ（渡さないと、この守りが無くても新しい資料は書かれない）
    const store = storeWith({ [MINATO]: minato({}) });
    const outcome = await run(store);
    store.putExternally(`${SET}/locations/loc_009_灯台.json`, enc("{ 壊れた"));
    const result = await write(store, outcome.proposals, outcome.proposals.map((proposal) => proposal.key), testId);
    expect(result.written).toEqual([]);
    expect(result.notice).toContain("何も保存していません");
    expect(await filesIn(store, "characters")).toEqual(["char_001_ミナト.json"]);
    expect(dec(store.peek(MINATO)!)).toBe(minato({}));
  });

  it("パソコンで承認待ちの案がある人物は、選べない印を付け、選んでも書かない", async () => {
    const waiting = { [`${ROOT}/.aiwriter/pending-characters/char_001.json`]: minato({ summary: "承認待ちの案" }) };
    const store = storeWith({ [MINATO]: minato({}), ...waiting });
    const outcome = await run(store);
    const proposal = named(outcome, "ミナト");
    expect(proposal.blocked).toContain("承認待ち");
    expect(proposal.preselected).toBe(false);
    const before = dec(store.peek(MINATO)!);
    const result = await write(store, outcome.proposals, [proposal.key]);
    expect(result.refused[0]!.reason).toContain("承認待ち");
    expect(dec(store.peek(MINATO)!)).toBe(before);
    // 読めない案も、ファイルの名前から同じ人物とみて書かない
    const unreadable = storeWith({ [MINATO]: minato({}), [`${ROOT}/.aiwriter/pending-characters/char_001.json`]: "{ 壊れた" });
    expect(named(await run(unreadable), "ミナト").blocked).toContain("承認待ち");
  });
});

describe("書く：作者が選んだ分だけ", () => {
  it("番号の決め方を渡さなければ、新しい資料は1件も作らない。在る資料に足す物は書ける", async () => {
    const store = storeWith({ [MINATO]: minato({}) });
    const outcome = await run(store);
    const result = await write(store, outcome.proposals, outcome.proposals.map((proposal) => proposal.key));
    expect(result.written.map((entry) => entry.path)).toEqual([MINATO]);
    expect(result.refused).toHaveLength(5);
    expect(new Set(result.refused.map((entry) => entry.reason))).toEqual(new Set([NEW_RECORDS_WAITING_TEXT]));
    expect(await filesIn(store, "characters")).toEqual(["char_001_ミナト.json"]);
    for (const directory of ["abilities", "organizations", "locations", "world"]) expect(await filesIn(store, directory), directory).toEqual([]);
  });

  it("選んだ物だけを、本体と同じ名前と形で新しく作る。選ばなければ何も書かない", async () => {
    const store = storeWith();
    const outcome = await run(store);
    expect((await write(store, outcome.proposals, [])).notice).toBe("資料に追加する項目を選んでください");
    const result = await write(store, outcome.proposals, [named(outcome, "ミナト").key, named(outcome, "港町").key], testId);
    expect(result.notice).toBe("2件を設定資料に追加しました");
    expect(await filesIn(store, "characters")).toEqual(["char_501_ミナト.json"]);
    expect(await filesIn(store, "locations")).toEqual(["loc_501_港町.json"]);
    expect(await filesIn(store, "organizations")).toEqual([]);
    const text = dec(store.peek(`${SET}/characters/char_501_ミナト.json`)!);
    expect(text.endsWith("}\n")).toBe(true);
    expect(parseCharacter(JSON.parse(text))).toMatchObject({ id: "char_501", name: "ミナト", appearance: "銀色の髪", autoGenerated: true, updatedAt: NOW });
  });

  it("新しい番号は、本体と同じく在る番号の最大＋1。頼んだあとに増えた資料の番号とも重ならない", async () => {
    const store = storeWith({ [`${SET}/characters/char_007_灯.json`]: json(emptyCharacter("char_007", "灯")) });
    const outcome = await run(store);
    // 頼んでいるあいだに、同期で1人増えた
    store.putExternally(`${SET}/characters/char_012_船頭.json`, enc(json(emptyCharacter("char_012", "船頭"))));
    const result = await write(store, outcome.proposals, outcome.proposals.map((proposal) => proposal.key), newRecordId);
    expect(result.refused).toEqual([]);
    expect(await filesIn(store, "characters")).toEqual(expect.arrayContaining(["char_013_ミナト.json", "char_014_トウジ.json"]));
    expect(await filesIn(store, "locations")).toEqual(["loc_001_港町.json"]);
    expect((JSON.parse(dec(store.peek(`${SET}/characters/char_013_ミナト.json`)!)) as Character).id).toBe("char_013");
  });

  it("頼んだあとに外で変わった資料・消えた資料には書かない", async () => {
    const store = storeWith({ [MINATO]: minato({}) });
    const outcome = await run(store);
    const changed = minato({ summary: "パソコンで直した紹介", autoGenerated: false });
    store.putExternally(MINATO, enc(changed));
    const result = await write(store, outcome.proposals, [named(outcome, "ミナト").key]);
    expect(result.refused[0]!.reason).toContain("変わった");
    expect(dec(store.peek(MINATO)!)).toBe(changed);
    await store.deleteFile(MINATO);
    expect((await write(store, outcome.proposals, [named(outcome, "ミナト").key])).written).toEqual([]);
    expect(store.peek(MINATO)).toBeUndefined();
  });

  it("同じ番号・同じ名前の資料が後からできていれば、新しく作らない", async () => {
    const store = storeWith();
    const outcome = await run(store);
    const other = json(emptyCharacter("char_001", "別の人"));
    store.putExternally(`${SET}/characters/char_001_別の人.json`, enc(other));
    store.putExternally(`${SET}/characters/char_009_トウジ.json`, enc(json({ ...emptyCharacter("char_009", "東次"), aliases: ["トウジ"] })));
    const result = await write(store, outcome.proposals, [named(outcome, "ミナト").key, named(outcome, "トウジ").key], () => "char_001");
    expect(result.written).toEqual([]);
    expect(result.refused.map((entry) => entry.reason)).toEqual([expect.stringContaining("同じ番号"), expect.stringContaining("同じ名前")]);
    expect(dec(store.peek(`${SET}/characters/char_001_別の人.json`)!)).toBe(other);
    // 答えは残っているので、AI に頼まずに一覧を作り直せる
    const ai = fakeAi();
    const again = await runExtract(await prepare(store), ai.call, { answers: outcome.answers });
    expect(ai.seen).toHaveLength(0);
    expect(named(again, "ミナト").status).toBe("new");
    expect(named(again, "東次").status).toBe("update");
  });

  it("モバイル版の知らない欄は消さない（残して書くか、書かずに断る）", async () => {
    const text = json({ ...emptyCharacter("char_001", "ミナト"), futureField: "新しい版の欄" });
    const store = storeWith({ [MINATO]: text });
    const outcome = await run(store);
    await write(store, outcome.proposals, [named(outcome, "ミナト").key]);
    expect(dec(store.peek(MINATO)!)).toContain("新しい版の欄");
    // 形の版が新しい資料には書かない
    const newer = json({ ...emptyCharacter("char_001", "ミナト"), schemaVersion: "9.0" });
    const later = storeWith({ [MINATO]: newer });
    const next = await run(later);
    const result = await write(later, next.proposals, [named(next, "ミナト").key]);
    expect(result.refused[0]!.reason).toContain("形式 9.0");
    expect(dec(later.peek(MINATO)!)).toBe(newer);
  });

  it("選ばなかった場所を指す番号は書かない（相手の名前は残す）", async () => {
    const text = "　灯台は港町に隣り合っている。\n";
    const store = storeWith({ [`${ROOT}/本文/第1話 灯台.txt`]: long(text), [`${ROOT}/本文/第2話 港町.txt`]: null });
    const quote = "灯台は港町に隣り合っている";
    const places = answer({
      locations: [
        { name: "灯台", evidence: quote, relations: [{ target: "港町", kind: "adjacent", value: null, evidence: quote }] },
        { name: "港町", evidence: quote },
      ],
    });
    const outcome = await run(store, fakeAi([["灯台は港町", places]]));
    const light = named(outcome, "灯台");
    expect((light.record as Location).relations?.[0]).toMatchObject({ target: "港町", targetId: named(outcome, "港町").record.id });
    await write(store, outcome.proposals, [light.key], testId);
    const targetOf = (memory: MemoryFileStore) => (JSON.parse(dec(memory.peek(`${SET}/locations/loc_501_灯台.json`)!)) as Location).relations?.[0];
    expect(targetOf(store)).toMatchObject({ target: "港町", targetId: null });
    // 両方選べば、決めた番号で指し合う
    const both = storeWith({ [`${ROOT}/本文/第1話 灯台.txt`]: long(text), [`${ROOT}/本文/第2話 港町.txt`]: null });
    const next = await run(both, fakeAi([["灯台は港町", places]]));
    await write(both, next.proposals, next.proposals.map((proposal) => proposal.key), testId);
    expect(targetOf(both)).toMatchObject({ target: "港町", targetId: "loc_502" });
  });
});
