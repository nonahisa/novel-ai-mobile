import type { DictionaryEntry } from "../shared";
import { ClauseEdit, runAround } from "./clauseEdit";
import { openClauseScreen } from "./clauseScreen";
import { chooseFrom } from "./dialog";
import { CandidateBook } from "./kanaCandidates";
import type { ConversionState, KeyboardConversion } from "./keyboardConversion";
import {
  GOJUU_ROWS,
  JIS_ROWS,
  PAD_TYPES,
  PAD_TYPE_LABEL,
  PressQueue,
  QWERTY_ROWS,
  cycleKana,
  finishRomaji,
  flickDirection,
  markKana,
  padKeys,
  pressToggle,
  readKeyboardPrefs,
  toHiragana,
  toKatakana,
  typeRomaji,
  writeKeyboardPrefs,
  type FlickDirection,
  type KeyboardPrefs,
  type PadType,
  type ToggleState,
} from "./kanaKeys";
import { noteFailure } from "../platform/failureLog";
import { MODELS_BYTES } from "../platform/rittokuModels";
import type { UserWord } from "../platform/userDictionary";
import { escapeHtml } from "./menuScreen";
import type { OwnKeyboardPane } from "./ownKeyboardPane";

/**
 * **自前のキーボードの画面**（2026-12-10 夜 作者の決定。設計書 5.8・引継ぎ書 293章。絵は `docs/試作/自前キーボードの画面の案`）。
 * 字の決まりは `kanaKeys.ts`、打つ欄は `ownKeyboardPane.ts`。ここは鍵盤を描き、指を字に替えて欄へ入れる。
 *
 * - 置き方は2つ：**帯**（原稿の下）と、**両脇**（横向きの12キー。左右の端に寄せ、真ん中は下まで原稿。案A）
 * - タブレットの12キーは設定で［左右2つ］［右だけ］［左だけ］。スマホはいつも1つ
 * - **左右の12キーは、字種（かな・カナ・英字・数字）を別々に持つ**（作者の頼み 2026-12-10 夜）。字種キーを押すと次へ、動かす向きで直に選べる
 * - 候補の並びは `kanaCandidates.ts`（打ったかな・設定資料の語・かなとカナ）。変換のエンジンとのつなぎは `keyboardConversion.ts`
 * - 指は1本ずつ番号で追う（両手で同時に押せる）。入れる順は押した順（`PressQueue`）
 */

/** キーに見せる字。空白は見えないので名前で、2つ分の印は1つ分で（真ん中の数字に触れるため。入るのは2つ分） */
const keyFace = (ch: string): string => (ch === "　" ? "空" : ch === "……" || ch === "――" ? ch[0]! : ch);

/** 取り寄せるかを1度訊いた（訊き直さない。あとからは［形］で） */
const MODELS_ASKED_KEY = "novelai.ownKeyboard.modelsAsked";

/** この幅と高さがどちらも要る（スマホを横にしても、左右2つにはしない） */
const TABLET_MIN = 600;
/** ［空白］を滑らせてカーソルを動かす：動かし始めるまでの長さと、1字分の長さ */
const SLIDE_START = 14;
const SLIDE_STEP = 12;
/** ⌫の長押し：消し始めるまでと、次の1字までの間。1字ずつ、だんだん速く（作者 2026-12-30。D0196） */
const HOLD_MS = 450;
const HOLD_FIRST_MS = 180;
const HOLD_LAST_MS = 40;
const HOLD_FASTER = 0.88;
/** 端末の［戻る］が、鍵盤を閉じるように頼む（`hardwareBack.ts`） */
export const HIDE_KEYBOARD = "novelai-hide-keyboard";

/** 「キーボード」（ローマ字・五十音・JIS かな）の面。12キーの字種は左右が別々に持つ（`prefs.left`・`prefs.right`） */
type Page = "kana" | "symbol" | "latin";
/** 12キーの置き場。`board` は「キーボード」の形で［記号］を押したときの面 */
type PadId = "left" | "right" | "board";
type Act = "backspace" | "enter" | "space" | "cancel" | "left" | "right" | "cycle" | "voiced" | "semi" | "small" | "symbol" | "latin" | "kana" | "shift" | "settings" | "hide" | "more" | "device" | "large";

export interface OwnKeyboard {
  /** 作品の設定資料の語を、候補に出す */
  setDictionary(entries: readonly DictionaryEntry[]): void;
  destroy(): void;
}

