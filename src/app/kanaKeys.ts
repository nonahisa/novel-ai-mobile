/**
 * **自前のキーボードの、字の決まり**（2026-12-10 夜 作者の決定。設計書 5.8・引継ぎ書 293章）。画面には触らない。
 *
 * - 入力の形は3種：フリック・トグル・キーボード（並びはローマ字の QWERTY・五十音・JIS かな）
 * - ここが決めるのは「どのキーをどう押したら、どの字になるか」だけ。変換（漢字）はエンジン（Rittoku IME）を載せてから
 */

export type KeyboardKind = "flick" | "toggle" | "keys";
export type KeysLayout = "qwerty" | "gojuu" | "jis";
/** タブレットの12キーをどこに出すか（作者の答え「設定で選ぶ」） */
export type KeyboardSides = "both" | "right" | "left";

/** 12キーの字種（作者の頼み 2026-12-10 夜「左右のフリックは字種を切り替えられるように」）。左右の鍵盤が別々に持つ */
export type PadType = "kana" | "kata" | "latin" | "symbol";
/** 字種キーを押すたびに進む順。フリックの向き（左・上・右・下）でも、この順に直に選べる */
export const PAD_TYPES: readonly PadType[] = ["kana", "kata", "latin", "symbol"];
export const PAD_TYPE_LABEL: Readonly<Record<PadType, string>> = { kana: "かな", kata: "カナ", latin: "英字", symbol: "数字記号" };

export interface KeyboardPrefs {
  /** 左右の12キーの字種。1つだけ出すときは、出している側のもの */
  left: PadType;
  right: PadType;
  kind: KeyboardKind;
  layout: KeysLayout;
  sides: KeyboardSides;
  /** 打つそばから漢字にして見せる（ライブ変換。変換のデータがあるときだけ効く） */
  live: boolean;
}

/** フリックの向き。0 は動かさない（真ん中） */
export type FlickDirection = 0 | 1 | 2 | 3 | 4;

/** 12キーの字。並びは［真ん中・左・上・右・下］。空の字の所は、その向きへ動かしても何も入らない */
export const FLICK_KANA: readonly string[][] = [
  ["あ", "い", "う", "え", "お"],
  ["か", "き", "く", "け", "こ"],
  ["さ", "し", "す", "せ", "そ"],
  ["た", "ち", "つ", "て", "と"],
  ["な", "に", "ぬ", "ね", "の"],
  ["は", "ひ", "ふ", "へ", "ほ"],
  ["ま", "み", "む", "め", "も"],
  ["や", "「", "ゆ", "」", "よ"],
  ["ら", "り", "る", "れ", "ろ"],
  // 10番目（左の下）は［゛゜小］。字のキーではない
  [],
  ["わ", "を", "ん", "ー", "〜"],
  ["、", "。", "？", "！", "…"],
];

/**
 * 数字記号の12キー：真ん中は数字、まわりは小説でよく使う印（2026-12-20 夜 作者の頼みと答え「数字が真ん中」）。
 * 三点リーダーとダッシュは、1回で2つ分（小説の書き方。道具帯のボタンと同じ字）
 */
export const FLICK_SYMBOLS: readonly string[][] = [
  ["1", "「", "『", "」", "』"],
  ["2", "（", "〈", "）", "〉"],
  ["3", "《", "【", "》", "】"],
  ["4", "！", "‼", "？", "⁉"],
  ["5", "……", "・", "――", "〜"],
  ["6", "：", "＝", "；", "＋"],
  ["7", "♪", "☆", "※", "★"],
  ["8", "％", "＆", "＠", "＃"],
  ["9", "￥", "＄", "／", "＼"],
  ["＊", "", "", "", ""],
  ["0", "　", "", "", ""],
  ["、", "。", "？", "！", "……"],
];

/** 英字の12キー。10番目は［⇧］、空の字の向きには何も入らない */
export const FLICK_LATIN: readonly string[][] = [
  ["@", "#", "/", "&", "_"],
  ["a", "b", "c", "", ""],
  ["d", "e", "f", "", ""],
  ["g", "h", "i", "", ""],
  ["j", "k", "l", "", ""],
  ["m", "n", "o", "", ""],
  ["p", "q", "r", "s", ""],
  ["t", "u", "v", "", ""],
  ["w", "x", "y", "z", ""],
  [],
  ["'", '"', "(", ")", "-"],
  [".", ",", "?", "!", ":"],
];

