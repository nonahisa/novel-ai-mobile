import { matchMirrorFont } from "./mirrorFont";
import { caretFromPoint, charFromPoint, readCharBoxes, type CharBox } from "./tapCaret";
import { LONG_PRESS_MS, MOVE_TOLERANCE_PX, wordAround } from "./rangeGestures";

/**
 * **左の線（既定の textarea）の長押しで、押した字を含む語を選ぶ**（iOS の手当て）。
 *
 * 2026-11-19 Mac の iPad mini 実機とシミュレーター（0.1.116・0.1.117）：縦書きの textarea で字を長押ししても、
 * iOS は何もしない（範囲も編集メニューも出ず、カーソルも動かない）。そのまま ⌫ を押すと、カーソルのある文の末の字が
 * 消えた。短く1回押す（カーソルが動く）・2度押し（語が選ばれる）は iOS のままで効くので、長押しだけをこちらで足す。
 *
 * - 押した字は、textarea と同じ見た目の写し（字ごとの span）をその場に作って読む（textarea の中の字の四隅は読めない）。
 *   読んだらすぐ消す
 * - 語の切れ目は右の線の欄と同じ（`wordAround`）。時間と動いてよい幅も同じ（{@link LONG_PRESS_MS}・{@link MOVE_TOLERANCE_PX}）
 * - 変換中は触らない。押したまま動いたら（欄を送っている）長押しにしない
 * - 指を離したときにもう一度選び直して焦点を当てる（iOS は人の操作のうちでないとキーボードを出さない）
 *
 * **短く押したときは、押した字のすぐ後ろへカーソルを置く**（2026-11-19 夜 作者の決定。iPad mini 実機 0.1.124：
 * 「手紙」の「紙」を押すと、iOS が語の切れ目に寄せて「手」の前に入った。シミュレーターでは「紙」の直後だった）。
 * 字のどこを押しても、その字の後ろ（改行の字なら改行の前）。字の無い所（列の下の先など）は右の線の欄と同じ決まり
 * （`caretFromPoint`）。近い所を続けて2度押したときは、押した字を含む語をこちらで選ぶ（長押しと同じ切れ目。
 * 2026-11-20 実機 0.1.128 の T3：iOS のままでは縦書きの textarea で語が選ばれなかった）。
 * 実機の iOS は2度押しでないと分かるまで待ってから置くので、こちらも2度押しの間が過ぎてから置き、そのあと端末が置き直したら戻す
 * （2026-11-20 iPad mini 実機 0.1.127：離した直後に置くと、遅れて語の切れ目へ置き直され〈T1〉、2度押しも効かなくなった〈T3〉）
 */
