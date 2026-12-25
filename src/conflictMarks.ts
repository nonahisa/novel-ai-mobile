import { decodeBytes as decodeWithParts, type TextFileContent } from "novel-ai-assistant/src/core/textDecode";

/**
 * **競合の印の見分け**（引継ぎ書 385章）。部品（統合 1.34.1）は7文字ちょうどだけを探すが、git は、同じ話を2台で別々の名前に変えて
 * 合わせると8文字以上で書く（`<<<<<<<< HEAD:本文/第1話甲.txt`。`.gitattributes` の `conflict-marker-size` でも変わる）。すり抜けると、
 * 2台の文が混ざった原稿がふつうの話に見えて、開けて、AI に当たり、GitHub へ送られる。
 *
 * **式は統合の新しい `core/conflictMarkers.ts`（e371b5450）を一字も変えずに写した**（片方だけが止める原稿を作らないため）。その部品の入った版を借りたら、
 * ここは消す（`docs/実装の残り.md` の (53)）。ここだけを直さない。
 * - 8文字以上は、札が git の書く形のときだけ（記号だけの線は、作者が場面の区切りに書く）
 * - `=` は7文字ちょうどだけ（git の印には `<` がいつも在る）
 */
/** 始まりの札。いつも手元の側の決まった名前で、名前の変更が絡むと「:道」が続く */
const LONG_START = "<{8,} (?:HEAD|Updated upstream|ours)(?::.*)?\\r?$";
/** 終わりの札は相手しだい（記録の番号・ブランチの名前）なので、「:道」が拡張子で終わるところまで見る */
const LONG_END = ">{8,} (?:[\\w./+-]+(?: \\(.*\\))?|Stashed changes):.*\\.\\w+\\r?$";

const ANY = new RegExp(`^(?:[<=>]{7}(?:\\s|$)|${LONG_START}|${LONG_END})`, "m");
const LONG = new RegExp(`^(?:${LONG_START}|${LONG_END})`, "m");

/** 印が残っているか（7文字の「=======」だけの行も数える） */
export const containsConflictMarkers = (text: string): boolean => ANY.test(text);

/** 7文字より長い印が在るか */
export const hasLongMarkerLines = (text: string): boolean => LONG.test(text);

/** 部品の `decodeBytes` と同じ。競合の印だけ、上の見分けで数える */
export function decodeBytes(bytes: Uint8Array): TextFileContent {
  const content = decodeWithParts(bytes);
  return { ...content, hasConflictMarkers: containsConflictMarkers(content.text) };
}
