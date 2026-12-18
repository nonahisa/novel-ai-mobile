import { describe, expect, test } from "vitest";
import {
  CARET_LIMIT,
  EPISODE_CARET_KEY,
  RESUME_EPISODE_KEY,
  followCaretRename,
  parseCaretBook,
  readEpisodeCaret,
  readResumeEpisode,
  rememberEpisodeCaret,
  restoreOffset,
  setResumeEpisode,
  shouldResumeEpisode,
} from "../src/app/episodeCaret";
import { followRenameOnDevice } from "../src/app/episodeRenameFollow";

/** 話ごとの最後のカーソルの位置と、作り直されたあとに戻る話（`src/app/episodeCaret.ts`。引継ぎ書 331章）。作品は作り物（`_確認用`）だけ */

const ROOT = "灯台守_確認用";
const PATH = "灯台守_確認用/本文/第1話 手紙.txt";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, String(value)),
  };
}

const broken = {
  getItem: () => {
    throw new Error("使えない");
  },
  setItem: () => {
    throw new Error("使えない");
  },
  removeItem: () => {
    throw new Error("使えない");
  },
};

describe("話ごとのカーソルの位置", () => {
  test("覚えて読み戻せる。話ごとに別に覚える", () => {
    const storage = memoryStorage();
    rememberEpisodeCaret(storage, ROOT, PATH, 120, 400, 1);
    rememberEpisodeCaret(storage, ROOT, "灯台守_確認用/本文/第2話 灯.txt", 3, 10, 2);
    expect(readEpisodeCaret(storage, ROOT, PATH)).toEqual({ offset: 120, length: 400, at: 1 });
    expect(readEpisodeCaret(storage, ROOT, "灯台守_確認用/本文/第2話 灯.txt")?.offset).toBe(3);
    expect(readEpisodeCaret(storage, ROOT, "灯台守_確認用/本文/第3話.txt")).toBeUndefined();
  });

  test("開いたときの位置：長さが同じならその所、短くなっていたら終わりへ寄せる、覚えていなければ頭から（undefined）", () => {
    expect(restoreOffset({ offset: 120, length: 400, at: 1 }, 400)).toBe(120);
    expect(restoreOffset({ offset: 120, length: 400, at: 1 }, 450)).toBe(120);
    expect(restoreOffset({ offset: 120, length: 400, at: 1 }, 80)).toBe(80);
    expect(restoreOffset(undefined, 400)).toBeUndefined();
  });

  test("形の違う値・長さの外の位置は覚えない・読んでも捨てる", () => {
    const storage = memoryStorage();
    rememberEpisodeCaret(storage, ROOT, PATH, 500, 400, 1);
    rememberEpisodeCaret(storage, ROOT, PATH, -1, 400, 1);
    rememberEpisodeCaret(storage, ROOT, PATH, 1.5, 400, 1);
    expect(storage.getItem(EPISODE_CARET_KEY)).toBeNull();
    for (const raw of [null, "", "{", "[]", "1"]) expect(parseCaretBook(raw)).toEqual({});
    expect(parseCaretBook(JSON.stringify({ a: { offset: 5, length: 3, at: 1 }, b: { offset: 1, length: 3, at: 1 }, c: "x" }))).toEqual({ b: { offset: 1, length: 3, at: 1 } });
  });

  test("同じ値なら書き直さない", () => {
    const storage = memoryStorage();
    let writes = 0;
    const counting = { getItem: storage.getItem, setItem: (key: string, value: string) => (writes++, storage.setItem(key, value)) };
    rememberEpisodeCaret(counting, ROOT, PATH, 10, 20, 1);
    rememberEpisodeCaret(counting, ROOT, PATH, 10, 20, 2);
    expect(writes).toBe(1);
    rememberEpisodeCaret(counting, ROOT, PATH, 11, 21, 3);
    expect(writes).toBe(2);
  });

  test(`覚えるのは ${CARET_LIMIT} 話まで。古いものから捨てる`, () => {
    const storage = memoryStorage();
    for (let i = 0; i <= CARET_LIMIT; i++) rememberEpisodeCaret(storage, ROOT, `${ROOT}/本文/第${i}話.txt`, 1, 2, i + 1);
    expect(readEpisodeCaret(storage, ROOT, `${ROOT}/本文/第0話.txt`)).toBeUndefined();
    expect(readEpisodeCaret(storage, ROOT, `${ROOT}/本文/第1話.txt`)?.offset).toBe(1);
    expect(readEpisodeCaret(storage, ROOT, `${ROOT}/本文/第${CARET_LIMIT}話.txt`)?.offset).toBe(1);
    expect(Object.keys(parseCaretBook(storage.getItem(EPISODE_CARET_KEY)))).toHaveLength(CARET_LIMIT);
  });

  test("話の名前を変えたら、覚えた位置も新しい名前へ（端末の中の記録の追いかけ）", () => {
    const storage = memoryStorage();
    rememberEpisodeCaret(storage, ROOT, PATH, 42, 99, 1);
    followRenameOnDevice(storage, ROOT, PATH, "灯台守_確認用/本文/第1話 手紙（改）.txt");
    expect(readEpisodeCaret(storage, ROOT, PATH)).toBeUndefined();
    expect(readEpisodeCaret(storage, ROOT, "灯台守_確認用/本文/第1話 手紙（改）.txt")?.offset).toBe(42);
    followCaretRename(storage, ROOT, "灯台守_確認用/本文/無い話.txt", "灯台守_確認用/本文/別.txt");
    expect(readEpisodeCaret(storage, ROOT, "灯台守_確認用/本文/別.txt")).toBeUndefined();
  });

  test("端末の覚え場所が使えなくても投げない", () => {
    expect(readEpisodeCaret(broken, ROOT, PATH)).toBeUndefined();
    expect(() => rememberEpisodeCaret(broken, ROOT, PATH, 1, 2, 3)).not.toThrow();
  });
});

describe("作り直されたあとに戻る話", () => {
  test("話の画面で覚え、ほかの画面へ移ったら消す", () => {
    const storage = memoryStorage();
    setResumeEpisode(storage, { root: ROOT, path: PATH });
    expect(readResumeEpisode(storage)).toEqual({ root: ROOT, path: PATH });
    setResumeEpisode(storage, undefined);
    expect(storage.getItem(RESUME_EPISODE_KEY)).toBeNull();
    expect(readResumeEpisode(storage)).toBeUndefined();
  });

  test("読めない・作品の外を指すものは戻さない", () => {
    const storage = memoryStorage();
    for (const raw of ["{", "1", JSON.stringify({ root: ROOT }), JSON.stringify({ root: ROOT, path: "ほか_確認用/本文/第1話.txt" }), JSON.stringify({ root: "", path: "/x.txt" })]) {
      storage.setItem(RESUME_EPISODE_KEY, raw);
      expect(readResumeEpisode(storage)).toBeUndefined();
    }
    expect(readResumeEpisode(broken)).toBeUndefined();
    expect(() => setResumeEpisode(broken, { root: ROOT, path: PATH })).not.toThrow();
  });

  test("立ち上げの既定の画面（空・作品の一覧）のときだけ戻す。外から別の画面を指されたら戻さない", () => {
    const entry = { root: ROOT, path: PATH };
    for (const hash of ["", "#", "#/", "#/works"]) expect(shouldResumeEpisode(hash, entry)).toBe(true);
    for (const hash of ["#/other", "#/github", "#/write"]) expect(shouldResumeEpisode(hash, entry)).toBe(false);
    expect(shouldResumeEpisode("", undefined)).toBe(false);
  });
});
