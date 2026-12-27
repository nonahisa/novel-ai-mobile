import { toHiragana, toKatakana } from "./kanaKeys";

/**
 * **文節ごとに候補を選び直す**（選択変換。作者 2026-12-27 の答え D0129。絵は `docs/試作/選択変換の案`）。画面に触れない部品。
 *
 * 打っている途中の字にも、確定した字にも使う。描くのは `ownKeyboard.ts`（帯）と `clauseScreen.ts`（全画面）。
 * エンジンの答えはあとから届く。そのあいだに文節や選ぶ所が変わっていれば捨てる
 */
export interface Clause {
  text: string;
  /** ひらがなの読み */
  reading: string;
}

export interface ClauseTools {
  /** 字を文節に分ける。`reading` を省くと読みも引く */
  segments(text: string, before: string, reading?: string): Promise<readonly Clause[]>;
  convert(reading: string, before: string): Promise<readonly string[]>;
}

/** 句読点・かっこ・記法の印。確定した字を直すときは、ここで区切った中だけを見る（ルビの記法を壊さない） */
const EDGE = /[\s。．！？!?、，「」『』（）()【】〈〉《》{}|｜…―]/;
const RUN_MAX = 60;

/** 本文の `at` の字を含む、直してよいひと続き。印の上・ルビの振ってある字なら undefined */
export function runAround(text: string, at: number): { start: number; end: number } | undefined {
  if (at < 0 || at >= text.length || EDGE.test(text[at]!)) return undefined;
  let start = at;
  let end = at + 1;
  while (start > 0 && !EDGE.test(text[start - 1]!)) start -= 1;
  while (end < text.length && !EDGE.test(text[end]!)) end += 1;
  if (end - start > RUN_MAX) return undefined;
  // `{漢字|かんじ}`・`{{傍点}}`・`漢字《かんじ》` の中は触らない
  if ("{|｜《".includes(text[start - 1] ?? "　") || text[end] === "《") return undefined;
  return { start, end };
}

/** カーソルの前を、ひとまとまり消す長さ（文節が分からないとき）。漢字・カタカナ・英数の並びと、そのうしろのかな */
export function chunkBefore(text: string): number {
  const hit = /(?:[\p{Script=Han}々〆ヶ]+|[ァ-ヺー]+|[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]+)?[ぁ-ゖー]*$/u.exec(text)?.[0] ?? "";
  if (hit !== "") return hit.length;
  return /[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text) ? 2 : Math.min(1, text.length);
}

/**
 * 文節だけを渡すと、エンジンは終わりの助詞まで別の字に読むことがある（「かなを」→「果何」。2026-12-27 AQUOS）。
 * 「を」は助詞にしか使わないので、消える候補は出さない。ほかは、いまと同じかなで終わる物を先に並べる（「きょうは」の「教派」は後ろ）
 */
export function keepEnding(words: readonly string[], text: string, reading: string): string[] {
  const kept = reading.endsWith("を") ? words.filter((word) => /[をヲ]$/.test(word)) : words;
  const last = text.at(-1) ?? "";
  if (!/[ぁ-ゖ]/.test(last)) return [...kept];
  return [...kept.filter((word) => word.endsWith(last)), ...kept.filter((word) => !word.endsWith(last))];
}

export class ClauseEdit {
  private parts: Clause[];
  private at: number;
  private list: string[] = [];
  /** 選ぶ所・文節の区切りが変わるたびに増える。答えが届いたとき、同じ数なら使う */
  private turn = 0;
  /** 選び直した文節（覚えるため）。読み → 字 */
  private readonly chosen = new Map<string, string>();

  constructor(
    private readonly tools: Pick<ClauseTools, "convert">,
    private readonly before: string,
    clauses: readonly Clause[],
    focus: number,
    private readonly changed: () => void
  ) {
    this.parts = clauses.map((clause) => ({ ...clause }));
    this.at = Math.max(0, Math.min(focus, clauses.length - 1));
    void this.ask();
  }

  get clauses(): readonly Clause[] {
    return this.parts;
  }
  get focus(): number {
    return this.at;
  }
  get text(): string {
    return this.parts.map((part) => part.text).join("");
  }
  /** いまの文節の候補。いま見えている字も入っている */
  get items(): readonly string[] {
    return this.list;
  }
  get picks(): ReadonlyMap<string, string> {
    return this.chosen;
  }
  /** 文節の、`text` の中の場所 */
  range(index = this.at): { start: number; end: number } {
    const start = this.lead(index).length;
    return { start, end: start + this.parts[index]!.text.length };
  }
  /** `text` の中の位置にある文節 */
  indexAt(offset: number): number {
    const index = this.parts.findIndex((_, i) => offset < this.range(i).end);
    return index < 0 ? this.parts.length - 1 : index;
  }

  focusOn(index: number): void {
    if (index === this.at || !this.parts[index]) return;
    this.at = index;
    void this.ask();
    this.changed();
  }

  choose(text: string): void {
    if (!this.list.includes(text)) return;
    const part = this.parts[this.at]!;
    part.text = text;
    this.chosen.set(part.reading, text);
    this.changed();
  }

  /** 次の候補 */
  next(): void {
    if (this.list.length > 0) this.choose(this.list[(this.list.indexOf(this.parts[this.at]!.text) + 1) % this.list.length]!);
  }

  /** 文節 `from`〜`to` を1つにまとめ、ひらがなに戻してから変換し直す */
  merge(from: number, to: number): Promise<void> {
    const [a, b] = [Math.min(from, to), Math.max(from, to)];
    return this.remake(a, b, [this.parts.slice(a, b + 1).map((part) => part.reading).join("")], 0);
  }

  /** いまの文節を、読みの [from, to) で区切り直す。前後の余りは、それぞれ1つの文節になる */
  recut(from: number, to: number): Promise<void> {
    const { reading } = this.parts[this.at]!;
    if (from >= to || (from === 0 && to === reading.length)) return Promise.resolve();
    const pieces = [reading.slice(0, from), reading.slice(from, to), reading.slice(to)];
    return this.remake(this.at, this.at, pieces.filter(Boolean), from > 0 ? 1 : 0);
  }

  private lead(index: number): string {
    return this.parts.slice(0, index).map((part) => part.text).join("");
  }

  private async remake(from: number, to: number, readings: readonly string[], focus: number): Promise<void> {
    const turn = ++this.turn;
    this.parts.splice(from, to - from + 1, ...readings.map((reading) => ({ text: reading, reading })));
    this.at = from + focus;
    this.list = [];
    this.changed();
    for (let i = from; i < from + readings.length; i += 1) {
      const part = this.parts[i]!;
      const answer = await this.tools.convert(part.reading, this.before + this.lead(i)).catch(() => []);
      if (turn !== this.turn) return;
      part.text = keepEnding(answer, part.reading, part.reading)[0] ?? part.reading;
    }
    this.changed();
    await this.ask();
  }

  private async ask(): Promise<void> {
    const turn = ++this.turn;
    const { text, reading } = this.parts[this.at]!;
    this.list = [text];
    const answer = await this.tools.convert(reading, this.before + this.lead(this.at)).catch(() => []);
    if (turn !== this.turn) return;
    const seen = new Set<string>();
    this.list = [text, ...keepEnding(answer, text, reading), toHiragana(reading), toKatakana(reading)].filter((item) => {
      const key = item.normalize("NFC");
      if (item === "" || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    this.changed();
  }
}
