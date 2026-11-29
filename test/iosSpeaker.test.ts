import { describe, expect, it } from "vitest";
import { FallbackSpeaker, type SpeakEnd, type Speaker, type SpeakerVoice } from "../src/platform/speech";

/**
 * iOS の声の選び（2026-11-29 作者の答え「声を Swift で読む」）。アプリの中の口（`ReadAloudPlugin.swift`）があればそれで読み、
 * 無ければ（口の入っていない古い組み立て・ブラウザ）今までの WebKit の声で読む。うまく動かないときに今の作りへ戻せるように
 */
class Fake implements Speaker {
  spoken: string[] = [];
  constructor(
    readonly name: string,
    private readonly voiceList: SpeakerVoice[] = []
  ) {}
  async unavailable(): Promise<string | undefined> {
    return undefined;
  }
  async speak(text: string): Promise<SpeakEnd> {
    this.spoken.push(text);
    return "done";
  }
  async voices(): Promise<SpeakerVoice[]> {
    return this.voiceList;
  }
  stops = 0;
  stop(): void {
    this.stops += 1;
  }
}

describe("FallbackSpeaker", () => {
  it("アプリの中の口があれば、その口で読み、その口の声を並べる", async () => {
    const native = new Fake("native", [{ id: "n", label: "Kyoko（拡張）", high: true, hintKind: "ios" }]);
    const web = new Fake("web");
    const speaker = new FallbackSpeaker(native, web, async () => true);
    expect(await speaker.unavailable()).toBeUndefined();
    expect((await speaker.voices()).map((v) => v.label)).toEqual(["Kyoko（拡張）"]);
    await speaker.speak("文", 1);
    expect(native.spoken).toEqual(["文"]);
    expect(web.spoken).toEqual([]);
  });

  it("口が無ければ（古い組み立て）、今までの WebKit の声で読む", async () => {
    const native = new Fake("native");
    const web = new Fake("web", [{ id: "w", label: "Kyoko" }]);
    const speaker = new FallbackSpeaker(native, web, async () => false);
    expect((await speaker.voices()).map((v) => v.label)).toEqual(["Kyoko"]);
    await speaker.speak("文", 1);
    expect(web.spoken).toEqual(["文"]);
    expect(native.spoken).toEqual([]);
  });

  it("口があるかは1回だけ調べる。止めるのは選んだほうへ", async () => {
    let asked = 0;
    const native = new Fake("native");
    const speaker = new FallbackSpeaker(native, new Fake("web"), async () => {
      asked += 1;
      return true;
    });
    await speaker.unavailable();
    await speaker.speak("a", 1);
    await speaker.voices();
    speaker.stop();
    expect(asked).toBe(1);
    expect(native.stops).toBe(1);
  });

  it("選ぶ前に止められても投げない（両方を止める）", () => {
    const native = new Fake("native");
    const web = new Fake("web");
    new FallbackSpeaker(native, web, async () => true).stop();
    expect(native.stops + web.stops).toBe(2);
  });
});
