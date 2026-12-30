import { describe, expect, it, vi } from "vitest";
import { CandidateBook, termCandidates } from "../src/app/kanaCandidates";
import type { DictionaryEntry } from "../src/shared";

const entry = (reading: string, surface: string, kind: DictionaryEntry["kind"] = "character"): DictionaryEntry => ({ reading, surface, kind, partOfSpeech: "名詞" });
const WORDS = [entry("かざみ", "風見"), entry("かざみおか", "風見丘", "location"), entry("かせ", "加瀬"), entry("え", "江")];
const texts = (book: CandidateBook) => book.items.map((item) => item.text);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("設定資料の語を引く", () => {
  it("同じ読み・続きのある読み・打ちかけの読みで出て、種類が付く", () => {
    expect(termCandidates("かざみ", WORDS)).toEqual({ hits: [{ text: "風見", label: "人物" }], begun: [{ text: "風見丘", label: "場所" }] });
    expect(termCandidates("かざみは", WORDS).hits.map((x) => x.text)).toEqual(["風見は"]);
    expect(termCandidates("かざみおかで", WORDS).hits.map((x) => x.text)).toEqual(["風見丘で", "風見おかで"]);
    expect(termCandidates("かざ", WORDS).begun.map((x) => x.text)).toEqual(["風見", "風見丘"]);
  });
  it("1字の打ちかけ・関わりの無い読み・1字の読みの語の続きでは出ない", () => {
    for (const reading of ["か", "うみ", "えき", ""]) expect(termCandidates(reading, WORDS)).toEqual({ hits: [], begun: [] });
  });
});

describe("候補の並び", () => {
  it("先頭は打ったかな。何も選ばなければ、設定資料の語があってもかなのまま", () => {
    const book = new CandidateBook(() => {});
    book.setEntries(WORDS);
    book.update("かせ", "");
    expect(texts(book)).toEqual(["かせ", "加瀬", "カセ"]);
    expect(book.chosen()).toBe("かせ");
    book.next();
    expect(book.chosen()).toBe("加瀬");
  });

  it("エンジンの答えがあとから届いても、何も選ばない確定はかなのまま", async () => {
    const changed = vi.fn();
    const book = new CandidateBook(changed);
    book.setConverter(async () => ["風", "風邪"]);
    book.update("かぜ", "強い");
    expect(book.chosen()).toBe("かぜ");
    await settle();
    expect(changed).toHaveBeenCalledOnce();
    expect(texts(book)).toEqual(["かぜ", "風", "風邪", "カゼ"]);
    expect(book.chosen()).toBe("かぜ");
  });

  it("エンジンの答えは、読みの合う設定資料の語の後ろ・打ちかけの語の前", async () => {
    const book = new CandidateBook(() => {});
    book.setEntries(WORDS);
    book.setConverter(async () => ["風見", "風味"]);
    book.update("かざみ", "");
    await settle();
    expect(texts(book)).toEqual(["かざみ", "風見", "風味", "風見丘", "カザミ"]);
    expect(book.items[1]).toEqual({ text: "風見", label: "人物" });
  });

  it("見た目が同じで番号の違う字（互換漢字）の候補は、重ねて出さない", async () => {
    const book = new CandidateBook(() => {});
    book.setConverter(async () => ["後悔", "公開", "後\u{fa3d}"]);
    book.update("こうかい", "");
    await settle();
    expect(texts(book)).toEqual(["こうかい", "後悔", "公開", "コウカイ"]);
  });

  it("選び始めたあとに届いた答えは末に足し、選んだ字を替えない", async () => {
    const book = new CandidateBook(() => {});
    book.setEntries(WORDS);
    book.setConverter(async () => ["枷", "加瀬"]);
    book.update("かせ", "");
    book.next();
    await settle();
    expect(book.chosen()).toBe("加瀬");
    expect(texts(book)).toEqual(["かせ", "加瀬", "カセ", "枷"]);
  });

  it("読みが変わったあとに届いた答えは捨て、待つあいだは最新の読みだけを頼む", async () => {
    const asked: string[] = [];
    const answers: ((value: string[]) => void)[] = [];
    const book = new CandidateBook(() => {});
    book.setConverter((reading) => {
      asked.push(reading);
      return new Promise((resolve) => answers.push(resolve));
    });
    for (const kana of ["か", "かぜ", "かぜの"]) book.update(kana, "");
    expect(asked).toEqual(["か"]);
    answers[0]!(["蚊"]);
    await settle();
    expect(asked).toEqual(["か", "かぜの"]);
    expect(book.has("蚊")).toBe(false);
    answers[1]!(["風の"]);
    await settle();
    expect(book.has("風の")).toBe(true);
  });

  it("変換できるようになる前に打ち終えた字も、できるようになったら頼む。打ちかけのローマ字・何も無いときは頼まない", async () => {
    const asked: [string, string][] = [];
    const converter = async (reading: string, before: string) => {
      asked.push([reading, before]);
      return ["冷たい"];
    };
    const book = new CandidateBook(() => {});
    book.update("つめたい", "霧。");
    expect(book.live).toBeUndefined();
    book.setConverter(converter);
    await settle();
    expect(asked).toEqual([["つめたい", "霧。"]]);
    expect(book.live).toBe("冷たい");
    for (const typed of ["", "つm"]) {
      const other = new CandidateBook(() => {});
      other.update(typed, "");
      other.setConverter(converter);
    }
    await settle();
    expect(asked).toHaveLength(1);
  });

  it("確定したあとに届いた答えは出さない。エンジンが失敗しても、次の読みを頼める", async () => {
    const book = new CandidateBook(() => {});
    let fail = true;
    book.setConverter(async () => {
      if (fail) throw new Error("落ちた");
      return ["風"];
    });
    book.update("かぜ", "");
    await settle();
    expect(texts(book)).toEqual(["かぜ", "カゼ"]);
    fail = false;
    book.update("", "");
    book.update("かぜ", "");
    book.update("", "");
    await settle();
    expect(book.items).toEqual([]);
    book.update("かぜ", "");
    await settle();
    expect(book.has("風")).toBe(true);
  });
});
