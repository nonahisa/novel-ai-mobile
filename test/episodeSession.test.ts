import git from "isomorphic-git";
import { sha256Text } from "novel-ai-assistant/src/core/hash";
import { mergeRestoredDraft } from "../src/app/externalMerge";
import iconv from "iconv-lite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { VisibilitySource } from "../src/app/autoSave";
import { decodeJournal, encodeJournal, journalPathFor, secondJournalPathFor } from "../src/app/draftJournal";
import { openEpisode, rebaseDraft, takeOver } from "../src/app/episodeSession";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { RECOVERY_DIRECTORY_NAME } from "../src/platform/textFile";

/**
 * 話を開いて書くあいだの係（`src/app/episodeSession.ts`）。原稿エディター C の土台。
 * 時計は Vitest の偽の時計、置き場は `MemoryFileStore`。作品は作り物（`_確認用`）だけ。
 */

const FILE = "灯台守_確認用/本文/第1話.txt";
const RECOVERY_DIR = `灯台守_確認用/本文/${RECOVERY_DIRECTORY_NAME}`;
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

class FakeVisibility implements VisibilitySource {
  visibilityState = "visible";
  private readonly listeners = new Set<() => void>();
  addEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.delete(listener);
  }
  change(state: "visible" | "hidden"): void {
    this.visibilityState = state;
    for (const listener of [...this.listeners]) listener();
  }
  get size(): number {
    return this.listeners.size;
  }
}

async function recoveryCount(store: MemoryFileStore): Promise<number> {
  try {
    return (await store.listFiles(RECOVERY_DIR)).length;
  } catch {
    return 0;
  }
}

async function journalText(store: MemoryFileStore, path = FILE): Promise<string | undefined> {
  try {
    return decodeJournal(textOf(await store.readFile(journalPathFor(path)))).text;
  } catch {
    return undefined;
  }
}

async function open(initial: Uint8Array = utf8("姉から手紙が届いた。\n")) {
  const store = new MemoryFileStore();
  store.putExternally(FILE, initial);
  const visibility = new FakeVisibility();
  const result = await openEpisode(store, FILE, { visibility });
  if (!result.ok) throw new Error(result.reason);
  return { store, visibility, session: result.session };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("開く", () => {
  test("Shift_JIS・CRLF・末尾の改行の話を開いて閉じても、1バイトも書かない（退避も作らない）", async () => {
    const bytes = new Uint8Array(iconv.encode("姉から手紙が届いた。\r\n灯台の階段。\r\n", "Shift_JIS"));
    const store = new MemoryFileStore();
    store.putExternally(FILE, bytes);
    const writes = vi.spyOn(store, "writeFile");
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!result.ok) throw new Error(result.reason);
    const { session } = result;
    // 画面へは読んだ字のまま（LF・末尾の改行あり）
    expect(session.text()).toBe("姉から手紙が届いた。\n灯台の階段。\n");
    // 画面が同じ字を返しても書かない
    session.edit(session.text());
    await vi.advanceTimersByTimeAsync(5000);
    expect(await session.flush()).toBe("保存済み");
    session.dispose();
    await vi.runAllTimersAsync();
    expect(writes).not.toHaveBeenCalled();
    expect([...(await store.readFile(FILE))]).toEqual([...bytes]);
    expect(await recoveryCount(store)).toBe(0);
  });

  test("競合の印のある話は開かない", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("<<<<<<< ours\n船\n=======\n舟\n>>>>>>> theirs\n"));
    expect(await openEpisode(store, FILE, { visibility: new FakeVisibility() })).toEqual({ ok: false, reason: "conflict_markers" });
  });

  test("字の途中で切れた UTF-8 の話は、少し待って読み直す。切れたままなら、文字コードを取り違えて開かない。控えにも触れない", async () => {
    const store = new MemoryFileStore();
    const whole = utf8("姉から手紙が届いた。\n灯台の階段。\n");
    store.putExternally(FILE, whole.slice(0, 41)); // 字の途中
    const stuck = openEpisode(store, FILE, { visibility: new FakeVisibility() });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await stuck).toMatchObject({ ok: false, reason: "unreadable", detail: expect.stringContaining("途中で切れています") });
    const later = openEpisode(store, FILE, { visibility: new FakeVisibility() });
    await vi.advanceTimersByTimeAsync(800);
    store.putExternally(FILE, whole);
    await vi.advanceTimersByTimeAsync(5_000);
    const opened = await later;
    expect(opened.ok && opened.session.text()).toBe("姉から手紙が届いた。\n灯台の階段。\n");
  });

  test("無い話は理由を返す（投げない）", async () => {
    const result = await openEpisode(new MemoryFileStore(), FILE, { visibility: new FakeVisibility() });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("unreadable");
  });
});

