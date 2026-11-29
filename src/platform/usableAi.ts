import { CLOUD_PROVIDERS, checkApiKey, keyCheckText, type CloudProvider, type CloudProviderId } from "./aiKeys";
import type { SecretVault } from "./secretVault";
import { typoCallerFor } from "./typoCallers";
import type { ModelCall } from "./typoCheck";

/**
 * **使える AI を1か所で解く**（引継ぎ書 219章）。
 *
 * 誤字脱字・推敲・あらすじ・資料の読み直しの画面と［ほか］→［AI］は、どの AI が使えるか・名前・モデルの一覧・呼ぶ口を、
 * ここから引く（前は画面ごとに、鍵の置き場を見て `CLOUD_PROVIDERS` を引き、鍵を取って `typoCallerFor` を作っていた）。
 * いまはクラウドの4つ（鍵を登録したもの）。ローカルLLM（Ollama・LM Studio）は次の段でここに足す
 */

export type AiProviderId = CloudProviderId;

export interface AiEntry {
  id: AiProviderId;
  /** 画面の名前（本体の表示名） */
  displayName: string;
  /** 手元の AI か（料金の確かめの窓を出さない。本体の `isLocalProviderId`） */
  local: boolean;
}

export type ModelList = { ok: true; models: string[] } | { ok: false; message: string };

export interface UsableAis {
  /** 使える AI（並びは画面に出す順） */
  readonly entries: readonly AiEntry[];
  has(id: string): boolean;
  entry(id: string): AiEntry | undefined;
  /** モデルの一覧（本文は送らない） */
  models(id: AiProviderId): Promise<ModelList>;
  /** 呼ぶ口。鍵が消えていれば undefined */
  caller(id: AiProviderId, model: string): Promise<ModelCall | undefined>;
}

export interface UsableAiDeps {
  vault: Pick<SecretVault, "get">;
  /** モデルの一覧の訊き方（試しで替える） */
  checkKey?: typeof checkApiKey;
  /** 呼ぶ口の作り方（試しで替える） */
  callerFor?: (id: CloudProviderId, key: string, model: string) => ModelCall;
}

const entryOf = (provider: CloudProvider): AiEntry => ({ id: provider.id, displayName: provider.displayName, local: false });

export async function loadUsableAis(deps: UsableAiDeps): Promise<UsableAis> {
  const checkKey = deps.checkKey ?? checkApiKey;
  const callerFor = deps.callerFor ?? typoCallerFor;
  const cloud: CloudProvider[] = [];
  for (const provider of CLOUD_PROVIDERS) if ((await deps.vault.get(provider.secret)) !== undefined) cloud.push(provider);
  const entries = cloud.map(entryOf);
  const cloudOf = (id: string) => cloud.find((provider) => provider.id === id);
  return {
    entries,
    has: (id) => cloudOf(id) !== undefined,
    entry: (id) => entries.find((entry) => entry.id === id),
    async models(id) {
      const provider = cloudOf(id);
      const key = provider ? await deps.vault.get(provider.secret) : undefined;
      if (!provider || !key) return { ok: false, message: "APIキーが見つかりません" };
      const check = await checkKey(provider.id, key);
      return check.kind === "ok" ? { ok: true, models: check.models } : { ok: false, message: keyCheckText(check) };
    },
    async caller(id, model) {
      const provider = cloudOf(id);
      const key = provider ? await deps.vault.get(provider.secret) : undefined;
      return provider && key ? callerFor(provider.id, key, model) : undefined;
    },
  };
}
