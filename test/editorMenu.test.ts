import { describe, expect, it } from "vitest";
import { renderEditorMenu } from "../src/app/editorMenu";

/** 編集者メニュー（設計書 13.3）：本体の7つの手順を同じ順・同じ名前で。作っていない手順は灰色 */
describe("編集者メニュー", () => {
  it("本体の手順の名前を上から順に並べ、作った手順だけ押せる", () => {
    const html = renderEditorMenu({ ready: new Set(["receive"]), works: 1 });
    const labels = [...html.matchAll(/data-editor-step="[^"]+"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(labels).toEqual(["1. 最新原稿の受け取り", "2. 校閲範囲の選択", "3. 機械による検出", "4. 修正提案・メモ（意見）", "5. 置いた提案の見直し", "6. 校閲終了・作者へ返却", "7. 作者の採否"]);
    expect(html).toContain('data-editor-step="receive">');
    expect(html).toContain('class="editor-step planned" data-editor-step="range" aria-disabled="true"');
  });

  it("編集部の作品が無ければ、招待から作品を追加するよう1行で案内する", () => {
    expect(renderEditorMenu({ ready: new Set(), works: 0 })).toContain("まだ編集部の作品がありません");
    expect(renderEditorMenu({ ready: new Set(), works: 2 })).not.toContain("まだ編集部の作品がありません");
  });
});
