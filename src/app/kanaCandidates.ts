import { DICTIONARY_KIND_LABELS, type DictionaryEntry } from "../shared";
import { finishRomaji, toHiragana, toKatakana } from "./kanaKeys";

/**
 * **変換の候補の並び**（設計書 5.8）。画面に触れない部品。描くのは `ownKeyboard.ts`。
 *
 * - 先頭はいつも打ったかな。何も選ばずに確定すると、欄に見えている字がそのまま入る。エンジンの答えの早い遅いでは変わらない
 * - そのあとに、読みの合う設定資料の語（作者 2026-12-13「漢字変換の実装と辞書連携」の①）、エンジンの答え、打ちかけの設定資料の語、
 *   ひらがな・カタカナ
 * - エンジンの答えはあとから届く。読みが変わったあとに届いた物は捨てる。選び始めたあとに届いた物は末に足し、選んだ所を動かさない
 */
export interface Candidate {
  text: string;
  /** 設定資料の種類（「人物」など）。設定資料の語にだけ付く */
  label?: string;
}

/** 読みを渡すと候補の字を返す（変換のエンジンの口）。`before` はカーソルの前の本文 */
export type KanaConverter = (reading: string, before: string) => Promise<readonly string[]>;

/** 途中まで打った読みから引くのは2字から（1字だと、関わりの無い語が並ぶ） */
const PREFIX_MIN = 2;
const TERMS_MAX = 12;

/**
 * 設定資料の語を引く。`hits` は、読みが同じ語 → 語のあとに続きがある形（「かざみは」→「風見は」。長い語から）。`begun` は、打ちかけの語。
 * `reading` はひらがな
 */
export function termCandidates(reading: string, entries: readonly DictionaryEntry[]): { hits: Candidate[]; begun: Candidate[] } {
  if (reading === "") return { hits: [], begun: [] };
  const same: Candidate[] = [];
  const led: { length: number; item: Candidate }[] = [];
  const begun: { length: number; item: Candidate }[] = [];
  for (const entry of entries) {
    const label = DICTIONARY_KIND_LABELS[entry.kind];
    const length = entry.reading.length;
    if (entry.reading === reading) same.push({ text: entry.surface, label });
    else if (length >= PREFIX_MIN && reading.startsWith(entry.reading)) led.push({ length, item: { text: entry.surface + reading.slice(length), label } });
    else if (reading.length >= PREFIX_MIN && entry.reading.startsWith(reading)) begun.push({ length, item: { text: entry.surface, label } });
  }
  led.sort((a, b) => b.length - a.length);
  begun.sort((a, b) => a.length - b.length);
  return { hits: unique([...same, ...led.map((x) => x.item)]).slice(0, TERMS_MAX), begun: unique(begun.map((x) => x.item)).slice(0, TERMS_MAX) };
}

function unique(items: readonly Candidate[]): Candidate[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    // エンジンは、見た目が同じで番号の違う字（互換漢字の「悔」U+FA3D など）も返す。先に出た方だけを残す
    const key = item.text.normalize("NFC");
    if (key === "" || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export class CandidateBook {
  private entries: readonly DictionaryEntry[] = [];
  /** 打ったままのかな（末の n は「ん」にした形）。候補はこの読みの物 */
  private typed = "";
  /** その前の本文 */
  private before = "";
  private list: Candidate[] = [];
  private at = 0;
  /** エンジンの1番目（ライブ変換で欄に見せる字）。読みが変われば無くなる */
  private top: string | undefined;
  private converter: KanaConverter | undefined;
  private asking = false;
  private waiting: { typed: string; before: string } | undefined;

  /** `changed` は、エンジンの答えが届いて並びが変わったときに呼ぶ */
  constructor(private readonly changed: () => void) {}

  get items(): readonly Candidate[] {
    return this.list;
  }
  get picked(): number {
    return this.at;
  }

  /** いまの読み（ひらがな） */
  get reading(): string {
    return toHiragana(this.typed);
  }

  /** ライブ変換で見せる字。まだ答えが無い・カナの面で打った（漢字にしたくない）なら undefined */
  get live(): string | undefined {
    return this.typed === this.reading ? this.top : undefined;
  }

  setEntries(entries: readonly DictionaryEntry[]): void {
    this.entries = entries;
    // 選んでいる途中なら、いまの並びのまま。次に打ったときから効く
    if (this.at === 0) this.list = this.build([]);
  }

  /** 渡す前から打っていた字も、ここで頼む（変換の準備が済む前に打ち終えた字が、かなのまま残らないように） */
  setConverter(converter: KanaConverter | undefined): void {
    this.converter = converter;
    this.request();
  }

  /** 途中のかなに合わせて並びを作る。読みが同じなら何もしない（選んだ所も残る） */
  update(composition: string, before: string): void {
    const typed = finishRomaji(composition);
    if (typed === this.typed) return;
    this.typed = typed;
    this.before = before;
    this.at = 0;
    this.top = undefined;
    this.list = this.build([]);
    this.request();
  }

  private request(): void {
    const { typed, before } = this;
    // ローマ字の打ちかけ（「かz」）が残っているあいだは、エンジンに頼まない
    this.waiting = typed === "" || /[a-z]/.test(typed) || !this.converter ? undefined : { typed, before };
    void this.ask();
  }

  /** 次の候補へ。`shown` は、まだ選んでいないときに欄に見えている字（ライブ変換）。その次から選ぶ（1回目の［空白］が空振りにならない） */
  next(shown?: string): void {
    if (this.list.length === 0) return;
    const from = this.at === 0 && shown !== undefined ? Math.max(0, this.list.findIndex((item) => item.text === shown)) : this.at;
    this.at = (from + 1) % this.list.length;
  }

  /** 選んだ所を、はじめに戻す */
  reset(): void {
    this.at = 0;
  }

  /** 何も選んでいなければ打ったかな。候補が無ければ undefined */
  chosen(): string | undefined {
    return this.list[this.at]?.text;
  }

  /** 描いてあった候補が、いまの読みの物か（描いたあとに読みが変わっていれば、押しても入れない） */
  has(text: string): boolean {
    return this.list.some((item) => item.text === text);
  }

  private build(converted: readonly string[]): Candidate[] {
    if (this.typed === "") return [];
    const reading = toHiragana(this.typed);
    const { hits, begun } = termCandidates(reading, this.entries);
    return unique([{ text: this.typed }, ...hits, ...converted.map((text) => ({ text })), ...begun, { text: reading }, { text: toKatakana(this.typed) }]);
  }

  /** エンジンへ頼むのは1つずつ。待つあいだに打った分は、いちばん新しい読みだけを頼む */
  private async ask(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    try {
      while (this.waiting && this.converter) {
        const { typed, before } = this.waiting;
        this.waiting = undefined;
        let answer: readonly string[];
        try {
          answer = await this.converter(toHiragana(typed), before);
        } catch {
          // エンジンが答えなくても、かなと設定資料の語で打ち続けられる
          continue;
        }
        if (typed !== this.typed || answer.length === 0) continue;
        this.top = answer[0];
        this.list = this.at === 0 ? this.build(answer) : unique([...this.list, ...answer.map((text) => ({ text }))]);
        this.changed();
      }
    } finally {
      this.asking = false;
    }
  }
}
