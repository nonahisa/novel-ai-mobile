/**
 * 原稿の画面の受け口の記録から、打った字を伏せる（2026-12-04。引継ぎ書 248章）。
 *
 * 原稿の画面でも試しの画面と同じ受け口の行（キー・変換・選び）を記録に書く。作者さんの作品で打った字は残さない：
 * - 「」の中は、空白だけ（と空）のときは残し、ほかは「＊N字」にする（空白の待ち・確定と、⌫ の動きを見分けるため）
 * - 「キー X」の X が1字（字のキー）なら「字」にする。Backspace・Enter・Shift・空白などの名前のキーは残す
 */
export function redactSinkLog(line: string): string {
  const quoted = line.replace(/「([^」]*)」/g, (whole, inner: string) => (/^\s*$/u.test(inner) ? whole : `「＊${[...inner].length}字」`));
  return quoted.replace(/^キー (\S)(?=（|・|$)/u, "キー 字");
}
