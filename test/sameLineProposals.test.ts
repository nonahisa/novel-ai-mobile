import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { applyOutcomeText, applyProposal } from "../src/platform/applyProposal";
import { EDITOR_PROPOSALS_PATH, acceptEditorProposalInFile, placeDetectedProposal, readEditorProposals } from "../src/platform/editorProposals";
import { noteFocusRange } from "../src/app/noteTab";
import { SAME_LINE_OVERLAP_REASON, acceptProposalCarrying, applyFindingCarrying, lineNow, recordLineChange, withOnlyLine } from "../src/platform/sameLine";
import { addProposals, followLineText, followRemovedLines, parseProposals, renderProposalItem, replaceEpisodeProposals } from "../src/app/typoProposals";
import { DEFAULT_MEMO_MARKERS, LineEditJournal, parseProposalLines } from "../src/shared";

/**
 * **同じ行に指摘・提案が2件あるとき、片方を採っても、もう片方が当たる**（2026-12-08 AQUOS の実機：編集者の提案「姉→兄」を
 * 採ったら、同じ行の AI の指摘「がが→が」が外れ、本文に「がが」が残った。作者の答え「本体と合わせて直す」。引継ぎ書 281章・285章）。
 * 決まりは本体の `core/lineEditJournal.ts`（当てた1行の書き換えを起動のあいだ控え、位置から計算して付け替える。探し直さない）。
 * 作品は作り物だけ。控えはテストのあいだ共有なので、テストごとに別の話を使う
 */
const ROOT = "灯台守_確認用";
const BODY = "姉から手紙がが届いた。\n霧が出た。\n";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** 指摘・提案の時刻（当てるより少し前） */
const before = () => new Date(Date.now() - 5_000).toISOString();

let seq = 0;
async function setup(body = BODY): Promise<{ store: MemoryFileStore; path: string; read: () => Promise<string> }> {
  seq += 1;
  const store = new MemoryFileStore();
  const path = `${ROOT}/本文/第${seq}話 同じ行.txt`;
  await store.createDirectory(`${ROOT}/本文`);
  await store.writeFile(path, encoder.encode(body), { mode: "create" });
  return { store, path, read: async () => decoder.decode(await store.readFile(path)) };
}
const ai = (path: string, target: string, suggestion: string, original = "姉から手紙がが届いた。") => ({
  path,
  line: 1,
  original,
  target,
  suggestion,
  reason: "試し",
  confidence: "high" as const,
  at: before(),
});
const editor = (target: string, suggestion: string, original = "姉から手紙がが届いた。") => ({ line: 1, original, target, suggestion, time: before() });

describe("同じ行の2件（ファイルへ当てる道：下のタブ・電話の全画面）", () => {
  it("編集者の提案を採ったあと、同じ行の AI の指摘が当たる（AQUOS で起きた組）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await read()).toBe("兄から手紙が届いた。\n霧が出た。\n");
  });

  it("AI の指摘を採ったあと、同じ行の編集者の提案が採れる", async () => {
    const { store, path, read } = await setup();
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await read()).toBe("兄から手紙が届いた。\n霧が出た。\n");
  });

  it("AI の指摘を採ったあと、同じ行のもう1つの AI の指摘が当たる", async () => {
    const { store, path, read } = await setup();
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await applyProposal(store, ai(path, "届いた", "着いた"))).toEqual({ kind: "applied" });
    expect(await read()).toBe("姉から手紙が着いた。\n霧が出た。\n");
  });

  it("編集者の提案を採ったあと、同じ行のもう1つの編集者の提案が採れる", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await acceptEditorProposalInFile(store, path, editor("届いた", "着いた"), ROOT)).toBe("applied");
    expect(await read()).toBe("兄から手紙がが着いた。\n霧が出た。\n");
  });

  it("3件続けても当たる（付け替えを重ねる）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await applyProposal(store, ai(path, "届いた", "着いた"))).toEqual({ kind: "applied" });
    expect(await read()).toBe("兄から手紙が着いた。\n霧が出た。\n");
  });
});

