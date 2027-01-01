import type { AiProviderId, UsableAis } from "../platform/usableAi";
import { chooseFrom } from "./dialog";

/**
 * **その回だけ使う AI を選ぶ**（設計書 7章「走らせる直前の見積もり（F）：『どの AI で』の行を押すと、その回だけ別の AI に替えられる」）。
 * 使える AI（`platform/usableAi.ts`）を並べ、選んだ AI のモデルの一覧（本文は送らない）からモデルを選ぶ。設定（既定・機能ごとの割り当て）は変えない
 */
export async function chooseAiForRun(
  usable: Pick<UsableAis, "entries" | "models">,
  toast: (text: string) => void
): Promise<{ provider: AiProviderId; model: string } | undefined> {
  if (usable.entries.length === 0) {
    toast("先に APIキーを登録してください");
    return undefined;
  }
  const picked = await chooseFrom(usable.entries.map((entry) => ({ id: entry.id, label: entry.displayName })));
  const entry = usable.entries.find((candidate) => candidate.id === picked);
  if (!entry) return undefined;
  const list = await usable.models(entry.id);
  if (!list.ok || list.models.length === 0) {
    toast(list.ok ? "選べるモデルがありません" : "モデルの一覧を読み込めませんでした");
    return undefined;
  }
  const model = await chooseFrom(list.models.map((name) => ({ id: name, label: name })));
  return model ? { provider: entry.id, model } : undefined;
}
