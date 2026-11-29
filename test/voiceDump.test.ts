import { describe, expect, it } from "vitest";
import { startVoiceDump, VOICE_DUMP_FILE, voiceDumpText } from "../src/app/voiceDump";

/**
 * 声の一覧を書き出す口（2026-11-29 作者の答え「(ア) 書き出す口を足す」）。iPad mini 6 で「Kyoko（標準）」が2つ並び、
 * どちらが高品質か分からない。試しの起動の引数 `-novelaiVoiceDump` のときだけ、声を voiceURI・name・lang・localService ごと
 * 端末の記録と Documents の決め打ちのファイルへ書く。普段の起動では何もしない
 */
const v = (name: string, voiceURI: string, lang = "ja-JP", localService = true, isDefault = false) => ({ name, voiceURI, lang, localService, default: isDefault });

describe("voiceDumpText", () => {
  it("すべての声を、voiceURI・name・lang・localService・default ごと書き、日本語の声の見出しも添える", () => {
    const text = voiceDumpText(
      [v("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko"), v("Kyoko", "com.apple.ttsbundle.Kyoko-compact", "ja-JP", false), v("Samantha", "uri-en", "en-US")],
      new Date("2026-11-29T10:00:00+09:00"),
      "UA"
    );
    const data = JSON.parse(text);
    expect(data.at).toBe("2026-11-29T01:00:00.000Z");
    expect(data.userAgent).toBe("UA");
    expect(data.voices).toHaveLength(3);
    expect(data.voices[1]).toEqual({ name: "Kyoko", voiceURI: "com.apple.ttsbundle.Kyoko-compact", lang: "ja-JP", localService: false, default: false });
    expect(data.choices.map((c: { label: string }) => c.label)).toEqual(["Kyoko（標準・1）", "Kyoko（標準・2）"]);
  });
});

function fakeWindow(on: boolean, voices: ReturnType<typeof v>[]) {
  const listeners: Array<() => void> = [];
  return {
    listeners,
    win: {
      __novelaiVoiceDumpOn: on,
      speechSynthesis: {
        getVoices: () => voices,
        addEventListener: (_: string, fn: () => void) => void listeners.push(fn),
      },
      navigator: { userAgent: "UA" },
    },
  };
}

describe("startVoiceDump", () => {
  it("試しの印が無ければ何もしない", async () => {
    const written: string[] = [];
    const posted: string[] = [];
    const { win } = fakeWindow(false, [v("Kyoko", "a")]);
    await startVoiceDump(win, { write: async (p) => void written.push(p), post: (l) => void posted.push(l), wait: async () => undefined, now: () => new Date(0) });
    expect(written).toEqual([]);
    expect(posted).toEqual([]);
  });

  it("試しの印があれば、決め打ちのファイルへ1回書き、記録へも送る", async () => {
    const written: Array<[string, string]> = [];
    const posted: string[] = [];
    const { win } = fakeWindow(true, [v("Kyoko", "a")]);
    await startVoiceDump(win, { write: async (p, d) => void written.push([p, d]), post: (l) => void posted.push(l), wait: async () => undefined, now: () => new Date(0) });
    expect(written.map(([p]) => p)).toEqual([VOICE_DUMP_FILE]);
    expect(JSON.parse(written[0]![1]).voices).toHaveLength(1);
    // 端末の記録は長い行を切るので、声1つずつの行と、最後に数と書いた先
    expect(posted).toHaveLength(2);
    expect(posted[0]).toContain('"voiceURI":"a"');
    expect(JSON.parse(posted[1]!)).toEqual({ count: 1, file: `Documents/${VOICE_DUMP_FILE}` });
  });

  it("決め打ちのファイルは Documents の直下（作品の works の外）", () => {
    expect(VOICE_DUMP_FILE).not.toContain("/");
    expect(VOICE_DUMP_FILE.startsWith("works")).toBe(false);
  });

  it("声が遅れて届くなら待ってから書く。書くのに失敗しても投げない", async () => {
    const voices: ReturnType<typeof v>[] = [];
    const { win, listeners } = fakeWindow(true, voices);
    const posted: string[] = [];
    const run = startVoiceDump(win, {
      write: async () => {
        throw new Error("書けない");
      },
      post: (l) => void posted.push(l),
      wait: () =>
        new Promise<void>((resolve) => {
          voices.push(v("Kyoko", "late"));
          listeners.forEach((fn) => fn());
          resolve();
        }),
      now: () => new Date(0),
    });
    await expect(run).resolves.toBeUndefined();
    expect(posted[0]).toContain('"voiceURI":"late"');
  });
});