/** ユーザー辞書。`words` は候補に出す語、`open` は［形］の行から開く画面 */
export interface UserDictionaryRow {
  words(): Promise<readonly UserWord[]>;
  open(): void;
}

export function mountOwnKeyboard(root: HTMLElement, pane: OwnKeyboardPane, storage: Pick<Storage, "getItem" | "setItem"> | undefined, conversion?: Pick<KeyboardConversion, "open" | "wake" | "close" | "convert" | "picked" | "fetch" | "segments">, toast: (text: string) => void = () => {}, toDevice?: () => void, learning?: { label(): Promise<string | undefined>; open(): Promise<void> }, dictionary?: UserDictionaryRow): OwnKeyboard {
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
  const upper: Record<PadId, boolean> = { left: false, right: false, board: false };
  const typeOf = (id: PadId): PadType => (id === "board" ? "symbol" : prefs[id]);
  let toggle: ToggleState | undefined;
  /** 候補の並びと、何番目を選んでいるか（［空白］で進む） */
  const book = new CandidateBook(() => {
    showLive();
    paintCandidates();
  });
  const clauseTools = {
    convert: async (reading: string, before: string): Promise<readonly string[]> => (await conversion?.convert(reading, before)) ?? [],
    userHits: (reading: string) => book.userHits(reading),
  };
  /** ［取消］でかなへ戻した読み。この途中のかなでは、もう変換した字を見せない */
  let raw = false;
  /** ライブ変換：打つそばから、エンジンの1番目を欄に見せる（作者 2026-12-27「基本はライブ変換にしたい」） */
  const showLive = () => {
    if (prefs.live && !raw && !clause && book.picked === 0 && book.live !== undefined) pane.show(book.live);
  };
  /**
   * 文節ごとに選び直しているところ（選択変換。`clauseEdit.ts`）。`composing` は打っている途中の字、そうでなければ確定した字。
   * `base` は本文の中の始まり、`length` はいま本文に入っている長さ、`first` は選び直す前の字
   */
  let clause: { edit: ClauseEdit; composing: boolean; base: number; length: number; first: string } | undefined;
  /** 全画面で選んでいるところ。［確定］を押すまで、本文には入れない */
  let large: { edit: ClauseEdit; screen: ReturnType<typeof openClauseScreen> } | undefined;
  /** 自分で本文を替えているあいだ（`onState` で、選び直しを終わらせない） */
  let own = false;
  let converting: ConversionState = "none";
  /** 取り寄せている途中（％）。鍵盤の列に出す */
  let fetching: number | undefined;
  /** エンジンが起きるのを待っている。鍵盤の列に出す（このあいだに確定した字は、かなで入る） */
  let waking = false;
  /** 片づけたあと（待っていた答えを使わない） */
  let gone = false;
  /** 候補を全部広げているか（［▽］）。鍵盤の所に重ねずに、入れ替えて出す */
  let more = false;

  /* ---------- 描く ---------- */

  const act = (name: Act, label: string, cls = "") => `<button type="button" tabindex="-1" class="kb-key sub ${cls}" data-act="${name}">${label}</button>`;
  const char = (ch: string, kind: "kana" | "letter" | "insert") => `<button type="button" tabindex="-1" class="kb-key" data-${kind}="${escapeHtml(ch)}">${escapeHtml(ch)}</button>`;
  const pad = (id: PadId) => {
    const type = typeOf(id);
    const keys = padKeys(type);
    const typeKey = `<button type="button" tabindex="-1" class="kb-key sub two kb-type" data-type-key aria-label="字種（いま${PAD_TYPE_LABEL[type]}）">${PAD_TYPES.map((item) => `<span${item === type ? ' class="now"' : ""}>${PAD_TYPE_LABEL[item]}</span>`).join("")}</button>`;
    const left = [
      act("cancel", "取消"),
      prefs.kind === "toggle" ? act("right", "→") : act("left", "←"),
      id === "board" ? act("kana", "かな", "two") : typeKey,
      "",
    ];
    const right = [act("backspace", "⌫"), act("space", "空白"), act("enter", "改行", "go two")];
    let html = "";
    for (let r = 0; r < 4; r++) {
      html += left[r];
      for (let c = 0; c < 3; c++) {
        const i = r * 3 + c;
        const chars = keys[i]!.map((ch) => (type === "latin" && upper[id] ? ch.toUpperCase() : ch));
        if (chars.length === 0) {
          html += type === "latin" ? act("shift", "⇧", upper[id] ? "held" : "") : act("cycle", "゛゜小");
          continue;
        }
        const around = prefs.kind === "flick" || type === "symbol" ? chars.slice(1).map((ch, d) => (ch ? `<small class="d${d + 1}">${escapeHtml(keyFace(ch))}</small>` : "")).join("") : "";
        html += `<button type="button" tabindex="-1" class="kb-key" data-flick="${i}">${escapeHtml(chars[0]!)}${around}</button>`;
      }
      html += right[r] ?? "";
    }
    return `<div class="kb-pad" data-pad="${id}">${html}</div>`;
  };
  const bottom = (more: string) => `<div>${act(page === "kana" ? "symbol" : "kana", page === "kana" ? "記号" : "かな", "w")}${more}${act("enter", "改行", "w go")}</div>`;
  const space = act("space", "空白", "ww");
  const board = () => {
    if (page === "symbol") return pad("board");
    if (page === "latin" || prefs.layout === "qwerty") {
      const latin = page === "latin";
      const letters = (line: string) => [...line].map((ch) => char(latin && upper.board ? ch.toUpperCase() : ch, latin ? "insert" : "letter")).join("");
      return `<div class="kb-rows"><div>${letters(QWERTY_ROWS[0]!)}</div><div>${letters(QWERTY_ROWS[1]!)}${char("ー", latin ? "insert" : "kana")}</div><div>${latin ? act("shift", "⇧", upper.board ? "w held" : "w") : act("latin", "英字", "w")}${letters(QWERTY_ROWS[2]!)}${act("backspace", "⌫", "w")}</div>${bottom(char("、", "insert") + space + char("。", "insert"))}</div>`;
    }
    const kana = (line: string) => [...line].map((ch) => (ch === "　" ? "<span></span>" : ch === "゛" ? act("voiced", ch) : ch === "゜" ? act("semi", ch) : char(ch, "kana"))).join("");
    if (prefs.layout === "gojuu") {
      const side = [act("backspace", "⌫"), act("cycle", "゛゜小"), char("ー", "kana"), char("、", "insert"), char("。", "insert")];
      return `<div class="kb-rows narrow">${GOJUU_ROWS.map((line, i) => `<div>${kana(line)}${side[i]}</div>`).join("")}${bottom(act("latin", "英字", "w") + space)}</div>`;
    }
    return `<div class="kb-rows narrow">${JIS_ROWS.map((line, i) => `<div>${i === 3 ? act("small", "小") : ""}${kana(line)}</div>`).join("")}${bottom(char("ー", "kana") + char("を", "kana") + char("、", "insert") + space + char("。", "insert") + act("backspace", "⌫", "w"))}</div>`;
  };
  const strip = () => `<div class="kb-strip"><div class="kb-cands"></div>${act("large", "大きく")}${act("more", "▽")}<span class="kb-fetching"></span>${act("settings", "形")}${act("hide", "閉じる")}${toDevice ? act("device", "端末の⌨") : ""}</div>`;
  const paintClause = ({ edit, base }: NonNullable<typeof clause>) => {
    const { start, end } = edit.range();
    pane.mark({ start: base + start, end: base + end });
    root.dataset.kbCands = "on";
    const now = edit.clauses[edit.focus]!.text;
    const html = edit.items.map((text) => `<button type="button" tabindex="-1" class="kb-cand" data-cand="${escapeHtml(text)}" aria-pressed="${text === now}">${escapeHtml(text)}</button>`).join("");
    for (const box of root.querySelectorAll<HTMLElement>(".own-kb .kb-cands")) {
      box.innerHTML = html;
      const chip = box.querySelector<HTMLElement>('[aria-pressed="true"]');
      const [a, b] = chip ? [chip.getBoundingClientRect(), box.getBoundingClientRect()] : [];
      if (a && b && (a.left < b.left || a.right > b.right)) box.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
      if (a && b && (a.top < b.top || a.bottom > b.bottom)) box.scrollTop += a.top - b.top - (b.height - a.height) / 2;
    }
  };
  const paintCandidates = () => {
    root.dataset.kbClause = clause ? "on" : "off";
    // 確定した字を直しているあいだも、［改行］は改行のまま（打ち続ける手を変えない）
    for (const key of root.querySelectorAll<HTMLElement>('.own-kb [data-act="enter"]')) key.textContent = pane.isComposing() ? "確定" : "改行";
    if (clause) return paintClause(clause);
    pane.mark(undefined);
    const list = book.items;
    if (list.length === 0 && more) showMore(false);
    // 候補が出ているあいだは、［形］［閉じる］の所を候補と［▽］に使う（作者 2026-12-27 の絵の A）
    root.dataset.kbCands = list.length > 0 ? "on" : "off";
    for (const box of root.querySelectorAll<HTMLElement>(".own-kb .kb-fetching")) box.textContent = fetching !== undefined ? `変換のデータ ${fetching}%` : waking ? "変換の準備中" : "";
    // 押したときに入れるのは、描いた字そのもの（番号で引き直すと、あとから届いた候補とずれる）
    // いま欄に見えている字に印を付ける
    const now = book.picked > 0 ? book.picked : Math.max(0, list.findIndex((item) => item.text === pane.shown()));
    const chips = list.map((item, i) => `<button type="button" tabindex="-1" class="kb-cand" data-cand="${escapeHtml(item.text)}" aria-pressed="${i === now}">${escapeHtml(item.text)}${item.label ? `<small>${escapeHtml(item.label)}</small>` : ""}</button>`);
    // 先頭の「打ったかな」は欄に見えているので、列では末に置く（長く打つと、かなだけで列が埋まって漢字の候補が見えなかった。2026-12-27 AQUOS）
    const html = [...chips.slice(1), ...chips.slice(0, 1)].join("");
    for (const box of root.querySelectorAll<HTMLElement>(".own-kb .kb-cands")) {
      box.innerHTML = html;
      const chip = box.children[book.picked === 0 ? list.length - 1 : book.picked - 1] as HTMLElement | undefined;
      if (!chip) continue;
      // ［空白］で選んだ候補を見える所へ（はじめに戻れば頭へ）
      box.scrollLeft = book.picked === 0 ? 0 : chip.offsetLeft - box.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2;
      box.scrollTop = book.picked === 0 ? 0 : chip.offsetTop - box.offsetTop - (box.clientHeight - chip.offsetHeight) / 2;
    }
  };

  const showMore = (on: boolean) => {
    more = on;
    // 広げても鍵盤の高さは変えない（原稿の欄が動かない）
    if (on) parts.band.style.height = `${parts.band.getBoundingClientRect().height}px`;
    else parts.band.style.removeProperty("height");
    root.dataset.kbMore = on ? "on" : "off";
    for (const key of parts.band.querySelectorAll<HTMLElement>('[data-act="more"]')) key.textContent = on ? "△" : "▽";
  };
  const isVertical = () => root.querySelector("#msEditor")?.classList.contains("vertical") === true;
  const tablet = () => Math.min(window.innerWidth, window.innerHeight) >= TABLET_MIN;
  const render = () => {
    const padKind = prefs.kind !== "keys";
    const landscape = window.innerWidth > window.innerHeight;
    const sides = padKind && landscape;
    const two = padKind && tablet() && prefs.sides === "both";
    const onLeft = two || (padKind && tablet() && prefs.sides === "left");
    const onRight = two || !onLeft;
    root.dataset.kb = !shown ? "off" : sides ? (two ? "both" : onLeft ? "left" : "right") : "band";
    // 両脇に置くとき・左右2つを並べるときは、話の一覧と横の板をしまう（原稿と鍵盤の幅を残す。閉じれば元に戻る）
    if (layout) layout.dataset.kbSides = shown && (sides || two) ? "on" : "off";
    // 左右のどちらかに数字記号が出ていれば、道具帯の「」・――・…… は要らない（フリックで入る。2026-12-20 夜 作者の頼み）
    if (layout) layout.dataset.kbSymbols = shown && two && (prefs.left === "symbol" || prefs.right === "symbol") ? "on" : "off";
    parts.left.innerHTML = shown && sides && onLeft ? strip() + pad("left") : "";
    parts.right.innerHTML = shown && sides && onRight ? (two ? '<div class="kb-strip"></div>' : strip()) + pad("right") : "";
    parts.band.innerHTML = !shown || sides ? "" : two ? `<div class="kb-two">${pad("left")}<div class="kb-mid">${strip()}</div>${pad("right")}</div>` : `${strip()}${padKind ? `<div class="kb-one ${onLeft ? "left" : "right"}">${pad(onLeft ? "left" : "right")}</div>` : board()}`;
    showMore(false);
    for (const part of Object.values(parts)) part.hidden = part.innerHTML === "";
    paintCandidates();
    root.style.setProperty("--kb-h", `${Math.ceil(parts.band.hidden ? 0 : parts.band.getBoundingClientRect().height)}px`);
    // 欄の大きさが変わったので、カーソルの行を見える所へ送り直す
    pane.reveal();
  };

  /* ---------- 押したことを字に ---------- */

  /** 候補を選んだあとに続けて打ったら、選んだ候補で確定してから打ち始める（［確定］を押さなくてよい。パソコンの Rittoku IME と同じ） */
  const settlePicked = () => {
    if (book.picked > 0 || clause?.composing) commit();
  };
  const typeKana = (kana: string) => {
    settlePicked();
    pane.compose(pane.composition() + kana);
  };
  const last = (change: (ch: string) => string) => {
    const chars = [...pane.composition()];
    const ch = chars.pop();
    if (ch !== undefined) pane.compose(chars.join("") + change(ch));
  };
  /** 選んでいればその候補、選んでいなければ欄に見えている字で確定する */
  const commit = (text = book.picked > 0 ? book.chosen() : undefined) => {
    if (clause) {
      const { composing, edit } = clause;
      endClause();
      if (composing) return pane.commit(edit.text);
    }
    if (text !== undefined) conversion?.picked(book.reading, text);
    pane.commit(text);
  };
  /** 選び直しを終える。選んだ物を覚える */
  const endClause = (learn = true) => {
    if (!clause) return;
    if (learn) for (const [reading, text] of clause.edit.picks) conversion?.picked(reading, text);
    clause = undefined;
    large?.screen.close();
    large = undefined;
    pane.mark(undefined);
  };
  /** 選び直した字を本文へ入れて、描き直す */
  const applyClause = () => {
    if (!clause) return;
    const { edit, composing, base, length } = clause;
    own = true;
    if (composing) pane.show(edit.text, false);
    else if (pane.getText().slice(base, base + length) !== edit.text) pane.replace(base, base + length, edit.text);
    own = false;
    clause.length = edit.text.length;
    paintCandidates();
  };
  /** 本文の `at` の字の文節を選び直す。打っている途中の字なら、その全部を文節に分ける */
  const openClause = async (at: number): Promise<void> => {
    if (!conversion || converting !== "ready") return;
    const text = pane.getText();
    const caret = pane.getSelection().start;
    const composing = pane.isComposing();
    const run = composing ? { start: pane.before().length, end: pane.before().length + pane.shown().length } : runAround(text, at);
    if (!run) return;
    const first = text.slice(run.start, run.end);
    const before = text.slice(0, run.start);
    const parts = await conversion.segments(first, before, composing ? toHiragana(finishRomaji(pane.composition())) : undefined);
    // 待つあいだに打った・動かしたら、やめる
    if (gone || parts.length === 0 || pane.getText() !== text || pane.getSelection().start !== caret || pane.isComposing() !== composing) return;
    const edit: ClauseEdit = new ClauseEdit(clauseTools, before, parts, 0, () => {
      if (clause?.edit === edit) applyClause();
    });
    clause = { edit, composing, base: run.start, length: first.length, first };
    edit.focusOn(edit.indexAt(at - run.start));
    paintCandidates();
  };
  const openLarge = () => {
    if (!clause || !conversion) return;
    const from = clause.edit;
    // 写しの上で選ぶ（［戻る］なら、何も替えない）
    const edit: ClauseEdit = new ClauseEdit(clauseTools, pane.getText().slice(0, clause.base), from.clauses, from.focus, () => {
      if (large?.edit === edit) large.screen.paint();
    });
    large = {
      edit,
      screen: openClauseScreen(
        () => large?.edit ?? edit,
        (settled) => {
          large?.screen.close();
          large = undefined;
          if (!settled || !clause) return;
          // 帯で選んでから全画面を開いたときの分。全画面で選んだ分は、このあとの確定で覚える
          for (const [reading, text] of from.picks) if (!edit.picks.has(reading)) conversion.picked(reading, text);
          clause.edit = edit;
          applyClause();
          commit();
          paintCandidates();
        },
        isVertical()
      ),
    };
  };
  const put = (text: string) => {
    commit();
    pane.insert(text);
  };
  const setType = (id: "left" | "right", type: PadType) => {
    commit();
    prefs = { ...prefs, [id]: type };
    upper[id] = false;
    writeKeyboardPrefs(storage, prefs);
    render();
  };
  const run = (name: Act, id: PadId): void => {
    const composing = pane.isComposing();
    switch (name) {
      case "backspace":
        // 選び直した文節を、かなへ戻してしまわない
        if (clause?.composing) {
          commit();
          return pane.backspace();
        }
        return composing ? pane.compose([...pane.composition()].slice(0, -1).join("")) : pane.backspace();
      case "enter":
        return composing ? commit() : pane.newline();
      case "space":
        if (!composing) return pane.insert("　");
        if (clause) return clause.edit.next();
        book.next(pane.shown());
        // 選んだ候補を欄にも見せる（打った続きには使わない）
        pane.show(book.chosen()!, false);
        return paintCandidates();
      case "cancel":
        if (clause) {
          const { first } = clause;
          endClause(false);
          if (composing) pane.show(first);
          return paintCandidates();
        }
        // 1回目は打ったかなに戻す（パソコンの Esc と同じ）。かなのときは消す
        if (composing && pane.shown() !== pane.composition()) {
          raw = true;
          book.reset();
          pane.show(pane.composition(), false);
          return paintCandidates();
        }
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
        upper[id] = !upper[id];
        return render();
      case "more":
        return showMore(!more);
      case "large":
        return openLarge();
      case "settings":
        return void openSettings();
      case "device":
        commit();
        // 鍵盤ごと片づくので、このあとは触らない
        return toDevice?.();
      case "hide":
        commit();
        shown = false;
        return render();
    }
  };
  const megabytes = Math.ceil(MODELS_BYTES / 1_000_000);
  /** 変換できるようになった。打ってある字から頼み、エンジンが起きるまでは準備中と見せる */
  const startConverting = async (): Promise<void> => {
    if (!conversion) return;
    converting = "ready";
    book.setConverter(conversion.convert);
    waking = true;
    paintCandidates();
    // 起きるのを待つあいだに［形］を押しても待たせないように、先に訊いておく
    void learning?.label();
    await conversion.wake();
    waking = false;
    if (!gone) paintCandidates();
  };
  const fetchModels = async (): Promise<void> => {
    if (!conversion || fetching !== undefined) return;
    fetching = 0;
    paintCandidates();
    try {
      await conversion.fetch((percent) => {
        fetching = percent;
        paintCandidates();
      });
      if (!gone) void startConverting();
      toast("漢字に変換できるようになりました");
    } catch (error) {
      noteFailure("変換のデータのダウンロード", error);
      toast("変換のデータをダウンロードできませんでした。［形］から、続きをダウンロードできます");
    } finally {
      fetching = undefined;
      paintCandidates();
    }
  };
  const openSettings = async (): Promise<void> => {
    const now = (on: boolean) => (on ? "（使用中）" : "");
    // タブレットは、1つだけ（シングル）と左右2つ（ダブル）を、名前で一度に選ぶ（2026-12-20 作者「シングルフリックとダブルフリック両方」。
    // 前は「12キーを左右2つ」が別の行で、1つだけの形があると気づきにくかった）。置くのは右か左の端（同じ日の作者の答え）
    const pads = (kind: "flick" | "toggle", name: string): [string, string, Partial<KeyboardPrefs>][] =>
      tablet()
        ? [
            [`${kind}-both`, `ダブル${name}`, { kind, sides: "both", left: "symbol", right: "kana" }],
            [`${kind}-right`, `シングル${name}（右）`, { kind, sides: "right", right: "kana" }],
            [`${kind}-left`, `シングル${name}（左）`, { kind, sides: "left", left: "kana" }],
          ]
        : [[kind, name, { kind }]];
    const kinds: [string, string, Partial<KeyboardPrefs>][] = [
      ...pads("flick", "フリック"),
      ...pads("toggle", "トグル"),
      ["qwerty", "キーボード：ローマ字", { kind: "keys", layout: "qwerty" }],
      ["gojuu", "キーボード：五十音", { kind: "keys", layout: "gojuu" }],
      ["jis", "キーボード：JIS かな", { kind: "keys", layout: "jis" }],
    ];
    const items = kinds.map(([id, label, change]) => ({ id, change, label: label + now(Object.entries(change).every(([key, value]) => key === "left" || key === "right" || prefs[key as keyof KeyboardPrefs] === value)) }));
    const live = converting === "ready" ? [{ id: "live", label: prefs.live ? "ライブ変換の停止" : "ライブ変換の再開" }] : [];
    const data = converting === "needsModels" && fetching === undefined ? [{ id: "models", label: `変換のデータのダウンロード（${megabytes}MB）` }] : [];
    // 同期できるエンジンが無いあいだは、行を出さない
    const label = converting === "ready" ? await learning?.label() : undefined;
    const answer = await chooseFrom([...items, ...live, ...data, ...(label ? [{ id: "learning", label }] : []), ...(dictionary ? [{ id: "dictionary", label: "ユーザー辞書" }] : [])], "やめる", "キーボードの形");
    if (answer === "dictionary") return dictionary!.open();
    if (answer === "learning") await learning!.open();
    if (answer === "models") void fetchModels();
    if (answer === "live") {
      prefs = { ...prefs, live: !prefs.live };
      writeKeyboardPrefs(storage, prefs);
    }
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
    /** 長押しで続けて消した・滑らせてカーソルを動かした（離したときに、もう1回は押さない） */
    repeated?: boolean;
    /** ［空白］を滑らせて動かした字の数 */
    slid?: number;
  }
  const fire = ({ key, direction, at, repeated }: Press) => {
    if (repeated) return;
    const data = key.dataset;
    const before = toggle;
    toggle = undefined;
    const id = (key.closest<HTMLElement>("[data-pad]")?.dataset.pad ?? "board") as PadId;
    if (data.act !== undefined) return run(data.act as Act, id);
    if (data.typeKey !== undefined) {
      if (id === "board") return;
      // 押すだけなら次の字種へ。動かせば、その向きの字種へ（左：かな・上：カナ・右：英字・下：数字）
      const next = direction === 0 ? (PAD_TYPES.indexOf(prefs[id]) + 1) % PAD_TYPES.length : direction - 1;
      return setType(id, PAD_TYPES[next]!);
    }
    /** 字を1つそのまま入れる。大文字は1字だけで戻す */
    const putOnce = (text: string) => {
      put(text);
      if (!upper[id]) return;
      upper[id] = false;
      render();
    };
    if (data.cand !== undefined && clause) return clause.edit.choose(data.cand);
    if (data.cand !== undefined) return book.has(data.cand) ? commit(data.cand) : undefined;
    if (data.insert !== undefined) return putOnce(data.insert);
    if (data.letter !== undefined) {
      settlePicked();
      return pane.compose(typeRomaji(pane.composition(), data.letter));
    }
    if (data.kana !== undefined) return typeKana(data.kana);
    if (data.flick === undefined) return;
    const i = Number(data.flick);
    const type = typeOf(id);
    const chars = padKeys(type)[i]!.map((ch) => (type === "latin" && upper[id] ? ch.toUpperCase() : ch));
    if (type === "latin" && prefs.kind === "toggle") {
      // 英字は途中の字を持たずにそのまま入れるので、替えるときは前の1字を消して入れ直す
      const next = pressToggle(before, i + 100 * (id === "left" ? 1 : 2), at, chars.join(""));
      if (next.replace) pane.backspace();
      pane.insert(next.char);
      toggle = next.state;
      return;
    }
    if (type === "symbol" || type === "latin") {
      const symbol = chars[direction];
      return symbol ? putOnce(symbol) : undefined;
    }
    const kata = (ch: string) => (type === "kata" ? toKatakana(ch) : ch);
    if (prefs.kind === "toggle") {
      // 途中のかなが無くなっていれば（確定した・消した）、替える字が無いので新しく始める
      settlePicked();
      const next = pressToggle(pane.isComposing() ? before : undefined, i, at);
      if (next.replace) pane.compose([...pane.composition()].slice(0, -1).join("") + kata(next.char));
      else typeKana(kata(next.char));
      toggle = next.state;
      return;
    }
    const ch = chars[direction];
    // 句読点と印は、かなの途中なら先に確定してから入れる
    if (ch) /[ぁ-ゖァ-ヶー]/.test(ch) ? typeKana(ch) : put(ch);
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
    const id = (key.closest<HTMLElement>("[data-pad]")?.dataset.pad ?? "board") as PadId;
    const i = key.dataset.flick;
    const typeKey = key.dataset.typeKey !== undefined;
    if (!typeKey && (i === undefined || (prefs.kind === "toggle" && typeOf(id) !== "symbol"))) return;
    const chars = typeKey ? ["", ...PAD_TYPES.map((type) => PAD_TYPE_LABEL[type])] : padKeys(typeOf(id))[Number(i)]!;
    key.insertAdjacentHTML("beforeend", `<span class="kb-pop">${chars.map((ch, d) => (ch && d > 0 ? `<i class="d${d}${d === direction ? " pick" : ""}">${escapeHtml(keyFace(ch))}</i>` : "")).join("")}</span>`);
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
      let next = HOLD_FIRST_MS;
      const again = () => {
        press.repeated = true;
        toggle = undefined;
        run("backspace", "board");
        repeat = window.setTimeout(again, next);
        next = Math.max(HOLD_LAST_MS, next * HOLD_FASTER);
      };
      repeat = window.setTimeout(again, HOLD_MS);
    }
  };
  /** ［空白］を滑らせた分だけ、カーソルを動かす。縦書きは、下へ滑らせても進む（字の並ぶ向き） */
  const slide = (press: Press, dx: number, dy: number) => {
    const way = isVertical() && Math.abs(dy) > Math.abs(dx) ? dy : dx;
    if (!press.repeated && Math.abs(way) < SLIDE_START) return;
    if (!press.repeated) commit();
    press.repeated = true;
    const to = Math.trunc(way / SLIDE_STEP);
    for (let from = press.slid ?? 0; from !== to; from += Math.sign(to - from)) pane.move(to > from ? 1 : -1);
    press.slid = to;
  };
  const onMove = (event: PointerEvent) => {
    const press = presses.get(event.pointerId);
    if (press?.key.dataset.act === "space") return slide(press, event.clientX - press.x, event.clientY - press.y);
    if (!press || (press.key.dataset.flick === undefined && press.key.dataset.typeKey === undefined)) return;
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
    /*
      指を離したあとに届く click を出さない。出すと、［形］で開いたばかりの窓の、指の下のボタンに落ちる
      （2026-12-27 エミュレーター：選んでいないのに取り寄せが始まった）。鍵盤は pointer で動くので click は要らない。
      候補の列は、止めると指で送れなくなるので除く
    */
    part.addEventListener(
      "touchstart",
      (event) => {
        if (!(event.target as HTMLElement).closest(".kb-cands")) event.preventDefault();
      },
      { passive: false }
    );
    // 長押しの端末のメニューを出さない
    part.addEventListener("contextmenu", (event) => event.preventDefault());
  }
  pane.onTap((at) => {
    if (!shown || converting !== "ready") return false;
    if (clause?.composing) clause.edit.focusOn(clause.edit.indexAt(at - clause.base));
    else if (pane.isComposing() && /[a-z]/.test(finishRomaji(pane.composition()))) return false;
    else void openClause(at);
    return true;
  });
  pane.onState(() => {
    if (!own) endClause();
    const kana = pane.composition();
    if (kana === "") raw = false;
    book.update(kana, kana === "" ? "" : pane.before());
    if (!shown && document.activeElement?.matches('[data-keyboard="own"]')) {
      // 原稿の欄を押したら、閉じた鍵盤をまた出す
      shown = true;
      render();
    } else paintCandidates();
  });
  window.addEventListener("resize", render);
  const hide = () => run("hide", "board");
  root.addEventListener(HIDE_KEYBOARD, hide);
  render();
  void dictionary
    ?.words()
    .then((words) => {
      if (gone) return;
      book.setUserWords(words);
      paintCandidates();
    })
    .catch((error: unknown) => noteFailure("ユーザー辞書の読み込み", error));
  void conversion?.open().then(async (state) => {
    if (gone) return;
    converting = state;
    if (state === "ready") return void startConverting();
    if (state !== "needsModels" || storage?.getItem(MODELS_ASKED_KEY)) return;
    storage?.setItem(MODELS_ASKED_KEY, "1");
    const answer = await chooseFrom([{ id: "fetch", label: `ダウンロード（${megabytes}MB）` }], "あとで", "漢字に変換するためのデータをダウンロードしますか。\n許諾と学習データの注意は、［ほか］→ ヘルプ → ライセンスにあります");
    if (gone) return;
    if (answer === "fetch") void fetchModels();
    pane.focus();
  });

  return {
    setDictionary(entries) {
      book.setEntries(entries);
      paintCandidates();
    },
    destroy() {
      gone = true;
      conversion?.close();
      window.removeEventListener("resize", render);
      root.removeEventListener(HIDE_KEYBOARD, hide);
      stopRepeat();
      for (const part of Object.values(parts)) part.remove();
      delete root.dataset.kb;
      delete root.dataset.kbCands;
      delete root.dataset.kbMore;
      delete root.dataset.kbClause;
      large?.screen.close();
      root.style.removeProperty("--kb-h");
      if (layout) delete layout.dataset.kbSides;
      if (layout) delete layout.dataset.kbSymbols;
    },
  };
}