describe("打って保存する", () => {
  test("止めて2秒で保存し、控えを消す。Shift_JIS・CRLF のまま書く", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, new Uint8Array(iconv.encode("一行目\r\n", "Shift_JIS")));
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!result.ok) throw new Error(result.reason);
    const { session } = result;
    session.edit("一行目\n二行目\n");
    expect(session.status()).toBe("保存待ち");
    await vi.advanceTimersByTimeAsync(400);
    // 打った字は控えに先に入る
    expect(await journalText(store)).toBe("一行目\n二行目\n");
    await vi.advanceTimersByTimeAsync(2000);
    expect(session.status()).toBe("保存済み");
    expect(iconv.decode(Buffer.from(await store.readFile(FILE)), "Shift_JIS")).toBe("一行目\r\n二行目\r\n");
    expect(await journalText(store)).toBeUndefined();
    expect(await recoveryCount(store)).toBe(1);
  });

  test("保存できない字（Shift_JIS の ♡）は保存待ちのまま、控えを残す。閉じても残す", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, new Uint8Array(iconv.encode("猫\n", "Shift_JIS")));
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!result.ok) throw new Error(result.reason);
    const { session } = result;
    const failures: string[] = [];
    session.onFailure((failure) => failures.push(failure.reason));
    session.edit("猫♡\n");
    expect(await session.flush()).toBe("保存待ち");
    expect(failures).toEqual(["encoding_error"]);
    expect(await journalText(store)).toBe("猫♡\n");
    session.dispose();
    await vi.runAllTimersAsync();
    expect(await journalText(store)).toBe("猫♡\n");
  });

  test("外で変わったら書かずに止め、控えを残す", async () => {
    const { store, session } = await open();
    session.edit("姉から手紙が届いた。妹へ。\n");
    store.putExternally(FILE, utf8("同期で入れ替わった本文\n"));
    expect(await session.flush()).toBe("ほかのアプリや端末で変更されました");
    expect(textOf(await store.readFile(FILE))).toBe("同期で入れ替わった本文\n");
    expect(await journalText(store)).toBe("姉から手紙が届いた。妹へ。\n");
  });

  test("裏に回ったときの変換中の字は、控えにだけ書く。止められたら次に戻り、戻って来たら控えを片づける", async () => {
    const FILE_TEXT = "姉から手紙が届いた。\n";
    const { store, session } = await open();
    await session.keepDraft("姉からあいう手紙が届いた。\n");
    expect(new TextDecoder().decode(await store.readFile(FILE))).toBe(FILE_TEXT);
    expect(await journalText(store)).toBe("姉からあいう手紙が届いた。\n");
    // ここで止められて開き直すと、変換中だった字が戻る
    const again = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    expect(again.ok && [again.session.restored, again.session.text()]).toEqual([true, "姉からあいう手紙が届いた。\n"]);
    if (again.ok) again.session.dispose();
    // 止められずに戻って来た
    session.resumeDraft();
    await vi.advanceTimersByTimeAsync(100);
    expect(await journalText(store)).toBeUndefined();
    session.dispose();
  });

  test("保存した字へ打ち戻したら、控えを消す", async () => {
    const { store, session } = await open();
    session.edit("姉から手紙が届いた。あ\n");
    await vi.advanceTimersByTimeAsync(400);
    expect(await journalText(store)).toBeDefined();
    session.edit("姉から手紙が届いた。\n");
    await vi.runAllTimersAsync();
    expect(await journalText(store)).toBeUndefined();
  });

  test("裏に回ったら、保存と控えをすぐ書く。閉じたら聞き手を外す", async () => {
    const { store, visibility, session } = await open();
    session.edit("姉から手紙が届いた。裏へ。\n");
    visibility.change("hidden");
    await vi.advanceTimersByTimeAsync(0);
    expect(textOf(await store.readFile(FILE))).toBe("姉から手紙が届いた。裏へ。\n");
    session.dispose();
    expect(visibility.size).toBe(0);
  });

  test("端末のアプリが裏に回ったら（visibilitychange が来なくても）保存する。閉じたら外す", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("姉から手紙が届いた。\n"));
    let onBackground: (() => void) | undefined;
    const detach = vi.fn(() => {
      onBackground = undefined;
    });
    const result = await openEpisode(store, FILE, {
      visibility: new FakeVisibility(),
      background: (listener) => {
        onBackground = listener;
        return detach;
      },
    });
    if (!result.ok) throw new Error(result.reason);
    const { session } = result;
    session.edit("姉から手紙が届いた。アプリが裏へ。\n");
    onBackground!();
    await vi.advanceTimersByTimeAsync(0);
    expect(textOf(await store.readFile(FILE))).toBe("姉から手紙が届いた。アプリが裏へ。\n");
    expect(session.status()).toBe("保存済み");
    session.dispose();
    expect(detach).toHaveBeenCalledTimes(1);
  });

  test("裏に回ったとき保存できない字なら、控えをすぐ書く", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, iconv.encode("猫\r\n", "Shift_JIS"));
    let onBackground: (() => void) | undefined;
    const result = await openEpisode(store, FILE, {
      visibility: new FakeVisibility(),
      background: (listener) => {
        onBackground = listener;
        return () => undefined;
      },
    });
    if (!result.ok) throw new Error(result.reason);
    result.session.edit("猫♡\n");
    onBackground!();
    await vi.advanceTimersByTimeAsync(0);
    expect(await journalText(store)).toBe("猫♡\n");
    result.session.dispose();
  });
});

