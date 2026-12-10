import { chooseFrom } from "./dialog";
import {
  FLICK_KANA,
  FLICK_SYMBOLS,
  GOJUU_ROWS,
  JIS_ROWS,
  PressQueue,
  QWERTY_ROWS,
  cycleKana,
  finishRomaji,
  flickDirection,
  markKana,
  pressToggle,
  readKeyboardPrefs,
  toKatakana,
  typeRomaji,
  writeKeyboardPrefs,
  type FlickDirection,
  type KeyboardPrefs,
  type ToggleState,
} from "./kanaKeys";
import { escapeHtml } from "./menuScreen";
import type { OwnKeyboardPane } from "./ownKeyboardPane";

/**
 * **自前のキーボードの画面**（2026-12-10 夜 作者の決定。設計書 5.8・引継ぎ書 293章。絵は `docs/試作/自前キーボードの画面の案`）。
 * 字の決まりは `kanaKeys.ts`、打つ欄は `ownKeyboardPane.ts`。ここは鍵盤を描き、指を字に替えて欄へ入れる。
 *
 * - 置き方は2つ：**帯**（原稿の下）と、**両脇**（横向きの12キー。左右の端に寄せ、真ん中は下まで原稿。案A）
 * - タブレットの12キーは設定で［左右2つ］［右だけ］［左だけ］。スマホはいつも1つ
 * - 変換のエンジンはまだ無い。候補には打ったかなと片仮名だけを出す
 * - 指は1本ずつ番号で追う（両手で同時に押せる）。入れる順は押した順（`PressQueue`）
 */

/** この幅と高さがどちらも要る（スマホを横にしても、左右2つにはしない） */
const TABLET_MIN = 600;

type Page = "kana" | "symbol" | "latin";
type Act = "backspace" | "enter" | "space" | "cancel" | "left" | "right" | "cycle" | "voiced" | "semi" | "small" | "symbol" | "latin" | "kana" | "shift" | "settings" | "hide";

export interface OwnKeyboard {
  destroy(): void;
}

