import { describe, expect, it } from "vitest";
import { lmStudioCaller, localModelNames, ollamaCaller } from "../src/platform/localCallers";

/**
 * ローカルLLM を呼ぶ口（引継ぎ書 221章）。頼みの本体と答えの読み方は本体の部品（core/ollamaChat・lmstudioChat）。
 * 送るのはここ。パソコンは偽物（送ったものを覚えて、決めた答えを返す）
 */
const OLLAMA = { kind: "ollama" as const, url: "https://mypc.tail1.ts.net" };
const LM = { kind: "lmstudio" as const, url: "https://mypc.tail1.ts.net:8443" };

type Sent = { url: string; body: Record<string, unknown> };
function fakePc(answers: Record<string, (body: Record<string, unknown>) => Response>) {
  const sent: Sent[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    sent.push({ url, body });
    const path = new URL(url).pathname;
    const answer = answers[path];
    if (!answer) throw new Error(`知らない道 ${path}`);
    return answer(body);
  };
  return { sent, fetcher };
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const show = (contextLength: number) => () => json({ model_info: { "gemma3.context_length": contextLength }, capabilities: ["completion"] });
const request = { system: "決まり", user: "本文", schema: { type: "object" } };

describe("ollamaCaller", () => {
  it("/api/chat に num_ctx を明示し、format にスキーマ、think:false、stream:false で送り、本文を返す", async () => {
    const pc = fakePc({ "/api/show": show(32768), "/api/chat": () => json({ message: { content: "{\"a\":1}" }, done: true, done_reason: "stop" }) });
    const call = ollamaCaller(OLLAMA, "gemma3", pc.fetcher);
    expect(await call(request)).toBe("{\"a\":1}");
    const chat = pc.sent.find((s) => s.url.endsWith("/api/chat"))!;
    expect(chat.url).toBe("https://mypc.tail1.ts.net/api/chat");
    expect(chat.body).toMatchObject({ model: "gemma3", stream: false, format: { type: "object" }, think: false });
    expect((chat.body.options as { num_ctx: number }).num_ctx).toBeGreaterThanOrEqual(4096);
  });

  it("モデルの文脈に入りきらない頼みは送らずに投げる（Ollama は黙って切るので）", async () => {
    const pc = fakePc({ "/api/show": show(4096), "/api/chat": () => json({ message: { content: "x" }, done: true }) });
    const call = ollamaCaller(OLLAMA, "tiny", pc.fetcher);
    await expect(call({ ...request, user: "字".repeat(20000) })).rejects.toThrow(/の上限を超えています/);
    expect(pc.sent.some((s) => s.url.endsWith("/api/chat"))).toBe(false);
  });

  it("エラー・空の答え・途中で切れた答えは投げる（0件にしない）", async () => {
    const err = fakePc({ "/api/show": show(32768), "/api/chat": () => json({ error: "model 'x' not found" }, 404) });
    await expect(ollamaCaller(OLLAMA, "x", err.fetcher)(request)).rejects.toThrow();
    const empty = fakePc({ "/api/show": show(32768), "/api/chat": () => json({ message: { content: "" }, done: true }) });
    await expect(ollamaCaller(OLLAMA, "gemma3", empty.fetcher)(request)).rejects.toThrow();
    const cut = fakePc({ "/api/show": show(32768), "/api/chat": () => json({ message: { content: "{\"a\":" }, done: true, done_reason: "length" }) });
    await expect(ollamaCaller(OLLAMA, "gemma3", cut.fetcher)(request)).rejects.toThrow();
  });
});

describe("lmStudioCaller", () => {
  it("/v1/chat/completions に json_schema・思考を切る指定で送り、本文を返す", async () => {
    const pc = fakePc({ "/v1/chat/completions": () => json({ choices: [{ message: { content: "{\"a\":2}" }, finish_reason: "stop" }] }) });
    expect(await lmStudioCaller(LM, "m1", pc.fetcher)(request)).toBe("{\"a\":2}");
    expect(pc.sent[0]!.url).toBe("https://mypc.tail1.ts.net:8443/v1/chat/completions");
    expect(pc.sent[0]!.body).toMatchObject({ model: "m1", stream: false, response_format: { type: "json_schema" }, reasoning_effort: "none" });
  });

  it("断られた欄だけ外して出し直す", async () => {
    let first = true;
    const pc = fakePc({
      "/v1/chat/completions": () => {
        if (first) {
          first = false;
          return json({ error: "reasoning_effort is not supported" }, 400);
        }
        return json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] });
      },
    });
    expect(await lmStudioCaller(LM, "m1", pc.fetcher)(request)).toBe("ok");
    expect(pc.sent[1]!.body.reasoning_effort).toBeUndefined();
    expect(pc.sent[1]!.body.response_format).toBeDefined();
  });

  it("出力の上限で切れた答えは投げる", async () => {
    const pc = fakePc({ "/v1/chat/completions": () => json({ choices: [{ message: { content: "{\"a\":" }, finish_reason: "length" }] }) });
    await expect(lmStudioCaller(LM, "m1", pc.fetcher)(request)).rejects.toThrow();
  });
});

describe("localModelNames（選べるモデル。埋め込み用は出さない）", () => {
  it("Ollama は /api/tags、LM Studio は /v1/models", async () => {
    const ol = fakePc({ "/api/tags": () => json({ models: [{ name: "gemma3" }, { name: "bge-m3:embed" }] }) });
    expect(await localModelNames(OLLAMA, ol.fetcher)).toEqual(["gemma3"]);
    const lm = fakePc({ "/v1/models": () => json({ data: [{ id: "m1" }, { id: "text-embedding-x" }] }) });
    expect(await localModelNames(LM, lm.fetcher)).toEqual(["m1"]);
  });
});
