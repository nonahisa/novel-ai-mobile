import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ClauseEdit } from "../src/app/clauseEdit";
import { CandidateBook } from "../src/app/kanaCandidates";
import { addingText, findWords } from "../src/app/userDictionaryScreen";
import { UserDictionary, addWords, decodeWords, parseWords, type UserWord, type WordShelf } from "../src/platform/userDictionary";
import type { DictionaryEntry } from "../src/shared";

const word = (reading: string, surface: string, pos = "名詞"): UserWord => ({ reading, surface, pos });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const texts = (book: CandidateBook) => book.items.map((item) => item.text);

/** 作り物の置き場。`stopAt` 回目の書き込みの途中で止まる */
function shelf(stopAt = 0) {
  const files = new Map<string, string>();
  const state = { stopAt, writes: 0 };
  const made: WordShelf = {
    read: async (name) => files.get(name),
    write: async (name, text) => {
      if (++state.writes === state.stopAt) {
        files.set(name, text.slice(0, text.length >> 1));
        throw new Error("止まった");
      }
      files.set(name, text);
    },
    remove: async (name) => void files.delete(name),
  };
  return { files, state, dictionary: new UserDictionary(made) };
}

describe("ファイルを読む", () => {
  it("読み・単語・品詞を読み、コメント・# の行・空の行は捨てる。読みはひらがなにそろえる", () => {
    expect(parseWords("# 見出し\r\nカザミ\t風見\t人名\t主人公\r\n\r\nとうだいもり\t灯台守\r\n")).toEqual({ words: [word("かざみ", "風見", "人名"), word("とうだいもり", "灯台守", "")], bad: 0 });
  });
  it("タブの無い行・片方だけの行・表示しない候補の印・制御文字は、足さずに数える。同じ語は1つ", () => {
    const read = parseWords("本文の1行。\nかざみ\t\n\t風見\nかぜ\t風邪\t抑制単語\nあ\t\u0001\nかざみ\t風見\t人名\nかざみ\t風見\t人名\nかざみ\t風見\t地名");
    expect(read).toEqual({ words: [word("かざみ", "風見", "人名"), word("かざみ", "風見", "地名")], bad: 5 });
  });
  it("Rittoku IME 0.14.0 の［エクスポート…］が書く形（`user_dict::to_text`）を読む。`#` や `!` で始まる読みの語も落とさない", () => {
    const text = "# Setsuna IME user dictionary: reading\tword\tpart of speech\tcomment\nきょう\t今日\t名詞\tメモ\nめーる\ta@example.com\t短縮よみ\n\t嫌な語\t抑制単語\n#\t＃\t記号\n!important\t重要\t短縮よみ\n";
    expect(parseWords(text)).toEqual({ words: [word("きょう", "今日"), word("めーる", "a@example.com", "短縮よみ"), word("#", "＃", "記号"), word("!important", "重要", "短縮よみ")], bad: 1 });
  });
  it("UTF-8（印つきも）と UTF-16 を読み、ほかは読まない", () => {
    const text = "かざみ\t風見\t人名";
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...text].flatMap((ch) => [ch.charCodeAt(0) & 255, ch.charCodeAt(0) >> 8])]);
    for (const bytes of [new TextEncoder().encode(text), new TextEncoder().encode(`\ufeff${text}`), utf16]) expect(parseWords(decodeWords(bytes)!).words).toEqual([word("かざみ", "風見", "人名")]);
    expect(decodeWords(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff]))).toBeUndefined();
  });
  it("足すだけ。在る語は重ねず、消さない", () => {
    const now = [word("かざみ", "風見", "人名"), word("きり", "霧")];
    expect(addWords(now, [word("かざみ", "風見", "人名"), word("かざみ", "風見", "地名")])).toEqual({ added: [word("かざみ", "風見", "地名")], known: 1 });
    expect(addingText(2, 1)).toBe("登録済みの 2語は、そのまま残します。読み込めない行が 1行あり、追加しません。");
    expect(addingText(0, 0)).toBe("");
  });
  it("読みでも単語でも探せる。カタカナの読みでも当たる", () => {
    const words = [word("かざみ", "風見"), word("きり", "霧")];
    expect(findWords(words, "カザ")).toEqual([words[0]]);
    expect(findWords(words, "霧")).toEqual([words[1]]);
    expect(findWords(words, " ")).toEqual(words);
  });
});