describe("止められたあと開き直す", () => {
  test("控えが保存した本文と違えば書きかけとして戻し、最初の保存で退避を取ってから書く", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("姉から手紙が届いた。\n"));
    store.putExternally(journalPathFor(FILE), utf8("姉から手紙が届いた。止められる前の字。\n"));
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!result.ok) throw new Error(result.reason);
    const { session } = result;
    expect(session.restored).toBe(true);
    expect(session.text()).toBe("姉から手紙が届いた。止められる前の字。\n");
    expect(session.status()).toBe("保存待ち");
    await vi.advanceTimersByTimeAsync(2500);
    expect(textOf(await store.readFile(FILE))).toBe("姉から手紙が届いた。止められる前の字。\n");
    // 開く前の本文は退避に残る
    const recoveries = await store.listFiles(RECOVERY_DIR);
    expect(recoveries).toHaveLength(1);
    expect(textOf(await store.readFile(`${RECOVERY_DIR}/${recoveries[0]}`))).toBe("姉から手紙が届いた。\n");
    expect(await journalText(store)).toBeUndefined();
  });

  test("控えが保存した本文と同じなら戻さず、控えを消す（書かない）", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("姉から手紙が届いた。\n"));
    store.putExternally(journalPathFor(FILE), utf8("姉から手紙が届いた。\n"));
    const writes = vi.spyOn(store, "writeFile");
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!result.ok) throw new Error(result.reason);
    expect(result.session.restored).toBe(false);
    expect(result.session.status()).toBe("保存済み");
    await vi.runAllTimersAsync();
    expect(writes).not.toHaveBeenCalled();
    expect(await journalText(store)).toBeUndefined();
  });

  test("控えは話ごと（ほかの話の控えを戻さない）", async () => {
    const other = "灯台守_確認用/本文/第2話.txt";
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("一\n"));
    store.putExternally(journalPathFor(other), utf8("二話の書きかけ\n"));
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!result.ok) throw new Error(result.reason);
    expect(result.session.restored).toBe(false);
    expect(await journalText(store, other)).toBe("二話の書きかけ\n");
  });
});

