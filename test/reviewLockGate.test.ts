import { afterEach, describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { readTextFile, setBodyWriteGuard, writeTextFilePreservingFormat } from "../src/platform/textFile";
import { editorLockOf, lockOfFile, reviewLockBannerFor, reviewLockGuard, reviewLockRefusal } from "../src/platform/reviewLockGate";
import { applyOutcomeText, applyProposal } from "../src/platform/applyProposal";
import { EDITOR_PROPOSALS_PATH, acceptEditorProposalInFile } from "../src/platform/editorProposals";
import { reviewLockBannerText, reviewLockDetail } from "../src/shared";

/**
 * **作者の側の、校閲中の話の関所**（本体の `features/editorLockGuard.ts`・`manuscriptReviewLock.ts`。作者の裁定 2026-10-28「基本は
 * 書けなくする」・2026-11-07 帯の文。引継ぎ書 286章）。作品は作り物だけ
 */
const enc = new TextEncoder();
const dec = new TextDecoder();
const ROOT = "灯台守_確認用";
const FILE = "本文/第1話 手紙.txt";
const PATH = `${ROOT}/${FILE}`;
const BODY = "姉から手紙がが届いた。\n霧が出た。\n";
const SINCE = "2026-12-09T09:30:00.000Z";
const NOW = new Date("2026-12-09T12:00:00.000Z");

const lockLine = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ kind: "acquire", file: FILE, holder: "Henshu Taro", holderKind: "editor", time: SINCE, note: "校閲中", ...over });

async function setup(options: { root?: string; locks?: string[]; site?: Record<string, unknown> } = {}) {
  const root = options.root ?? ROOT;
  const path = `${root}/${FILE}`;
  const store = new MemoryFileStore();
  await store.createDirectory(`${root}/本文`);
  await store.writeFile(path, enc.encode(BODY), { mode: "create" });
  if (options.locks) {
    await store.createDirectory(`${root}/.aiwriter/locks`);
    await store.writeFile(`${root}/.aiwriter/locks/locks.jsonl`, enc.encode(options.locks.join("\n") + "\n"), { mode: "create" });
  }
  if (options.site) await store.writeFile(`${root}/.aiwriter/editing.json`, enc.encode(JSON.stringify(options.site)), { mode: "create" });
  return { store, path, read: async () => dec.decode(await store.readFile(path)) };
}

/** 書き込み口から1回書く（自動保存と同じ道） */
async function save(store: MemoryFileStore, path: string, text: string) {
  const content = await readTextFile(store, path);
  return writeTextFilePreservingFormat(store, path, text, content, content.hash);
}

afterEach(() => setBodyWriteGuard(undefined));

describe("書き込み口の関所", () => {
  it("編集者が校閲中の話は書かず、断りの文を返す（本文は変わらない）", async () => {
    const { store, path, read } = await setup({ locks: [lockLine()], site: { editorLogin: "henshu" } });
    setBodyWriteGuard(reviewLockGuard(store, () => false, () => NOW));
    const result = await save(store, path, "兄から手紙が届いた。\n霧が出た。\n");
    expect(result).toMatchObject({ ok: false, reason: "review_locked" });
    if (result.ok) return;
    expect(result.detail).toBe(reviewLockRefusal("第1話 手紙.txt", reviewLockDetail({ editorLogin: "henshu", since: SINCE }, NOW)));
    expect(result.detail).toContain("［校閲の鍵を外す］");
    expect(result.detail).not.toContain("Henshu Taro");
    expect(await read()).toBe(BODY);
  });

  it("作者が外したあと・作者の鍵・ほかの話の鍵なら書ける", async () => {
    for (const locks of [
      [lockLine(), JSON.stringify({ kind: "release", file: FILE, holder: "作者", holderKind: "author", time: "2026-12-09T10:00:00.000Z", note: "" })],
      [lockLine({ holderKind: "author" })],
      [lockLine({ file: "本文/第2話 霧笛.txt" })],
    ]) {
      const { store, path, read } = await setup({ locks });
      setBodyWriteGuard(reviewLockGuard(store, () => false));
      expect(await save(store, path, "兄から\n")).toMatchObject({ ok: true });
      expect(await read()).toBe("兄から\n");
    }
  });

  it("編集者モード・台帳の無い作品・関所が投げたときは書かせる（作者の原稿を触れなくする側へ倒さない）", async () => {
    const locked = await setup({ locks: [lockLine()] });
    setBodyWriteGuard(reviewLockGuard(locked.store, () => true));
    expect(await save(locked.store, locked.path, "兄から\n")).toMatchObject({ ok: true });

    const plain = await setup();
    setBodyWriteGuard(reviewLockGuard(plain.store, () => false));
    expect(await save(plain.store, plain.path, "兄から\n")).toMatchObject({ ok: true });

    const throwing = await setup({ locks: [lockLine()] });
    setBodyWriteGuard(async () => {
      throw new Error("読めない");
    });
    expect(await save(throwing.store, throwing.path, "兄から\n")).toMatchObject({ ok: true });
  });

  it("書庫の中の作品（`書庫/作品`）でも引く", async () => {
    const { store, path, read } = await setup({ root: `novels/${ROOT}`, locks: [lockLine()] });
    setBodyWriteGuard(reviewLockGuard(store, () => false));
    expect(await save(store, path, "兄から\n")).toMatchObject({ ok: false, reason: "review_locked" });
    expect(await read()).toBe(BODY);
  });

  it("道の字の形が違っても引く（iOS の置き場は NFD、パソコンの編集部の台帳は NFC）", async () => {
    const nfc = "本文/第1話 ガラスの灯台.txt".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(nfd).not.toBe(nfc);
    const store = new MemoryFileStore();
    const path = `${ROOT}/${nfd}`;
    await store.createDirectory(`${ROOT}/本文`);
    await store.writeFile(path, enc.encode(BODY), { mode: "create" });
    await store.createDirectory(`${ROOT}/.aiwriter/locks`);
    await store.writeFile(`${ROOT}/.aiwriter/locks/locks.jsonl`, enc.encode(lockLine({ file: nfc }) + "\n"), { mode: "create" });
    setBodyWriteGuard(reviewLockGuard(store, () => false));
    expect(await save(store, path, "兄から\n")).toMatchObject({ ok: false, reason: "review_locked" });
    expect(await editorLockOf(store, ROOT, nfd)).toMatchObject({ holderKind: "editor" });
  });
});

