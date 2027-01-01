import { describe, expect, test } from "vitest";
import { AIError, type JsonRequest } from "../src/shared";
import { CLOUD_PROVIDERS, type CloudProviderId } from "../src/platform/aiKeys";
import { CONSULT_TEMPERATURE, cloudReplyCallerFor, localReplyCallerFor, replyCallerFor } from "../src/platform/consultCallers";
import type { LocalMachine } from "../src/platform/localAi";

/**
 * AIに相談：ふつうの文で答えをもらう口（クラウドの4つと、手元の AI の2つ）。本物の AI は呼ばない。
 * 「書き終えた答え」だけが返り、断り・途中・空・知らない終わり方・通信の失敗は投げることを、AI ごとに見る
 */
const KEY = "sk-himitsu-1234";
const REQUEST = { system: "決まり", user: "相談" };

function fakeFetch(answers: unknown[]) {
  const seen: JsonRequest[] = [];
  const fetcher = async <T,>(request: JsonRequest): Promise<T> => {
    seen.push(JSON.parse(JSON.stringify(request)) as JsonRequest);
    if (answers.length === 0) throw new Error("頼みすぎ");
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next as T;
  };
  return { fetcher, seen };
}
const http400 = (detail: string) => new AIError("Claudeがエラーを返しました (HTTP 400)。", "bad_response", detail);

const claude = (stop_reason: unknown, text = "見立てです", extra = {}) => ({ content: [{ type: "thinking", thinking: "考え中" }, { type: "text", text }], stop_reason, ...extra });
const chat = (finish_reason: unknown, content: unknown = "見立てです", extra = {}) => ({ choices: [{ message: { content, ...extra }, finish_reason }] });
const gemini = (finishReason: unknown, text = "見立てです") => ({ candidates: [{ content: { parts: [{ text: "考え中", thought: true }, { text }] }, finishReason }] });

const openAiLike = {
  ok: chat("stop"),
  断り: chat("stop", null, { refusal: "I can't help" }),
  内容で止められた: chat("content_filter"),
  途中で切れた: chat("length"),
  空: chat("stop", " \n"),
  形が違う: {},
  終わり方が無い: chat(undefined),
  知らない終わり方: chat("schema_enforcement_failed"),
};
const CASES: Record<CloudProviderId, { ok: unknown; [bad: string]: unknown }> = {
  claude: {
    ok: claude("end_turn"),
    断り: claude("refusal", "途中まで", { stop_details: { explanation: "方針" } }),
    途中で切れた: claude("max_tokens"),
    文脈があふれた: claude("model_context_window_exceeded"),
    空: claude("end_turn", " \n"),
    形が違う: {},
    schema_enforcement_failed: claude("schema_enforcement_failed"),
    知らない終わり方: claude("something_new"),
  },
  openai: openAiLike,
  sakura: openAiLike,
  gemini: {
    ok: gemini("STOP"),
    断り: { promptFeedback: { blockReason: "SAFETY" } },
    安全で止められた: gemini("SAFETY"),
    途中で切れた: gemini("MAX_TOKENS"),
    空: gemini("STOP", " \n"),
    形が違う: {},
    終わり方が無い: gemini(undefined),
    知らない終わり方: gemini("schema_enforcement_failed"),
  },
};