describe("端末への保存", () => {
  it("書いた語が、そのまま読める。1つも無ければ空", async () => {
    const { dictionary, files } = shelf();
    expect(await dictionary.read()).toEqual([]);
    const words = [word("おせわ", "いつもお世話になっております", "短縮よみ"), word("かざみ", "風見　", "")];
    await dictionary.write(words);
    expect(await dictionary.read()).toEqual(words);
    expect([...files.keys()]).toEqual(["words.tsv"]);
    await dictionary.write([]);
    expect(await dictionary.read()).toEqual([]);
  });
  it("書いている途中で止まっても、前の語か新しい語の全部が残る", async () => {
    for (const [stopAt, left] of [[1, "きり"], [2, "かざみ"]] as const) {
      const { dictionary, state } = shelf();
      await dictionary.write([word("きり", "霧")]);
      Object.assign(state, { writes: 0, stopAt });
      await expect(dictionary.write([word("かざみ", "風見")])).rejects.toThrow("止まった");
      expect((await dictionary.read()).map((one) => one.reading)).toEqual([left]);
      // 次に書けば、いつもの形へ戻る
      await dictionary.write([word("うみ", "海")]);
      expect((await dictionary.read()).map((one) => one.reading)).toEqual(["うみ"]);
    }
  });
  it("本体が途中で切れていたら、空とみなさずに投げる（空とみなすと、次に足したときに残りを消す）", async () => {
    const { dictionary, files } = shelf();
    files.set("words.tsv", "#novelai-user-dictionary 1\nかざみ\t風見\t人名\nき");
    await expect(dictionary.read()).rejects.toThrow();
  });
  it("端末の自動バックアップから外してある", () => {
    const main = "android/app/src/main";
    expect(readFileSync(`${main}/AndroidManifest.xml`, "utf8")).toMatch(/dataExtractionRules="@xml\/data_extraction_rules"[\s\S]*fullBackupContent="@xml\/backup_rules"/);
    for (const name of ["backup_rules", "data_extraction_rules"]) expect(readFileSync(`${main}/res/xml/${name}.xml`, "utf8")).toContain('<exclude domain="file" path="user-dictionary/" />');
  });
});

describe("変換の候補", () => {
  const USER = [word("とうだいもり", "灯台守"), word("おせわ", "いつもお世話になっております", "短縮よみ")];
  const TERMS: DictionaryEntry[] = [{ reading: "とうだいもり", surface: "燈台守", kind: "character", partOfSpeech: "名詞" }];
  const made = (answer: readonly string[]) => {
    const book = new CandidateBook(() => {});
    book.setEntries(TERMS);
    book.setUserWords(USER);
    book.setConverter(async () => answer);
    return book;
  };
  it("設定資料の語とエンジンの答えより前に出る。ライブ変換で見せる字は、エンジンの1番目のまま", async () => {
    const book = made(["灯台森"]);
    book.update("とうだいもり", "");
    await settle();
    expect(texts(book).slice(0, 4)).toEqual(["とうだいもり", "灯台守", "燈台守", "灯台森"]);
    expect(book.items[1]!.label).toBeUndefined();
    expect(book.live).toBe("灯台森");
    // ライブ変換で「灯台森」が見えているときも、1回目の［空白］は登録した語。続けて押せば、次の候補へ
    book.next(book.live);
    expect(book.chosen()).toBe("灯台守");
    book.next();
    expect(book.chosen()).toBe("燈台守");
  });
  it("続きのある読みでは、エンジンの答えの後ろ。1回目の［空白］も、見えている字の次へ進む", async () => {
    const book = made(["灯台森へ", "当代森へ"]);
    book.update("とうだいもりへ", "");
    await settle();
    expect(texts(book).slice(0, 5)).toEqual(["とうだいもりへ", "燈台守へ", "灯台森へ", "当代森へ", "灯台守へ"]);
    book.next(book.live);
    expect(book.chosen()).toBe("当代森へ");
  });
  it("続きのある読み・打ちかけでも出る。短縮よみは、読みの全部が同じときだけ", () => {
    const book = made([]);
    book.update("とうだいもりは", "");
    expect(texts(book)).toContain("灯台守は");
    book.update("とうだ", "");
    expect(texts(book)).toContain("灯台守");
    for (const reading of ["おせわに", "おせ"]) {
      book.update(reading, "");
      expect(texts(book).join()).not.toContain("いつも");
    }
    book.update("おせわ", "");
    expect(texts(book)[1]).toBe("いつもお世話になっております");
  });
  it("文節を選び直すときも候補に出る。区切り直したときに入る字は、エンジンの答え", async () => {
    const book = made([]);
    const edit = new ClauseEdit({ convert: async () => ["灯台森"], userHits: (reading) => book.userHits(reading) }, "", [{ text: "灯台森", reading: "とうだいもり" }], 0, () => {});
    await settle();
    expect(edit.items.slice(0, 2)).toEqual(["灯台森", "灯台守"]);
    await edit.merge(0, 0);
    expect(edit.text).toBe("灯台森");
  });
});
