import { describe, expect, it } from "vitest";
import { redactSinkLog } from "../src/app/sinkLogRedact";

/**
 * 原稿の画面の受け口の記録（2026-12-04。0.2.49 の Mac の記録で、原稿の画面の行が「範囲」しか出ず、字が消えた順を追えなかった。
 * 引継ぎ書 248章）。作者さんの作品で打った字は記録に残さない：「」の中は字数に、字のキーは「字」に置き換える。
 * 空白・改行・⌫ などの動きの見分けに要るものは残す
 */
describe("redactSinkLog", () => {
  it("確定・変換中・入力の前の「」の中は字数だけにする", () => {
    expect(redactSinkLog("確定「ああ」（受け口）")).toBe("確定「＊2字」（受け口）");
    expect(redactSinkLog("変換中の字「あ」（受け口の中身 53字・選び 27-27）")).toBe("変換中の字「＊1字」（受け口の中身 53字・選び 27-27）");
    expect(redactSinkLog("入力の前 insertCompositionText「照」（変換中）（選び 26-27）")).toBe("入力の前 insertCompositionText「＊1字」（変換中）（選び 26-27）");
  });

  it("空白だけ・空の「」は残す（空白の待ちと確定を見分ける）", () => {
    expect(redactSinkLog("空白「　」を少し待つ（空白キーでの動きが始まったら入れない）")).toBe("空白「　」を少し待つ（空白キーでの動きが始まったら入れない）");
    expect(redactSinkLog("確定「 」（待っていた空白）")).toBe("確定「 」（待っていた空白）");
    expect(redactSinkLog("入力の前 deleteContentBackward「」（選び 26-26）")).toBe("入力の前 deleteContentBackward「」（選び 26-26）");
  });

  it("字のキーは「字」にする。⌫・改行・シフト・空白などの名前のキーは残す", () => {
    expect(redactSinkLog("キー a・1234ms")).toBe("キー 字・1234ms");
    expect(redactSinkLog("キー A（Shift）・1234ms")).toBe("キー 字（Shift）・1234ms");
    expect(redactSinkLog("キー あ（変換中）・99ms")).toBe("キー 字（変換中）・99ms");
    expect(redactSinkLog("キー Backspace（変換中）・99ms")).toBe("キー Backspace（変換中）・99ms");
    expect(redactSinkLog("キー Enter・5ms")).toBe("キー Enter・5ms");
    expect(redactSinkLog("キー  ・5ms")).toBe("キー  ・5ms");
    expect(redactSinkLog("キー Shift・5ms")).toBe("キー Shift・5ms");
  });

  it("字の入らない行はそのまま", () => {
    const line = "受け口の選び 18-18（真ん中 26・中身 52字・打っていない・1200ms）";
    expect(redactSinkLog(line)).toBe(line);
  });
});
