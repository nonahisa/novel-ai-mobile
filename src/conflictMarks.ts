import { decodeBytes as decodeWithParts, type TextFileContent } from "novel-ai-assistant/src/core/textDecode";

/**
 * **競合の印の見分け**（引継ぎ書 385章）。部品（統合 1.34.1 の `mergeGuard.ts`・`textDecode.ts`）は7文字ちょうどだけを探すが、git は、
 * 同じ話を2台で別々の名前に変えて合わせると、8文字以上で書く（`<<<<<<<< HEAD:本文/第1話甲.txt`）。すり抜けると、2台の文が混ざった
 * 原稿がふつうの話に見えて、開けて、AI に当たり、GitHub へ送られる。
 *
 * **`=` だけは7文字ちょうどのまま**：長い線（`==========`）は場面の区切りに使われ、広げるとその話が開けなくなる。git の印には `<` と `>` が
 * いつも在るので、`=` を広げなくても見つかる
 */
const CONFLICT_MARK = /^(={7}|<{7,}|>{7,}|\|{7,})(\s|$)/m;

export const containsConflictMarkers = (text: string): boolean => CONFLICT_MARK.test(text);

/** 部品の `decodeBytes` と同じ。競合の印だけ、上の見分けで数える */
export function decodeBytes(bytes: Uint8Array): TextFileContent {
  const content = decodeWithParts(bytes);
  return { ...content, hasConflictMarkers: content.hasConflictMarkers || containsConflictMarkers(content.text) };
}
