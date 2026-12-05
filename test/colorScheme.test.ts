import { describe, expect, it } from "vitest";
import { COLOR_SCHEME_KEY, parseColorScheme, readColorScheme, renderColorSchemeSection, writeColorScheme } from "../src/app/colorScheme";

/** 明るさの覚え（2026-12-06 作者の答え。端末ごと。既定は端末の設定） */
describe("明るさの覚え", () => {
  it("知らない値・無いときは端末の設定。端末の設定を選ぶと覚えを消す", () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    expect(readColorScheme(storage)).toBe("system");
    writeColorScheme(storage, "dark");
    expect(map.get(COLOR_SCHEME_KEY)).toBe("dark");
    expect(readColorScheme(storage)).toBe("dark");
    writeColorScheme(storage, "system");
    expect(map.has(COLOR_SCHEME_KEY)).toBe(false);
    expect(parseColorScheme("sepia")).toBe("system");
  });

  it("押し口は3つで、選んでいるものだけ押した形", () => {
    const html = renderColorSchemeSection("light");
    expect(html).toContain("<h2>明るさ</h2>");
    expect(html.match(/data-scheme-choice=/g)).toHaveLength(3);
    expect(html).toContain('data-scheme-choice="light" aria-pressed="true"');
    expect(html).toContain('data-scheme-choice="dark" aria-pressed="false"');
  });
});