describe("原稿を壊さない側の決まり", () => {
  it("2つの直しが重なるときは、当てずに残す（「姉→兄」のあとの「姉から→姉より」）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    expect(await applyProposal(store, ai(path, "姉から", "姉より"))).toEqual({ kind: "overlap" });
    expect(await acceptEditorProposalInFile(store, path, editor("姉から", "姉より"), ROOT)).toBe("overlap");
    expect(await read()).toBe("兄から手紙がが届いた。\n霧が出た。\n");
    expect(applyOutcomeText({ kind: "overlap" })).toBe(SAME_LINE_OVERLAP_REASON);
  });

  // 4つの枝のうち、外れると別の字を書き換えるのはここだけ：原文は行に在るが、先に採った直しで前に同じ句ができている
  it("原文がまだ在っても、先に採った直しで前に同じ句ができていたら、当てない（1つ目の「姉は」へ当てない）", async () => {
    const TWO = "兄は来た。姉は言う。\n霧が出た。\n";
    const { store, path, read } = await setup(TWO);
    expect(await acceptEditorProposalInFile(store, path, editor("兄", "姉", "兄は来た。"), ROOT)).toBe("applied");
    expect(await read()).toBe("姉は来た。姉は言う。\n霧が出た。\n");
    // 覚えたときの「姉は」は2つ目。いまは1つ目にも同じ句があり、最初に見つかるのは1つ目
    expect(await applyProposal(store, ai(path, "姉", "妹", "姉は"))).toEqual({ kind: "overlap" });
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "妹", "姉は"), ROOT)).toBe("overlap");
    expect(await read()).toBe("姉は来た。姉は言う。\n霧が出た。\n");
  });

  it("片方を採ったあと、作者が手でその行を直していたら、付け替えない（今までどおり外れる）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    await store.writeFile(path, encoder.encode("兄からの手紙がが届いた。\n霧が出た。\n"), { mode: "overwrite" });
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "stale" });
    expect(await read()).toBe("兄からの手紙がが届いた。\n霧が出た。\n");
  });

  it("覚えた時刻の無い AI の指摘（前のバージョンで覚えたもの）は付け替えない", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    const { at: _at, ...old } = ai(path, "がが", "が");
    expect(await applyProposal(store, old)).toEqual({ kind: "stale" });
    expect(await read()).toBe("兄から手紙がが届いた。\n霧が出た。\n");
  });

  it("採ったあとに覚えた指摘は、前の控えをたどらない（いまの本文の原文でそのまま当たる）", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, editor("姉", "兄"), ROOT)).toBe("applied");
    const later = { ...ai(path, "がが", "が", "兄から手紙がが届いた。"), at: new Date(Date.now() + 5_000).toISOString() };
    expect(await applyProposal(store, later)).toEqual({ kind: "applied" });
    expect(await read()).toBe("兄から手紙が届いた。\n霧が出た。\n");
  });

  it("書けなかった直しは控えない（次の指摘は、いまの本文でそのまま照らす）", async () => {
    const { store, path, read } = await setup("<<<<<<< HEAD\n姉から手紙がが届いた。\n");
    expect(await applyProposal(store, { ...ai(path, "がが", "が"), line: 2 })).toEqual({ kind: "conflict" });
    expect(await read()).toBe("<<<<<<< HEAD\n姉から手紙がが届いた。\n");
  });

  it("別の行の直しは響かない", async () => {
    const { store, path, read } = await setup();
    expect(await acceptEditorProposalInFile(store, path, { line: 2, original: "霧が出た。", target: "霧", suggestion: "靄", time: before() }, ROOT)).toBe("applied");
    expect(await applyProposal(store, ai(path, "がが", "が"))).toEqual({ kind: "applied" });
    expect(await read()).toBe("姉から手紙が届いた。\n靄が出た。\n");
  });
});

