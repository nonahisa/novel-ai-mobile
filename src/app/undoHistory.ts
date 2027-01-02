/**
 * **取り消し・やり直しの手の積み方**（設計書 5.5【案】）。
 *
 * 拡張機能は取り消しを VS Code の文書に任せていた。モバイル版には任せる先が無いので、アプリが本文を持ち、
 * 変わるたびに「変わった1か所」を手として積む。ブラウザの取り消し（`contenteditable` の履歴）は使わない
 * ——組み直すたびにブラウザの履歴は壊れるためである。
 *
 * - 手は本文（記法の字）の上の「start から removed を消し、inserted を入れた」で持つ。塊（ルビ・傍点）も
 *   記法の字のまま戻すので、戻した本文はいつも記法として正しい
 * - 変換で、打ったばかりの読みの中を替えた手は、読みを打った手にまとめる（{@link CONVERT_MS}）
 * - 同じ変換のあいだの変わり目は、間が空いても、消して入れ直しても、全部で1手（{@link nextWord}）
 * - 確定した字を ⌫ で消した手は、打った手と別（［取り消し］で字が戻る。受付 T0127）
 * - 差し引きで何も変わらない手（変換のあいだに打って、消しきった）は残さない
 * - 続けて打った字（間が {@link MERGE_MS} ミリ秒より短く、続いた所に入った）は1手にまとめる。続けて ⌫ で
 *   消した字も同じ。改行・貼り付け・ルビ・傍点はいつも1手
 * - 取り消したあとに新しく打つと、やり直しの手は捨てる
 * - 手は {@link MAX_STEPS} まで持ち、古いものから捨てる
 */

export interface EditStep {
  start: number;
  removed: string;
  inserted: string;
  /** "type" は打った字・⌫ の1字消し（まとめてよい）。"other" は改行・貼り付け・ルビ・傍点など */
  kind: "type" | "other";
  at: number;
  /**
   * note の［太字］を何も選ばずに押して入れた、中身の無い記号の真ん中（この手の前に在った・あとに在る）。
   * 字の形では見分けない：作者が自分で書いた `****` と取り違えると、消してしまう
   */
  pairBefore?: number | undefined;
  pairAfter?: number | undefined;
  /** どの変換で変わったか（{@link nextWord}）。変換の外なら無い */
  word?: number | undefined;
}

/** 戻した・やり直した本文と、カーソルを置く所。`emptyPair` は、カーソルの所がボタンで入れた中身の無い記号か */
export interface HistoryResult {
  text: string;
  caret: number;
  emptyPair?: true;
}
const result = (text: string, caret: number, pair: number | undefined): HistoryResult => (pair === undefined ? { text, caret } : { text, caret: pair, emptyPair: true });

export const MERGE_MS = 1000;
export const MAX_STEPS = 500;

