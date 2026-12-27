import { describe, expect, test } from "vitest";
import {
  FLICK_KANA,
  FLICK_SYMBOLS,
  GOJUU_ROWS,
  JIS_ROWS,
  PressQueue,
  TOGGLE_KANA,
  TOGGLE_WINDOW_MS,
  cycleKana,
  finishRomaji,
  flickDirection,
  markKana,
  padKeys,
  pressToggle,
  readKeyboardPrefs,
  toKatakana,
  typeRomaji,
  type ToggleState,
} from "../src/app/kanaKeys";

/** 自前のキーボードの、字の決まり（設計書 5.8・引継ぎ書 293章） */
const romaji = (keys: string) => finishRomaji([...keys].reduce(typeRomaji, ""));
const GOJUON = [..."あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん"];

describe("フリック", () => {
  test("向き：短い動きは真ん中。左・上・右・下", () => {
    expect(flickDirection(5, -8)).toBe(0);
    expect([flickDirection(-30, 4), flickDirection(3, -30), flickDirection(30, 10), flickDirection(-9, 40)]).toEqual([1, 2, 3, 4]);
  });
  test("12キーで五十音の全部が打てる。どのキーも5つまで", () => {
    const all = FLICK_KANA.flat();
    for (const kana of GOJUON) expect(all).toContain(kana);
    for (const key of [...FLICK_KANA, ...FLICK_SYMBOLS]) expect([0, 5]).toContain(key.length);
  });
});

describe("字種", () => {
  test("片仮名はかなと同じ置き場。英字は26字が全部打てる。どの字種も12キー", () => {
    expect(padKeys("kata")[1]).toEqual(["カ", "キ", "ク", "ケ", "コ"]);
    expect(padKeys("kata")[7]).toEqual(["ヤ", "「", "ユ", "」", "ヨ"]);
    for (const letter of "abcdefghijklmnopqrstuvwxyz") expect(padKeys("latin").flat()).toContain(letter);
    for (const digit of "0123456789") expect(padKeys("symbol").flat()).toContain(digit);
    for (const type of ["kana", "kata", "latin", "symbol"] as const) {
      expect(padKeys(type)).toHaveLength(12);
      for (const key of padKeys(type)) expect([0, 5]).toContain(key.length);
    }
  });
  test("片仮名にも゛・゜・小さい字が付く", () => {
    expect(cycleKana("ハ")).toBe("バ");
    expect(cycleKana("ツ")).toBe("ッ");
    expect(markKana("カ", "voiced")).toBe("ガ");
    expect(cycleKana("ン")).toBe("ン");
  });
});

describe("トグル", () => {
  test("同じキーを続けて押すと次の字に替わり、一回りで戻る。別のキーか、間が空けば新しい字", () => {
    let state: ToggleState | undefined;
    const typed: string[] = [];
    const press = (key: number, now: number) => {
      const next = pressToggle(state, key, now);
      state = next.state;
      if (next.replace) typed.pop();
      typed.push(next.char);
    };
    for (let i = 0; i < 3; i++) press(1, i * 100);
    expect(typed).toEqual(["く"]);
    press(0, 400);
    press(0, 400 + TOGGLE_WINDOW_MS);
    expect(typed).toEqual(["く", "あ", "あ"]);
    for (let i = 1; i <= 5; i++) press(1, 5_000 + i);
    press(1, 5_010);
    expect(typed.at(-1)).toBe("か");
  });
  test("五十音の全部が打てる", () => {
    for (const kana of GOJUON) expect(TOGGLE_KANA.join("")).toContain(kana);
  });
});