describe("控えたあとで本文が変わっていたら訊く（2026-11-16 作者の答え「本文が変わったときだけ訊く」）", () => {
  const SAVED = "姉から手紙が届いた。\n";
  const DRAFT = "姉から手紙が届いた。止められる前の字。\n";

  async function reopen(store: MemoryFileStore, answer?: boolean) {
    const confirmRestore = vi.fn(async () => answer ?? true);
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility(), ...(answer === undefined ? {} : { confirmRestore }) });
    if (!result.ok) throw new Error(result.reason);
    return { session: result.session, confirmRestore };
  }

  test("控えを書くと、もとの本文のハッシュを添える。保存が済んだあとの控えは、保存した字がもと", async () => {
    const { store, session } = await open(utf8(SAVED));
    session.edit("一\n");
    await vi.advanceTimersByTimeAsync(400);
    const first = decodeJournal(textOf(await store.readFile(journalPathFor(FILE))));
    expect(first).toMatchObject(decodeJournal(encodeJournal("一\n", SAVED)));
    await vi.advanceTimersByTimeAsync(2500);
    expect(await journalText(store)).toBeUndefined();
    session.edit("一\n二\n");
    await vi.advanceTimersByTimeAsync(400);
    expect(decodeJournal(textOf(await store.readFile(journalPathFor(FILE))))).toMatchObject(decodeJournal(encodeJournal("一\n二\n", "一\n")));
    session.dispose();
  });

  test("止められたあと本文が同じなら、訊かずに戻す（保存のあとに打った字でも）", async () => {
    const { store, session } = await open(utf8(SAVED));
    session.edit("一\n");
    await vi.advanceTimersByTimeAsync(2500);
    session.edit("一\n二\n");
    session.dispose();
    await vi.runAllTimersAsync();
    const { session: again, confirmRestore } = await reopen(store, false);
    expect(confirmRestore).not.toHaveBeenCalled();
    expect(again.restored).toBe(true);
    expect(again.text()).toBe("一\n二\n");
    again.dispose();
  });

  test("控えのあとで本文が入れ替わっていたら訊く。［書きかけを戻す］なら戻す", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("同期で入れ替わった。\n"));
    store.putExternally(journalPathFor(FILE), utf8(encodeJournal(DRAFT, SAVED)));
    const { session, confirmRestore } = await reopen(store, true);
    expect(confirmRestore).toHaveBeenCalledTimes(1);
    expect(session.restored).toBe(true);
    expect(session.text()).toBe(DRAFT);
    // 戻した字を書く前に、入れ替わった本文を退避に取る
    await vi.advanceTimersByTimeAsync(2500);
    const recoveries = await store.listFiles(RECOVERY_DIR);
    expect(textOf(await store.readFile(`${RECOVERY_DIR}/${recoveries[0]}`))).toBe("同期で入れ替わった。\n");
    session.dispose();
  });

  test("［戻さない］なら本文はそのまま、控えを消し、何も書かない", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("同期で入れ替わった。\n"));
    store.putExternally(journalPathFor(FILE), utf8(encodeJournal(DRAFT, SAVED)));
    const writes = vi.spyOn(store, "writeFile");
    const { session } = await reopen(store, false);
    expect(session.restored).toBe(false);
    expect(session.text()).toBe("同期で入れ替わった。\n");
    expect(session.status()).toBe("保存済み");
    await vi.runAllTimersAsync();
    expect(writes).not.toHaveBeenCalled();
    expect(await journalText(store)).toBeUndefined();
    session.dispose();
  });

  test("もとの本文が分からない控え（0.1.39 の控え）は訊く", async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8(SAVED));
    store.putExternally(journalPathFor(FILE), utf8(DRAFT));
    const { session, confirmRestore } = await reopen(store, true);
    expect(confirmRestore).toHaveBeenCalledTimes(1);
    expect(session.text()).toBe(DRAFT);
    session.dispose();
  });

  test("外で変わって保存を止めた書きかけは、開き直すと訊く", async () => {
    const { store, session } = await open(utf8(SAVED));
    store.putExternally(FILE, utf8("外で変わった。\n"));
    session.edit("この端末の書きかけ。\n");
    await vi.advanceTimersByTimeAsync(2500);
    expect(session.status()).toBe("ほかのアプリや端末で変更されました");
    session.dispose();
    await vi.runAllTimersAsync();
    const { session: again, confirmRestore } = await reopen(store, true);
    expect(confirmRestore).toHaveBeenCalledTimes(1);
    expect(again.text()).toBe("この端末の書きかけ。\n");
    again.dispose();
  });
});

// 2026-12-24：保存のあいだに1字でも打つと、控えの「もとの本文」が保存前の字のまま残り、開き直すと、外で変わっていないのに戻すかを訊いた
test("保存しているあいだに打って、そのあと落ちても、外で変わっていなければ訊かずに書きかけを戻す", async () => {
  const store = new MemoryFileStore();
  store.putExternally(FILE, utf8("元"));
  const opened = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
  if (!opened.ok) throw new Error("開けない");
  const real = store.writeFile.bind(store);
  store.writeFile = async (path, bytes, options) => {
    // 原稿を書いている最中に、もう1字打つ
    if (path.startsWith("灯台守") && opened.session.text() === "元あ") opened.session.edit("元あい");
    return real(path, bytes, options);
  };
  opened.session.edit("元あ");
  await vi.advanceTimersByTimeAsync(2000);
  expect(opened.session.baseText()).toBe("元あ");
  // 控えは書かれ、2回目の自動保存の前に落ちたとする
  await vi.advanceTimersByTimeAsync(500);
  const confirmRestore = vi.fn(async () => true);
  const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore });
  expect(again.ok && again.session.text()).toBe("元あい");
  expect(confirmRestore).not.toHaveBeenCalled();
});