export function watchTextareaLongPress(area: HTMLTextAreaElement): () => void {
  let timer: number | undefined;
  let pressAt: { x: number; y: number } | undefined;
  let pressedAtTime = 0;
  let chosen: { start: number; end: number } | undefined;
  let composing = false;
  let moved = false;
  let lastTap: { at: number; x: number; y: number } | undefined;
  /** 押した所へ置く範囲（短く押した：その字の後ろのカーソル。2度押し：語）。端末が置き直したら {@link TAP_GUARD_MS} のあいだ戻す */
  let tapped: { start: number; end: number } | undefined;
  let tappedUntil = 0;
  let tapTimer: number | undefined;
  /** 押したときの本文（道具帯の［貼り付け］などで本文が変わったら、もう戻さない） */
  let tappedValue = "";
  const trace = (what: string) => traceTap(what, area);
  const isVertical = () => getComputedStyle(area).writingMode.startsWith("vertical");
  /**
   * 指を置いているあいだ（`data-tap-pressing`）は、印（`textareaCaret.ts`）を描き直さない（2026-11-21 CI の e2e で見つけた）。
   * 端末は指を置いた時点でカーソルを置くことがあり、離す前に1こまでも描くと、端末の所→（離してから）こちらの所と跳ぶ。
   * 離したら・動かして送り始めたら・長押しで語を選んだら外し、描き直させる
   */
  const setPressing = (on: boolean) => {
    if (on) area.dataset.tapPressing = "1";
    else if (area.dataset.tapPressing !== undefined) {
      delete area.dataset.tapPressing;
      area.dispatchEvent(new Event(TAP_PLACED_EVENT));
    }
  };

  const choose = () => {
    if (composing || !pressAt) return;
    const at = textareaCharAt(area, pressAt.x, pressAt.y);
    if (at === undefined) return;
    const word = wordAround(area.value, at);
    if (word.start === word.end) return;
    chosen = word;
    area.setSelectionRange(word.start, word.end);
    setPressing(false);
  };
  const cancel = () => {
    window.clearTimeout(timer);
    timer = undefined;
  };
  const onDown = (e: PointerEvent) => {
    trace("down");
    chosen = undefined;
    forgetTap();
    cancel();
    pressAt = undefined;
    // 横書きでは、短く押す・2度押し・長押しのどれも iPad のままにする：iPad は横書きなら正しい所を選び、こちらの写しで測ると、折り返しの
    // 1字ずつずれた所へ上書きしていた（2026-12-21 作者の iPad：5行目の頭を押して3字前。12-23 Mac のシミュレーター：長押しと2度押しで、
    // 3行目が3字・5行目が4字手前の語）。iPad が置き違える・語を選ばないのは縦書きだけ
    if (composing || e.button > 0 || !isVertical()) return;
    pressAt = { x: e.clientX, y: e.clientY };
    pressedAtTime = e.timeStamp;
    setPressing(true);
    moved = false;
    cancel();
    timer = window.setTimeout(() => {
      timer = undefined;
      choose();
    }, LONG_PRESS_MS);
  };
  const onMove = (e: PointerEvent) => {
    if (timer === undefined || !pressAt) return;
    if (Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > MOVE_TOLERANCE_PX) {
      moved = true;
      cancel();
      setPressing(false);
    }
  };
  /**
   * 短く押してからこちらが置くまで（2度押しの間）は、印（`textareaCaret.ts`）を端末の置いた所ではなく、こちらが置く所に描く。
   * 端末が先に置いた所へ描くと、間が過ぎてこちらの所へ跳び、ちらついて見えた（2026-11-20 作者。引継ぎ書 152章）。
   * 置くまで印を消していたら、押してから印が出るまで 0.6〜1.5秒空いた（同日 Mac のシミュレーター 0.1.136。153章）
   */
  const setPending = (at: number | undefined) => {
    if (at !== undefined) {
      area.dataset.tapPending = String(at);
      area.dispatchEvent(new Event(TAP_PLACED_EVENT));
    } else if (area.dataset.tapPending) {
      delete area.dataset.tapPending;
      area.dispatchEvent(new Event(TAP_PLACED_EVENT));
    }
  };
  const forgetTap = () => {
    window.clearTimeout(tapTimer);
    tapTimer = undefined;
    tapped = undefined;
    setPending(undefined);
  };
  const isRange = (r: { start: number; end: number }) => r.start !== r.end;
  const selectionIs = (r: { start: number; end: number }) => area.selectionStart === r.start && area.selectionEnd === r.end;
  /** 押した所へ置く（短く押した：その字の後ろのカーソル。2度押し：語の範囲）。端末がもう同じ所にしていれば触らない */
  const applyTap = () => {
    if (tapped === undefined || composing) return;
    if (area.value !== tappedValue) return forgetTap();
    // 短く押したあとに範囲が選ばれていれば（端末の2度押しなど）、そのまま
    if (!isRange(tapped) && document.activeElement === area && area.selectionStart !== area.selectionEnd) return forgetTap();
    trace(`apply ${tapped.start}-${tapped.end}`);
    if (document.activeElement !== area) area.focus();
    if (!selectionIs(tapped)) area.setSelectionRange(tapped.start, tapped.end);
    setPending(undefined);
  };
  /** 短く1回押した：押した字の後ろへ。2度押し：押した字を含む語を選ぶ */
  const placeTap = (e: PointerEvent) => {
    if (!pressAt) return;
    // 2度押し：近い所を続けて押した（別の字を素早く押し直したのは2度押しにしない）
    const doubleTap =
      lastTap !== undefined && e.timeStamp - lastTap.at < DOUBLE_TAP_MS && Math.hypot(pressAt.x - lastTap.x, pressAt.y - lastTap.y) <= DOUBLE_TAP_PX;
    lastTap = doubleTap ? undefined : { at: e.timeStamp, x: pressAt.x, y: pressAt.y };
    if (composing) return;
    if (doubleTap) {
      // 2度押しの語の選びもこちらで（2026-11-20 iPad mini 実機 0.1.128 の T3：1度目の後に触らないようにしても、語が選ばれず
      // カーソルが置かれただけ。実機の iOS は、縦書きの textarea では長押しと同じく2度押しでも語を選ばないと見る）。
      // 語の切れ目は長押しと同じ（`wordAround`）。端末があとから範囲でないカーソルに置き直したら、語の範囲へ戻す
      const char = textareaCharAt(area, pressAt.x, pressAt.y);
      if (char === undefined) return;
      const word = wordAround(area.value, char);
      if (word.start === word.end) return;
      trace(`double ${word.start}-${word.end}`);
      window.clearTimeout(tapTimer);
      tapTimer = undefined;
      setPending(undefined);
      tapped = word;
      tappedValue = area.value;
      tappedUntil = performance.now() + TAP_GUARD_MS;
      applyTap();
      return;
    }
    const at = textareaCaretAt(area, pressAt.x, pressAt.y);
    if (at === undefined) return;
    // 離した直後には触らない：iOS の実機は、2度押しでないと分かるまで待ってからカーソルを（語の切れ目へ）置く。
    // 2度押しの間が過ぎたら置き、そのあと少しのあいだ、端末が置き直したら（範囲でないカーソルなら）こちらへ戻す（T1）
    // 押した点（欄の左上から。本文は残さない。Mac が狙いを確かめるため）
    const box = area.getBoundingClientRect();
    trace(`tap ${at} x=${Math.round(pressAt.x - box.left)} y=${Math.round(pressAt.y - box.top)}`);
    tapped = { start: at, end: at };
    tappedValue = area.value;
    tappedUntil = performance.now() + TAP_GUARD_MS;
    window.clearTimeout(tapTimer);
    setPending(at);
    tapTimer = window.setTimeout(() => {
      tapTimer = undefined;
      applyTap();
    }, DOUBLE_TAP_MS);
  };
  /**
   * 端末が置き直したカーソルを、押した所へ戻す。短く押したあとに範囲が選ばれたら（端末の2度押しなど）そのまま。
   * 2度押しで語を選んだあとは、端末が範囲でないカーソルにしたら語へ戻し、別の範囲にしたら（端末の語の選び）そのまま
   */
  const onSelectionChange = () => {
    trace("selectionchange");
    if (tapped === undefined) return;
    if (area.value !== tappedValue) return forgetTap();
    if (performance.now() > tappedUntil || document.activeElement !== area) {
      if (performance.now() > tappedUntil) forgetTap();
      return;
    }
    if (selectionIs(tapped)) return;
    if (area.selectionStart !== area.selectionEnd) {
      forgetTap();
      return;
    }
    if (tapTimer !== undefined) return; // 2度押しの間のうちは待つ（端末の置いた所は、間が過ぎたら直す）
    trace(`restore ${tapped.start}-${tapped.end}`);
    area.setSelectionRange(tapped.start, tapped.end);
  };
  const onUp = (e: PointerEvent) => {
    trace(`up moved=${moved} long=${timer === undefined}`);
    // 先に外す（短く押したならこのあと placeTap がこちらの所を描かせる。同じこまで描くので跳ばない）
    if (area.dataset.tapPressing !== undefined) delete area.dataset.tapPressing;
    // 時計が遅れていても、押していた長さが足りていれば選ぶ（右の線の欄と同じ）
    if (timer !== undefined && e.timeStamp - pressedAtTime >= LONG_PRESS_MS) {
      cancel();
      choose();
    }
    const wasTap = timer !== undefined && !moved && e.button <= 0;
    cancel();
    if (!chosen) {
      if (wasTap) placeTap(e);
      return;
    }
    lastTap = undefined;
    const { start, end } = chosen;
    area.focus();
    area.setSelectionRange(start, end);
    // 離したあとに端末がカーソルを置き直すことがあるので、次の描きの前にもう一度
    requestAnimationFrame(() => {
      if (chosen && document.activeElement === area) area.setSelectionRange(start, end);
      chosen = undefined;
    });
  };
  const onCompStart = () => {
    composing = true;
    cancel();
    forgetTap();
  };
  const onCompEnd = () => {
    composing = false;
  };
  area.addEventListener("pointerdown", onDown);
  area.addEventListener("pointermove", onMove);
  area.addEventListener("pointerup", onUp);
  const onPointerCancel = () => {
    trace("cancel");
    cancel();
    setPressing(false);
  };
  area.addEventListener("pointercancel", onPointerCancel);
  area.addEventListener("compositionstart", onCompStart);
  area.addEventListener("compositionend", onCompEnd);
  // 打ち始めたら（字・矢印）もう戻さない。打つ前に間が過ぎていなければ、先に置く
  const onKey = () => {
    applyTap();
    forgetTap();
  };
  area.addEventListener("keydown", onKey);
  area.addEventListener("beforeinput", onKey);
  area.addEventListener("blur", forgetTap);
  document.addEventListener("selectionchange", onSelectionChange);
  // 欄の外を押したら（道具帯・帯など）もう戻さない
  const onDocDown = (e: PointerEvent) => {
    if (!area.contains(e.target as Node)) forgetTap();
  };
  document.addEventListener("pointerdown", onDocDown, true);
  return () => {
    document.removeEventListener("pointerdown", onDocDown, true);
    cancel();
    forgetTap();
    setPressing(false);
    area.removeEventListener("keydown", onKey);
    area.removeEventListener("beforeinput", onKey);
    area.removeEventListener("blur", forgetTap);
    document.removeEventListener("selectionchange", onSelectionChange);
    area.removeEventListener("pointerdown", onDown);
    area.removeEventListener("pointermove", onMove);
    area.removeEventListener("pointerup", onUp);
    area.removeEventListener("pointercancel", onPointerCancel);
    area.removeEventListener("compositionstart", onCompStart);
    area.removeEventListener("compositionend", onCompEnd);
  };
}

