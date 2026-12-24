/**
 * **台帳（1行1件の `.jsonl`）を文字に直す**（引継ぎ書 372章）。台帳はどの製品も UTF-8 で書くので、いつも UTF-8 で読む。
 * 原稿の読み方（`decodeBytes`）は、UTF-8 として1字でも読めないと全部を Shift_JIS とみなすので、書いている途中で切れた台帳では
 * 無事な行まで化け、校閲中の鍵を見落とす・化けた行を書き戻す形があった。読めない字だけが「�」になり、ほかの行はそのまま読める。
 */
export function decodeLedger(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}