/** 前と後の本文の、変わった1か所（同じなら undefined） */
export function diffStep(before: string, after: string): Pick<EditStep, "start" | "removed" | "inserted"> | undefined {
  if (before === after) return undefined;
  let head = 0;
  const limit = Math.min(before.length, after.length);
  while (head < limit && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < limit - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { start: head, removed: before.slice(head, before.length - tail), inserted: after.slice(head, after.length - tail) };
}

/** 本文に手を当てる（start から removed を inserted に替える） */
function apply(text: string, start: number, removed: string, inserted: string): string {
  return text.slice(0, start) + inserted + text.slice(start + removed.length);
}

/** 新しい手を前の手にまとめられるか */
function canMerge(prev: EditStep, next: EditStep): boolean {
  if (prev.kind !== "type" || next.kind !== "type") return false;
  if (next.at - prev.at >= MERGE_MS) return false;
  if (/\n/.test(prev.inserted + next.inserted)) return false;
  // 続けて打った：前の手で入れた字のすぐ後に入れた
  if (next.removed === "" && next.start === prev.start + prev.inserted.length) return true;
  // 続けて ⌫：前の手で消した所のすぐ前を消した
  if (prev.inserted === "" && next.inserted === "" && next.start + next.removed.length === prev.start) return true;
  return false;
}

/**
 * 変換：打ったばかりの読みの中を替えた手（読み「とうだい」→「灯台」）か。前の手で入れた字の中だけを替え、
 * 打った手どうしなら、前の手にまとめる。候補を選ぶのに時間がかかるので、間は {@link CONVERT_MS} まで見る
 * （2026-11-17 左の線の欄の e2e：まとめないと、［取り消し］で読みが残った）
 */
export const CONVERT_MS = 30_000;
function replacesWithin(prev: EditStep, next: EditStep): boolean {
  if (prev.kind !== "type" || next.kind !== "type") return false;
  if (next.at - prev.at >= CONVERT_MS) return false;
  // 消しただけの手は変換ではない。混ぜると、［取り消し］で消した字が戻らない（受付 T0127）。変換のあいだに消した読みは、変換の番号でまとめる
  if (next.removed === "" || next.inserted === "" || next.inserted.includes("\n")) return false;
  return next.start >= prev.start && next.start + next.removed.length <= prev.start + prev.inserted.length;
}

/** 中身の無い記号だけを入れた手か */
const addsEmptyPair = (step: EditStep): boolean => step.pairBefore === undefined && step.removed === "" && step.inserted.length === 4 && step.pairAfter === step.start + 2;

let words = 0;
/**
 * 変換が始まるたびに取る番号。欄を作り直しても（向き・キーボードの切り替え）手は続くので、番号は欄ごとにせず、ここで1つに数える
 */
export const nextWord = (): number => ++words;

export class UndoHistory {
  private done: EditStep[] = [];
  private undone: EditStep[] = [];

  /** before から after へ変わったことを積む。変わっていなければ何もしない */
  record(before: string, after: string, kind: EditStep["kind"], at: number, pairBefore?: number, pairAfter?: number, word?: number): void {
    const diff = diffStep(before, after);
    if (!diff) return;
    const step: EditStep = { ...diff, kind, at, pairBefore, pairAfter, word };
    this.undone = [];
    const prev = this.done[this.done.length - 1];
    // 同じ変換の続き：変換の前の本文と、いまの本文の差を1手にする（iOS は確定のときに1度消して入れ直す。ゆっくり打つと、
    // 間が空いて1字ずつの手に分かれていた。受付 T0120）。手の字が本文に無ければ（よそで本文が替わった）まとめない。
    // 改行・貼り付けは、変換の終わりの知らせより先に届いても、いつもどおり別の手
    if (prev && word !== undefined && prev.word === word && kind === "type" && prev.kind === "type" && before.startsWith(prev.inserted, prev.start)) {
      const whole = diffStep(apply(before, prev.start, prev.inserted, prev.removed), after);
      if (!whole?.inserted.includes("\n")) {
        this.replaceLast({ ...prev, start: 0, removed: "", inserted: "", ...whole, at, pairAfter });
        return;
      }
    }
    // 打たずに片づけた：入れた手ごと無かったことにする（［取り消し］で記号が出てこないように）
    if (prev && addsEmptyPair(prev) && pairBefore === prev.pairAfter && step.inserted === "" && step.removed === prev.inserted && step.start === prev.start) {
      this.done.pop();
      return;
    }
    if (prev && replacesWithin(prev, step)) {
      const at0 = step.start - prev.start;
      const inserted = prev.inserted.slice(0, at0) + step.inserted + prev.inserted.slice(at0 + step.removed.length);
      this.replaceLast({ ...prev, inserted, at, pairAfter, word });
      return;
    }
    if (prev && canMerge(prev, step)) {
      this.replaceLast(
        step.removed === ""
          ? { ...prev, inserted: prev.inserted + step.inserted, at, pairAfter, word }
          : { ...prev, start: step.start, removed: step.removed + prev.removed, at, pairAfter, word }
      );
      return;
    }
    this.done.push(step);
    if (this.done.length > MAX_STEPS) this.done.shift();
  }

  /** いちばん新しい手を、まとめた手に替える。差し引きで何も変わらなければ捨てる（［取り消し］に、何も変わらない回を残さない。受付 T0121） */
  private replaceLast(step: EditStep): void {
    this.done.pop();
    if (step.removed !== step.inserted) this.done.push(step);
  }

  /** 1手戻す。戻した本文と、カーソルを置く所（戻した字のすぐ後） */
  undo(text: string): HistoryResult | undefined {
    const step = this.done.pop();
    if (!step) return undefined;
    // 手と本文が合わなければ（よそで本文が替わった）、戻さずに手を捨てる
    if (text.slice(step.start, step.start + step.inserted.length) !== step.inserted) {
      this.clear();
      return undefined;
    }
    this.undone.push(step);
    return result(apply(text, step.start, step.inserted, step.removed), step.start + step.removed.length, step.pairBefore);
  }

  /** 戻した手をもう一度当てる */
  redo(text: string): HistoryResult | undefined {
    const step = this.undone.pop();
    if (!step) return undefined;
    if (text.slice(step.start, step.start + step.removed.length) !== step.removed) {
      this.clear();
      return undefined;
    }
    this.done.push(step);
    return result(apply(text, step.start, step.removed, step.inserted), step.start + step.inserted.length, step.pairAfter);
  }

  canUndo(): boolean {
    return this.done.length > 0;
  }

  canRedo(): boolean {
    return this.undone.length > 0;
  }

  clear(): void {
    this.done = [];
    this.undone = [];
  }
}

/** 覚えておく話の数（古いものから捨てる）。アプリを終わらせるまでで、端末には書かない */
export const KEPT_EPISODES = 5;
const kept = new Map<string, { text: string; history: UndoHistory }>();

/** 話を離れるとき：手と、そのときの本文を覚える */
export function keepHistory(path: string, text: string, history: UndoHistory): void {
  kept.delete(path);
  if (!history.canUndo() && !history.canRedo()) return;
  kept.set(path, { text, history });
  if (kept.size > KEPT_EPISODES) kept.delete(kept.keys().next().value!);
}

/**
 * 話を開いたとき：離れたときの手。**本文が1字でも違えば渡さない**（受信・同期・校正の反映・復元などで外から変わった本文に
 * 古い手を当てると、外から入った字を消す）。1度渡したら忘れる
 */
export function takeHistory(path: string, text: string): UndoHistory | undefined {
  const found = kept.get(path);
  kept.delete(path);
  return found?.text === text ? found.history : undefined;
}