/**
 * textarea と同じ見た目の写しを、textarea の上にぴったり重ねて作る（見えない・押せない）。中身は呼ぶ側が入れ、
 * 入れたあとで {@link syncMirrorScroll} を呼ぶ。使い終わったらすぐ消す（textarea の中の字の四隅は読めないため）
 */
export function mountMirror(area: HTMLTextAreaElement): HTMLDivElement {
  const mirror = document.createElement("div");
  const style = getComputedStyle(area);
  for (const name of Array.from(style)) mirror.style.setProperty(name, style.getPropertyValue(name));
  const r = area.getBoundingClientRect();
  Object.assign(mirror.style, {
    position: "fixed",
    left: `${r.left}px`,
    top: `${r.top}px`,
    margin: "0",
    visibility: "hidden",
    pointerEvents: "none",
    overflow: "hidden",
    whiteSpace: "pre-wrap",
  });
  document.body.appendChild(mirror);
  matchMirrorFont(mirror, area);
  return mirror;
}

export function syncMirrorScroll(mirror: HTMLElement, area: HTMLTextAreaElement): void {
  mirror.scrollTop = area.scrollTop;
  mirror.scrollLeft = area.scrollLeft;
}

/** 短く押してこちらが置く所が決まったとき・置き終えた（やめた）ときに欄へ送る知らせ。印を描き直すため */
export const TAP_PLACED_EVENT = "novelai-tap-placed";
/** 2度押しとみなす間（これより早く続けて押したら、2度目は iOS のままにする） */
export const DOUBLE_TAP_MS = 350;
/**
 * 押しの道筋（実機で、端末とこちらのどちらがカーソルを置いたかを後から見るため）。直近 {@link TAP_TRACE_MAX} 件を
 * `window.__novelaiTapTrace` に残す（Mac の Safari の Web インスペクタで読む。本文は残さない。位置の数だけ）
 */
