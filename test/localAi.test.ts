import { describe, expect, it } from "vitest";
import { checkLocalAi, LOCAL_AI_ONLY_TAILSCALE, replacedBy, localAiCheckText, localAiLabel, parseLocalAddress, readLocalMachines, withLocalMachine, withoutLocalMachine } from "../src/platform/localAi";

/**
 * **ローカルLLM**（作者のパソコンの Ollama・LM Studio。2026-11-29 作者の答え「https にする」「見出しはローカルLLM」。引継ぎ書 217章）。
 * 宛先は Tailscale の https の住所（〜.ts.net）だけ。本文は登録したパソコンにだけ送る
 */
describe("parseLocalAddress", () => {
  it("https の Tailscale の住所だけ通す。末の / と港の番号は許す", () => {
    expect(parseLocalAddress("https://mypc.tail1234.ts.net")).toEqual({ ok: true, url: "https://mypc.tail1234.ts.net", host: "mypc.tail1234.ts.net" });
    expect(parseLocalAddress(" https://MyPC.tail1234.ts.net/ ")).toEqual({ ok: true, url: "https://mypc.tail1234.ts.net", host: "mypc.tail1234.ts.net" });
    expect(parseLocalAddress("https://mypc.tail1234.ts.net:8443")).toEqual({ ok: true, url: "https://mypc.tail1234.ts.net:8443", host: "mypc.tail1234.ts.net:8443" });
  });

  it("http・ほかの住所・番地・道の付いた住所は断る", () => {
    for (const bad of ["http://mypc.tail1234.ts.net", "https://example.com", "https://100.101.102.103", "https://mypc.tail1234.ts.net/api", "https://ts.net", "mypc.tail1234.ts.net", "https://evil.ts.net.example.com", ""]) {
      expect(parseLocalAddress(bad)).toEqual({ ok: false, reason: LOCAL_AI_ONLY_TAILSCALE });
    }
  });
});

describe("登録したパソコンの並び", () => {
  it("同じ住所は1つにし、外せる。形の崩れた記録は読まない", () => {
    let list = withLocalMachine([], { kind: "ollama", url: "https://a.tail1.ts.net" });
    list = withLocalMachine(list, { kind: "lmstudio", url: "https://a.tail1.ts.net:8443" });
    list = withLocalMachine(list, { kind: "ollama", url: "https://a.tail1.ts.net" });
    expect(list).toHaveLength(2);
    expect(withoutLocalMachine(list, "https://a.tail1.ts.net")).toEqual([{ kind: "lmstudio", url: "https://a.tail1.ts.net:8443" }]);
    expect(readLocalMachines([{ kind: "ollama", url: "https://a.tail1.ts.net" }, { kind: "x", url: "https://b.tail1.ts.net" }, { kind: "ollama", url: "http://c.tail1.ts.net" }, "壊れ"])).toEqual([
      { kind: "ollama", url: "https://a.tail1.ts.net" },
    ]);
  });

  // 2026-11-30 作者の答え「種類ごとに1台」：同じ種類の2台目を登録すると、前の1台と入れ替わる
  it("同じ種類の2台目は前の1台と入れ替わる（種類が違えば並ぶ）", () => {
    let list = withLocalMachine([], { kind: "ollama", url: "https://old.tail1.ts.net" });
    list = withLocalMachine(list, { kind: "lmstudio", url: "https://lm.tail1.ts.net:8443" });
    list = withLocalMachine(list, { kind: "ollama", url: "https://new.tail1.ts.net" });
    expect(list).toEqual([
      { kind: "lmstudio", url: "https://lm.tail1.ts.net:8443" },
      { kind: "ollama", url: "https://new.tail1.ts.net" },
    ]);
    expect(replacedBy(list, { kind: "lmstudio", url: "https://lm2.tail1.ts.net" })).toEqual({ kind: "lmstudio", url: "https://lm.tail1.ts.net:8443" });
    expect(replacedBy(list, { kind: "ollama", url: "https://new.tail1.ts.net" })).toBeUndefined();
  });

  it("見出しは「Ollama（住所）」", () => {
    expect(localAiLabel({ kind: "ollama", url: "https://mypc.tail1234.ts.net" })).toBe("Ollama（mypc.tail1234.ts.net）");
    expect(localAiLabel({ kind: "lmstudio", url: "https://mypc.tail1234.ts.net:8443" })).toBe("LM Studio（mypc.tail1234.ts.net:8443）");
  });
});

describe("checkLocalAi（つながるかの確かめ。本文は送らない）", () => {
  const reply = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

  it("Ollama は /api/tags、LM Studio は /v1/models でモデルの数を見る", async () => {
    const asked: string[] = [];
    const ollama = await checkLocalAi({ kind: "ollama", url: "https://a.tail1.ts.net" }, async (url) => {
      asked.push(url);
      return new Response(JSON.stringify({ models: [{ name: "gemma3" }, { name: "qwen3" }] }));
    });
    const lm = await checkLocalAi({ kind: "lmstudio", url: "https://a.tail1.ts.net:8443" }, async (url) => {
      asked.push(url);
      return new Response(JSON.stringify({ data: [{ id: "m1" }] }));
    });
    expect(asked).toEqual(["https://a.tail1.ts.net/api/tags", "https://a.tail1.ts.net:8443/v1/models"]);
    expect(localAiCheckText(ollama)).toBe("接続しました（モデル 2個）");
    expect(localAiCheckText(lm)).toBe("接続しました（モデル 1個）");
  });

  it("つながらない・返事がおかしいときは、パソコンと Tailscale と住所を確かめるよう言う", async () => {
    const off = await checkLocalAi({ kind: "ollama", url: "https://a.tail1.ts.net" }, async () => {
      throw new Error("つながらない");
    });
    expect(localAiCheckText(off)).toBe("接続できませんでした。パソコンと Tailscale が起動しているか、アドレスが正しいかを確認してください");
    expect(localAiCheckText(await checkLocalAi({ kind: "ollama", url: "https://a.tail1.ts.net" }, reply({}, 502)))).toBe(
      "接続できませんでした。パソコンと Tailscale が起動しているか、アドレスが正しいかを確認してください"
    );
  });
});
