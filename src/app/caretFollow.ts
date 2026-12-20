/**
 * **欄の大きさが変わったとき、カーソルの所を見せ直してよいか**（0.9.40。引継ぎ書 336章）。
 *
 * 行を押すとキーボードが出て欄が縮み、縦書きの列が組み直される。0.9.38 は「最後に触ってから2秒以内」なら見せ直したが、
 * Mac の記録（0.9.39）で、× の4回は全部、欄が縮むのが2秒を過ぎていた（2.0〜6.0秒。端末が重いと遅れる）。キーボードを
 * 閉じたとき・横へ回したときも同じ決まりで外れていた。時間では決められないので、**作者がカーソルの所を離れて読んでいるか**で決める：
 *
 * - 押した・打った → カーソルの所にいる（大きさが変わったら見せ直す。何秒あとでも）
 * - 指や車輪で送った → 読んでいる（すぐ動かさない側へ）。送りが止まったら見て、カーソルが見えていれば、いる側へ戻す
 *   見えていなければ、その時の読んでいる所を覚えてもらう（`reading`。大きさが変わったら、そこを見せる。2026-12-20）
 * - 範囲を選んだ → 止まったら見る（全部選ぶと、カーソルは見えない終わりにある。大きさが変わっても飛ばさない）
 *
 * 大きさが変わったための送りや、こちらが送った分は、呼ぶ側が除く（`episodeScreen.ts`）
 */

/** 送り・選びが止まったと見なす間 */
export const SETTLE_MS = 200;

export interface CaretFollowDeps {
  /** いまカーソルが見えているか。決められないとき（押した所へ置く前・組み直しの途中）は undefined */
  shown(): boolean | undefined;
  /**
   * 送りが止まり、カーソルの所を離れて読んでいる（いま見えている所を覚える時）。`byHand` は作者が指・車輪で送ったとき。
   * そうでない送り（読み上げの追いかけ・大きさが変わったための送り）は、覚えた所がまだ見えていれば覚え直さなくてよい
   */
  reading?(byHand: boolean): void;
  setTimer(fn: () => void, ms: number): number;
  clearTimer(id: number): void;
}

export interface CaretFollow {
  /** 見せ直してよいか */
  readonly on: boolean;
  /** 指を置いた */
  down(): void;
  /** 指を動かした・車輪を回した */
  moved(): void;
  /** 指を離した（送りのあとの指離しは、押したことにしない） */
  up(): void;
  /** 打った */
  typed(): void;
  /** 欄が送られた（大きさが変わったため・こちらの送りは除く） */
  scrolled(): void;
  /** 範囲が選ばれた */
  ranged(): void;
  stop(): void;
}

export function createCaretFollow(deps: CaretFollowDeps): CaretFollow {
  let on = false;
  let moving = false;
  let swept = false;
  /** 作者が送ったあと、まだ止まりを見ていない */
  let byHand = false;
  let timer: number | undefined;
  const cancel = () => {
    if (timer !== undefined) deps.clearTimer(timer);
    timer = undefined;
  };
  /** `back` は、カーソルが見えていれば「いる」側へ戻してよいか（作者が送った・選んだとき） */
  const look = (back: boolean) => {
    cancel();
    timer = deps.setTimer(() => {
      timer = undefined;
      // 惰性の送りまで止まった。このあとの送りは、もう指の分ではない
      moving = false;
      // 回して欄が広がると、離れた所のカーソルがたまたま見えることがある。それでは戻さない（次に回したとき、読んでいた所を見失う）
      on = (deps.shown() ?? on) && (back || on);
      if (!on) deps.reading?.(byHand);
      byHand = false;
    }, SETTLE_MS);
  };
  const stay = () => {
    cancel();
    on = true;
    moving = false;
    swept = false;
    byHand = false;
  };
  return {
    get on() {
      return on;
    },
    down() {
      moving = false;
      swept = false;
    },
    moved() {
      moving = true;
    },
    up() {
      if (swept) look(true);
      else stay();
    },
    typed: stay,
    scrolled() {
      if (moving) {
        swept = true;
        byHand = true;
        on = false;
      }
      look(byHand);
    },
    ranged: () => look(true),
    stop: cancel,
  };
}
