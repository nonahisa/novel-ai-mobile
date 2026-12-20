import { describe, expect, it } from "vitest";
import { noteFocusRange } from "../src/app/noteTab";
import { addProposals, parseProposals, proposalId, readProposals } from "../src/app/typoProposals";
import { planEpisode } from "../src/platform/applyBulk";
import { applyOutcomeText, applyProposal } from "../src/platform/applyProposal";
import { placeDetectedProposal, readEditorProposals } from "../src/platform/editorProposals";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { notationFindings, scanNotation } from "../src/platform/notationCheck";
import { AMBIGUOUS_AI_REASON, applyFindingCarrying, shownOriginal } from "../src/platform/sameLine";
import { checkEpisodeTypos } from "../src/platform/typoCheck";
import { DEFAULT_MEMO_MARKERS, LineEditJournal } from "../src/shared";

/**
 * **見つけたときの行の文（`lineAtDetection`）を、原文・語の位置と一緒に運ぶ**（本体 1.17.3。1.24.4 の取り込み。引継ぎ書 343章）。
 * 同じ語が行に2つ以上ある指摘は、作者が手で1つ直したあとの行で、窓と同じ字が次の語の所に残ることがある。行が一字でも
 * 違えば当てない。任意の欄なので、落としても型検査では見つからない。作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const LINE = "よい。よい。";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const before = () => new Date(Date.now() - 5_000).toISOString();
let seq = 0;
async function setup(body: string) {
  seq += 1;
  const store = new MemoryFileStore();
  const path = `${ROOT}/本文/第${seq}話 見つけたときの行.txt`;
  await store.createDirectory(`${ROOT}/本文`);
  await store.writeFile(path, encoder.encode(body), { mode: "create" });
  return { store, path, read: async () => decoder.decode(await store.readFile(path)) };
}
/** 1つめの「よい」。窓は「よい」だけで足りる（行の中で最初に見つかる） */
const first = (path: string) => ({ path, line: 1, original: "よい", target: "よい", suggestion: "良い", reason: "試し", confidence: "high" as const, at: before(), lineAtDetection: LINE });

describe("当てる計算", () => {
  it("作者が1つめを手で直したあとは、2つめへ当てずに断る（欄が無いと2つめが替わる）", async () => {
    const { store, path, read } = await setup("良い。よい。\n");
    expect(await applyProposal(store, first(path))).toEqual({ kind: "stale" });
    expect(await read()).toBe("良い。よい。\n");
    const { lineAtDetection: _line, ...old } = first(path);
    expect(await applyProposal(store, old)).toEqual({ kind: "applied" });
    expect(await read()).toBe("良い。良い。\n");
  });

  it("アプリの中で同じ行の別の所を採ったなら、行の文も付け替えて当てる（続けて2回）", async () => {
    const { store, path, read } = await setup("姉と兄。よい。よい。\n");
    const line = "姉と兄。よい。よい。";
    const of = (target: string, suggestion: string) => ({ ...first(path), original: target, target, suggestion, lineAtDetection: line });
    const [sister, brother, good] = [of("姉", "妹"), of("兄", "弟"), of("よい", "良い")];
    for (const item of [sister, brother, good]) expect(await applyProposal(store, item)).toEqual({ kind: "applied" });
    expect(await read()).toBe("妹と弟。良い。よい。\n");
  });

  it("電話の全画面の蛍光ペンも、付け替えた行で照らす。手で直した行では、次の同じ語を指さない", async () => {
    const text = "良い。よい。\n";
    const item = { ...first("手で直した話.txt"), root: ROOT, id: "x" };
    expect(shownOriginal(item.path, item, item.at, text, new LineEditJournal())).toEqual({ original: "よい", lineAtDetection: LINE });
    expect(noteFocusRange(text, { kind: "ai", line: 1, proposal: item } as never, item.path, DEFAULT_MEMO_MARKERS)).toEqual({ line: 1, start: 0, end: 6 });
  });

  it("まとめて採る：同じ行の2つとも、それぞれの所が替わる", () => {
    const base = { path: "a.txt", line: 1, target: "よい", suggestion: "良い", at: before(), lineText: LINE };
    const plan = planEpisode("a.txt", `${LINE}\n`, [
      { ...base, id: "1", original: "よい", lineAtDetection: LINE },
      { ...base, id: "2", original: LINE, targetOffset: 3 },
    ]);
    expect(plan.left).toEqual([]);
    expect(plan.text).toBe("良い。良い。\n");
    const stale = planEpisode("a.txt", `${LINE}\n`, [{ ...base, id: "1", original: "よい", lineAtDetection: "よい。よい。よい。" }]);
    expect(stale.left).toEqual([{ id: "1", reason: "changed" }]);
  });
});