describe("゛・゜・小さい字", () => {
  test("［゛゜小］は付けられるものを順に替え、元へ戻る。付けられない字は替えない", () => {
    const ring = (ch: string, n: number) => Array.from({ length: n }).reduce<string[]>((out) => [...out, cycleKana(out.at(-1)!)], [ch]).join("");
    expect(ring("は", 3)).toBe("はばぱは");
    expect(ring("つ", 3)).toBe("つっづつ");
    expect(ring("か", 2)).toBe("かがか");
    expect(ring("う", 3)).toBe("うぅゔう");
    expect(cycleKana("ま")).toBe("ま");
    expect(cycleKana("、")).toBe("、");
  });
  test("゛・゜・小を別々に。もう付いていれば外す。ほかの印からも替えられる", () => {
    expect(markKana("か", "voiced")).toBe("が");
    expect(markKana("が", "voiced")).toBe("か");
    expect(markKana("ば", "semi")).toBe("ぱ");
    expect(markKana("や", "small")).toBe("ゃ");
    expect(markKana("ま", "voiced")).toBe("ま");
  });
});

describe("ローマ字", () => {
  test.each([
    ["kaze", "かぜ"],
    ["toudai", "とうだい"],
    ["kitte", "きって"],
    ["shinbun", "しんぶん"],
    ["sinnbunn", "しんぶん"],
    ["konnnichiha", "こんにちは"],
    ["hon", "ほん"],
    ["kyou", "きょう"],
    ["chottomatte", "ちょっとまって"],
    ["fairu", "ふぁいる"],
    ["pa-thi", "ぱ-てぃ"],
    ["kinyou", "きにょう"],
    ["kin'you", "きんよう"],
    ["ltuxya", "っゃ"],
    ["zya", "じゃ"],
  ])("%s → %s", (keys, kana) => expect(romaji(keys)).toBe(kana));
  test("途中のローマ字は残して見せる", () => {
    expect(typeRomaji("か", "z")).toBe("かz");
    expect(typeRomaji("かn", "k")).toBe("かんk");
  });
  test("片仮名", () => expect(toKatakana("かぜゔー、風")).toBe("カゼヴー、風"));
});

describe("並び", () => {
  test("五十音と JIS かなの並びに、五十音の全部が1つずつある", () => {
    // JIS かなの「を」は Shift と「わ」なので、画面の側が［小］の段で出す
    expect([...GOJUU_ROWS.join("")].filter((ch) => ch !== "　").sort()).toEqual([...GOJUON].sort());
    expect([...JIS_ROWS.join("")].filter((ch) => !"゛゜".includes(ch)).sort()).toEqual(GOJUON.filter((ch) => ch !== "を").sort());
  });
});

describe("両手で打つ", () => {
  const make = () => {
    const out: string[] = [];
    return { out, queue: new PressQueue<string>((value) => out.push(value)) };
  };
  test("先に押した指がまだ離れていなければ、あとの指を先に離しても、押した順に入る", () => {
    const { out, queue } = make();
    queue.down(1);
    queue.down(2);
    queue.up(2, "ぜ");
    expect(out).toEqual([]);
    queue.up(1, "か");
    expect(out).toEqual(["か", "ぜ"]);
  });
  test("先の指が OS に取られても、あとの字は残る。同じ指の番号が使い回されても混ざらない", () => {
    const { out, queue } = make();
    queue.down(1);
    queue.down(2);
    queue.up(2, "ぜ");
    queue.cancel(1);
    expect(out).toEqual(["ぜ"]);
    queue.down(1);
    queue.up(1, "が");
    queue.up(1, "重ねて");
    expect(out).toEqual(["ぜ", "が"]);
  });
});

test("覚えが壊れていれば既定（フリック・QWERTY・左右2つ）", () => {
  const read = (value: string | null) => readKeyboardPrefs({ getItem: () => value });
  const usual = { kind: "flick", layout: "qwerty", sides: "both", left: "symbol", right: "kana", live: true };
  expect(read(null)).toEqual(usual);
  expect(read("{ 壊れ")).toEqual(usual);
  expect(read('{"kind":"keys","layout":"jis","sides":"upside","left":"latin","right":"hangul"}')).toEqual({ ...usual, kind: "keys", layout: "jis", left: "latin" });
});