/** その字種の12キーの字。片仮名は、かなと同じ置き場 */
export function padKeys(type: PadType): readonly string[][] {
  if (type === "latin") return FLICK_LATIN;
  if (type === "symbol") return FLICK_SYMBOLS;
  return type === "kata" ? FLICK_KANA.map((key) => key.map(toKatakana)) : FLICK_KANA;
}

/** トグル（同じキーを続けて押す）の順 */
export const TOGGLE_KANA: readonly string[] = [
  "あいうえおぁぃぅぇぉ",
  "かきくけこ",
  "さしすせそ",
  "たちつてとっ",
  "なにぬねの",
  "はひふへほ",
  "まみむめも",
  "やゆよゃゅょ「」",
  "らりるれろ",
  "",
  "わをんゎー〜",
  "、。？！…",
];

/** 指の動きから向きを決める。`threshold` より短い動きは真ん中 */
export function flickDirection(dx: number, dy: number, threshold = 18): FlickDirection {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return 0;
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 1 : 3;
  return dy < 0 ? 2 : 4;
}

/** トグルの途中。同じキーを {@link TOGGLE_WINDOW_MS} のうちに押すと、前の字を次の字に替える */
export interface ToggleState {
  key: number;
  index: number;
  at: number;
}
export const TOGGLE_WINDOW_MS = 1_200;

export function pressToggle(state: ToggleState | undefined, key: number, now: number, order: string = TOGGLE_KANA[key]!): { char: string; replace: boolean; state: ToggleState } {
  const chars = [...order];
  const again = state !== undefined && state.key === key && now - state.at < TOGGLE_WINDOW_MS;
  const index = again ? (state.index + 1) % chars.length : 0;
  return { char: chars[index]!, replace: again, state: { key, index, at: now } };
}

/* ---------- ゛・゜・小さい字 ---------- */

const VOICED: Record<string, string> = Object.fromEntries(
  [..."かがきぎくぐけげこごさざしじすずせぜそぞただちぢつづてでとどはばひびふぶへべほぼうゔ"].reduce<[string, string][]>((pairs, ch, i, all) => (i % 2 === 0 ? [...pairs, [ch, all[i + 1]!]] : pairs), [])
);
const SEMI: Record<string, string> = { は: "ぱ", ひ: "ぴ", ふ: "ぷ", へ: "ぺ", ほ: "ぽ" };
const SMALL: Record<string, string> = { あ: "ぁ", い: "ぃ", う: "ぅ", え: "ぇ", お: "ぉ", つ: "っ", や: "ゃ", ゆ: "ゅ", よ: "ょ", わ: "ゎ" };
const invert = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([a, b]) => [b, a]));
const PLAIN: Record<string, string> = { ...invert(VOICED), ...invert(SEMI), ...invert(SMALL) };

/** 濁点・半濁点・小さい字を付ける。もう付いていれば外す。付けられない字はそのまま */
export function markKana(ch: string, mark: "voiced" | "semi" | "small"): string {
  if (isKatakana(ch)) return toKatakana(markKana(toHiragana(ch), mark));
  const map = mark === "voiced" ? VOICED : mark === "semi" ? SEMI : SMALL;
  const plain = PLAIN[ch] ?? ch;
  if (map[plain] === undefined) return ch;
  return map[plain] === ch ? plain : map[plain]!;
}

/** ［゛゜小］：押すたびに、付けられるものを順に替える（は → ば → ぱ → は、つ → っ → づ → つ） */
export function cycleKana(ch: string): string {
  if (isKatakana(ch)) return toKatakana(cycleKana(toHiragana(ch)));
  const plain = PLAIN[ch] ?? ch;
  const ring = [plain, SMALL[plain], VOICED[plain], SEMI[plain]].filter((item): item is string => item !== undefined);
  return ring[(ring.indexOf(ch) + 1) % ring.length]!;
}

