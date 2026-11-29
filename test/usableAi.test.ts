import { describe, expect, it } from "vitest";
import { loadUsableAis } from "../src/platform/usableAi";

/** 使える AI を1か所で解く（引継ぎ書 219章）。鍵は作り物、通信はしない */
const vaultWith = (keys: Record<string, string>) => ({ get: async (name: string) => keys[name] });

describe("loadUsableAis", () => {
  it("鍵を登録したクラウドの AI だけ、本体の表示名の順で並べる", async () => {
    const ais = await loadUsableAis({ vault: vaultWith({ "novelai.gemini.apiKey": "g", "novelai.claude.apiKey": "c" }) });
    expect(ais.entries.map((e) => e.id)).toEqual(["claude", "gemini"]);
    expect(ais.has("claude")).toBe(true);
    expect(ais.has("openai")).toBe(false);
    expect(ais.entry("claude")?.local).toBe(false);
  });

  it("呼ぶ口は鍵で作り、鍵が無ければ undefined", async () => {
    const made: string[] = [];
    const ais = await loadUsableAis({
      vault: vaultWith({ "novelai.claude.apiKey": "c" }),
      callerFor: (id, key, model) => {
        made.push(`${id}/${key}/${model}`);
        return async () => "答え";
      },
    });
    expect(await ais.caller("claude", "m1")).toBeTypeOf("function");
    expect(made).toEqual(["claude/c/m1"]);
    expect(await ais.caller("openai", "m1")).toBeUndefined();
  });

  it("モデルの一覧は鍵で訊き、読めなければ訳の1行", async () => {
    const ok = await loadUsableAis({ vault: vaultWith({ "novelai.claude.apiKey": "c" }), checkKey: async () => ({ kind: "ok", models: ["a", "b"] }) });
    expect(await ok.models("claude")).toEqual({ ok: true, models: ["a", "b"] });
    const bad = await loadUsableAis({ vault: vaultWith({ "novelai.claude.apiKey": "c" }), checkKey: async () => ({ kind: "bad_key" }) });
    expect(await bad.models("claude")).toEqual({ ok: false, message: "APIキーが違うか、使えないキーです" });
  });
});
