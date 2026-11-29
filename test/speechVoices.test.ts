import { describe, expect, it } from "vitest";
import { ANDROID_VOICE_HINT, androidVoiceChoices, betterVoiceHint, findWebVoice, IOS_VOICE_HINT, iosSpeechRate, iosVoiceChoices, webVoiceChoices } from "../src/platform/speech";

/**
 * ［ほか］→［設定］→［読み上げ］の声の並び（iOS・ブラウザ）。2026-11-29 Mac が iPad mini 6（0.2.4）で見つけた：
 * 「Kyoko」が2つ並び、見分けがつかない（iOS は同じ名前の声を標準・高品質で別に持つ）。名前でなく voiceURI で見分ける
 */
const voice = (name: string, voiceURI: string, lang = "ja-JP") => ({ name, voiceURI, lang });

describe("webVoiceChoices", () => {
  it("日本語の声だけを、voiceURI を鍵にして並べる", () => {
    expect(webVoiceChoices([voice("Kyoko", "uri-a"), voice("Samantha", "uri-en", "en-US")])).toEqual([{ id: "uri-a", label: "Kyoko" }]);
  });

  it("同じ名前の声は、品質を見出しに添えて見分ける", () => {
    const choices = webVoiceChoices([
      voice("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko"),
      voice("Kyoko", "com.apple.voice.enhanced.ja-JP.Kyoko"),
      voice("Kyoko", "com.apple.voice.premium.ja-JP.Kyoko"),
    ]);
    expect(choices.map((c) => c.label)).toEqual(["Kyoko（標準）", "Kyoko（高品質）", "Kyoko（最高品質）"]);
    expect(new Set(choices.map((c) => c.id)).size).toBe(3);
  });

  it("品質が読めない同じ名前は、番号で見分ける", () => {
    expect(webVoiceChoices([voice("声", "x1"), voice("声", "x2")]).map((c) => c.label)).toEqual(["声（1）", "声（2）"]);
  });

  // 2026-11-29 Mac が iPad mini 6（0.2.5）で見つけた：「Kyoko（標準）」が2つ並んだ（どちらの voiceURI にも compact があった見込み）
  it("品質を添えても同じ見出しになる声は、品質に番号を添える", () => {
    const choices = webVoiceChoices([
      voice("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko"),
      voice("Kyoko", "com.apple.ttsbundle.Kyoko-compact"),
    ]);
    expect(choices.map((c) => c.label)).toEqual(["Kyoko（標準・1）", "Kyoko（標準・2）"]);
    expect(new Set(choices.map((c) => c.id)).size).toBe(2);
  });

  it("名前も voiceURI も同じ声は、1つだけ並べる（同じ声が2回届いたとき）", () => {
    const same = voice("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko");
    expect(webVoiceChoices([same, { ...same }])).toEqual([{ id: "com.apple.voice.compact.ja-JP.Kyoko", label: "Kyoko" }]);
  });

  it("voiceURI が空なら名前を鍵にする", () => {
    expect(webVoiceChoices([voice("Kyoko", "")])).toEqual([{ id: "Kyoko", label: "Kyoko" }]);
  });
});

describe("findWebVoice", () => {
  const all = [voice("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko"), voice("Kyoko", "com.apple.voice.enhanced.ja-JP.Kyoko")];

  it("voiceURI で引く", () => {
    expect(findWebVoice(all, "com.apple.voice.enhanced.ja-JP.Kyoko")?.voiceURI).toBe("com.apple.voice.enhanced.ja-JP.Kyoko");
  });

  it("0.2.4 で名前だけを覚えた人は、その名前の最初の声", () => {
    expect(findWebVoice(all, "Kyoko")?.voiceURI).toBe("com.apple.voice.compact.ja-JP.Kyoko");
  });

  it("無ければ undefined", () => {
    expect(findWebVoice(all, "無い声")).toBeUndefined();
  });
});

// 2026-11-29 作者の頼み「ユーザーに案内できるようにしてください」：高品質の声が無いときだけ、端末の設定で入れられることを1行で案内する
describe("高品質の声の案内", () => {
  // 2026-11-29 作者の答え「声を Swift で読む」：iOS はアプリの中の口（AVSpeechSynthesizer）の声。品質は 1 標準・2 拡張・3 プレミアム
  it("iOS の声に拡張もプレミアムも無ければ案内し、あれば案内しない", () => {
    const only = iosVoiceChoices([ios("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko", 1)]);
    expect(betterVoiceHint(only)).toBe(IOS_VOICE_HINT);
    expect(betterVoiceHint(iosVoiceChoices([ios("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko", 1), ios("Kyoko", "com.apple.voice.enhanced.ja-JP.Kyoko", 2)]))).toBeUndefined();
    expect(betterVoiceHint(iosVoiceChoices([ios("Kyoko", "com.apple.voice.premium.ja-JP.Kyoko", 3)]))).toBeUndefined();
  });

  it("案内の道は iPad の設定に出る名前のまま（「Kyoko（拡張）」）", () => {
    expect(IOS_VOICE_HINT).toContain("［設定］→［アクセシビリティ］→［読み上げコンテンツ］→［声］→［日本語］");
    expect(IOS_VOICE_HINT).toContain("「Kyoko（拡張）」");
  });

  it("WebKit の声（初めから入っている声しか見えない）には iOS の案内を出さない（入れても選べないため）", () => {
    expect(betterVoiceHint(webVoiceChoices([voice("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko")]))).toBeUndefined();
  });

  it("Apple の声でないブラウザの声には案内しない（たどる場所が分からない）", () => {
    expect(betterVoiceHint(webVoiceChoices([voice("Google 日本語", "Google 日本語")]))).toBeUndefined();
  });

  it("Android の声は品質の数で見る（400 以上が高品質）。無ければ案内する", () => {
    expect(betterVoiceHint(androidVoiceChoices([{ name: "ja-jp-x-htm-local", network: false, quality: 300 }]))).toBe(ANDROID_VOICE_HINT);
    expect(betterVoiceHint(androidVoiceChoices([{ name: "ja-jp-x-htm-local", network: false, quality: 400 }]))).toBeUndefined();
    // 品質を返さない古い口（0.2.7 まで）では案内しない
    expect(betterVoiceHint(androidVoiceChoices([{ name: "ja-jp-x-htm-local", network: false }]))).toBeUndefined();
  });

  it("声が1つも無いときは案内しない（「日本語の声が見つかりません」が出る）", () => {
    expect(betterVoiceHint([])).toBeUndefined();
  });
});

