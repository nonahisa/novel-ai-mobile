import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { toHiragana } from "../app/kanaKeys";
import { saysMissing } from "./capacitorFileStore";

/**
 * **ユーザー辞書**（D0331・D0357。作り方は `docs/辞書連携の作り方.md`）。パソコンの Rittoku IME の［辞書］で書き出したファイルを読み、
 * どの作品でも変換の候補に出す。住所やメールの短縮も入りうるので、**この端末の外へは出さない**：作品の外に置き（同期に乗らない）、
 * Android の自動バックアップからも外す（`res/xml/backup_rules.xml`・`data_extraction_rules.xml` の `user-dictionary/`）
 *
 * ファイルの形は IME の `user_dictionary.txt` と同じ：読み・単語・品詞・コメントのタブ区切り。コメントは使わないので残さない
 */
export interface UserWord {
  /** ひらがなにそろえた読み */
  reading: string;
  surface: string;
  /** 品詞（「人名」「短縮よみ」など、書き出した側の字のまま） */
  pos: string;
}

/** 「表示しない候補」の印。語として足すと、逆に候補へ出てしまう */
const SUPPRESS = "抑制単語";
/** 読みの全部が同じときだけ候補に出す品詞（「おせわになります」に、短縮の全文を混ぜない） */
export const WHOLE_ONLY = "短縮よみ";
const LENGTH_MAX = 300;
/** これより大きいファイルは開かない（語の一覧で、ここまで大きくなることはない） */
export const FILE_MAX = 8 * 1024 * 1024;

const keyOf = (word: UserWord) => `${word.reading}\t${word.surface}\t${word.pos}`;

/** 見出し・注釈の行か。打つ記号そのものの読み（`#` → ＃、`!important` など）で始まる行は語（IME の `user_dict.rs` と同じ決まり） */
function isComment(line: string): boolean {
  if (!/^\s*[#!]/.test(line)) return false;
  const tab = line.indexOf("\t");
  return tab < 0 || !/^[\x21-\x7e]+$/.test(line.slice(0, tab).trim());
}

/** `bad` は、語として読めない行の数（空の行と注釈の行は数えない） */
export function parseWords(text: string): { words: UserWord[]; bad: number } {
  const words = new Map<string, UserWord>();
  let bad = 0;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim() === "" || isComment(line)) continue;
    const [first = "", surface = "", last = ""] = line.split("\t");
    const [reading, pos] = [first.trim(), last.trim()];
    // 改行は上で分けてあるので、残る制御文字は文字の一覧でないファイルの印
    if (!reading || !surface.trim() || pos === SUPPRESS || reading.length > LENGTH_MAX || surface.length > LENGTH_MAX || /[\u0000-\u001f\u007f\ufffd]/.test(reading + surface + pos)) {
      bad += 1;
      continue;
    }
    const word = { reading: toHiragana(reading), surface, pos };
    words.set(keyOf(word), word);
  }
  return { words: [...words.values()], bad };
}

/** 選んだファイルの字。UTF-8 と、Windows の書き出しの UTF-16 を読む。どちらでもなければ undefined */
export function decodeWords(bytes: Uint8Array): string | undefined {
  const label = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** 足すだけ。同じ読み・単語・品詞の語は重ねず、いまある語は消さない */
export function addWords(now: readonly UserWord[], more: readonly UserWord[]): { added: UserWord[]; known: number } {
  const keys = new Set(now.map(keyOf));
  const added = more.filter((word) => !keys.has(keyOf(word)));
  return { added, known: more.length - added.length };
}

/** 置き場（テストで替える）。無ければ undefined、在るのに読めなければ投げる */
export interface WordShelf {
  read(name: string): Promise<string | undefined>;
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}

const MAIN = "words.tsv";
const NEXT = "words.next.tsv";
const END = "#end";

/** 終わりの印まであれば全部書けている。無ければ、書いている途中で止まった物 */
function readWhole(text: string | undefined): UserWord[] | undefined {
  if (text === undefined || !text.endsWith(`\n${END}`)) return undefined;
  return parseWords(text).words;
}

/**
 * 書くときは、先に `words.next.tsv` へ全部書いてから本体を替える。途中で止められても、どちらかには全部がそろっている
 */
export class UserDictionary {
  constructor(private readonly shelf: WordShelf = deviceShelf) {}

  /** 1つも無ければ空。読めなければ投げる（読めないまま書くと、いまある語を消すため） */
  async read(): Promise<UserWord[]> {
    const next = await this.shelf.read(NEXT);
    // 在るなら、本体を替え終える前に止まった。全部書けていれば、こちらが新しい
    const whole = readWhole(next);
    if (whole) return whole;
    const main = await this.shelf.read(MAIN);
    if (main === undefined) return [];
    const words = readWhole(main);
    if (!words) throw new Error("ユーザー辞書が途中で切れている");
    return words;
  }

  async write(words: readonly UserWord[]): Promise<void> {
    const text = `${["#novelai-user-dictionary 1", ...words.map(keyOf)].join("\n")}\n${END}`;
    await this.shelf.write(NEXT, text);
    await this.shelf.write(MAIN, text);
    // 消せなくても、中身は本体と同じ
    await this.shelf.remove(NEXT).catch(() => undefined);
  }
}

const FOLDER = "user-dictionary";
/** iOS の Documents は iCloud の控えに入るので、入らない方へ（`failureLogFile.ts` と同じ分け方） */
const place = (name: string) => ({ path: `${FOLDER}/${name}`, directory: Capacitor.getPlatform() === "ios" ? Directory.LibraryNoCloud : Directory.Data });

const deviceShelf: WordShelf = {
  async read(name) {
    try {
      const { data } = await Filesystem.readFile({ ...place(name), encoding: Encoding.UTF8 });
      return typeof data === "string" ? data : await data.text();
    } catch (error) {
      if (saysMissing(error)) return undefined;
      throw error;
    }
  },
  async write(name, text) {
    await Filesystem.writeFile({ ...place(name), data: text, encoding: Encoding.UTF8, recursive: true });
  },
  async remove(name) {
    await Filesystem.deleteFile(place(name));
  },
};
