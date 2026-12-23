import { decideSettingsConflict, isSettingsJsonPath } from "../shared";

/**
 * **同期でぶつかった設定資料（`設定/` の JSON）を、項目ごとに合わせる**（2026-12-24）。呼ぶのは `syncConflict.ts`。
 *
 * 決まりは統合の `core/settingsConflictRule.ts` をそのまま使う（作者の裁定 2026-10-01「衝突した時だけ最新優先か聞く、作者が書き換えた
 * 項目は更新しない」）：重ならない変更は両方とも残す・作者が書いた項目が両側で違えば訊く・AI の読みどうしは新しいほう。
 * 前は、同じ人物を端末とパソコンで直すとファイル丸ごとで選ぶことになり、選ばなかった側の直しが今のファイルから消えていた。
 *
 * 足した守りは2つ：
 * - 両側で形の番号（`schemaVersion`）が違えば合わせない（新しい形の台帳を、知らないまま書き戻さない。`ledgerShapeGate.ts`）
 * - 分かれる前の版が無い（両方の端末で別々に作った）・読めないなら合わせない。統合は時刻の新しいほうを採るが、同じ番号で別の人物を
 *   起こしていたとき、片方が知らせなく消える
 */
export { isSettingsJsonPath };

const versionOf = (text: string): unknown => (JSON.parse(text) as { schemaVersion?: unknown } | null)?.schemaVersion;

/** 合わせた中身。決められない（作者が選ぶ）なら undefined */
export function mergeSettingsTexts(input: { path: string; base: string; ours: string; theirs: string }): string | undefined {
  try {
    if (versionOf(input.ours) !== versionOf(input.theirs)) return undefined;
    // 壊れた版を渡すと、統合の決まりは「分かれる前が無い」と同じに扱う
    if (typeof JSON.parse(input.base) !== "object" || JSON.parse(input.base) === null || Array.isArray(JSON.parse(input.base))) return undefined;
  } catch {
    return undefined;
  }
  const decision = decideSettingsConflict(input);
  switch (decision.side) {
    case "merged":
      return decision.text;
    case "ours":
      return input.ours;
    case "theirs":
      return input.theirs;
    case "conflict":
      return undefined;
  }
}
