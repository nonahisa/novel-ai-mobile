import { CLOUD_PROVIDERS, checkApiKey, keyCheckText, type CloudProvider, type CloudProviderId } from "./aiKeys";
import type { SecretVault } from "./secretVault";
import { typoCallerFor } from "./typoCallers";
import { describeChoice } from "./aiAssignment";
import type { ModelCall } from "./typoCheck";
import { localAiLabel, LOCAL_MACHINES_KEY, readLocalMachines, type LocalAiKind, type LocalMachine } from "./localAi";
import { localCallerFor, localModelNames, ollamaContextWindow } from "./localCallers";

/**
 * **使える AI を1か所で解く**（引継ぎ書 219章）。
 *
 * 誤字脱字・推敲・あらすじ・資料の読み直しの画面と［ほか］→［AI］は、どの AI が使えるか・名前・モデルの一覧・呼ぶ口を、
 * ここから引く（前は画面ごとに、鍵の置き場を見て `CLOUD_PROVIDERS` を引き、鍵を取って `typoCallerFor` を作っていた）。
 * クラウドの4つ（鍵を登録したもの）と、ローカルLLM（Ollama・LM Studio。［ほか］→［AI］の「ローカルLLM」で登録したパソコン。引継ぎ書 221章）。
 * ローカルLLM は種類ごとに1台を使う（同じ種類を2台登録していれば、あとから登録したほう。宛先は名前に出す：「Ollama（mypc.tail1234.ts.net）」）
 */

export type AiProviderId = CloudProviderId | LocalAiKind;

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
  /** モデルの文脈の長さ。Ollama だけ分かる（ほかは undefined。送る材料は本体の頭打ちの字数まで） */
  contextWindow(id: AiProviderId, model: string): Promise<number | undefined>;
  /**
   * 見積もりの「AI」の行（「Claude・claude-x」）。ローカルLLM は宛先を見せる（「Ollama（mypc.tail1234.ts.net）・gemma3」。
   * Android詳細設計書 3章 #1「宛先を見せる」）
   */
  describe(choice: { provider: AiProviderId; model: string }): string;
}

export interface UsableAiDeps {
  vault: Pick<SecretVault, "get">;
  /** モデルの一覧の訊き方（試しで替える） */
  checkKey?: typeof checkApiKey;
  /** 呼ぶ口の作り方（試しで替える） */
  callerFor?: (id: CloudProviderId, key: string, model: string) => ModelCall;
  /** 登録したパソコン（端末の設定 `novelai.localAi.machines`。`localMachinesOf`） */
  machines?: readonly LocalMachine[];
  /** ローカルLLM の呼ぶ口・モデルの一覧（試しで替える） */
  localCaller?: (machine: LocalMachine, model: string) => ModelCall;
  localModels?: (machine: LocalMachine) => Promise<string[]>;
}

/** 端末の設定から、登録したパソコンを読む */
export function localMachinesOf(settings: { get<T>(key: string, defaultValue?: T): T | undefined }): LocalMachine[] {
  return readLocalMachines(settings.get<unknown>(LOCAL_MACHINES_KEY, []));
}

const entryOf = (provider: CloudProvider): AiEntry => ({ id: provider.id, displayName: provider.displayName, local: false });

export async function loadUsableAis(deps: UsableAiDeps): Promise<UsableAis> {
  const checkKey = deps.checkKey ?? checkApiKey;
  const callerFor = deps.callerFor ?? typoCallerFor;
  const cloud: CloudProvider[] = [];
  for (const provider of CLOUD_PROVIDERS) if ((await deps.vault.get(provider.secret)) !== undefined) cloud.push(provider);
  // ローカルLLM は種類ごとに1台（あとから登録したほう）
  const local = new Map<LocalAiKind, LocalMachine>();
  for (const machine of deps.machines ?? []) local.set(machine.kind, machine);
  const localCaller = deps.localCaller ?? ((machine: LocalMachine, model: string) => localCallerFor(machine, model));
  const localModels = deps.localModels ?? ((machine: LocalMachine) => localModelNames(machine));
  const entries: AiEntry[] = [
    ...cloud.map(entryOf),
    ...(["ollama", "lmstudio"] as const)
      .map((kind) => local.get(kind))
      .filter((machine): machine is LocalMachine => machine !== undefined)
      .map((machine): AiEntry => ({ id: machine.kind, displayName: localAiLabel(machine), local: true })),
  ];
  const cloudOf = (id: string) => cloud.find((provider) => provider.id === id);
  const localOf = (id: string) => (id === "ollama" || id === "lmstudio" ? local.get(id) : undefined);
  return {
    entries,
    has: (id) => entries.some((entry) => entry.id === id),
    entry: (id) => entries.find((entry) => entry.id === id),
    async models(id) {
      const machine = localOf(id);
      if (machine) {
        try {
          const models = await localModels(machine);
          return { ok: true, models };
        } catch {
          return { ok: false, message: "パソコンからモデルの一覧を読み込めませんでした。パソコンと Tailscale が起動しているかを確認してください" };
        }
      }
      const provider = cloudOf(id);
      const key = provider ? await deps.vault.get(provider.secret) : undefined;
      if (!provider || !key) return { ok: false, message: "APIキーが見つかりません" };
      const check = await checkKey(provider.id, key);
      return check.kind === "ok" ? { ok: true, models: check.models } : { ok: false, message: keyCheckText(check) };
    },
    describe(choice) {
      const entry = entries.find((candidate) => candidate.id === choice.provider);
      return entry?.local ? `${entry.displayName}・${choice.model}` : describeChoice(choice);
    },
    async contextWindow(id, model) {
      const machine = id === "ollama" ? localOf(id) : undefined;
      return machine ? ollamaContextWindow(machine, model) : undefined;
    },
    async caller(id, model) {
      const machine = localOf(id);
      if (machine) return localCaller(machine, model);
      const provider = cloudOf(id);
      const key = provider ? await deps.vault.get(provider.secret) : undefined;
      return provider && key ? callerFor(provider.id, key, model) : undefined;
    },
  };
}
