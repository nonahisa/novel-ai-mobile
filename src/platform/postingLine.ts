import type { PostingSiteId } from "../shared";

/**
 * **まとめて付けた線を、この端末で確かめたかの覚え**（引継ぎ書 402章）。
 *
 * 統合 1.34.0〜1.37.2 は、「どの話まで投稿済みか」で直しに来た話を選ぶと、公開済みの次の話まで「まだ出していない」と読む線を残した。
 * スマホではその線を作れないが、同期で届くので、線に近い話は1回だけ訊く（疑うのは部品の `restsOnLine`）
 */
const LINE_CHECKED_KEY = "novelai.postingLineChecked";
type Store = Pick<Storage, "getItem" | "setItem"> | undefined;
const keyOf = (workRoot: string, site: PostingSiteId): string => JSON.stringify([workRoot, site]);

function checkedLines(storage: Store): string[] {
  try {
    const raw = JSON.parse(storage?.getItem(LINE_CHECKED_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((one): one is string => typeof one === "string") : [];
  } catch {
    return [];
  }
}

/** まとめて付けた線を、この端末で確かめたか（「まだ出していない」と答えた。端末ごと。無くしても、もう1回訊くだけ） */
export function isLineChecked(storage: Store, workRoot: string, site: PostingSiteId): boolean {
  return checkedLines(storage).includes(keyOf(workRoot, site));
}

export function rememberLineChecked(storage: Store, workRoot: string, site: PostingSiteId): void {
  try {
    storage?.setItem(LINE_CHECKED_KEY, JSON.stringify([...new Set([...checkedLines(storage), keyOf(workRoot, site)])]));
  } catch {
    /* 覚えられなければ、次にもう1回訊く */
  }
}

/** 作品を端末から外したら忘れる（同じ名前で取り寄せ直した作品で、訊かずに進まない） */
export function forgetLineChecked(storage: Store, workRoot: string): void {
  try {
    const left = checkedLines(storage).filter((key) => (JSON.parse(key) as unknown[])[0] !== workRoot);
    storage?.setItem(LINE_CHECKED_KEY, JSON.stringify(left));
  } catch {
    /* 消せなくても外す作業は止めない */
  }
}