export const TAP_TRACE_MAX = 60;
function traceTap(what: string, area: HTMLTextAreaElement): void {
  traceTouch(`${what} sel=${area.selectionStart}-${area.selectionEnd} focus=${document.activeElement === area}`);
}
/** 押しの道筋に1行足す（原稿の画面の空いた所の押しもここへ。本文は入れない） */
export function traceTouch(line: string): void {
  const w = window as unknown as { __novelaiTapTrace?: string[] };
  const list = (w.__novelaiTapTrace ??= []);
  const stamped = `${Math.round(performance.now())} ${line}`;
  list.push(stamped);
  if (list.length > TAP_TRACE_MAX) list.splice(0, list.length - TAP_TRACE_MAX);
  // 試しで起こしたときだけ（iOS のアプリを起動の引数 `-novelaiTouchTrace` で起こすと、`MainViewController.swift` が
  // 印と受け口を入れる）、端末の記録（NSLog）にも出す。Mac が Safari なしで読むため（2026-11-20 母艦の頼み）。
  // Capacitor の記録は切ってある（`loggingBehavior: "none"`。合言葉が入るため）ので、console には出さない
  const w2 = window as unknown as { __novelaiTouchTraceOn?: boolean; webkit?: { messageHandlers?: { novelaiTouchTrace?: { postMessage(body: string): void } } } };
  if (w2.__novelaiTouchTraceOn === true) w2.webkit?.messageHandlers?.novelaiTouchTrace?.postMessage(stamped);
}

