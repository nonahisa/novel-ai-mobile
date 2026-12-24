/**
 * **台帳（1行1件の `.jsonl`）を文字に直す**（引継ぎ書 372章）。台帳はどの製品も UTF-8 で書くので、UTF-8 で読む。
 * 原稿の読み方（`decodeBytes`）は、UTF-8 として1字でも読めないと全部を Shift_JIS とみなすので、書いている途中で切れた台帳では
 * 無事な行まで化け、校閲中の鍵を見落とす・化けた行を書き戻す形があった。読めない字だけが「�」になり、ほかの行はそのまま読める。
 *
 * 手で保存し直すなどで丸ごと Shift_JIS になった台帳だけは、Shift_JIS で読む（JSON として読める行が在り、UTF-8 で読める和文の行が1つも無いとき）
 */
export function decodeLedger(bytes: Uint8Array): string {
  const strict = (label: string, part: Uint8Array): string | undefined => {
    try {
      return new TextDecoder(label, { fatal: true }).decode(part);
    } catch {
      return undefined;
    }
  };
  const whole = strict("utf-8", bytes);
  if (whole !== undefined) return whole;
  let sjis = 0;
  for (let at = 0; at < bytes.length; ) {
    const end = bytes.indexOf(0x0a, at);
    const line = bytes.subarray(at, end < 0 ? bytes.length : end);
    at = end < 0 ? bytes.length : end + 1;
    if (line.every((byte) => byte < 0x80)) continue;
    if (strict("utf-8", line) !== undefined) return new TextDecoder("utf-8").decode(bytes);
    try {
      JSON.parse(strict("shift_jis", line) ?? "");
      sjis += 1;
    } catch {
      // 切れた行
    }
  }
  return new TextDecoder(sjis > 0 ? "shift_jis" : "utf-8").decode(bytes);
}
