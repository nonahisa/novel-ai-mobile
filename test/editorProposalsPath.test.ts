import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { readPendingEditorProposals } from "../src/platform/editorProposals";

/**
 * **編集者の提案の台帳の置き場**（2026-12-06 見つけた食い違い）。本体の編集者モードは提案を `.aiwriter/proposals/proposals.jsonl` に
 * 書く（本体の `core/proposalStore.ts`・`core/editingRepo.ts` の台帳の一覧）。モバイル版は 0.1.142 から `.aiwriter/proposals.jsonl` を
 * 読んでいて、パソコンの編集部が置いた提案が［校正・メモ］の板に出ていなかった。作品は作り物（`_確認用`）だけ
 */
const ROOT = "灯台守_確認用";
const enc = (text: string) => new TextEncoder().encode(text);
const proposal = {
  kind: "proposal",
  id: "p1",
  time: "2026-12-06T00:00:00.000Z",
  proposer: "編集部_確認用",
  file: "本文/第1話 手紙.txt",
  line: 1,
  original: "姉から手紙が届いた。",
  target: "手紙",
  suggestion: "便り",
  reason: "柔らかく",
  category: "編集部の提案",
};

describe("編集者の提案の台帳を、本体が書く所から読む", () => {
  it("パソコンの編集部が書いた `.aiwriter/proposals/proposals.jsonl` の提案を読む", async () => {
    const store = new MemoryFileStore();
    store.putExternally(`${ROOT}/.aiwriter/proposals/proposals.jsonl`, enc(`${JSON.stringify(proposal)}\n`));
    const views = await readPendingEditorProposals(store, ROOT, "本文/第1話 手紙.txt");
    expect(views.map((view) => view.id)).toEqual(["p1"]);
  });
});