export function mountOwnKeyboard(root: HTMLElement, pane: OwnKeyboardPane, storage: Pick<Storage, "getItem" | "setItem"> | undefined): OwnKeyboard {
  const layout = root.closest<HTMLElement>(".ms-layout");
  const parts = { left: document.createElement("div"), right: document.createElement("div"), band: document.createElement("div") };
  for (const [name, part] of Object.entries(parts)) {
    part.className = `own-kb own-kb-${name}`;
    part.setAttribute("role", "group");
    part.setAttribute("aria-label", "キーボード");
    root.append(part);
  }
  let prefs = readKeyboardPrefs(storage);
  let page: Page = "kana";
  let shown = true;
  /** 英字の大文字。1字打つと戻る */
  let upper = false;
  let toggle: ToggleState | undefined;
  /** 候補の何番目を選んでいるか（［空白］で進む） */
  let picked = 0;

  /* ---------- 描く ---------- */

  const act = (name: Act, label: string, cls = "") => `<button type="button" tabindex="-1" class="kb-key sub ${cls}" data-act="${name}">${label}</button>`;
  const char = (ch: string, kind: "kana" | "letter" | "insert") => `<button type="button" tabindex="-1" class="kb-key" data-${kind}="${escapeHtml(ch)}">${escapeHtml(ch)}</button>`;
  const pad = () => {
    const symbols = page === "symbol";
    const left = [
      act("cancel", "取消"),
      prefs.kind === "toggle" ? act("right", "→") : act("left", "←"),
      symbols ? act("kana", "かな") : act("symbol", "記号"),
      act("latin", "英字"),
    ];
    const right = [act("backspace", "⌫"), act("space", "空白"), act("enter", "改行", "go two")];
    let html = "";
    for (let r = 0; r < 4; r++) {
      html += left[r];
      for (let c = 0; c < 3; c++) {
        const i = r * 3 + c;
        const chars = (symbols ? FLICK_SYMBOLS : FLICK_KANA)[i]!;
        if (chars.length === 0) {
          html += act("cycle", "゛゜小");
          continue;
        }
        const around = prefs.kind === "flick" || symbols ? chars.slice(1).map((ch, d) => (ch ? `<small class="d${d + 1}">${escapeHtml(ch)}</small>` : "")).join("") : "";
        html += `<button type="button" tabindex="-1" class="kb-key" data-flick="${i}">${escapeHtml(chars[0]!)}${around}</button>`;
      }
      html += right[r] ?? "";
    }
    return `<div class="kb-pad">${html}</div>`;
  };
  const bottom = (more: string) => `<div>${act(page === "kana" ? "symbol" : "kana", page === "kana" ? "記号" : "かな", "w")}${more}${act("enter", "改行", "w go")}</div>`;
  const space = act("space", "空白", "ww");
  const board = () => {
    if (page === "symbol") return pad();
    if (page === "latin" || prefs.layout === "qwerty") {
      const latin = page === "latin";
      const letters = (line: string) => [...line].map((ch) => char(latin && upper ? ch.toUpperCase() : ch, latin ? "insert" : "letter")).join("");
      return `<div class="kb-rows"><div>${letters(QWERTY_ROWS[0]!)}</div><div>${letters(QWERTY_ROWS[1]!)}${char("ー", latin ? "insert" : "kana")}</div><div>${latin ? act("shift", "⇧", upper ? "w held" : "w") : act("latin", "英字", "w")}${letters(QWERTY_ROWS[2]!)}${act("backspace", "⌫", "w")}</div>${bottom(char("、", "insert") + space + char("。", "insert"))}</div>`;
    }
    const kana = (line: string) => [...line].map((ch) => (ch === "　" ? "<span></span>" : ch === "゛" ? act("voiced", ch) : ch === "゜" ? act("semi", ch) : char(ch, "kana"))).join("");
    if (prefs.layout === "gojuu") {
      const side = [act("backspace", "⌫"), act("cycle", "゛゜小"), char("ー", "kana"), char("、", "insert"), char("。", "insert")];
      return `<div class="kb-rows narrow">${GOJUU_ROWS.map((line, i) => `<div>${kana(line)}${side[i]}</div>`).join("")}${bottom(act("latin", "英字", "w") + space)}</div>`;
    }
    return `<div class="kb-rows narrow">${JIS_ROWS.map((line, i) => `<div>${i === 3 ? act("small", "小") : ""}${kana(line)}</div>`).join("")}${bottom(char("ー", "kana") + char("を", "kana") + char("、", "insert") + space + char("。", "insert") + act("backspace", "⌫", "w"))}</div>`;
  };
  const candidates = () => {
    const kana = finishRomaji(pane.composition());
    return kana === "" ? [] : [...new Set([kana, toKatakana(kana)])];
  };
  const strip = () => `<div class="kb-strip"><div class="kb-cands"></div>${act("settings", "形")}${act("hide", "閉じる")}</div>`;
  const paintCandidates = () => {
    const list = candidates();
    if (picked >= list.length) picked = 0;
    const html = list.map((item, i) => `<button type="button" tabindex="-1" class="kb-cand" data-cand="${i}" aria-pressed="${i === picked}">${escapeHtml(item)}</button>`).join("");
    for (const box of root.querySelectorAll<HTMLElement>(".own-kb .kb-cands")) box.innerHTML = html;
    for (const key of root.querySelectorAll<HTMLElement>('.own-kb [data-act="enter"]')) key.textContent = list.length ? "確定" : "改行";
  };

  const tablet = () => Math.min(window.innerWidth, window.innerHeight) >= TABLET_MIN;
  const render = () => {
    const padKind = (prefs.kind !== "keys" && page !== "latin") || page === "symbol";
    const landscape = window.innerWidth > window.innerHeight;
    const sides = padKind && landscape;
    const two = padKind && tablet() && prefs.sides === "both";
    const onLeft = two || (padKind && tablet() && prefs.sides === "left");
    const onRight = two || !onLeft;
    root.dataset.kb = !shown ? "off" : sides ? (two ? "both" : onLeft ? "left" : "right") : "band";
    // 両脇に置くときは、話の一覧と横の板をしまう（真ん中の原稿の幅を残す。閉じれば元に戻る）
    if (layout) layout.dataset.kbSides = shown && sides ? "on" : "off";
    parts.left.innerHTML = shown && sides && onLeft ? strip() + pad() : "";
    parts.right.innerHTML = shown && sides && onRight ? (two ? '<div class="kb-strip"></div>' : strip()) + pad() : "";
    parts.band.innerHTML = !shown || sides ? "" : two ? `<div class="kb-two">${pad()}<div class="kb-mid">${strip()}</div>${pad()}</div>` : `${strip()}${padKind ? `<div class="kb-one ${onLeft ? "left" : "right"}">${pad()}</div>` : board()}`;
    for (const part of Object.values(parts)) part.hidden = part.innerHTML === "";
    paintCandidates();
    root.style.setProperty("--kb-h", `${Math.ceil(parts.band.hidden ? 0 : parts.band.getBoundingClientRect().height)}px`);
  };

  /* ---------- 押したことを字に ---------- */

  const type = (kana: string) => pane.compose(pane.composition() + kana);
  const last = (change: (ch: string) => string) => {
    const chars = [...pane.composition()];
    const ch = chars.pop();
    if (ch !== undefined) pane.compose(chars.join("") + change(ch));
  };
  const commit = () => pane.commit(candidates()[picked]);
  const put = (text: string) => {
    commit();
    pane.insert(text);
  };
  const run = (name: Act): void => {
    const composing = pane.isComposing();
    switch (name) {
      case "backspace":
        return composing ? pane.compose([...pane.composition()].slice(0, -1).join("")) : pane.backspace();
      case "enter":
        return composing ? commit() : pane.newline();
      case "space":
        if (!composing) return pane.insert("　");
        picked = (picked + 1) % Math.max(1, candidates().length);
        return paintCandidates();
      case "cancel":
        return pane.compose("");
      case "left":
      case "right":
        // トグルの途中なら、同じキーの字を続けて打てるようにするだけ（「ああ」）
        if (name === "right" && composing) return;
        commit();
        return pane.move(name === "left" ? -1 : 1);
      case "cycle":
        return last(cycleKana);
      case "voiced":
      case "semi":
      case "small":
        return last((ch) => markKana(ch, name));
      case "symbol":
      case "latin":
      case "kana":
        commit();
        page = name;
        return render();
      case "shift":
        upper = !upper;
        return render();
      case "settings":
        return void openSettings();
      case "hide":
        commit();
        shown = false;
        return render();
    }
  };
  const openSettings = async (): Promise<void> => {
    const now = (on: boolean) => (on ? "（いま）" : "");
    const kinds: [string, string, Partial<KeyboardPrefs>][] = [
      ["flick", "フリック", { kind: "flick" }],
      ["toggle", "トグル", { kind: "toggle" }],
      ["qwerty", "キーボード：ローマ字", { kind: "keys", layout: "qwerty" }],
      ["gojuu", "キーボード：五十音", { kind: "keys", layout: "gojuu" }],
      ["jis", "キーボード：JIS かな", { kind: "keys", layout: "jis" }],
    ];
    const sides: [string, string, Partial<KeyboardPrefs>][] = tablet()
      ? [
          ["both", "12キーを左右2つ", { sides: "both" }],
          ["right", "12キーを右だけ", { sides: "right" }],
          ["left", "12キーを左だけ", { sides: "left" }],
        ]
      : [];
    const items = [...kinds, ...sides].map(([id, label, change]) => ({ id, change, label: label + now(Object.entries(change).every(([key, value]) => prefs[key as keyof KeyboardPrefs] === value)) }));
    const answer = await chooseFrom(items, "やめる", "キーボードの形");
    const change = items.find((item) => item.id === answer)?.change;
    if (change) {
      prefs = { ...prefs, ...change };
      writeKeyboardPrefs(storage, prefs);
      page = "kana";
      render();
    }
    pane.focus();
  };

  interface Press {
    key: HTMLElement;
    x: number;
    y: number;
    direction: FlickDirection;
    at: number;
    /** 長押しで続けて消した（離したときに、もう1回は消さない） */
    repeated?: boolean;
  }
  const fire = ({ key, direction, at, repeated }: Press) => {
    if (repeated) return;
    const data = key.dataset;
    const before = toggle;
    toggle = undefined;
    if (data.act !== undefined) return run(data.act as Act);
    if (data.cand !== undefined) return pane.commit(candidates()[Number(data.cand)]);
    if (data.insert !== undefined) {
      put(data.insert);
      if (upper) {
        upper = false;
        render();
      }
      return;
    }
    picked = 0;
    if (data.letter !== undefined) return pane.compose(typeRomaji(pane.composition(), data.letter));
    if (data.kana !== undefined) return type(data.kana);
    if (data.flick === undefined) return;
    const i = Number(data.flick);
    if (page === "symbol") {
      const symbol = FLICK_SYMBOLS[i]![direction];
      return symbol ? put(symbol) : undefined;
    }
    if (prefs.kind === "toggle") {
      // 途中のかなが無くなっていれば（確定した・消した）、替える字が無いので新しく始める
      const next = pressToggle(pane.isComposing() ? before : undefined, i, at);
      if (next.replace) pane.compose([...pane.composition()].slice(0, -1).join("") + next.char);
      else type(next.char);
      toggle = next.state;
      return;
    }
    const ch = FLICK_KANA[i]![direction];
    // 句読点と印は、かなの途中なら先に確定してから入れる
    if (ch) /[ぁ-ゖー]/.test(ch) ? type(ch) : put(ch);
  };

  /* ---------- 指 ---------- */

  const queue = new PressQueue<Press>(fire);
  const presses = new Map<number, Press>();
  let repeat: number | undefined;
  const stopRepeat = () => {
    window.clearTimeout(repeat);
    repeat = undefined;
  };
  const showFlick = ({ key, direction }: Press) => {
    key.querySelector(".kb-pop")?.remove();
    const i = key.dataset.flick;
    if (i === undefined || (prefs.kind === "toggle" && page !== "symbol")) return;
    const chars = (page === "symbol" ? FLICK_SYMBOLS : FLICK_KANA)[Number(i)]!;
    key.insertAdjacentHTML("beforeend", `<span class="kb-pop">${chars.map((ch, d) => (ch && d > 0 ? `<i class="d${d}${d === direction ? " pick" : ""}">${escapeHtml(ch)}</i>` : "")).join("")}</span>`);
  };
  const release = (id: number): Press | undefined => {
    const press = presses.get(id);
    presses.delete(id);
    press?.key.classList.remove("on");
    press?.key.querySelector(".kb-pop")?.remove();
    stopRepeat();
    return press;
  };
  const onDown = (event: PointerEvent) => {
    // 鍵盤を押しても、原稿の欄の焦点を外さない
    event.preventDefault();
    const key = (event.target as HTMLElement).closest<HTMLElement>(".own-kb button");
    if (!key) return;
    const press: Press = { key, x: event.clientX, y: event.clientY, direction: 0, at: event.timeStamp };
    presses.set(event.pointerId, press);
    queue.down(event.pointerId);
    key.classList.add("on");
    try {
      key.setPointerCapture(event.pointerId);
    } catch {
      /* もう離れた指。動きを追えないだけ */
    }
    showFlick(press);
    if (key.dataset.act === "backspace") {
      const again = () => {
        press.repeated = true;
        run("backspace");
        repeat = window.setTimeout(again, 70);
      };
      repeat = window.setTimeout(again, 450);
    }
  };
  const onMove = (event: PointerEvent) => {
    const press = presses.get(event.pointerId);
    if (!press || press.key.dataset.flick === undefined) return;
    const direction = flickDirection(event.clientX - press.x, event.clientY - press.y);
    if (direction === press.direction) return;
    press.direction = direction;
    showFlick(press);
  };
  const onUp = (event: PointerEvent) => {
    const press = release(event.pointerId);
    if (press) queue.up(event.pointerId, press);
  };
  const onCancel = (event: PointerEvent) => {
    if (release(event.pointerId)) queue.cancel(event.pointerId);
  };
  for (const part of Object.values(parts)) {
    part.addEventListener("pointerdown", onDown);
    part.addEventListener("pointermove", onMove);
    part.addEventListener("pointerup", onUp);
    part.addEventListener("pointercancel", onCancel);
    // 長押しの端末のメニューを出さない
    part.addEventListener("contextmenu", (event) => event.preventDefault());
  }
  pane.onState(() => {
    if (!shown && document.activeElement?.matches('[data-keyboard="own"]')) {
      // 原稿の欄を押したら、閉じた鍵盤をまた出す
      shown = true;
      render();
    } else paintCandidates();
    if (!pane.isComposing()) picked = 0;
  });
  window.addEventListener("resize", render);
  render();

  return {
    destroy() {
      window.removeEventListener("resize", render);
      stopRepeat();
      for (const part of Object.values(parts)) part.remove();
      delete root.dataset.kb;
      root.style.removeProperty("--kb-h");
      if (layout) delete layout.dataset.kbSides;
    },
  };
}
