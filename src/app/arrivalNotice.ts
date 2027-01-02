/**
 * **移った先の画面で出す知らせ**（2027-01-02。Mac の確かめ。記録 444章）。
 *
 * 画面が移ると、前の画面の知らせは消える（`shell.ts` の `render`）。済んだ知らせを出してすぐ移ると、読む前に消えていた
 * （同じ人物の確認の最後の組・資料の抽出・修正・整理の反映・「先にサインイン」など）。移るときに文を預け、着いた画面で、
 * 文の長さどおりの時間だけ出す。
 *
 * 預けた移り先と違う画面へ移ったら捨てる（関係の無い画面には出さない）。途中の知らせ（「作っています…」）は預けない
 */
let waiting: { hash: string; text: string } | undefined;

/** 移る前に呼ぶ。`text` が無ければ、前に預けた文も捨てる */
export function leaveNotice(hash: string, text: string | undefined): void {
  waiting = text ? { hash, text } : undefined;
}

/** 着いた画面で1度だけ受け取る */
export function takeNotice(hash: string): string | undefined {
  const text = waiting?.hash === hash ? waiting.text : undefined;
  waiting = undefined;
  return text;
}
