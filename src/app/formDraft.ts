/**
 * **原稿でない入力欄の書きかけの控え**（`実装の残り.md` の (21)）。原稿の控え（`draftJournal.ts`）と違い、短い字なので端末の覚え
 * （localStorage）に置く。アプリが落ちても・裏で止められても、次に開いたとき戻す。同期はしない。
 *
 * 書けない（空きが無い）ときは控えないだけで、打つのは止めない
 */
type Kept = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const PREFIX = "novelai.formDraft.";

export type FormDraftKind = "consult" | "material";
const keyOf = (kind: FormDraftKind, root: string, rest = "") => `${PREFIX}${kind}:${root}${rest ? `\n${rest}` : ""}`;

export function writeFormDraft(storage: Kept | undefined, kind: FormDraftKind, root: string, value: unknown, rest?: string): void {
  try {
    const key = keyOf(kind, root, rest);
    if (value === undefined || value === "") storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(value));
  } catch {
    /* 控えられなくても、打つのは続けられる */
  }
}

export function readFormDraft(storage: Kept | undefined, kind: FormDraftKind, root: string, rest?: string): unknown {
  try {
    const text = storage?.getItem(keyOf(kind, root, rest));
    return text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

/** 作品を端末から外したとき（同じ名前で取り寄せ直した作品に、前の書きかけを戻さない） */
export function dropFormDrafts(storage: Storage | undefined, root: string): void {
  if (!storage) return;
  try {
    const mine = (["consult", "material"] as const).map((kind) => keyOf(kind, root));
    for (const key of Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "")) {
      if (mine.some((head) => key === head || key.startsWith(`${head}\n`))) storage.removeItem(key);
    }
  } catch {
    /* 残っても、作品を消すのは止めない */
  }
}