describe("控えが在るのに読めないとき（引継ぎ書 363章）", () => {
  // 読み直すまでの待ちがあるので、本物の時計で
  beforeEach(() => void vi.useRealTimers());
  const DRAFT = "姉から手紙が届いた。止められる前の字。\n";
  const failing = (times: number) => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("姉から手紙が届いた。\n"));
    store.putExternally(journalPathFor(FILE), utf8(encodeJournal(DRAFT, "姉から手紙が届いた。\n")));
    const readFile = store.readFile.bind(store);
    let left = times;
    store.readFile = async (path) => (path === journalPathFor(FILE) && left-- > 0 ? Promise.reject(new Error("読み込めない（作り物）")) : readFile(path));
    return store;
  };

  test("1回だけなら読み直して、書きかけを戻す", async () => {
    const onJournalError = vi.fn();
    const result = await openEpisode(failing(1), FILE, { visibility: new FakeVisibility(), onJournalError });
    expect(result.ok && [result.session.restored, result.session.text()]).toEqual([true, DRAFT]);
    expect(onJournalError).not.toHaveBeenCalled();
  });

  const second = async (store: MemoryFileStore) => store.readFile(secondJournalPathFor(FILE)).then((bytes) => decodeJournal(textOf(bytes)).text, () => undefined);

  test("続けて読めなければ知らせ、控えを消さず・上書きしない。次に開くと戻る", async () => {
    const store = failing(2);
    const onJournalError = vi.fn();
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility(), onJournalError });
    if (!result.ok) throw new Error(result.reason);
    expect(onJournalError).toHaveBeenCalledWith("read", expect.any(Error));
    // 裏へ回す・打って保存する・閉じる、のどれでも控えはそのまま
    expect(await result.session.flush()).toBe("保存済み");
    result.session.edit("姉から手紙が届いた。打った字。\n");
    expect(await result.session.flush()).toBe("保存済み");
    result.session.dispose();
    expect(await journalText(store)).toBe(DRAFT);
    expect(await second(store)).toBeUndefined();
    const again = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    expect(again.ok && again.session.text()).toBe(DRAFT);
  });

  test("その回に保存も通らなければ、打った字は2つめの控えに残る。次に開くと、あとで打ったほうが戻り、前の控えも残っている", async () => {
    const store = failing(2);
    const result = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!result.ok) throw new Error(result.reason);
    store.putExternally(FILE, utf8("外で変わった。\n"));
    result.session.edit("その回に打った字。\n");
    expect(await result.session.flush()).toBe("ほかのアプリや端末で変更されました");
    result.session.dispose();
    expect([await journalText(store), await second(store)]).toEqual([DRAFT, "その回に打った字。\n"]);
    const asked = vi.fn(async () => true);
    const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore: asked });
    if (!again.ok) throw new Error(again.reason);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(again.session.text()).toBe("その回に打った字。\n");
    expect(await again.session.flush()).toBe("保存済み");
    expect([await journalText(store), await second(store)]).toEqual([DRAFT, undefined]);
  });

  test("2つめの控えを読めないときは、それにも触れない。どちらも読めなければ、この回は控えない", async () => {
    const store = failing(0);
    store.putExternally(secondJournalPathFor(FILE), utf8("あとで打った字。\n"));
    const readFile = store.readFile.bind(store);
    const broken = new Set([secondJournalPathFor(FILE)]);
    store.readFile = async (path) => (broken.has(path) ? Promise.reject(new Error("読み込めない（作り物）")) : readFile(path));
    for (const both of [false, true]) {
      if (both) broken.add(journalPathFor(FILE));
      const onJournalError = vi.fn();
      const result = await openEpisode(store, FILE, { visibility: new FakeVisibility(), onJournalError });
      if (!result.ok) throw new Error(result.reason);
      expect(result.session.restored).toBe(!both);
      expect(onJournalError).toHaveBeenCalledTimes(1);
      result.session.edit(`打った ${both}\n`);
      await result.session.flush();
      result.session.dispose();
    }
    broken.clear();
    expect(await second(store)).toBe("あとで打った字。\n");
  });
});

