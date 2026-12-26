export const CONFLICT_CHECK_FAILED = "競合が残っていないかを調べられなかったので、始めていません。もう一度開いてください";

/**
 * 競合したまま、まだ選んでいない話の組。**調べに失敗したら投げる**（「競合なし」とみなすと、選んでいない話の片方の本文を
 * AI に当てたり、その本文から資料や記録を作ったりする。引継ぎ書 392章）。口を渡されていなければ空
 */
export async function undecidedSet(read: (() => Promise<readonly string[]>) | undefined): Promise<Set<string>> {
  if (!read) return new Set();
  try {
    return new Set(await read());
  } catch (cause) {
    throw new Error(CONFLICT_CHECK_FAILED, { cause });
  }
}
