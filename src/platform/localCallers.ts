import {
  AIError,
  buildLmStudioChatBody,
  buildOllamaChatBody,
  decideNumCtx,
  isGenerationModel,
  isLmStudioEmbeddingModel,
  parseLmStudioChatResponse,
  parseOllamaChatResponse,
  parseOllamaShow,
  parseOllamaTags,
  parseOpenAiModelEntries,
  resolveTokensPerChar,
  UNKNOWN_CONTEXT_WINDOW,
} from "../shared";
import { localFetch } from "./fetchTimeouts";
import type { LocalMachine } from "./localAi";
import type { ModelCall } from "./typoCheck";

/**
 * **ローカルLLM を呼ぶ口**（作者のパソコンの Ollama・LM Studio。引継ぎ書 221章）。
 *
 * 頼みの本体を作る・答えを読む・モデル情報を読むのは本体の部品（統合 v1.4.1 の `core/ollamaChat.ts`・`core/lmstudioChat.ts`）。
 * ここは送るだけ（宛先は登録した Tailscale の https の住所だけ。`localAi.ts`）。
 *
 * - Ollama の決まり（本体の実装ルール6）：`num_ctx` を必ず明示（`decideNumCtx`。モデルの文脈の長さは `/api/show` から）・
 *   `format` にスキーマ・`think: false`・`stream: false`（端末の通信は全部そろってから返す）
 * - **モデルの文脈に入りきらない頼みは送らない**（Ollama は入りきらない分を黙って切る）。その区切りの失敗として投げる
 * - エラー・空の答え・途中で切れた答えは投げる（ほかの呼ぶ口と同じ。0件にしない）
 * - LM Studio は断られた欄だけを外して出し直す（本体の決まり5：エラー文から原因を当てない。欄の名前が書いてあるときだけ外す）
 * - 待ち時間は本体の既定（300秒）
 */

const TIMEOUT_MS = 300_000;
/** 出力に空けておく量（本体の `OUTPUT_RESERVE_TOKENS`） */
const OUTPUT_RESERVE = 8192;
/** LM Studio の出力の上限（本体の既定の上限と同じ） */
const LM_MAX_TOKENS = 16384;

type Fetcher = (url: string, init: RequestInit, timeoutMs: number) => Promise<Response>;

const post = (fetcher: Fetcher, url: string, body: unknown, signal?: AbortSignal) =>
  fetcher(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}) }, TIMEOUT_MS);