describe("外の変更と合わせて書いたあとの開き直し（控えを切らさずに引き継ぐ）", () => {
  const MERGED = "合わせた本文。\n";
  const setup = async () => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8("もとの本文。\n"));
    const first = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!first.ok) throw new Error(first.reason);
    const before = first.session;
    before.edit("書きかけ。\n");
    store.putExternally(FILE, utf8("外の本文。\n"));
    expect(await before.flush()).toBe("ほかのアプリや端末で変更されました");
    store.putExternally(FILE, utf8(MERGED)); // 合わせて書いた
    const open = async () => {
      const next = await openEpisode(store, FILE, { visibility: new FakeVisibility(), continueFrom: before, confirmRestore: async () => Promise.reject(new Error("訊かない")) });
      if (!next.ok) throw new Error(next.reason);
      return next.session;
    };
    return { store, before, open };
  };

  test("開き直しているあいだに打った字も、入れ替える前に止まれば控えに残る", async () => {
    const { store, before, open } = await setup();
    const next = await open();
    expect(next.text()).toBe(MERGED);
    expect(next.restored).toBe(false);
    before.edit("書きかけ。続き。\n");
    // 変換が始まっていたので、開いた係は使わずに捨てる。前の係と控えはそのまま
    next.dispose();
    before.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(await journalText(store)).toBe("書きかけ。続き。\n");
  });
  test("入れ替えたあとは、打ち足しが新しい係の控えと保存へ行く。前の係の書き込みが、あとから上書きしない", async () => {
    const { store, before, open } = await setup();
    before.edit("書きかけ。続き。\n"); // まだ控えに書いていない
    const next = await open();
    takeOver(next, before);
    next.edit("合わせた本文。続き。\n");
    expect(await next.flush()).toBe("保存済み");
    expect(textOf((await store.readFile(FILE)))).toBe("合わせた本文。続き。\n");
    expect(await journalText(store)).toBeUndefined();
  });
  test("書いた直後に止まっても、合わせた本文と打ち足しが、訊かずに戻る（古い書きかけで外の変更を消さない）", async () => {
    for (const typed of ["", "続き。\n"]) {
      const { store, before } = await setup();
      const carry = (live: string) => live.replace("書きかけ。\n", MERGED);
      await rebaseDraft(before, utf8(MERGED), carry);
      if (typed) before.edit(`書きかけ。\n${typed}`);
      before.dispose();
      await vi.advanceTimersByTimeAsync(0);
      const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore: async () => Promise.reject(new Error("訊かない")) });
      expect(again.ok && again.session.text()).toBe(`${MERGED}${typed}`);
    }
  });
  test("打ち足しを合わせられない回に止まったら、訊かずに戻さない（外の変更を黙って消さない）。次に合わせられたら、また訊かずに戻る", async () => {
    for (const recovered of [false, true]) {
      const { store, before } = await setup();
      let able = true;
      await rebaseDraft(before, utf8(MERGED), (live) => (able ? live.replace("書きかけ。\n", MERGED) : undefined));
      able = false;
      before.edit("書きかけ。\n合わせられない。\n");
      if (recovered) {
        await vi.advanceTimersByTimeAsync(3000);
        able = true;
        before.edit("書きかけ。\n続き。\n");
      }
      before.dispose();
      await vi.advanceTimersByTimeAsync(0);
      const asked = vi.fn(async () => false);
      const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore: asked });
      expect(asked).toHaveBeenCalledTimes(recovered ? 0 : 1);
      expect(again.ok && again.session.text()).toBe(recovered ? `${MERGED}続き。\n` : MERGED);
    }
  });
  test("入れ替える前の新しい係は、裏へ回っても、前の係の控えを消さない", async () => {
    const { store, before, open } = await setup();
    const next = await open();
    await next.flush();
    expect(await journalText(store)).toBe("書きかけ。\n");
    takeOver(next, before);
    await next.flush();
    expect(await journalText(store)).toBeUndefined();
  });
  test("打ち足しが無ければ控えを消す。次に開いても訊かない", async () => {
    const { store, before, open } = await setup();
    const next = await open();
    takeOver(next, before);
    await next.discardDraft();
    next.dispose();
    const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore: async () => Promise.reject(new Error("訊かない")) });
    expect(again.ok && again.session.text()).toBe(MERGED);
  });
  test("入れ替えたあとの控えは、合わせた本文を元に持つ（落ちて開き直しても、外で変わったと訊かない）", async () => {
    const { store, before, open } = await setup();
    const next = await open();
    takeOver(next, before);
    next.edit("合わせた本文。続き。\n");
    next.dispose(); // 保存の前に止まる
    await vi.advanceTimersByTimeAsync(0);
    const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore: async () => Promise.reject(new Error("訊かない")) });
    expect(again.ok && again.session.text()).toBe("合わせた本文。続き。\n");
  });
});