/* ---------- ローマ字 ---------- */

const ROMAJI = new Map<string, string>();
const VOWELS = ["a", "i", "u", "e", "o"];
function row(head: string, kana: string): void {
  kana.split(" ").forEach((sound, i) => {
    if (sound !== "-") ROMAJI.set(head + VOWELS[i]!, sound);
  });
}
row("", "あ い う え お");
row("k", "か き く け こ");
row("s", "さ し す せ そ");
row("t", "た ち つ て と");
row("n", "な に ぬ ね の");
row("h", "は ひ ふ へ ほ");
row("m", "ま み む め も");
row("y", "や - ゆ いぇ よ");
row("r", "ら り る れ ろ");
row("w", "わ うぃ う うぇ を");
row("g", "が ぎ ぐ げ ご");
row("z", "ざ じ ず ぜ ぞ");
row("d", "だ ぢ づ で ど");
row("b", "ば び ぶ べ ぼ");
row("p", "ぱ ぴ ぷ ぺ ぽ");
row("f", "ふぁ ふぃ ふ ふぇ ふぉ");
row("j", "じゃ じ じゅ じぇ じょ");
row("v", "ゔぁ ゔぃ ゔ ゔぇ ゔぉ");
row("q", "くぁ くぃ く くぇ くぉ");
row("sh", "しゃ し しゅ しぇ しょ");
row("ch", "ちゃ ち ちゅ ちぇ ちょ");
row("ts", "つぁ つぃ つ つぇ つぉ");
row("th", "てゃ てぃ てゅ てぇ てょ");
row("dh", "でゃ でぃ でゅ でぇ でょ");
row("tw", "とぁ とぃ とぅ とぇ とぉ");
row("dw", "どぁ どぃ どぅ どぇ どぉ");
for (const [head, kana] of Object.entries({ k: "き", s: "し", t: "ち", n: "に", h: "ひ", m: "み", r: "り", g: "ぎ", z: "じ", d: "ぢ", b: "び", p: "ぴ", j: "じ", c: "ち" })) {
  row(`${head}y`, `${kana}ゃ ${kana}ぃ ${kana}ゅ ${kana}ぇ ${kana}ょ`);
}
for (const head of ["x", "l"]) {
  row(head, "ぁ ぃ ぅ ぇ ぉ");
  row(`${head}y`, "ゃ ぃ ゅ ぇ ょ");
  ROMAJI.set(`${head}tu`, "っ");
  ROMAJI.set(`${head}tsu`, "っ");
  ROMAJI.set(`${head}wa`, "ゎ");
}
ROMAJI.set("nn", "ん");
ROMAJI.set("n'", "ん");

