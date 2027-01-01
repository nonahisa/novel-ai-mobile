import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import {
  EDIT_HISTORY_PATH,
  EDITOR_PROPOSALS_PATH,
  acceptedText,
  decideEditorProposal,
  handPlaceOf,
  placeHandProposal,
  readEditorProposals,
  readPendingEditorProposals,
} from "../src/platform/editorProposals";

/**
 * 編集部が置く提案（4. 修正提案・メモ）と、作者の採否（設計書 13.4・13.5。段 4-4）。
 * 決まりは本体の `core/handProposalRules.ts`・`models/proposal.ts`。台帳は足すだけ。作品は作り物だけ
 */
const WORK = "霧笛の写し_確認用";
const FILE = "本文/第1話 霧笛.txt";
const TEXT = "霧笛が鳴った。\n姉は灯台へ登った。\n";
const at = (needle: string) => ({ start: TEXT.indexOf(needle), end: TEXT.indexOf(needle) + needle.length });
const read = async (store: MemoryFileStore, path: string) => new TextDecoder().decode(await store.readFile(`${WORK}/${path}`));

describe("置く所", () => {
  it("1行の中の選んだ所を、行（1から）と直す所にする", () => {
    const place = handPlaceOf(TEXT, at("灯台"), "edit");
    expect(place).toMatchObject({ ok: true, line: 2, target: "灯台" });
  });
  it("行をまたいだ選択と、選んでいない修正提案は断る。メモは選ばなくても行ぜんたいを指す", () => {
    expect(handPlaceOf(TEXT, { start: 2, end: 12 }, "edit")).toMatchObject({ ok: false, reason: expect.stringContaining("1行の中") });
    expect(handPlaceOf(TEXT, { start: 3, end: 3 }, "edit")).toMatchObject({ ok: false });
    expect(handPlaceOf(TEXT, { start: 3, end: 3 }, "memo")).toMatchObject({ ok: true, line: 1, target: "霧笛が鳴った。", empty: true });
  });
});

describe("提案を置く", () => {
  it("台帳に提案、編集履歴に1行を足す。本文は書き換えない", async () => {
    const store = new MemoryFileStore();
    const place = handPlaceOf(TEXT, at("灯台"), "edit");
    if (!place.ok) throw new Error(place.reason);
    const result = await placeHandProposal({ store, workRoot: WORK, file: FILE, savedText: TEXT, place, kind: "edit", suggestion: "燈台", reason: "旧字で", editor: "henshu", now: new Date("2026-12-08T05:00:00Z") });
    expect(result).toEqual({ ok: true });
    const pending = await readPendingEditorProposals(store, WORK, FILE);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ proposer: "henshu", line: 2, target: "灯台", suggestion: "燈台", reason: "旧字で", category: "編集部の直し" });
    const history = JSON.parse((await read(store, EDIT_HISTORY_PATH)).trim());
    expect(history).toMatchObject({ actor: "editor", actorName: "henshu", action: "修正を提案した", file: FILE, editorLogin: "henshu" });
  });

  it("保存されている本文と合わなければ置かない", async () => {
    const store = new MemoryFileStore();
    const place = handPlaceOf(TEXT, at("灯台"), "edit");
    if (!place.ok) throw new Error(place.reason);
    const result = await placeHandProposal({ store, workRoot: WORK, file: FILE, savedText: "霧笛が鳴った。\n姉は塔へ登った。\n", place, kind: "edit", suggestion: "燈台", reason: "", editor: "henshu" });
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("保存されている本文と一致しません") });
    await expect(store.readFile(`${WORK}/${EDITOR_PROPOSALS_PATH}`)).rejects.toThrow();
  });

  it("修正案も意見も空なら置かない", async () => {
    const store = new MemoryFileStore();
    const place = handPlaceOf(TEXT, at("灯台"), "edit");
    if (!place.ok) throw new Error(place.reason);
    expect(await placeHandProposal({ store, workRoot: WORK, file: FILE, savedText: TEXT, place, kind: "edit", suggestion: "灯台", reason: " ", editor: "henshu" })).toMatchObject({ ok: false });
  });
});

describe("作者の採否", () => {
  it("決定の行を足すと未決から外れ、提案の行は残る。［採る］の本文はその所だけ替わる", async () => {
    const store = new MemoryFileStore();
    const place = handPlaceOf(TEXT, at("灯台"), "edit");
    if (!place.ok) throw new Error(place.reason);
    await placeHandProposal({ store, workRoot: WORK, file: FILE, savedText: TEXT, place, kind: "edit", suggestion: "燈台", reason: "", editor: "henshu" });
    const [proposal] = await readPendingEditorProposals(store, WORK, FILE);
    expect(acceptedText(TEXT, proposal!)).toEqual({ text: "霧笛が鳴った。\n姉は燈台へ登った。\n", caret: TEXT.indexOf("灯台") + 2 });
    expect(acceptedText("霧笛が鳴った。\n", proposal!)).toBeUndefined();
    const before = await read(store, EDITOR_PROPOSALS_PATH);
    await decideEditorProposal(store, WORK, proposal!.id, "accepted", "sakka", new Date("2026-12-08T06:00:00Z"));
    expect((await read(store, EDITOR_PROPOSALS_PATH)).startsWith(before)).toBe(true);
    expect(await readPendingEditorProposals(store, WORK, FILE)).toEqual([]);
    expect((await readEditorProposals(store, WORK))[0]).toMatchObject({ status: "accepted" });
  });
});

describe("機械による検出を提案として置く（3.）", () => {
  it("本文に当てず、分類つきの提案と「〇〇の修正を提案した」の履歴を足す", async () => {
    const { placeDetectedProposal } = await import("../src/platform/editorProposals");
    const store = new MemoryFileStore();
    await placeDetectedProposal({
      store,
      workRoot: WORK,
      path: `${WORK}/${FILE}`,
      finding: { line: 2, original: "姉は灯台へ登った。", target: "灯台", suggestion: "燈台", reason: "表記" },
      kind: "proofread",
      editor: "henshu",
      now: new Date("2026-12-08T05:00:00Z"),
    });
    const [view] = await readPendingEditorProposals(store, WORK, FILE);
    expect(view).toMatchObject({ file: FILE, category: "推敲", proposer: "henshu", suggestion: "燈台" });
    expect(JSON.parse((await read(store, EDIT_HISTORY_PATH)).trim())).toMatchObject({ action: "推敲の修正を提案した", detail: "2行 「灯台」→「燈台」" });
  });
});