describe("当てる計算（原稿の板も同じ部品を通る）", () => {
  const TEXT = "霧が出た。\n姉から手紙がが届いた。\n";
  const finding = (target: string, suggestion: string) => ({ line: 2, original: "姉から手紙がが届いた。", target, suggestion });

  it("当てた位置は全文の中の位置で返す（2行目より下でもカーソルがずれない）", () => {
    const journal = new LineEditJournal();
    const applied = applyFindingCarrying("作品/本文/板.txt", finding("がが", "が"), before(), TEXT, journal);
    expect(applied).toMatchObject({ kind: "applied", text: "霧が出た。\n姉から手紙が届いた。\n", offset: "霧が出た。\n姉から手紙".length });
    if (applied.kind !== "applied") return;
    expect(applied.change).toEqual({ alone: true, line: 2, lineBefore: "姉から手紙がが届いた。", edit: { at: 5, removed: "がが", inserted: "が" } });
  });

  it("欄へ入れたあとに控えると、同じ行の編集者の提案が付け替えで当たる（板で AI の指摘 → 編集者の提案）", () => {
    const journal = new LineEditJournal();
    const first = applyFindingCarrying("作品/本文/板.txt", finding("がが", "が"), before(), TEXT, journal);
    if (first.kind !== "applied") throw new Error("1件目が当たらない");
    // 控える前は、今までどおり見つからない
    expect(acceptProposalCarrying("作品/本文/板.txt", finding("姉", "兄"), before(), first.text, DEFAULT_MEMO_MARKERS, journal)).toEqual({ kind: "stale" });
    recordLineChange("作品/本文/板.txt", first.change, journal);
    expect(acceptProposalCarrying("作品/本文/板.txt", finding("姉", "兄"), before(), first.text, DEFAULT_MEMO_MARKERS, journal)).toMatchObject({ kind: "applied", text: "霧が出た。\n兄から手紙が届いた。\n" });
  });

  it("道の字の形が違っても（iOS の置き場は NFD、台帳は NFC）、同じ話として控えを引く", () => {
    const journal = new LineEditJournal();
    const nfc = "作品/本文/第1話 ガラスの灯台.txt".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(nfd).not.toBe(nfc);
    const first = applyFindingCarrying(nfd, finding("がが", "が"), before(), TEXT, journal);
    if (first.kind !== "applied") throw new Error("1件目が当たらない");
    recordLineChange(nfd, first.change, journal);
    expect(acceptProposalCarrying(nfc, finding("姉", "兄"), before(), first.text, DEFAULT_MEMO_MARKERS, journal)).toMatchObject({ kind: "applied" });
  });
});