describe("保存で末尾の改行がそろえられた話を、落ちて開き直す（Windows版からの共有。2026-12-24）", () => {
  const never = async () => Promise.reject(new Error("訊かない"));
  const saved = async (start: string, typed: string) => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8(start));
    const first = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!first.ok) throw new Error(first.reason);
    first.session.edit(typed);
    expect(await first.session.flush()).toBe("保存済み");
    return { store, session: first.session };
  };

  test("一度保存したあとに打ち続けて落ちても、外で変わったと訊かずに戻す（末尾の改行が在る話・無い話）", async () => {
    for (const [start, typed, file] of [["一。\n", "一。\n二", "一。\n二\n"], ["一。", "一。二\n", "一。二"]] as const) {
      const { store, session } = await saved(start, typed);
      expect(textOf(await store.readFile(FILE))).toBe(file);
      session.edit(`${typed}三`);
      session.dispose(); // 保存の前に止まる
      await vi.advanceTimersByTimeAsync(0);
      const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore: never });
      expect(again.ok && again.session.text()).toBe(`${typed}三`);
    }
  });
  test("末尾で改行を1つだけ打って落ちても、その改行を捨てない", async () => {
    const { store, session } = await saved("一。\n", "一。\n二。\n");
    session.edit("一。\n二。\n\n");
    session.dispose();
    await vi.advanceTimersByTimeAsync(0);
    const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore: never });
    expect(again.ok && again.session.text()).toBe("一。\n二。\n\n");
  });
  test("保存したあと、控えを消す前に落ちた回は、消し忘れとみなして訊かない", async () => {
    const { store } = await saved("一。\n", "一。\n二");
    await store.createDirectory(".novelai-drafts");
    store.putExternally(journalPathFor(FILE), utf8(encodeJournal("一。\n二", "一。\n")));
    const again = await openEpisode(store, FILE, { visibility: new FakeVisibility(), confirmRestore: never });
    expect(again.ok && again.session.text()).toBe("一。\n二\n");
    await vi.advanceTimersByTimeAsync(0);
    expect(await journalText(store)).toBeUndefined();
  });
});

