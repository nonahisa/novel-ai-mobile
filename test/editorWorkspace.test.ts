import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { classifyWorks, isEditorWork, readEditorMode, rememberEditorWork, writeEditorMode, EDITOR_MODE_KEY } from "../src/platform/editorWorkspace";

/**
 * **編集者モードの一覧の分け方**（設計書 13.2。2026-12-06 作者の答え「編集者画面では編集のために受け取った作品だけ、作者モードでは
 * 自分の作品だけ一覧に表示してください」）。編集部の作品は、本体の編集用の写しの印（`.aiwriter/editor-share-manifest.json`）が
 * ある作品と、「招待から作品を追加」で取り寄せた `編集部/` の下の作品。作品は作り物（`_確認用`）だけ
 */
const enc = (text: string) => new TextEncoder().encode(text);

async function store(): Promise<MemoryFileStore> {
  const s = new MemoryFileStore();
  s.putExternally("灯台守_確認用/.aiwriter/config.json", enc("{}"));
  s.putExternally("霧笛の写し_確認用/.aiwriter/config.json", enc("{}"));
  s.putExternally("霧笛の写し_確認用/.aiwriter/editor-share-manifest.json", enc("{}"));
  s.putExternally("編集部/雨の駅_確認用/.aiwriter/config.json", enc("{}"));
  // 作者の作品の印（渡したことのある作者の作品）は作者のまま
  s.putExternally("渡した作品_確認用/.aiwriter/config.json", enc("{}"));
  s.putExternally("渡した作品_確認用/.aiwriter/editing.json", enc('{"remoteUrl":"https://github.com/a/b"}'));
  return s;
}

describe("編集部の作品の見分け", () => {
  it("写しの印がある作品・編集部/ の下の作品は編集部の作品。作者の作品（渡したことのある作品も）は違う", async () => {
    const s = await store();
    expect(await isEditorWork(s, "霧笛の写し_確認用")).toBe(true);
    expect(await isEditorWork(s, "編集部/雨の駅_確認用")).toBe(true);
    expect(await isEditorWork(s, "灯台守_確認用")).toBe(false);
    expect(await isEditorWork(s, "渡した作品_確認用")).toBe(false);
  });

  it("写しの印と作者の印の両方がある作品（ありえない組）は、どちらの一覧にも出さない（本体の workModeFromMarks の unknown）", async () => {
    const s = await store();
    s.putExternally("霧笛の写し_確認用/.aiwriter/editing.json", enc("{}"));
    expect(await isEditorWork(s, "霧笛の写し_確認用")).toBe("unknown");
    const { author, editor } = await classifyWorks(s, ["灯台守_確認用", "霧笛の写し_確認用"]);
    expect(author).toEqual(["灯台守_確認用"]);
    expect(editor).toEqual([]);
  });

  it("一覧はモードでまるごと替える：作者モードは作者の作品だけ、編集者モードは編集部の作品だけ", async () => {
    const s = await store();
    const roots = ["灯台守_確認用", "霧笛の写し_確認用", "編集部/雨の駅_確認用", "渡した作品_確認用"];
    expect(await classifyWorks(s, roots)).toEqual({ author: ["灯台守_確認用", "渡した作品_確認用"], editor: ["霧笛の写し_確認用", "編集部/雨の駅_確認用"] });
  });
});

describe("編集者モードの覚え（端末ごと）", () => {
  it("既定は作者。入れると覚え、切ると消す", () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    expect(readEditorMode(storage)).toBe(false);
    writeEditorMode(storage, true);
    expect(map.get(EDITOR_MODE_KEY)).toBe("on");
    expect(readEditorMode(storage)).toBe(true);
    writeEditorMode(storage, false);
    expect(map.has(EDITOR_MODE_KEY)).toBe(false);
  });
});

describe("招待から受け取った作品の覚え", () => {
  it("写しの印が無くても、招待から受け取った作品は編集部の作品。外すと作者の作品に戻る", async () => {
    const s = await store();
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    expect(await isEditorWork(s, "灯台守_確認用", storage)).toBe(false);
    rememberEditorWork(storage, "灯台守_確認用");
    expect(await isEditorWork(s, "灯台守_確認用", storage)).toBe(true);
    rememberEditorWork(storage, "灯台守_確認用", false);
    expect(await isEditorWork(s, "灯台守_確認用", storage)).toBe(false);
  });
});
