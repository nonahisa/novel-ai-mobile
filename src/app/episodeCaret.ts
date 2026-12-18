/**
 * **話ごとの最後のカーソルの位置と、作り直されたあとに戻る話**（2026-12-18 作者の答え「最後の話をカーソル位置で」。
 * 閉じ方は「ほかのアプリへ切り替えて戻った」・iPad。引継ぎ書 331章）。
 *
 * - 話を開いているあいだ、カーソルの位置（字の番号）とそのときの本文の長さを、端末ごとに覚える（`localStorage`）。
 *   次にその話を開いたら、その所にカーソルを置き、見える所まで送る。本文が外で変わっていたら（受信など）、
 *   長さの外なら終わりへ寄せる
 * - 裏に回ったときに話の画面にいたら、その話を覚える（`RESUME_EPISODE_KEY`）。端末のメモリーが足りずアプリが
 *   作り直されたら、立ち上げで作品の一覧でなく、その話へ戻す（GitHub のサインインの待ちと同じく端末に書く。326章）。
 *   話の画面を離れたら消す（一覧にいて作り直されたら一覧のまま）
 *
 * 覚えるのは場所と数だけ（原稿の字は覚えない）
 */

export const EPISODE_CARET_KEY = "novelai.episodeCaret";
export const RESUME_EPISODE_KEY = "novelai.resumeEpisode";

/** 覚える話の数（古いものから捨てる） */
export const CARET_LIMIT = 200;

export interface EpisodeCaret {
  /** カーソルの位置（本文の頭からの字の番号。UTF-16 の数え） */
  offset: number;
  /** 覚えたときの本文の長さ */
  length: number;
  /** 覚えた時刻（古いものを捨てる順） */
  at: number;
}

type CaretBook = Record<string, EpisodeCaret>;

const keyOf = (root: string, path: string) => `${root}\n${path}`;

const isCaret = (value: unknown): value is EpisodeCaret => {
  if (typeof value !== "object" || value === null) return false;
  const { offset, length, at } = value as Record<string, unknown>;
  return [offset, length, at].every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0) && (offset as number) <= (length as number);
};

/** 読めない・形の違うものは捨てる */
export function parseCaretBook(raw: string | null | undefined): CaretBook {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    const book: CaretBook = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) if (isCaret(entry)) book[key] = entry;
    return book;
  } catch {
    return {};
  }
}

function readBook(storage: Pick<Storage, "getItem"> | undefined): CaretBook {
  try {
    return parseCaretBook(storage?.getItem(EPISODE_CARET_KEY));
  } catch {
    return {};
  }
}

/** 覚えたカーソルの位置（覚えていなければ undefined） */
export function readEpisodeCaret(storage: Pick<Storage, "getItem"> | undefined, root: string, path: string): EpisodeCaret | undefined {
  return readBook(storage)[keyOf(root, path)];
}

/**
 * 開いたときに置く位置。覚えたときと長さが同じならその所、違えば（外で変わった）本文の長さの内へ寄せる。
 * 覚えていなければ undefined（本文の頭から。今までどおり）
 */
export function restoreOffset(caret: EpisodeCaret | undefined, textLength: number): number | undefined {
  if (!caret) return undefined;
  return Math.max(0, Math.min(caret.offset, textLength));
}

/** カーソルの位置を覚える（同じ値なら書かない。古いものは {@link CARET_LIMIT} を越えた分を捨てる） */
export function rememberEpisodeCaret(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  root: string,
  path: string,
  offset: number,
  length: number,
  now: number
): void {
  if (!storage || !Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || offset > length) return;
  try {
    const book = readBook(storage);
    const key = keyOf(root, path);
    const before = book[key];
    if (before && before.offset === offset && before.length === length) return;
    book[key] = { offset, length, at: now };
    const keys = Object.keys(book);
    if (keys.length > CARET_LIMIT) {
      keys.sort((a, b) => book[a]!.at - book[b]!.at);
      for (const old of keys.slice(0, keys.length - CARET_LIMIT)) delete book[old];
    }
    storage.setItem(EPISODE_CARET_KEY, JSON.stringify(book));
  } catch {
    /* 覚えられなくても書くのは止めない */
  }
}

/** 話の名前を変えたら、覚えた位置も新しい名前へ（`episodeRenameFollow.ts`） */
export function followCaretRename(storage: Pick<Storage, "getItem" | "setItem"> | undefined, root: string, from: string, to: string): void {
  if (!storage) return;
  const book = readBook(storage);
  const entry = book[keyOf(root, from)];
  if (!entry) return;
  delete book[keyOf(root, from)];
  book[keyOf(root, to)] = entry;
  storage.setItem(EPISODE_CARET_KEY, JSON.stringify(book));
}

/* ---------- 作り直されたあとに戻る話 ---------- */

export interface ResumeEpisode {
  root: string;
  path: string;
}

export function readResumeEpisode(storage: Pick<Storage, "getItem"> | undefined): ResumeEpisode | undefined {
  try {
    const raw = storage?.getItem(RESUME_EPISODE_KEY);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null) return undefined;
    const { root, path } = value as Record<string, unknown>;
    if (typeof root !== "string" || typeof path !== "string" || !root || !path.startsWith(`${root}/`)) return undefined;
    return { root, path };
  } catch {
    return undefined;
  }
}

/** 話の画面に入ったら覚え、ほかの画面へ移ったら消す（`undefined`） */
export function setResumeEpisode(storage: Pick<Storage, "setItem" | "removeItem"> | undefined, entry: ResumeEpisode | undefined): void {
  try {
    if (entry) storage?.setItem(RESUME_EPISODE_KEY, JSON.stringify({ root: entry.root, path: entry.path }));
    else storage?.removeItem(RESUME_EPISODE_KEY);
  } catch {
    /* 覚えられなくても画面は移る */
  }
}

/**
 * 立ち上げで話へ戻すか。いまの画面が立ち上げの既定（空か作品の一覧）のときだけ戻す
 * （外から別の画面を指して開かれたときは、その画面を優先する）
 */
export function shouldResumeEpisode(currentHash: string, entry: ResumeEpisode | undefined): entry is ResumeEpisode {
  return entry !== undefined && (currentHash === "" || currentHash === "#" || currentHash === "#/" || currentHash === "#/works");
}