describe.each(Object.entries(CASES) as [CloudProviderId, (typeof CASES)[CloudProviderId]][])("%s", (id, { ok, ...bad }) => {
  test("書き終えた答えの文だけを返す（考えの中身は混ぜない）。形（スキーマ・JSON）は頼まない", async () => {
    const { fetcher, seen } = fakeFetch([ok]);
    expect(await cloudReplyCallerFor(id, KEY, "m", fetcher)(REQUEST)).toBe("見立てです");
    expect(JSON.stringify(seen[0]!.body)).not.toMatch(/schema|json/i);
    expect(JSON.stringify(seen[0]!.body)).toContain("決まり");
    expect(JSON.stringify(seen[0]!.body)).toContain("相談");
  });
  test("鍵は頭書きにだけある（URL にも本体にも無い）", async () => {
    const { fetcher, seen } = fakeFetch([ok]);
    await cloudReplyCallerFor(id, KEY, "m", fetcher)(REQUEST);
    expect(seen[0]!.url).not.toContain(KEY);
    expect(JSON.stringify(seen[0]!.body)).not.toContain(KEY);
    expect(JSON.stringify(seen[0]!.headers)).toContain(KEY);
  });
  test.each(Object.entries(bad))("%s答えは投げる。黙って出し直さない（料金がかかる）", async (_name, answer) => {
    const { fetcher, seen } = fakeFetch([answer, ok]);
    await expect(cloudReplyCallerFor(id, KEY, "m", fetcher)(REQUEST)).rejects.toThrow();
    expect(seen).toHaveLength(1);
  });
  test("通信の失敗・鍵の誤り・込み合いは、出し直さずに投げる", async () => {
    for (const kind of ["not_running", "authentication_failed", "rate_limited", "timeout"] as const) {
      const { fetcher, seen } = fakeFetch([new AIError("接続できません", kind), ok]);
      await expect(cloudReplyCallerFor(id, KEY, "m", fetcher)(REQUEST)).rejects.toThrow("接続できません");
      expect(seen).toHaveLength(1);
    }
  });
  test("失敗の文と詳しい訳に鍵が混ざっていたら伏せる", async () => {
    const { fetcher } = fakeFetch([new AIError(`鍵 ${KEY} が違います`, "authentication_failed", `Incorrect API key: ${KEY}`)]);
    const error = await cloudReplyCallerFor(id, KEY, "m", fetcher)(REQUEST).then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(AIError);
    expect(`${(error as AIError).message} ${(error as AIError).detail}`).not.toContain(KEY);
    expect((error as AIError).kind).toBe("authentication_failed");
  });
});

describe("断られた指定だけを外す", () => {
  test("Claude：温度は送らず、考える深さは low。断られたら外して1度だけ出し直す。残高の不足は出し直さない", async () => {
    const first = fakeFetch([http400("effort is not supported"), CASES.claude.ok]);
    await cloudReplyCallerFor("claude", KEY, "m", first.fetcher)({ ...REQUEST, temperature: 1 });
    expect(first.seen.map((r) => (r.body as Record<string, unknown>).output_config)).toEqual([{ effort: "low" }, undefined]);
    expect(first.seen[0]!.body).not.toHaveProperty("temperature");
    const twice = fakeFetch([http400("x"), http400("x"), CASES.claude.ok]);
    await expect(cloudReplyCallerFor("claude", KEY, "m", twice.fetcher)(REQUEST)).rejects.toThrow("HTTP 400");
    expect(twice.seen).toHaveLength(2);
    const poor = fakeFetch([http400("Your credit balance is too low"), CASES.claude.ok]);
    await expect(cloudReplyCallerFor("claude", KEY, "m", poor.fetcher)(REQUEST)).rejects.toThrow();
    expect(poor.seen).toHaveLength(1);
  });
  test("ChatGPT：温度 → max_completion_tokens の言い換え", async () => {
    const { fetcher, seen } = fakeFetch([http400("'temperature' is not supported"), http400("Unsupported parameter: 'max_completion_tokens'"), CASES.openai.ok]);
    await cloudReplyCallerFor("openai", KEY, "m", fetcher)(REQUEST);
    expect((seen[0]!.body as Record<string, unknown>).temperature).toBe(CONSULT_TEMPERATURE);
    expect(seen[2]!.body).toMatchObject({ max_tokens: 16000 });
    expect(seen[2]!.body).not.toHaveProperty("temperature");
    expect(seen[2]!.body).not.toHaveProperty("max_completion_tokens");
  });
  test("さくらのAI・Gemini：思考を止める指定を外す", async () => {
    const sakura = fakeFetch([http400("Bad Request"), CASES.sakura.ok]);
    await cloudReplyCallerFor("sakura", KEY, "m", sakura.fetcher)(REQUEST);
    expect(sakura.seen.map((r) => "chat_template_kwargs" in (r.body as object))).toEqual([true, false]);
    const g = fakeFetch([http400("INVALID_ARGUMENT"), CASES.gemini.ok]);
    await cloudReplyCallerFor("gemini", KEY, "m", g.fetcher)(REQUEST);
    expect(g.seen.map((r) => "thinkingConfig" in (r.body as { generationConfig: object }).generationConfig)).toEqual([true, false]);
  });
});