describe("落ちたあと、開く前に、話がほかで変わった（受信など。引継ぎ書 370章）", () => {
  const [BASE, DRAFT, OTHER] = ["一。\n二。\n三。\n", "一。書き足した。\n二。\n三。\n", "一。\n二。\n三。ほかの端末。\n"];
  const setup = async (options: { draft?: string; other?: string } = {}) => {
    const store = new MemoryFileStore();
    store.putExternally(FILE, utf8(BASE));
    const first = await openEpisode(store, FILE, { visibility: new FakeVisibility() });
    if (!first.ok) throw new Error(first.reason);
    first.session.edit(options.draft ?? DRAFT);
    first.session.dispose(); // 保存の前に落ちた
    await vi.advanceTimersByTimeAsync(0);
    store.putExternally(FILE, utf8(options.other ?? OTHER)); // 受信で替わった
    return store;
  };
  const findBase = vi.fn(async (hash: string, blob: string | undefined) => (hash === sha256Text(BASE) && blob !== undefined ? BASE : undefined));

  test("重ならなければ、訊かずに両方を残す。控えも合わせた字になり、もう一度落ちても訊かずに戻る", async () => {
    const store = await setup();
    const open = () => openEpisode(store, FILE, { visibility: new FakeVisibility(), findBase, mergeRestore: (input) => mergeRestoredDraft(input, async () => Promise.reject(new Error("選ばせない"))), confirmRestore: async () => Promise.reject(new Error("訊かない")) });
    const both = "一。書き足した。\n二。\n三。ほかの端末。\n";
    const opened = await open();
    if (!opened.ok) throw new Error(opened.reason);
    expect([opened.session.text(), opened.session.restored]).toEqual([both, true]);
    expect(findBase.mock.calls[0]![1]).toBe((await git.hashBlob({ object: utf8(BASE) })).oid);
    opened.session.dispose();
    await vi.advanceTimersByTimeAsync(0);
    const again = await open();
    if (!again.ok) throw new Error(again.reason);
    expect(again.session.text()).toBe(both);
    expect(await again.session.flush()).toBe("保存済み");
    expect(textOf(await store.readFile(FILE))).toBe(both);
  });
  test("重なる所だけを選んでもらう。閉じたら、戻すかを訊く", async () => {
    for (const [answer, expected] of [["ours", "一。書き足した。\n二。\n三。\n"], ["theirs", "一。ほか。\n二。\n三。\n"], [undefined, "一。ほか。\n二。\n三。\n"]] as const) {
      const store = await setup({ other: "一。ほか。\n二。\n三。\n" });
      const confirmRestore = vi.fn(async () => false);
      const opened = await openEpisode(store, FILE, { visibility: new FakeVisibility(), findBase, mergeRestore: (input) => mergeRestoredDraft(input, async (choices) => (answer ? choices.map(() => answer) : undefined)), confirmRestore });
      expect(opened.ok && opened.session.text()).toBe(expected);
      expect(confirmRestore).toHaveBeenCalledTimes(answer ? 0 : 1);
    }
  });
  test("もとを探す・選ぶあいだに話を離れたら、控えを書かず・消さず、窓も出さない（開き直した側の控えを壊さない）", async () => {
    for (const leaveAt of ["探す", "選ぶ", "訊く"]) {
      const store = await setup();
      const kept = await store.readFile(journalPathFor(FILE));
      let wanted = true;
      const leave = async <T>(where: string, value: T): Promise<T> => ((wanted = wanted && where !== leaveAt), value);
      const confirmRestore = vi.fn(() => leave("訊く", false));
      const mergeRestore = vi.fn(() => leave("選ぶ", leaveAt === "訊く" ? undefined : "合わせた字\n"));
      const opened = await openEpisode(store, FILE, { visibility: new FakeVisibility(), findBase: () => leave("探す", BASE), mergeRestore, confirmRestore, stillWanted: () => wanted });
      await vi.advanceTimersByTimeAsync(3000);
      expect(opened.ok).toBe(false);
      expect(await store.readFile(journalPathFor(FILE))).toEqual(kept);
      expect(mergeRestore).toHaveBeenCalledTimes(leaveAt === "探す" ? 0 : 1);
      expect(confirmRestore).toHaveBeenCalledTimes(leaveAt === "訊く" ? 1 : 0);
    }
  });
  test("控えの字がもう保存・同期されていた（消し忘れの）ときは、合わせずに訊く（あとで消した文を黙って戻さない）", async () => {
    const store = await setup();
    const confirmRestore = vi.fn(async () => false);
    const opened = await openEpisode(store, FILE, { visibility: new FakeVisibility(), findBase, alreadySaved: async (text) => text === DRAFT, mergeRestore: async () => Promise.reject(new Error("合わせない")), confirmRestore });
    expect(opened.ok && opened.session.text()).toBe(OTHER);
    expect(confirmRestore).toHaveBeenCalledTimes(1);
  });
  test("末尾で改行だけ打った書きかけは、消し忘れと取り違えずに合わせる", async () => {
    const store = await setup({ draft: `${BASE}\n` });
    const opened = await openEpisode(store, FILE, { visibility: new FakeVisibility(), findBase, alreadySaved: async () => true, mergeRestore: (input) => mergeRestoredDraft(input, async (choices) => choices.map(() => "theirs" as const)), confirmRestore: async () => Promise.reject(new Error("訊かない")) });
    expect(opened.ok && opened.session.text()).toContain("三。ほかの端末。");
  });
  test("もとの本文が見つからなければ、今までどおり訊く。git の名前の無い前の控えも読める", async () => {
    const store = await setup();
    store.putExternally(journalPathFor(FILE), utf8(encodeJournal(DRAFT, BASE)));
    const confirmRestore = vi.fn(async () => true);
    const opened = await openEpisode(store, FILE, { visibility: new FakeVisibility(), findBase, mergeRestore: async () => Promise.reject(new Error("合わせない")), confirmRestore });
    expect(opened.ok && opened.session.text()).toBe(DRAFT);
    expect(confirmRestore).toHaveBeenCalledTimes(1);
  });
});