/** 短く押したあと、端末が置き直したカーソルをこちらへ戻すあいだ（離してから） */
export const TAP_GUARD_MS = 1500;
/** 2度押しとみなす近さ（1度目の点から） */
export const DOUBLE_TAP_PX = 24;

/** textarea の中で、画面の点 (x, y) の下にある字の位置。字の無い所なら undefined */
export function textareaCharAt(area: HTMLTextAreaElement, x: number, y: number): number | undefined {
  return charFromPoint(textareaCharBoxes(area), x, y);
}

/**
 * 短く押した点に置くカーソルの位置。押した字があればその字の後ろ（改行の字なら改行の前）。
 * 字の無い所は右の線の欄と同じ決まり（`caretFromPoint`）
 */
export function textareaCaretAt(area: HTMLTextAreaElement, x: number, y: number): number | undefined {
  const boxes = textareaCharBoxes(area);
  return caretAfterPressedChar(boxes, x, y, getComputedStyle(area).writingMode.startsWith("vertical"));
}

/** {@link textareaCaretAt} の決め方（DOM に触らない。テストのため） */
export function caretAfterPressedChar(boxes: readonly CharBox[], x: number, y: number, vertical: boolean): number | undefined {
  const at = charFromPoint(boxes, x, y);
  if (at === undefined) return caretFromPoint(boxes, x, y, vertical);
  const box = boxes.find((b) => b.i === at);
  return box && !box.newline ? at + box.n : at;
}

/** textarea と同じ並びの写しで、字ごとの四隅を読む（読んだらすぐ消す） */
function textareaCharBoxes(area: HTMLTextAreaElement): CharBox[] {
  const mirror = mountMirror(area);
  const fragment = document.createDocumentFragment();
  let i = 0;
  for (const ch of area.value) {
    const span = document.createElement("span");
    span.dataset.i = String(i);
    span.dataset.n = String(ch.length);
    span.textContent = ch;
    fragment.appendChild(span);
    i += ch.length;
  }
  mirror.appendChild(fragment);
  syncMirrorScroll(mirror, area);
  const boxes = readCharBoxes(mirror);
  mirror.remove();
  return boxes;
}

/** iOS の textarea の手当て（長押しで語を選ぶ・カーソルの印をこちらで描く）を使うか：iOS だけ（Android は端末のままで効く）。
 * パソコンの試しは localStorage の印 `novelai.test.iosTextarea` で */
export const IOS_TEXTAREA_TEST_KEY = "novelai.test.iosTextarea";
export function wantsIosTextareaFixes(platform: string, storage: Pick<Storage, "getItem"> | undefined): boolean {
  if (platform === "ios") return true;
  try {
    return storage?.getItem(IOS_TEXTAREA_TEST_KEY) === "1";
  } catch {
    return false;
  }
}