describe("AI の指摘の覚え", () => {
  it("覚えるときに時刻を付ける。前のバージョンの覚え（時刻なし）も読める。時刻が字でない覚えは読まない", () => {
    const now = new Date("2026-12-09T01:00:00.000Z");
    const found = { path: "作品/本文/第1話.txt", line: 1, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high" as const };
    const added = addProposals([], "作品", [found], "typo", now);
    expect(added[0]).toMatchObject({ at: "2026-12-09T01:00:00.000Z" });
    expect(replaceEpisodeProposals([], "作品", found.path, [found], "typo", now)[0]).toMatchObject({ at: "2026-12-09T01:00:00.000Z" });
    const { at: _at, ...old } = added[0]!;
    expect(parseProposals(JSON.stringify([old, added[0]]))).toHaveLength(2);
    expect(parseProposals(JSON.stringify([{ ...old, at: 123 }]))).toHaveLength(0);
  });
});

/**
 * **同じ語が1行に並ぶとき、指摘が指す語の位置（`targetOffset`）を落とさずに運ぶ**（本体 1.17.2。引継ぎ書 315章）。
 * 位置のある指摘は、原文が行ぜんたい。落とすと、最初に出る同じ語を替えてしまう
 */
describe("同じ語が並ぶ行（「よい、よい、よい」）", () => {
  const LINE = "よい、よい、よい";
  const BODY3 = `${LINE}\n霧が出た。\n`;
  const at = (column: number) => ({ ...editor("よい", "良い", LINE), targetOffset: column });
  const aiAt = (path: string, column: number) => ({ ...ai(path, "よい", "良い", LINE), targetOffset: column });

  it("編集者の提案：3つめを指す提案は、3つめだけを替える", async () => {
    const { store, path, read } = await setup(BODY3);
    expect(await acceptEditorProposalInFile(store, path, at(6), ROOT)).toBe("applied");
    expect(await read()).toBe("よい、よい、良い\n霧が出た。\n");
  });

  it("どの順に続けて採っても、それぞれの語が替わる（原文と位置を一緒に付け替える）", async () => {
    for (const order of [[0, 3, 6], [6, 3, 0], [3, 6, 0], [3, 0, 6]]) {
      const { store, path, read } = await setup(BODY3);
      const items = order.map((column) => [column, at(column), aiAt(path, column)] as const);
      let shown = LINE;
      for (const [index, [column, proposal, finding]] of items.entries()) {
        // 編集者の提案と AI の指摘を交ぜる（控えは1つを分け合う）
        if (index % 2 === 0) expect(await acceptEditorProposalInFile(store, path, proposal, ROOT)).toBe("applied");
        else expect(await applyProposal(store, finding)).toEqual({ kind: "applied" });
        shown = shown.slice(0, column) + "良い" + shown.slice(column + 2);
        expect((await read()).split("\n")[0]).toBe(shown);
      }
    }
  });

  it("手前の直しで字数が変わっても、位置は替えたぶんだけずれる", async () => {
    const { store, path, read } = await setup(BODY3);
    expect(await applyProposal(store, { ...aiAt(path, 0), suggestion: "とても良い" })).toEqual({ kind: "applied" });
    expect(await acceptEditorProposalInFile(store, path, at(6), ROOT)).toBe("applied");
    expect((await read()).split("\n")[0]).toBe("とても良い、よい、良い");
  });

  it("作者が手で行を直していたら、残った同じ語へは当てない", async () => {
    const { store, path, read } = await setup("よい、とてもよい、よい\n霧が出た。\n");
    expect(await acceptEditorProposalInFile(store, path, at(6), ROOT)).toBe("stale");
    expect(await applyProposal(store, aiAt(path, 6))).toEqual({ kind: "stale" });
    expect((await read()).split("\n")[0]).toBe("よい、とてもよい、よい");
  });

  it("位置が読めない提案（-1・語の無い位置）は、最初の語へ倒さずに断る。古い版が位置を落とした行も", async () => {
    const { store, path, read } = await setup(BODY3);
    for (const column of [-1, 1, 99]) expect(await acceptEditorProposalInFile(store, path, at(column), ROOT)).toBe("unsure");
    const lost = parseProposalLines(JSON.stringify({ kind: "proposal", id: "p1", time: before(), proposer: "a", file: "本文/x.txt", line: 1, original: LINE, target: "（新しいバージョンで開いてください）", suggestion: "良い", reason: "", category: "表記ゆれ" }));
    expect(lost).toHaveLength(1);
    expect(await acceptEditorProposalInFile(store, path, lost[0] as never, ROOT)).toBe("unsure");
    expect((await read()).split("\n")[0]).toBe(LINE);
  });

  it("全画面の蛍光ペンは、採れば替わる語を光らせる（付け替えたあとも）", async () => {
    const { store, path, read } = await setup(BODY3);
    const row = (kind: "ai" | "editor", column: number) => ({ kind, line: 1, proposal: kind === "ai" ? aiAt(path, column) : at(column) }) as never;
    for (const kind of ["ai", "editor"] as const) expect(noteFocusRange(BODY3, row(kind, 6), path, DEFAULT_MEMO_MARKERS)).toEqual({ line: 1, start: 6, end: 8 });
    expect(await applyProposal(store, { ...aiAt(path, 0), suggestion: "とても良い" })).toEqual({ kind: "applied" });
    for (const kind of ["ai", "editor"] as const) expect(noteFocusRange(await read(), row(kind, 6), path, DEFAULT_MEMO_MARKERS)).toEqual({ line: 1, start: 9, end: 11 });
  });

  it("一覧の札は、指す語に印を付ける。位置の崩れた覚えは読まない", () => {
    const [saved] = addProposals([], ROOT, [aiAt(`${ROOT}/本文/x.txt`, 6)], "notation");
    expect(renderProposalItem(saved!)).toContain("よい、よい、<mark>よい</mark>");
    expect(parseProposals(JSON.stringify([saved]))).toHaveLength(1);
    expect(parseProposals(JSON.stringify([{ ...saved, targetOffset: "6" }]))).toEqual([]);
  });

  it("編集部の端末が台帳へ置くとき、位置も書く。古い版が読んでも別の語へ当てない形で、読み直すと戻る", async () => {
    const { store, path } = await setup(BODY3);
    for (const column of [3, 6]) await placeDetectedProposal({ store, workRoot: ROOT, path, finding: aiAt(path, column), kind: "notation", editor: "henshu" });
    const raw = decoder.decode(await store.readFile(`${ROOT}/${EDITOR_PROPOSALS_PATH}`));
    const rows = raw.trim().split("\n").map((line) => JSON.parse(line) as { target: string; targetAt: unknown });
    expect(rows.map((row) => row.target.includes("よい"))).toEqual([false, false]);
    const views = (await readEditorProposals(store, ROOT)).sort((a, b) => (a.targetOffset ?? 0) - (b.targetOffset ?? 0));
    expect(views.map((view) => [view.target, view.targetOffset])).toEqual([["よい", 3], ["よい", 6]]);
    expect(await acceptEditorProposalInFile(store, path, views[1]!, ROOT)).toBe("applied");
    expect(decoder.decode(await store.readFile(path)).split("\n")[0]).toBe("よい、よい、良い");
  });
});

describe("上に行が足されて、指摘の行がずれたとき（共通設計書 2.7「引用で探し直す」）", () => {
  it("見つけたときの行が1つだけ在れば、その行へ当てる", async () => {
    const { store, path, read } = await setup("足した行。\n\n姉から手紙がが届いた。\n霧が出た。\n");
    const [found] = withOnlyLine([ai(path, "がが", "が")], BODY);
    expect(found!.onlyLine).toBe("姉から手紙がが届いた。");
    expect(await applyProposal(store, found!)).toEqual({ kind: "applied" });
    expect(await read()).toBe("足した行。\n\n姉から手紙が届いた。\n霧が出た。\n");
  });

  it("書き換わった・同じ行が2つになった・もとから2つ在った行は、ほかの行へ当てない", async () => {
    const [found] = withOnlyLine([ai("話", "がが", "が")], BODY);
    expect(applyFindingCarrying("話", found!, found!.at, "足した行。\n姉から便りがが届いた。\n").kind).toBe("stale");
    expect(applyFindingCarrying("話", found!, found!.at, "足した行。\n姉から手紙がが届いた。\n姉から手紙がが届いた。\n").kind).toBe("stale");
    const twice = "姉から手紙がが届いた。\n姉から手紙がが届いた。\n";
    expect(withOnlyLine([ai("話", "がが", "が")], twice)[0]).not.toHaveProperty("onlyLine");
  });

  it("ずれた行で片方を採っても、同じ行のもう片方が続けて当たる。付箋の行を消したあとも番号が合う", async () => {
    const path = "ずれ";
    const text = "足した行。\n姉から手紙がが届いた。\n";
    const list = addProposals([], ROOT, withOnlyLine([ai(path, "がが", "が"), ai(path, "姉", "兄")], BODY));
    const first = applyFindingCarrying(path, list[0]!, list[0]!.at, text);
    if (first.kind !== "applied") throw new Error(first.kind);
    expect(first.change).toMatchObject({ line: 2, alone: true });
    recordLineChange(path, first.change);
    const rest = followLineText(list.slice(1), path, 2, first.change.lineBefore, "姉から手紙が届いた。", true);
    expect(rest[0]).toMatchObject({ line: 2, onlyLine: "姉から手紙が届いた。" });
    const second = applyFindingCarrying(path, rest[0]!, rest[0]!.at, first.text);
    expect(second.kind === "applied" && second.text).toBe("足した行。\n兄から手紙が届いた。\n");
    // 番号は1のまま、付箋（1行目）を消す
    const moved = followRemovedLines(list, path, { text, line: 1, count: 1 });
    expect(moved.map((item) => item.line)).toEqual([1, 1]);
    expect(lineNow(moved[0]!, ["姉から手紙がが届いた。"])).toBe(1);
  });
});
