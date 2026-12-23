import { AIError, fetchJson, type JsonRequest } from "../shared";
import type { CloudProviderId, CLOUD_PROVIDERS } from "./aiKeys";
import type { LocalMachine } from "./localAi";
import { localCallerFor } from "./localCallers";
import { chatText, geminiText, isInvalidArgument, isUnsupportedParameter } from "./typoCallers";
import type { AiProviderId } from "./usableAi";

/**
 * **ふつうの文で答えをもらう口**（AIに相談）。校正の口（`ModelCall`）は決まった形（スキーマ）の答えが前提なので、別に置く。
 * 校正の口には触れない。
 *
 * - 鍵は頭書きにだけ置く。URL には入れない。失敗の文に鍵が混ざっていたら伏せる
 * - **「書き終えた」と分かる答えだけを返す。** 断り・途中で切れた・空・形が違う・知らない終わり方は、どれも投げる
 *   （途中までの文を、答えとして見せない）
 * - 断られた指定だけを外して出し直す（校正の口と同じ決まり）。それ以外は黙って出し直さない（1回ごとに料金がかかる）
 */

export type ReplyCall = (request: { system: string; user: string; temperature?: number; signal?: AbortSignal }) => Promise<string>;

/** 揺らし（本体の `WORK_CHAT_TEMPERATURE` と同じ値。試験で照らす）。Claude には送らない */
export const CONSULT_TEMPERATURE = 0.7;

type Fetcher = <T>(request: JsonRequest) => Promise<T>;

const MAX_OUTPUT_TOKENS = 16000;
const TIMEOUT_MS = 180_000;

const REFUSED = "AI がこの相談に答えるのを断りました";
const CUT = "AI の答えが途中で切れました";
const EMPTY = "AI の答えが空でした";
const UNFINISHED = "AI が答えを書き終えませんでした。もう一度送ると、できることがあります";

/** 鍵が混ざった失敗の文を伏せる（AI の側の答えに鍵の一部が返ってくることがある） */
function hidingKey(key: string, call: ReplyCall): ReplyCall {
  const hide = (text: string) => text.split(key).join("（鍵）");
  return async (request) => {
    try {
      return await call(request);
    } catch (error) {
      if (!(error instanceof Error) || !key) throw error;
      const detail = error instanceof AIError ? error.detail : undefined;
      if (!error.message.includes(key) && !detail?.includes(key)) throw error;
      throw new AIError(hide(error.message), error instanceof AIError ? error.kind : "bad_response", detail === undefined ? undefined : hide(detail));
    }
  };
}

/* ---------- Claude ---------- */

interface ClaudeReply {
  content?: { type: string; text?: string }[];
  stop_reason?: string | null;
  stop_details?: { explanation?: string } | null;
}

/** Claude の答えから文を取り出す。最後まで書いた答え（`end_turn`・`stop_sequence`）だけを通す */
export function claudeReplyText(response: ClaudeReply): string {
  switch (response.stop_reason) {
    case "end_turn":
    case "stop_sequence":
      break;
    case "refusal":
      throw new Error(`${REFUSED}${response.stop_details?.explanation ? `（${response.stop_details.explanation}）` : ""}`);
    case "max_tokens":
    case "model_context_window_exceeded":
      throw new Error(CUT);
    default:
      // `schema_enforcement_failed` もここ。形を頼んでいないので起きないはずだが、起きても途中の文は見せない
      throw new Error(UNFINISHED);
  }
  const text = (response.content ?? []).flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : [])).join("");
  if (!text.trim()) throw new Error(EMPTY);
  return text.trim();
}

