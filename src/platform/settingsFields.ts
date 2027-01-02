import { recordFieldNames } from "novel-ai-assistant/src/core/recordFieldLabels";
import { mergeRecordFields } from "novel-ai-assistant/src/core/recordFieldMerge";
import { FORESHADOW_STATUS_FIELDS } from "novel-ai-assistant/src/core/recordFieldTable";
import { isWorkConfigPath } from "novel-ai-assistant/src/core/workConfigMerge";
import { detectJsonFileFormat, formatJsonForFile } from "novel-ai-assistant/src/core/jsonFileFormat";
import { parseRecord, sameValue } from "novel-ai-assistant/src/core/jsonCompare";
import { decideSettingsConflict } from "../shared";
import type { SettingsTexts } from "./settingsMerge";

/**
 * **両方で違う設定資料を、違う項目だけ作者に選んでもらって合わせる**（D0414。記録 452章。画面は `app/conflictScreen.ts`）。
 *
 * 決まりは足さない：選んだ側の値をもう片方にも入れて「両方とも同じに直した」形にし、同じ部品（`decideSettingsConflict`）に合わせさせる。
 * ほかの項目は、いつもの自動の合わせのまま。選んだとおりにならない資料では undefined を返し、画面は資料ごとに選ぶ形にする
 */
export type FieldSide = "ours" | "theirs";
type Fields = Record<string, unknown>;
export interface FieldChoice {
  /** 欄の名前（英字）。伏線の状態のように組で決まる物は、まとめて1つ */
  key: string;
  label: string;
  ours: unknown;
  theirs: unknown;
}

/** 部品の呼び名と同じ字（字で照らす）。フォルダーの名前は、項目ごとに混ぜると本文が見つからなくなるので、ここに入れない（資料ごとに選ぶ） */
const CONFIG_LABELS: Readonly<Record<string, string>> = {
  workTitle: "作品名",
  announce: "告知の設定",
  series: "シリーズのつながり",
  kind: "作品の種類",
  nameOrigin: "名前の系統",
  memoMarkers: "メモの印",
  noteArticles: "note の記事",
};

/** 1つの選びで一緒に動かす欄 */
const groupOf = (key: string): readonly string[] => (key === "status" ? FORESHADOW_STATUS_FIELDS : [key]);

/** いま両方で違っていて、部品が決めない欄。項目ごとに選べない物は undefined */
function asked(texts: SettingsTexts, base: Fields | undefined, ours: Fields, theirs: Fields): string[] | undefined {
  const text = (value: Fields) => JSON.stringify(value);
  const decision = decideSettingsConflict({ ...texts, ours: text(ours), theirs: text(theirs) });
  if (decision.side !== "conflict") return [];
  // 呼び名の付かない訳（JSON として読めない・番号や作成日が違う・合わせると読めない）は、項目の話ではない
  if (!decision.fields) return undefined;
  if (isWorkConfigPath(texts.path)) {
    const keys = [...new Set([...Object.keys(ours), ...Object.keys(theirs)])].filter((key) => CONFIG_LABELS[key] !== undefined && decision.fields!.includes(CONFIG_LABELS[key]) && !sameValue(ours[key], theirs[key]));
    return keys.length === decision.fields.length ? keys : undefined;
  }
  // 番号の無い台帳（年表・章立てなど）は、並びの丸ごとが1つの欄になる。項目ごとに選ぶ意味が無い
  if (typeof ours.id !== "string") return undefined;
  const merged = mergeRecordFields(base, ours, theirs, { baseUnknown: texts.baseUnreadable === true });
  if (merged.kind !== "conflict") return undefined;
  // 分かれる前が無く、名前も違う：同じ名前で別々に作った資料
  return !base && merged.keys.some((key) => key === "name" || key === "label") ? undefined : merged.keys;
}

/** 選んだ側の値を、もう片方にも入れる */
function settle(ours: Fields, theirs: Fields, key: string, side: FieldSide): void {
  const [from, to] = side === "ours" ? [ours, theirs] : [theirs, ours];
  for (const one of groupOf(key)) {
    if (from[one] === undefined) delete to[one];
    else to[one] = from[one];
  }
}

function settled(texts: SettingsTexts, choose: (key: string) => FieldSide | undefined): { keys: string[]; text: string } | undefined {
  const [oursWas, theirsWas] = [parseRecord(texts.ours), parseRecord(texts.theirs)];
  const base = texts.base === undefined ? undefined : parseRecord(texts.base);
  if (!oursWas || !theirsWas || (texts.base !== undefined && !base)) return undefined;
  const [ours, theirs] = [{ ...oursWas }, { ...theirsWas }] as [Fields, Fields];
  const keys: string[] = [];
  for (;;) {
    const more = asked(texts, base, ours, theirs);
    if (!more) return undefined;
    if (more.length === 0) break;
    for (const key of more) {
      const side = choose(key);
      // 選んでもまだ違うと言われるなら、この形では決められない
      if (!side || keys.includes(key)) return undefined;
      keys.push(key);
      settle(ours, theirs, key, side);
    }
  }
  const decision = decideSettingsConflict({ ...texts, ours: JSON.stringify(ours), theirs: JSON.stringify(theirs) });
  if (decision.side === "conflict") return undefined;
  const value = decision.side === "merged" ? parseRecord(decision.text) : decision.side === "ours" ? ours : theirs;
  if (!value) return undefined;
  // 部品がほかの欄と一緒に組み直して、選んだ値でなくなっていないか
  for (const key of keys) {
    const from = choose(key) === "ours" ? oursWas : theirsWas;
    if (!groupOf(key).every((one) => sameValue(value[one], from[one]))) return undefined;
  }
  // 片方と同じ中身になったら、その字のまま（字下げや並びだけの違いで書き直さない）
  const text = sameValue(value, theirsWas) ? texts.theirs : sameValue(value, oursWas) ? texts.ours : formatJsonForFile(value, detectJsonFileFormat(new TextEncoder().encode(texts.ours)));
  return { keys, text };
}

/** 作者に選んでもらう項目。項目ごとに選べない資料は undefined */
export function askedFields(texts: SettingsTexts): FieldChoice[] | undefined {
  try {
    // どちらを選んでも合わせられることを、画面に出す前に確かめる
    const [a, b] = (["ours", "theirs"] as const).map((side) => settled(texts, () => side));
    if (!a || !b) return undefined;
    const keys = [...new Set([...a.keys, ...b.keys])];
    if (keys.length === 0) return undefined;
    const [ours, theirs] = [parseRecord(texts.ours)!, parseRecord(texts.theirs)!];
    const pick = (side: Fields, key: string) => (key === "status" ? Object.fromEntries(groupOf(key).map((one) => [one, side[one]])) : side[key]);
    const config = isWorkConfigPath(texts.path);
    return keys.map((key) => ({ key, label: config ? CONFIG_LABELS[key]! : recordFieldNames([key])[0]!, ours: pick(ours, key), theirs: pick(theirs, key) }));
  } catch {
    return undefined;
  }
}

/** 選んだとおりに合わせた中身。そのとおりにならなければ undefined（何も書かない） */
export function resolveFields(texts: SettingsTexts, choices: Readonly<Record<string, FieldSide>>): string | undefined {
  try {
    return settled(texts, (key) => (Object.hasOwn(choices, key) ? choices[key] : undefined))?.text;
  } catch {
    return undefined;
  }
}
