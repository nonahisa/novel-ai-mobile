import * as shared from "novel-ai-assistant/src/core/pathText";

/**
 * 本体の `core/pathText.ts` を、端末の場所（`novelai-device:/works/...`）でも名前の字のまま扱えるように包んだもの。
 * 本体の部品の中から読まれたときも、こちらへ差し替わる（`substitutions.ts`）。
 *
 * 本体は場所を URI の文字列として読むので、`#`・`?` から後ろを捨て、比べるときは `%41` を `A` と解く。端末の場所は生の名前を
 * つないだだけなので、`第1章#改稿/001.txt` が `第1章/001.txt` に、`第8話 %41` が `第8話 A` になり、別の話を開いて書いていた
 * （引継ぎ書 393章）。
 *
 * 組み立ては写さない。渡す前に3つの字を、名前には現れない字（Unicode の「文字でない」番号）へ置き換え、返りで戻す。
 * 端末の場所が入っていない呼び出しは、本体のまま
 */
const DEVICE = "novelai-device:";
const PLAIN = "#?%";
const MASKED = "\uFDD0\uFDD1\uFDD2";
const mask = (value: string): string => value.replace(/[#?%]/g, (char) => MASKED[PLAIN.indexOf(char)]!);
const unmask = (value: string): string => value.replace(/[\uFDD0-\uFDD2]/g, (char) => PLAIN[MASKED.indexOf(char)]!);

function asNames<Args extends (string | undefined)[], Result>(work: (...args: Args) => Result): (...args: Args) => Result {
  return (...args) => {
    if (!args.some((arg) => arg?.startsWith(DEVICE))) return work(...args);
    const result = work(...(args.map((arg) => (arg === undefined ? arg : mask(arg))) as Args));
    return typeof result === "string" ? (unmask(result) as Result) : result;
  };
}

export const { isUriString, separatorFor, sep } = shared;
export const join = asNames(shared.join);
export const basename = asNames(shared.basename);
export const dirname = asNames(shared.dirname);
export const extname = asNames(shared.extname);
export const normalize = asNames(shared.normalize);
export const isAbsolute = asNames(shared.isAbsolute);
export const resolve = asNames(shared.resolve);
export const relative = asNames(shared.relative);
export const decodeUriEscapes = asNames(shared.decodeUriEscapes);
export const normalizeForComparison = asNames(shared.normalizeForComparison);
export const pathKeyForComparison = asNames(shared.pathKeyForComparison);
export const isSamePath = asNames(shared.isSamePath);
export const tidyFolderPath = asNames(shared.tidyFolderPath);
export const folderKeyForComparison = asNames(shared.folderKeyForComparison);
export const isSameFolder = asNames(shared.isSameFolder);
export const goesOutside = asNames(shared.goesOutside);
export const isPathInside = asNames(shared.isPathInside);