describe("［採る］の道（下のタブ・電話の全画面）", () => {
  it("AI の指摘は断られたら当てず、断りの文を出す（呼ぶ側は指摘を残す）", async () => {
    const { store, path, read } = await setup({ locks: [lockLine()] });
    setBodyWriteGuard(reviewLockGuard(store, () => false));
    const outcome = await applyProposal(store, { path, line: 1, original: "姉から手紙がが届いた。", target: "がが", suggestion: "が", reason: "衍字", confidence: "high" });
    expect(outcome).toMatchObject({ kind: "failed", reason: "review_locked" });
    expect(applyOutcomeText(outcome)).toContain("校閲中のため、書き込めません");
    expect(await read()).toBe(BODY);
  });

  it("編集者の提案は断られたら当てず、決定の行を足さない（台帳に「採った」を残さない）", async () => {
    const { store, path, read } = await setup({ locks: [lockLine()] });
    setBodyWriteGuard(reviewLockGuard(store, () => false));
    const applied = await acceptEditorProposalInFile(store, path, { line: 1, original: "姉から手紙がが届いた。", target: "姉", suggestion: "兄" });
    expect(applied).toMatchObject({ locked: expect.stringContaining("校閲中のため、書き込めません") });
    expect(await read()).toBe(BODY);
    await expect(store.readFile(`${ROOT}/${EDITOR_PROPOSALS_PATH}`)).rejects.toThrow();
  });
});

describe("原稿の帯", () => {
  it("帯の文は本体の文のまま。名前は editing.json の GitHub 名（無ければ前の編集者、それも無ければ「編集者」）", async () => {
    const a = await setup({ locks: [lockLine()], site: { editorLogin: "henshu" } });
    expect(await reviewLockBannerFor(a.store, ROOT, FILE, NOW)).toBe(reviewLockBannerText({ editorLogin: "henshu", since: SINCE }, NOW));
    const b = await setup({ locks: [lockLine()], site: { formerEditorLogin: "mae" } });
    expect(await reviewLockBannerFor(b.store, ROOT, FILE, NOW)).toBe(reviewLockBannerText({ editorLogin: "mae", since: SINCE }, NOW));
    const c = await setup({ locks: [lockLine()] });
    expect(await reviewLockBannerFor(c.store, ROOT, FILE, NOW)).toBe(reviewLockBannerText({ since: SINCE }, NOW));
    expect(await reviewLockBannerFor(c.store, ROOT, FILE, NOW)).toContain("この話は校閲中です（編集者・");
  });

  it("校閲中でない・台帳が壊れている話は帯を出さない", async () => {
    const a = await setup();
    expect(await reviewLockBannerFor(a.store, ROOT, FILE)).toBeUndefined();
    const b = await setup({ locks: ["壊れた行"] });
    expect(await reviewLockBannerFor(b.store, ROOT, FILE)).toBeUndefined();
  });

  it("話の一覧の印も、字の形が違う道で引く", () => {
    const nfc = "本文/第1話 ガラスの灯台.txt".normalize("NFC");
    const locks = new Map([[nfc, { file: nfc, holder: "h", holderKind: "editor" as const, since: SINCE, note: "" }]]);
    expect(lockOfFile(locks, nfc.normalize("NFD"))).toMatchObject({ holderKind: "editor" });
  });
});
