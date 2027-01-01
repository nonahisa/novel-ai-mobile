import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { EDITOR_PROPOSALS_PATH, EDIT_HISTORY_PATH } from "../src/platform/editorProposals";
import { FileChangedError } from "../src/platform/fileStore";
import { LOCKS_PATH, appendLedger, locksHeldBy, readWorkLocks, releaseLockAsAuthor, releaseOwnLocks, takeReviewLocks } from "../src/platform/editorLedger";
import { editorLockOf } from "../src/platform/reviewLockGate";

/**
 * 編集部の鍵（校閲中。設計書 13.4 の「2. 校閲範囲の選択」「6. 校閲終了」と 13.5 の作者が外す）。
 * 行の形は本体の `acquireLockEvents`・`releaseLockEvents`。台帳は足すだけ。作品は作り物だけ
 */
const WORK = "霧笛の写し_確認用";
const A = "本文/第1話 霧笛.txt";
const B = "本文/第2話 灯.txt";
const text = async (store: MemoryFileStore) => new TextDecoder().decode(await store.readFile(`${WORK}/${LOCKS_PATH}`));

describe("編集部の鍵", () => {
  it("範囲を校閲中にすると台帳が作られ、2話とも自分の鍵になる", async () => {
    const store = new MemoryFileStore();
    await takeReviewLocks(store, WORK, [A, B], "henshu", new Date("2026-12-08T05:00:00Z"));
    const locks = await readWorkLocks(store, WORK);
    expect(locksHeldBy(locks, "henshu").sort()).toEqual([A, B]);
    expect(locks.get(A)).toMatchObject({ holderKind: "editor", note: "校閲中", since: "2026-12-08T05:00:00.000Z" });
    expect((await text(store)).split("\n").filter(Boolean)).toHaveLength(2);
  });

  it("台帳の最後の行が字の途中で切れていても、前の鍵を見落とさない。続けて足した鍵も読める", async () => {
    const store = new MemoryFileStore();
    await takeReviewLocks(store, WORK, [A], "henshu", new Date("2026-12-08T05:00:00Z"));
    const path = `${WORK}/${LOCKS_PATH}`;
    const cut = new TextEncoder().encode('{"kind":"acquire","file":"本文/灯');
    store.putExternally(path, new Uint8Array([...(await store.readFile(path)), ...cut.slice(0, cut.length - 1)]));
    expect(locksHeldBy(await readWorkLocks(store, WORK), "henshu")).toEqual([A]);
    expect((await editorLockOf(store, WORK, A))?.holder).toBe("henshu");
    await takeReviewLocks(store, WORK, [B], "henshu", new Date("2026-12-08T06:00:00Z"));
    expect(locksHeldBy(await readWorkLocks(store, WORK), "henshu").sort()).toEqual([A, B]);
  });

  it("校閲終了で自分の鍵だけを外す。前の行は消さずに足す", async () => {
    const store = new MemoryFileStore();
    await takeReviewLocks(store, WORK, [A], "henshu", new Date("2026-12-08T05:00:00Z"));
    await takeReviewLocks(store, WORK, [B], "betsu", new Date("2026-12-08T05:00:00Z"));
    const before = await text(store);
    expect(await releaseOwnLocks(store, WORK, "henshu", Date.parse("2026-12-08T06:00:00Z"))).toEqual([A]);
    const after = await text(store);
    expect(after.startsWith(before)).toBe(true);
    const locks = await readWorkLocks(store, WORK);
    expect(locks.has(A)).toBe(false);
    expect(locks.get(B)?.holder).toBe("betsu");
  });

  it("端末の時計が遅れていても、外す行は鍵より新しい時刻になり、外れる", async () => {
    const store = new MemoryFileStore();
    await takeReviewLocks(store, WORK, [A], "henshu", new Date("2026-12-08T05:00:00Z"));
    await releaseOwnLocks(store, WORK, "henshu", Date.parse("2026-12-01T00:00:00Z"));
    expect((await readWorkLocks(store, WORK)).has(A)).toBe(false);
  });

  it("作者はほかの人の鍵をいつでも外せ、外した人は行に残る", async () => {
    const store = new MemoryFileStore();
    await takeReviewLocks(store, WORK, [A], "henshu", new Date("2026-12-08T05:00:00Z"));
    await releaseLockAsAuthor(store, WORK, A, "sakka", Date.parse("2026-12-08T07:00:00Z"));
    expect((await readWorkLocks(store, WORK)).has(A)).toBe(false);
    const last = JSON.parse((await text(store)).trim().split("\n").pop()!);
    expect(last).toMatchObject({ kind: "release", file: A, holder: "sakka", holderKind: "author" });
  });
});

it("鍵の台帳が在るのに読めなければ、「外した」ことにせず投げる（作者の側で校閲中のまま残る）", async () => {
  const store = new MemoryFileStore();
  store.putExternally("w/.aiwriter/locks.jsonl", new Uint8Array());
  store.readFile = async () => Promise.reject(new Error("読み込めない（作り物）"));
  await expect(releaseOwnLocks(store, "w", "henshu")).rejects.toThrow("読み込めない（作り物）");
});

describe.each([EDITOR_PROPOSALS_PATH, LOCKS_PATH, EDIT_HISTORY_PATH])("書く直前の照らし：%s", (relative) => {
  const path = `${WORK}/${relative}`;
  const line = (id: string) => `${JSON.stringify({ id })}\n`;
  /** 読んだあと、書く前に、外から1行足される（`times` 回） */
  const racing = async (times: number) => {
    const store = new MemoryFileStore();
    store.putExternally(path, new TextEncoder().encode(line("前から")));
    const real = store.readFile.bind(store);
    let left = times;
    store.readFile = async (asked) => {
      const bytes = await real(asked);
      if (asked === path && left-- > 0) store.putExternally(path, new Uint8Array([...bytes, ...new TextEncoder().encode(line(`外から${left}`))]));
      return bytes;
    };
    return { store, ids: () => new TextDecoder().decode(store.peek(path)).trim().split("\n").map((one) => (JSON.parse(one) as { id: string }).id) };
  };
  it("そのあいだに外から足された行を消さず、読み直して足す", async () => {
    const { store, ids } = await racing(1);
    await appendLedger(store, WORK, relative, [{ id: "この端末" }]);
    expect(ids()).toEqual(["前から", "外から0", "この端末"]);
  });
  it("2回続けて足されたら、書かずに投げる（外から足された行は残る）", async () => {
    const { store, ids } = await racing(2);
    await expect(appendLedger(store, WORK, relative, [{ id: "この端末" }])).rejects.toBeInstanceOf(FileChangedError);
    expect(ids()).toEqual(["前から", "外から1", "外から0"]);
  });
});
