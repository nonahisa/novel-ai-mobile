import { decideSettingsConflict, isSettingsJsonPath } from "../shared";

/**
 * **同期でぶつかった設定資料（`設定/` の、1件1ファイルの JSON）を、項目ごとに合わせる**（2026-12-24）。呼ぶのは `syncConflict.ts`。
 * 前は、同じ人物を端末とパソコンで直すとファイル丸ごとで選ぶことになり、選ばなかった側の直しが今のファイルから消えていた。
 *
 * 合わせるのは統合の `core/settingsConflictRule.ts`（作者の裁定 2026-10-01）。ただし**モバイル版は、どちらの直しも1つも消えないと
 * 確かめられたときだけ**その答えを使い、ほかは今までどおり作者が選ぶ。統合の決まりは、AI の読みとみなした項目では新しいほうを採るが、
 * 作者が押して決めた値（承認した掘り下げメモ・見取り図の位置・固定した位置関係・伏線の状態）も、そこに入ることがある（引継ぎ書 361章）。
 *
 * - 同じ項目を両側が違うように変えていたら合わせない（更新時刻は新しいほう。機械が書く）
 * - 登場話数は、**両側とも足しただけのとき**は両方の和。どちらかが話を外した・番号を付け直したなら、ほかの項目と同じに見る（和にすると、
 *   外した話が戻り、付け直す前の番号が混ざる）
 * - 話の番号の欄（張った話・回収した話など）は、別々の欄でも、両側が変えていたら合わせない（付け直す前と後の番号が混ざる）
 * - 片側だけが変えた項目が、合わせた結果に残っていなければ合わせない
 * - 1件1ファイルでない台帳（年表・章立て・各話あらすじ など。`id` が無い）は合わせない。項目どうしが指し合っていて、別々に合わせると
 *   無い時期を指す年表になり、読めなくなる
 * - 形の番号（`schemaVersion`）が両側で違う・分かれる前の版が無い（両方の端末で別々に作った）・読めないなら合わせない
 */
export { isSettingsJsonPath };

type Fields = Record<string, unknown>;
/** 話の番号が1つ入る欄（伏線） */
const CHAPTER_KEYS = ["plantedChapter", "resolvedChapter", "plannedResolveChapter"];
/** 分かれる前に在った話を、1つも外していない */
const onlyAdded = (before: unknown, after: unknown): boolean => {
  const had = before === undefined || before === null ? [] : before;
  return Array.isArray(had) && Array.isArray(after) && had.every((chapter) => after.includes(chapter));
};

const parse = (text: string): Fields | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : undefined;
  } catch {
    return undefined;
  }
};
/** 欄の並びの違いを、値の違いと読まない */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1))) : inner
  ) ?? "";
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/** 合わせた中身。作者が選ぶべきなら undefined */
export function mergeSettingsTexts(input: { path: string; base: string; ours: string; theirs: string }): string | undefined {
  const [base, ours, theirs] = [parse(input.base), parse(input.ours), parse(input.theirs)];
  if (!base || !ours || !theirs) return undefined;
  if (typeof base.id !== "string" || base.id !== ours.id || base.id !== theirs.id) return undefined;
  if (!same(ours.schemaVersion, theirs.schemaVersion)) return undefined;

  const decision = decideSettingsConflict(input);
  if (decision.side === "conflict") return undefined;
  const text = decision.side === "merged" ? decision.text : decision.side === "ours" ? input.ours : input.theirs;
  const merged = parse(text);
  if (!merged) return undefined;
  const changed = (side: Fields) => CHAPTER_KEYS.some((key) => !same(base[key], side[key]));
  if (changed(ours) && changed(theirs) && CHAPTER_KEYS.some((key) => !same(ours[key], theirs[key]))) return undefined;
  for (const key of new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])) {
    if (key === "updatedAt" || same(ours[key], theirs[key])) continue;
    if (key === "appearedChapters" && onlyAdded(base[key], ours[key]) && onlyAdded(base[key], theirs[key])) {
      // 統合の部品は和にする。部品の側が変わっても気づけるよう、両側の話が全部入ったかを確かめる
      if (onlyAdded(ours[key], merged[key]) && onlyAdded(theirs[key], merged[key])) continue;
      return undefined;
    }
    const [byOurs, byTheirs] = [!same(base[key], ours[key]), !same(base[key], theirs[key])];
    if (byOurs && byTheirs) return undefined;
    if (!same(merged[key], byOurs ? ours[key] : theirs[key])) return undefined;
  }
  return text;
}