/** 温度は送らない（新しいモデルは断る）。考える深さは校正と同じ low。受け付けないモデルなら、それだけ外す */
export function claudeReplyCaller(key: string, model: string, fetcher: Fetcher = fetchJson): ReplyCall {
  return hidingKey(key, async ({ system, user, signal }) => {
    const headers = { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" };
    const send = (effort: boolean) =>
      fetcher<ClaudeReply>({
        url: "https://api.anthropic.com/v1/messages",
        method: "POST",
        headers,
        body: { model, max_tokens: MAX_OUTPUT_TOKENS, system, messages: [{ role: "user", content: user }], ...(effort ? { output_config: { effort: "low" } } : {}) },
        timeoutMs: TIMEOUT_MS,
        signal,
        label: "Claude",
      });
    let response: ClaudeReply;
    try {
      response = await send(true);
    } catch (error) {
      // 残高の不足も 400 で返る。外しても直らないので、そのまま返す
      const billing = error instanceof AIError && /credit balance|billing/i.test(`${error.message} ${error.detail ?? ""}`);
      if (billing || !(error instanceof AIError && error.kind === "bad_response" && /HTTP 400/.test(error.message))) throw error;
      response = await send(false);
    }
    return claudeReplyText(response);
  });
}

/* ---------- ChatGPT・さくらのAI（OpenAI の形） ---------- */

type OpenAiReply = Parameters<typeof chatText>[0];

/** 断り・途中・空の見分けは校正の口と同じ `chatText`。止められた・知らない終わり方は、先に落とす */
export function openAiReplyText(response: OpenAiReply): string {
  const finish = response.choices?.[0]?.finish_reason;
  if (finish === "content_filter") throw new Error(REFUSED);
  const text = chatText(response);
  if (finish !== "stop") throw new Error(UNFINISHED);
  return text.trim();
}

const messagesOf = (system: string, user: string) => [
  { role: "system", content: system },
  { role: "user", content: user },
];

export function openAIReplyCaller(key: string, model: string, fetcher: Fetcher = fetchJson): ReplyCall {
  return hidingKey(key, async ({ system, user, temperature, signal }) => {
    const body: Record<string, unknown> = { model, messages: messagesOf(system, user), temperature: temperature ?? CONSULT_TEMPERATURE, max_completion_tokens: MAX_OUTPUT_TOKENS };
    for (;;) {
      try {
        return openAiReplyText(
          await fetcher<OpenAiReply>({ url: "https://api.openai.com/v1/chat/completions", method: "POST", headers: { Authorization: `Bearer ${key}` }, body, timeoutMs: TIMEOUT_MS, signal, label: "ChatGPT" })
        );
      } catch (error) {
        // どちらも1度外せば次は当たらないので、多くて3回で終わる
        if (body.temperature !== undefined && isUnsupportedParameter(error, "temperature")) {
          delete body.temperature;
        } else if (body.max_completion_tokens !== undefined && isUnsupportedParameter(error, "max_completion_tokens")) {
          body.max_tokens = body.max_completion_tokens;
          delete body.max_completion_tokens;
        } else throw error;
      }
    }
  });
}

export function sakuraReplyCaller(key: string, model: string, fetcher: Fetcher = fetchJson): ReplyCall {
  return hidingKey(key, async ({ system, user, temperature, signal }) => {
    const body: Record<string, unknown> = {
      model,
      messages: messagesOf(system, user),
      temperature: temperature ?? CONSULT_TEMPERATURE,
      max_tokens: MAX_OUTPUT_TOKENS,
      stream: false,
      chat_template_kwargs: { enable_thinking: false, thinking: false },
    };
    for (;;) {
      try {
        return openAiReplyText(
          await fetcher<OpenAiReply>({ url: "https://api.ai.sakura.ad.jp/v1/chat/completions", method: "POST", headers: { Authorization: `Bearer ${key}` }, body, timeoutMs: TIMEOUT_MS, signal, label: "さくらのAI Engine" })
        );
      } catch (error) {
        if (body.temperature !== undefined && isUnsupportedParameter(error, "temperature")) delete body.temperature;
        else if (body.chat_template_kwargs !== undefined && isInvalidArgument(error)) delete body.chat_template_kwargs;
        else throw error;
      }
    }
  });
}

/* ---------- Gemini ---------- */

type GeminiReply = Parameters<typeof geminiText>[0];

export function geminiReplyText(response: GeminiReply): string {
  const text = geminiText(response);
  if (response.candidates?.[0]?.finishReason !== "STOP") throw new Error(UNFINISHED);
  return text.trim();
}

/** JSON で返す指定は付けない。思考を止める指定を断られたら、それだけ外す */
export function geminiReplyCaller(key: string, model: string, fetcher: Fetcher = fetchJson): ReplyCall {
  return hidingKey(key, async ({ system, user, temperature, signal }) => {
    const send = (thinkingOff: boolean) =>
      fetcher<GeminiReply>({
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        method: "POST",
        headers: { "x-goog-api-key": key },
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: temperature ?? CONSULT_TEMPERATURE, maxOutputTokens: MAX_OUTPUT_TOKENS, ...(thinkingOff ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
        },
        timeoutMs: TIMEOUT_MS,
        signal,
        label: "Gemini",
      });
    let response: GeminiReply;
    try {
      response = await send(true);
    } catch (error) {
      if (!isInvalidArgument(error)) throw error;
      response = await send(false);
    }
    return geminiReplyText(response);
  });
}

/* ---------- 選ぶ ---------- */

export function cloudReplyCallerFor(provider: CloudProviderId, key: string, model: string, fetcher: Fetcher = fetchJson): ReplyCall {
  switch (provider) {
    case "claude":
      return claudeReplyCaller(key, model, fetcher);
    case "openai":
      return openAIReplyCaller(key, model, fetcher);
    case "gemini":
      return geminiReplyCaller(key, model, fetcher);
    case "sakura":
      return sakuraReplyCaller(key, model, fetcher);
  }
}

/**
 * 手元の AI。校正の口はスキーマを渡さなければ、形を頼まずに送る（本体の部品がそう作ってある）ので、そのまま使う。
 * 断り・途中・空・文脈に入りきらないの見分けも同じ。「この区切り」は校正の言い方なので替える
 */
export function localReplyCallerFor(machine: LocalMachine, model: string, fetcher?: Parameters<typeof localCallerFor>[2]): ReplyCall {
  const call = localCallerFor(machine, model, fetcher);
  return async ({ system, user, temperature, signal }) => {
    try {
      return (await call({ system, user, schema: undefined, temperature: temperature ?? CONSULT_TEMPERATURE, signal })).trim();
    } catch (error) {
      if (error instanceof AIError && error.message.startsWith("この区切りは")) throw new AIError(error.message.replace("この区切りは", "この相談は"), error.kind, error.detail);
      throw error;
    }
  };
}

export interface ReplyCallerSource {
  vault: { get(name: (typeof CLOUD_PROVIDERS)[number]["secret"]): Promise<string | undefined> };
  providers: typeof CLOUD_PROVIDERS;
  machines?: readonly LocalMachine[];
}

/** 選んだ AI の口。鍵やパソコンの登録が消えていれば undefined（`usableAi.ts` の `caller` と同じ引き方） */
export async function replyCallerFor(source: ReplyCallerSource, id: AiProviderId, model: string): Promise<ReplyCall | undefined> {
  if (id === "ollama" || id === "lmstudio") {
    // 同じ種類が2台あれば、あとから登録したほう
    const machine = (source.machines ?? []).filter((entry) => entry.kind === id).pop();
    return machine && localReplyCallerFor(machine, model);
  }
  const provider = source.providers.find((entry) => entry.id === id);
  const key = provider && (await source.vault.get(provider.secret));
  return key ? cloudReplyCallerFor(id, key, model) : undefined;
}