async function textOf(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

/** Ollama のモデルの文脈の長さ（読めなければ `UNKNOWN_CONTEXT_WINDOW`。頼む口と同じ読み方） */
export async function ollamaContextWindow(machine: LocalMachine, model: string, fetcher: Fetcher = localFetch): Promise<number> {
  try {
    const response = await post(fetcher, `${machine.url}/api/show`, { model });
    const info = response.ok ? parseOllamaShow(await response.json()) : undefined;
    return info?.contextLength ?? UNKNOWN_CONTEXT_WINDOW;
  } catch {
    return UNKNOWN_CONTEXT_WINDOW;
  }
}

/** Ollama に頼む口 */
export function ollamaCaller(machine: LocalMachine, model: string, fetcher: Fetcher = localFetch): ModelCall {
  let contextWindow: number | undefined;
  const windowOf = async (): Promise<number> => (contextWindow ??= await ollamaContextWindow(machine, model, fetcher));
  return async ({ system, user, schema, temperature, signal }) => {
    const window = await windowOf();
    const promptChars = system.length + user.length;
    // 入りきるか：送る字の見積もり＋出力の予備がモデルの文脈の長さを超えるなら送らない（Ollama は黙って切る）
    const needed = Math.ceil(promptChars * resolveTokensPerChar()) + OUTPUT_RESERVE;
    if (needed > window) {
      throw new AIError(`この区切りはモデルの文脈（${window}）の上限を超えています。文脈の長いモデルを選んでください`, "bad_response");
    }
    const numCtx = decideNumCtx({ promptChars, contextWindow: window, outputReserve: OUTPUT_RESERVE });
    const body = buildOllamaChatBody({ model, system, user, schema, ...(temperature !== undefined ? { temperature } : {}), numCtx, think: false, stream: false });
    let response: Response;
    try {
      response = await post(fetcher, `${machine.url}/api/chat`, body, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new AIError("パソコンに接続できませんでした。パソコンと Tailscale が起動しているかを確認してください", "not_running");
    }
    const parsed = parseOllamaChatResponse(await textOf(response));
    if (!parsed.ok) {
      const kind = parsed.kind === "model_not_found" ? "model_not_found" : "bad_response";
      throw new AIError(`Ollama の回答を読み込めませんでした（${parsed.kind}）`, kind, parsed.detail);
    }
    if (parsed.truncated) throw new AIError("Ollama の回答が途中で終了しました", "bad_response", parsed.doneReason ?? "");
    if (!parsed.text.trim()) throw new AIError("Ollama から回答がありませんでした", "bad_response");
    return parsed.text;
  };
}

/** 断られた欄（答えに欄の名前が書いてあるときだけ外す） */
const OPTIONAL_FIELDS = ["response_format", "reasoning_effort", "chat_template_kwargs", "temperature"] as const;

/** LM Studio に頼む口 */
export function lmStudioCaller(machine: LocalMachine, model: string, fetcher: Fetcher = localFetch): ModelCall {
  return async ({ system, user, schema, temperature, signal }) => {
    const body = buildLmStudioChatBody({ model, system, user, schema, ...(temperature !== undefined ? { temperature } : {}), maxTokens: LM_MAX_TOKENS, disableThinking: true });
    for (let attempt = 0; attempt <= OPTIONAL_FIELDS.length; attempt++) {
      let response: Response;
      try {
        response = await post(fetcher, `${machine.url}/v1/chat/completions`, body, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new AIError("パソコンに接続できませんでした。パソコンと Tailscale が起動しているかを確認してください", "not_running");
      }
      const text = await textOf(response);
      if (response.status === 400) {
        const rejected = OPTIONAL_FIELDS.find((field) => field in body && text.includes(field));
        if (rejected) {
          delete body[rejected];
          continue;
        }
      }
      if (!response.ok) throw new AIError(`LM Studio が処理を拒否しました（HTTP ${response.status}）`, "bad_response", text.slice(0, 500));
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new AIError("LM Studio の回答を読み込めませんでした", "bad_response", text.slice(0, 500));
      }
      const parsed = parseLmStudioChatResponse(json);
      if (!parsed.ok) throw new AIError(`LM Studio の回答を読み込めませんでした（${parsed.kind}）`, "bad_response", parsed.detail ?? "");
      if (parsed.truncated) throw new AIError("LM Studio の回答が途中で終了しました", "bad_response");
      return parsed.text;
    }
    throw new AIError("LM Studio が処理を拒否しました", "bad_response");
  };
}

/** ローカルLLM の呼ぶ口 */
export function localCallerFor(machine: LocalMachine, model: string, fetcher: Fetcher = localFetch): ModelCall {
  return machine.kind === "ollama" ? ollamaCaller(machine, model, fetcher) : lmStudioCaller(machine, model, fetcher);
}

/** 選べるモデル（文章を書けるもの。埋め込み用は出さない）。本文は送らない */
export async function localModelNames(machine: LocalMachine, fetcher: Fetcher = localFetch): Promise<string[]> {
  if (machine.kind === "ollama") {
    const response = await fetcher(`${machine.url}/api/tags`, { method: "GET" }, 10_000);
    if (!response.ok) throw new AIError("モデルの一覧を読み込めませんでした", "bad_response");
    return parseOllamaTags(await response.json())
      .filter((entry) => isGenerationModel(entry.name, entry.capabilities))
      .map((entry) => entry.name);
  }
  const response = await fetcher(`${machine.url}/v1/models`, { method: "GET" }, 10_000);
  if (!response.ok) throw new AIError("モデルの一覧を読み込めませんでした", "bad_response");
  return parseOpenAiModelEntries(await response.json())
    .map((entry) => entry.id)
    .filter((id) => !isLmStudioEmbeddingModel(id, undefined));
}