describe("手元の AI", () => {
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  const pc = (chatAnswer: () => Response, contextLength = 32768) => {
    const sent: Record<string, unknown>[] = [];
    const fetcher = async (url: string, init: RequestInit) => {
      if (url.endsWith("/api/show")) return json({ model_info: { "gemma3.context_length": contextLength }, capabilities: ["completion"] });
      sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return chatAnswer();
    };
    return { sent, fetcher };
  };
  const OLLAMA: LocalMachine = { kind: "ollama", url: "https://mypc.tail1.ts.net" };
  const LM: LocalMachine = { kind: "lmstudio", url: "https://mypc.tail1.ts.net:8443" };
  const ollama = (content: string, done_reason = "stop") => () => json({ message: { content }, done: true, done_reason });

  test("Ollama：形（format）を頼まず、思考を切り、答えの文を返す", async () => {
    const { sent, fetcher } = pc(ollama("見立てです\n"));
    expect(await localReplyCallerFor(OLLAMA, "gemma3", fetcher)(REQUEST)).toBe("見立てです");
    expect(sent[0]).not.toHaveProperty("format");
    expect(sent[0]).toMatchObject({ think: false, stream: false, options: { temperature: CONSULT_TEMPERATURE } });
  });
  test("LM Studio：形（response_format）を頼まない", async () => {
    const { sent, fetcher } = pc(() => json(chat("stop")));
    expect(await localReplyCallerFor(LM, "m", fetcher)(REQUEST)).toBe("見立てです");
    expect(sent[0]).not.toHaveProperty("response_format");
  });
  test.each([
    ["Ollama 途中", OLLAMA, ollama("途中", "length")],
    ["Ollama 空", OLLAMA, ollama(" ")],
    ["Ollama 失敗", OLLAMA, () => json({ error: "model not found" }, 404)],
    ["LM Studio 途中", LM, () => json(chat("length"))],
    ["LM Studio 空", LM, () => json(chat("stop", " "))],
    ["LM Studio 失敗", LM, () => json({}, 500)],
  ] as const)("%s は投げる", async (_name, machine, answer) => {
    await expect(localReplyCallerFor(machine, "m", pc(answer).fetcher)(REQUEST)).rejects.toThrow();
  });
  test("つながらなければ投げる。文脈に入りきらない相談は送らず、「この相談は」と言う", async () => {
    const down = async (url: string) => {
      if (url.endsWith("/api/show")) return json({ model_info: { "gemma3.context_length": 32768 } });
      throw new TypeError("fetch failed");
    };
    await expect(localReplyCallerFor(OLLAMA, "m", down)(REQUEST)).rejects.toThrow("パソコンに接続できませんでした");
    const small = pc(ollama("x"), 4096);
    await expect(localReplyCallerFor(OLLAMA, "m", small.fetcher)({ ...REQUEST, user: "字".repeat(20000) })).rejects.toThrow(/^この相談は.*の上限を超えています/);
    expect(small.sent).toHaveLength(0);
  });
});

describe("選んだ AI の口", () => {
  test("鍵・パソコンの登録があるときだけ返す", async () => {
    const vault = { get: async (name: string) => (name === "novelai.claude.apiKey" ? KEY : undefined) };
    const source = { vault, providers: CLOUD_PROVIDERS, machines: [] };
    expect(await replyCallerFor(source, "claude", "m")).toBeTypeOf("function");
    expect(await replyCallerFor(source, "gemini", "m")).toBeUndefined();
    expect(await replyCallerFor(source, "ollama", "m")).toBeUndefined();
    expect(await replyCallerFor({ ...source, machines: [{ kind: "ollama", url: "https://a.ts.net" }] }, "ollama", "m")).toBeTypeOf("function");
  });
});
