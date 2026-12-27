/**
 * **括弧の対の決まり**（自前のキーボード。Rittoku IME の `pairs.rs` と同じ。2026-12-27 作者「「」等のルールは移植されていないかも」）。
 *
 * - 行の頭で開き括弧を入れ、うしろに字が無ければ、閉じ括弧を足してカーソルを間に置く（行の途中の「彼は「」では足さない）
 * - 中が空の対で⌫を押すと、両方消える
 * - 閉じ括弧の手前で改行すると、外へ出てから改行する
 * - 閉じ括弧の手前で同じ閉じ括弧を打つと、重ねずに外へ出る（これは IME に無い。スマホで打つ回数を減らすため）
 */
const PAIRS: Readonly<Record<string, string>> = { "「": "」", "『": "』", "（": "）", "【": "】", "〈": "〉", "《": "》" };
const CLOSERS = new Set(Object.values(PAIRS));
const BLANK = /^[ 　\t]*$/;

const lineBefore = (text: string, at: number): string => text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
const lineAfter = (text: string, at: number): string => text.slice(at).split("\n", 1)[0]!;

/** `text` の [from, to) に入れた字のうしろへ足す閉じ括弧（内側から順）。足さないなら空 */
export function closersFor(text: string, from: number, to: number): string {
  if (!BLANK.test(lineAfter(text, to))) return "";
  let atHead = BLANK.test(lineBefore(text, from));
  const open: string[] = [];
  for (const ch of text.slice(from, to)) {
    if (PAIRS[ch]) {
      if (atHead) open.push(PAIRS[ch]!);
    } else if (open.at(-1) === ch) open.pop();
    else if (ch === "\n") {
      atHead = true;
      open.length = 0;
    } else if (!BLANK.test(ch)) atHead = false;
  }
  return open.reverse().join("");
}

/** カーソルが、中が空の対のあいだか */
export const insideEmptyPair = (text: string, at: number): boolean => at > 0 && PAIRS[text[at - 1]!] !== undefined && PAIRS[text[at - 1]!] === text[at];

/** カーソルのすぐうしろが閉じ括弧か */
export const beforeCloser = (text: string, at: number): boolean => CLOSERS.has(text[at] ?? "");

/** 打った閉じ括弧を重ねずに、うしろの同じ閉じ括弧の外へ出るか */
export const stepsOver = (text: string, at: number, typed: string): boolean => CLOSERS.has(typed) && text[at] === typed;