/** 打っている途中の字（かなと、まだかなになっていない末のローマ字）に1字足す */
export function typeRomaji(buffer: string, letter: string): string {
  const tail = /[a-z']*$/.exec(buffer)![0];
  const head = buffer.slice(0, buffer.length - tail.length);
  const typed = tail + letter.toLowerCase();
  const kana = ROMAJI.get(typed);
  if (kana !== undefined) return head + kana;
  // 同じ子音を重ねた（「っ」）。n は重ねると「ん」なので、上で済んでいる
  if (typed.length === 2 && typed[0] === typed[1] && /[a-z]/.test(typed[0]!) && !VOWELS.includes(typed[0]!)) return `${head}っ${typed[1]}`;
  // n のあとに、な行でも「にゃ」でもない子音が来た
  if (tail === "n" && !VOWELS.includes(typed[1]!) && typed[1] !== "y") return `${head}ん${typed[1]}`;
  return head + typed;
}

/** 確定するとき、末に残った n を「ん」にする（ほかの残りはそのまま） */
export function finishRomaji(buffer: string): string {
  return buffer.replace(/n$/, "ん");
}

/** ひらがなを片仮名に */
export function toKatakana(text: string): string {
  return text.replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

export function toHiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}
const isKatakana = (ch: string): boolean => /^[ァ-ヶ]$/.test(ch);

/* ---------- キーボードの並び ---------- */

export const QWERTY_ROWS: readonly string[] = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
/** 五十音。右から左へ「あ行」…（`　` は空き） */
export const GOJUU_ROWS: readonly string[] = ["わらやまはなたさかあ", "　り　みひにちしきい", "をるゆむふぬつすくう", "　れ　めへねてせけえ", "んろよもほのとそこお"];
/** JIS かな（パソコンのキーボードに刻んであるかなの並び）。「ー」と［小］・句読点は画面の側が置く */
export const JIS_ROWS: readonly string[] = ["ぬふあうえおやゆよわほへ", "たていすかんなにらせ゛゜", "ちとしはきくまのりれけむ", "つさそひこみもねるめろ"];

/* ---------- 2本の指の順 ---------- */

/**
 * **押した順に字を入れる**（両手で打つため）。左の指を離す前に右の指で次のキーを押して離しても、先に押したほうが先に入る。
 * 先のキーの向き（フリック）がまだ決まっていないので、先のキーが離れるまで、あとのキーは待つ
 */
export class PressQueue<T> {
  private readonly waiting: { id: number; result?: { value: T } }[] = [];
  constructor(private readonly fire: (value: T) => void) {}
  down(id: number): void {
    this.waiting.push({ id });
  }
  up(id: number, value: T): void {
    const item = this.waiting.find((entry) => entry.id === id && !entry.result);
    if (!item) return;
    item.result = { value };
    this.flush();
  }
  /** 指が取り消された（OS に取られた）。字は入れない */
  cancel(id: number): void {
    const at = this.waiting.findIndex((entry) => entry.id === id && !entry.result);
    if (at < 0) return;
    this.waiting.splice(at, 1);
    this.flush();
  }
  private flush(): void {
    while (this.waiting[0]?.result) this.fire(this.waiting.shift()!.result!.value);
  }
}

/* ---------- 覚え ---------- */

/** 自前のキーボードを使うか（試し。動作確認ページの 14. で入れる。会員に見える設定には置かない） */
export const OWN_KEYBOARD_KEY = "novelai.debug.ownKeyboard";
export const KEYBOARD_PREFS_KEY = "novelai.ownKeyboard.prefs";

export function wantsOwnKeyboard(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(OWN_KEYBOARD_KEY) === "on";
  } catch {
    return false;
  }
}

/** 端末のキーボードへ戻しているか（［端末の⌨］。作者 2026-12-13「元のキーボードに戻す道も作っておいて」）。選んだ方を、次に話を開いたときも使う */
export const DEVICE_KEYBOARD_KEY = "novelai.ownKeyboard.device";

/** いま自前のキーボードで打つか */
export function usesOwnKeyboard(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return wantsOwnKeyboard(storage) && storage?.getItem(DEVICE_KEYBOARD_KEY) !== "on";
  } catch {
    return false;
  }
}

const oneOf = <T extends string>(value: unknown, all: readonly T[], fallback: T): T => (all.includes(value as T) ? (value as T) : fallback);

export function readKeyboardPrefs(storage: Pick<Storage, "getItem"> | undefined): KeyboardPrefs {
  let saved: Partial<Record<keyof KeyboardPrefs, unknown>> = {};
  try {
    const value = JSON.parse(storage?.getItem(KEYBOARD_PREFS_KEY) ?? "{}") as unknown;
    if (value && typeof value === "object") saved = value;
  } catch {
    /* 読めなければ既定 */
  }
  return {
    kind: oneOf(saved.kind, ["flick", "toggle", "keys"], "flick"),
    layout: oneOf(saved.layout, ["qwerty", "gojuu", "jis"], "qwerty"),
    sides: oneOf(saved.sides, ["both", "right", "left"], "both"),
    // 左右2つのはじめは、左が数字記号・右がかな（2026-12-20 夜 作者の答え）
    left: oneOf(saved.left, PAD_TYPES, "symbol"),
    right: oneOf(saved.right, PAD_TYPES, "kana"),
    live: saved.live !== false,
  };
}

export function writeKeyboardPrefs(storage: Pick<Storage, "setItem"> | undefined, prefs: KeyboardPrefs): void {
  try {
    storage?.setItem(KEYBOARD_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* 覚えられなくても、いまの画面は替わる */
  }
}
