import { localFetch } from "./fetchTimeouts";

/**
 * **ローカルLLM**（作者のパソコンの Ollama・LM Studio）の登録（Android詳細設計書 3章 #1【決定】2026-10-31 作者「Tailscale 経由だけ」。
 * 2026-11-29 作者の答え「https にする（パソコンで tailscale serve を1回）」「見出しは「ローカルLLM」」。引継ぎ書 217章）。
 *
 * - 宛先は Tailscale の https の住所（`https://<名前>.ts.net`。港の番号は許す）だけ。http・番地・ほかの住所は登録しない
 *   （端末の http の止めを緩めない。Tailscale の中は暗号化されていて、登録したパソコンにだけ送る）
 * - 登録は端末の設定に置く（同期しない。設計書 8章）。この端末で登録したパソコンにだけ本文を送る
 * - つながるかの確かめは、モデルの一覧を訊くだけ（本文は送らない）。Ollama は `/api/tags`、LM Studio は `/v1/models`
 */

export type LocalAiKind = "ollama" | "lmstudio";

export interface LocalMachine {
  kind: LocalAiKind;
  /** `https://<名前>.ts.net[:港]`（末の / なし・小文字） */
  url: string;
}

export const LOCAL_MACHINES_KEY = "novelai.localAi.machines";

export const LOCAL_AI_KIND_LABELS: Record<LocalAiKind, string> = { ollama: "Ollama", lmstudio: "LM Studio" };

export const LOCAL_AI_ONLY_TAILSCALE = "Tailscale のアドレス（https://〜.ts.net）だけ登録できます";

/** Tailscale の住所の名前（`<機械>.<tailnet>.ts.net`。字は英数字とハイフン） */
const TS_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\.ts\.net$/;

export type ParsedAddress = { ok: true; url: string; host: string } | { ok: false; reason: string };

/** 打った住所を、登録できる形に。できなければ訳 */
export function parseLocalAddress(input: string): ParsedAddress {
  const refuse = { ok: false as const, reason: LOCAL_AI_ONLY_TAILSCALE };
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return refuse;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return refuse;
  if (url.pathname !== "/" && url.pathname !== "") return refuse;
  const hostname = url.hostname.toLowerCase();
  if (!TS_HOST.test(hostname) || hostname.split(".").length < 4) return refuse;
  const host = url.port ? `${hostname}:${url.port}` : hostname;
  return { ok: true, url: `https://${host}`, host };
}

/** 端末の設定から読む。知らない種類・登録できない住所は読まない */
export function readLocalMachines(raw: unknown): LocalMachine[] {
  if (!Array.isArray(raw)) return [];
  const out: LocalMachine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { kind, url } = item as Partial<LocalMachine>;
    if (kind !== "ollama" && kind !== "lmstudio") continue;
    const parsed = typeof url === "string" ? parseLocalAddress(url) : undefined;
    if (!parsed?.ok || parsed.url !== url) continue;
    if (!out.some((m) => m.url === url)) out.push({ kind, url });
  }
  return out;
}

/**
 * 足す。**種類ごとに1台**（2026-11-30 作者の答え）：同じ種類の前の1台と入れ替わる（同じ住所も入れ替える）。
 * 機能に割り当てるのは種類（ollama・lmstudio）なので、1種類に1台なら本文の送り先が1つに決まる
 */
export function withLocalMachine(list: readonly LocalMachine[], machine: LocalMachine): LocalMachine[] {
  return [...list.filter((m) => m.url !== machine.url && m.kind !== machine.kind), machine];
}

/** 登録すると入れ替わる前の1台（同じ種類で、住所が違うもの）。無ければ undefined */
export function replacedBy(list: readonly LocalMachine[], machine: LocalMachine): LocalMachine | undefined {
  return list.find((m) => m.kind === machine.kind && m.url !== machine.url);
}

export function withoutLocalMachine(list: readonly LocalMachine[], url: string): LocalMachine[] {
  return list.filter((m) => m.url !== url);
}

/** 画面の見出し「Ollama（mypc.tail1234.ts.net）」 */
export function localAiLabel(machine: LocalMachine): string {
  return `${LOCAL_AI_KIND_LABELS[machine.kind]}（${machine.url.replace(/^https:\/\//, "")}）`;
}

export type LocalAiCheck = { kind: "ok"; models: string[] } | { kind: "unreachable" };

type CheckFetch = (url: string, init: RequestInit, timeoutMs: number) => Promise<Response>;

/** つながるか（モデルの一覧を訊くだけ。本文は送らない） */
export async function checkLocalAi(machine: LocalMachine, fetcher: CheckFetch = localFetch): Promise<LocalAiCheck> {
  const path = machine.kind === "ollama" ? "/api/tags" : "/v1/models";
  try {
    const response = await fetcher(`${machine.url}${path}`, { method: "GET" }, 10_000);
    if (!response.ok) return { kind: "unreachable" };
    const body = (await response.json()) as { models?: Array<{ name?: unknown }>; data?: Array<{ id?: unknown }> };
    const names =
      machine.kind === "ollama"
        ? (body.models ?? []).map((m) => m.name).filter((n): n is string => typeof n === "string")
        : (body.data ?? []).map((m) => m.id).filter((n): n is string => typeof n === "string");
    return { kind: "ok", models: names };
  } catch {
    return { kind: "unreachable" };
  }
}

export function localAiCheckText(check: LocalAiCheck): string {
  return check.kind === "ok"
    ? `接続しました（モデル ${check.models.length}個）`
    : "接続できませんでした。パソコンと Tailscale が起動しているか、アドレスが正しいかを確認してください";
}
