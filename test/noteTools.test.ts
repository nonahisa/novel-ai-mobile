import { describe, expect, test } from "vitest";
import { applyNoteFormat } from "../src/shared";
import { emptyPairAt, NOTE_HEADINGS, NOTE_TOOLS, noteFormatsAt } from "../src/app/noteTools";
import { hardwareBackAction } from "../src/app/hardwareBack";
import { NOTE_FORMAT_ACTIONS } from "novel-ai-assistant/src/core/noteSurface";

describe("note の記事の道具帯（noteTools）", () => {
  test("統合の書式のボタンが、ひとつ残らず帯か［見出し］の一覧にある", () => {
    const ours = [...NOTE_TOOLS.map((tool) => tool.id), ...NOTE_HEADINGS.map((item) => item.id)];
    for (const action of NOTE_FORMAT_ACTIONS) expect(ours).toContain(action);
  });

  test("カーソルの所に付いている書式", () => {
    const at = (text: string, start: number, end = start) => [...noteFormatsAt(text, { start, end }, "curly")].sort();
    expect(at("# 題", 3)).toEqual(["heading2"]);
    expect(at("### 題", 5)).toEqual(["heading3"]);
    expect(at("- **太**字", 5)).toEqual(["bold", "bullet"]);
    expect(at("- **太**字", 8)).toEqual(["bullet"]);
    expect(at("**太~~消~~**", 6)).toEqual(["bold", "strike"]);
    expect(at("// **メモ**", 6)).toEqual([]);
    // 中身の無い太字は、ボタンが入れた物だけ（作者の書いた **** は太字と見ない）
    expect(at("冬****", 3)).toEqual([]);
    expect([...noteFormatsAt("冬****", { start: 3, end: 3 }, "curly", undefined, 3)]).toEqual(["bold"]);
  });

  test("中身の無い対は、ちょうど記号4つの真ん中だけ", () => {
    const edit = applyNoteFormat("冬に", 2, 2, "bold", []);
    expect(emptyPairAt(edit.text, edit.start)).toBe("bold");
    expect(emptyPairAt("冬*****", 3)).toBeUndefined();
    expect(emptyPairAt("**", 1)).toBeUndefined();
    expect(emptyPairAt("~~~~", 2)).toBe("strike");
  });

  test("端末の［戻る］は、見出しの一覧を先に閉じる", () => {
    const doc = (shown: string[]) => ({ querySelector: (q: string) => (shown.some((s) => q.startsWith(s)) ? {} : null), querySelectorAll: () => [] }) as unknown as Document;
    expect(hardwareBackAction(doc([".note-heading-menu", ".appbar-back"]), "")).toBe("menu");
    expect(hardwareBackAction(doc([".appbar-back"]), "")).toBe("back");
  });
});