describe("どの語か決められない AI の指摘（位置が -1）", () => {
  const TEXT = "わたしわ行く。\n";
  const answer = JSON.stringify({ issues: [{ line: 1, original: "わたしわ行く。", target: "わ", suggestion: "は", reason: "助詞", confidence: "high" }] });

  it("並べるが、［採る］を押しても当てずに残し、理由を出す（前は最初の「わ」が替わり「はたしわ」になった）", async () => {
    const { store, path, read } = await setup(TEXT);
    const { findings } = await checkEpisodeTypos({ path, text: TEXT, memoMarkers: DEFAULT_MEMO_MARKERS, properNouns: [] }, async () => answer);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ target: "わ", targetOffset: -1 });
    const outcome = await applyProposal(store, { ...findings[0]!, at: before() });
    expect(outcome).toEqual({ kind: "unsureTarget" });
    expect(applyOutcomeText(outcome)).toBe(AMBIGUOUS_AI_REASON);
    expect(await read()).toBe(TEXT);
    expect(applyFindingCarrying(path, findings[0]!, undefined, TEXT, new LineEditJournal())).toEqual({ kind: "unsureTarget" });
  });

  it("番号は、位置の無い指摘と同じ（-1 は位置ではない。前に見送った指摘が別の番号でまた並ばない）", () => {
    const item = { path: "a.txt", line: 1, target: "わ", suggestion: "は" };
    expect(proposalId({ ...item, targetOffset: -1 })).toBe(proposalId(item));
    expect(proposalId({ ...item, targetOffset: 3 })).not.toBe(proposalId(item));
  });
});

describe("見つける所・覚える所・提案として置く所", () => {
  it("表記ゆれ：同じ語が並ぶ行の指摘だけが、行の文を持つ", async () => {
    const { store } = await setup("よい。よい。\nよい風。\n良い灯り。\n");
    await store.writeFile(`${ROOT}/.aiwriter/config.json`, encoder.encode(JSON.stringify({ workTitle: ROOT })), { mode: "create" }).catch(() => undefined);
    const scan = await scanNotation(store, ROOT, new Set());
    const group = scan.groups.find((item) => item.forms.some((form) => form.surface === "よい"))!;
    const { findings } = notationFindings(scan.groups, new Map([[group.key, "良い"]]));
    // 1行目の2件は、窓なら行の文を、行ぜんたいなら語の位置を持つ（どちらかは必ず持つ）。2行目は今までどおり何も付かない
    expect(findings.filter((item) => item.line === 1).map((item) => (item.targetOffset === undefined ? item.lineAtDetection : item.targetOffset))).toEqual([LINE, LINE]);
    expect(findings.filter((item) => item.line === 2).map((item) => [item.lineAtDetection, item.targetOffset])).toEqual([[undefined, undefined]]);
  });

  it("端末に覚えて読み直しても残る。形の壊れた欄の指摘は読まない", () => {
    const item = first("a.txt");
    const list = addProposals([], ROOT, [item]);
    expect(parseProposals(JSON.stringify(list))[0]!.lineAtDetection).toBe(LINE);
    expect(parseProposals(JSON.stringify([{ ...list[0], lineAtDetection: 3 }]))).toEqual([]);
    expect(readProposals({ getItem: () => JSON.stringify(list) })).toHaveLength(1);
  });

  it("編集部の作品：「よい。よい。」の1つめと2つめを置くと、台帳に2件とも残る。同じものをもう一度置いても増えない", async () => {
    const { store, path } = await setup("よい。よい。\n");
    const place = (finding: object) => placeDetectedProposal({ store, workRoot: ROOT, path, finding: { ...first(path), ...finding }, kind: "notation", editor: "henshu-test" });
    await place({ original: "よい" });
    await place({ original: "。よい" });
    await place({ original: "よい" });
    const views = await readEditorProposals(store, ROOT);
    expect(views.map((view) => view.original).sort()).toEqual(["。よい", "よい"]);
    expect(new Set(views.map((view) => view.id)).size).toBe(2);
    expect(views.every((view) => view.lineText === LINE)).toBe(true);
  });

  it("編集部の作品：見つけたあとで行が変わっていたら、届いたときの行の手がかりを付けない", async () => {
    const { store, path } = await setup("良い。よい。\n");
    await placeDetectedProposal({ store, workRoot: ROOT, path, finding: first(path), kind: "notation", editor: "henshu-test" });
    expect((await readEditorProposals(store, ROOT))[0]!.lineText).toBeUndefined();
  });
});
