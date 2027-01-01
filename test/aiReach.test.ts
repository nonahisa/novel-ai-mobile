import { describe, expect, it } from "vitest";
import { aiBlockFor, aiBlockedText, shortAiName } from "../src/app/aiReach";

const none = { assignments: {}, defaultChoice: { provider: undefined, model: undefined } } as never;
const claude = { assignments: {}, defaultChoice: { provider: "claude", model: "claude-a" } } as never;

describe("aiBlockFor（AI が使えない訳。割り当てと圏外だけを見る）", () => {
  it("使える AI が無ければ none（圏外でも、まず AI が無いことを言う）", () => {
    expect(aiBlockFor("typo", true, none, () => false)).toEqual({ kind: "none" });
    expect(aiBlockFor("typo", false, none, () => false)).toEqual({ kind: "none" });
  });
  it("既定の AI の鍵が無ければ none", () => {
    expect(aiBlockFor("synopsis", true, claude, () => false)).toEqual({ kind: "none" });
  });
  it("AI があっても圏外なら offline。使うはずの AI の名前を添える", () => {
    expect(aiBlockFor("proofread", false, claude, (id) => id === "claude", () => "Claude")).toEqual({ kind: "offline", ai: "Claude" });
  });
  it("AI があって圏外でなければ使える", () => {
    expect(aiBlockFor("enrich", true, claude, (id) => id === "claude")).toBeUndefined();
  });
});

describe("aiBlockedText（押したときの窓の文。統合の言い方にそろえる）", () => {
  it("AI が無いとき", () => {
    expect(aiBlockedText("typo", { kind: "none" })).toBe("誤字脱字の検知に使う AI がありません。");
  });
  it("圏外のとき：なぜ届かないかを頭に添え、AI の名前を括弧に", () => {
    expect(aiBlockedText("enrich", { kind: "offline", ai: "Claude" })).toBe("通信できないため、本文から読み直しに使用する AI（Claude）に接続できません。");
  });
  it("AI の短い名前", () => {
    expect(shortAiName("Claude（クラウド・有料）")).toBe("Claude");
    expect(shortAiName("Ollama（mypc.tail1234.ts.net）")).toBe("Ollama");
  });
});