const ios = (name: string, id: string, quality: number, language = "ja-JP") => ({ name, id, quality, language });

describe("iosVoiceChoices", () => {
  it("日本語の声だけを、iPad の設定と同じ名前（拡張・プレミアム）で並べる", () => {
    const choices = iosVoiceChoices([
      ios("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko", 1),
      ios("Kyoko", "com.apple.voice.enhanced.ja-JP.Kyoko", 2),
      ios("O-ren", "com.apple.voice.premium.ja-JP.O-ren", 3),
      ios("Samantha", "com.apple.voice.compact.en-US.Samantha", 1, "en-US"),
    ]);
    expect(choices.map((c) => c.label)).toEqual(["Kyoko", "Kyoko（拡張）", "O-ren（プレミアム）"]);
    expect(choices.map((c) => c.high === true)).toEqual([false, true, true]);
    expect(choices.map((c) => c.id)).toEqual(["com.apple.voice.compact.ja-JP.Kyoko", "com.apple.voice.enhanced.ja-JP.Kyoko", "com.apple.voice.premium.ja-JP.O-ren"]);
  });

  it("同じ見出しになる声は番号で見分け、同じ声は1つにする", () => {
    const choices = iosVoiceChoices([
      ios("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko", 1),
      ios("Kyoko", "com.apple.voice.super-compact.ja-JP.Kyoko", 1),
      ios("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko", 1),
    ]);
    expect(choices.map((c) => c.label)).toEqual(["Kyoko（1）", "Kyoko（2）"]);
  });

  it("iOS の名前にもともと付く「(Enhanced)」「(Premium)」は外してから（拡張）などを足す（二重にしない。2026-11-29 iPad mini 6 で「Kyoko (Enhanced)（拡張）」と出た）", () => {
    const choices = iosVoiceChoices([
      ios("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko", 1),
      ios("Kyoko (Enhanced)", "com.apple.voice.enhanced.ja-JP.Kyoko", 2),
      ios("O-ren (Premium)", "com.apple.voice.premium.ja-JP.O-ren", 3),
      ios("Otoya（拡張）", "com.apple.voice.enhanced.ja-JP.Otoya", 2),
    ]);
    expect(choices.map((c) => c.label)).toEqual(["Kyoko", "Kyoko（拡張）", "O-ren（プレミアム）", "Otoya（拡張）"]);
  });

  it("iOS の Eloquence の声（Eddy・Grandma など。識別子が com.apple.eloquence.〜）は並べない（2026-11-29 作者の答え「外す」）", () => {
    const choices = iosVoiceChoices([
      ios("Eddy", "com.apple.eloquence.ja-JP.Eddy", 1),
      ios("Grandma", "com.apple.eloquence.ja-JP.Grandma", 1),
      ios("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko", 1),
      ios("Shelley", "com.apple.eloquence.ja-JP.Shelley", 1),
      ios("O-ren", "com.apple.voice.compact.ja-JP.O-ren", 1),
    ]);
    expect(choices.map((c) => c.label)).toEqual(["Kyoko", "O-ren"]);
  });

  it("0.2.7 までに WebKit の voiceURI で覚えた声は、同じ識別子なのでそのまま引ける", () => {
    expect(iosVoiceChoices([ios("Kyoko", "com.apple.voice.compact.ja-JP.Kyoko", 1)])[0]!.id).toBe("com.apple.voice.compact.ja-JP.Kyoko");
  });
});

describe("iosSpeechRate", () => {
  // AVSpeechUtterance の速さは 0〜1、ふつうは 0.5（WebKit も速さに 0.5 を掛けて渡す。今までと同じ速さで聞こえる）
  it("1 はふつうの 0.5、2 は上限の 1、0.5 は 0.25", () => {
    expect(iosSpeechRate(1)).toBe(0.5);
    expect(iosSpeechRate(2)).toBe(1);
    expect(iosSpeechRate(0.5)).toBe(0.25);
    expect(iosSpeechRate(9)).toBe(1);
    expect(iosSpeechRate(-1)).toBe(0);
  });
});
