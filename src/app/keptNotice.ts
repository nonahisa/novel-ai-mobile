/**
 * **取り直しで残した物の、まだ見せていない知らせ**（`実装の残り.md` の (41)）。
 *
 * - 片づけは済んだのに、窓を出す前にアプリが止まると、残したことを二度と知らせなかった。見せるまで端末に覚えておく
 * - 退けた物を捨てられない端末では、起こすたびに同じ物が「残した」と返る。1度見せた物は、もう出さない
 */
export interface KeptAside {
  root: string;
  path: string;
}
type Kept = Pick<Storage, "getItem" | "setItem">;
const KEY = "novelai.keptAsides";
const SHOWN_MAX = 200;
/** 別の名前で残した物（名前に日時が付く）。同じ場所へ戻した物は、次にまた戻すことがあるので「見せた」に数えない */
const isSide = (one: KeptAside): boolean => one.path.includes(".conflict-") || one.path.split("/").includes(".novelai-recovery");
const same = (a: KeptAside) => (b: KeptAside) => a.root === b.root && a.path === b.path;

function read(storage: Kept | undefined): { waiting: KeptAside[]; shown: KeptAside[] } {
  const list = (value: unknown): KeptAside[] => (Array.isArray(value) ? value.filter((one): one is KeptAside => typeof one?.root === "string" && typeof one?.path === "string") : []);
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? "{}") as { waiting?: unknown; shown?: unknown } | null;
    return { waiting: list(saved?.waiting), shown: list(saved?.shown) };
  } catch {
    return { waiting: [], shown: [] };
  }
}
function write(storage: Kept | undefined, value: { waiting: KeptAside[]; shown: KeptAside[] }): void {
  try {
    storage?.setItem(KEY, JSON.stringify(value));
  } catch {
    /* 覚えられなくても、この回は知らせる */
  }
}

/** いま残した物を足し、まだ見せていない物を全部返す */
export function addKept(storage: Kept | undefined, kept: readonly KeptAside[]): KeptAside[] {
  const { waiting, shown } = read(storage);
  const next = [...waiting];
  for (const one of kept) if (!shown.some(same(one)) && !next.some(same(one))) next.push(one);
  if (next.length > waiting.length) write(storage, { waiting: next, shown });
  return next;
}

/** 見せ終えた */
export function keptShown(storage: Kept | undefined, seen: readonly KeptAside[]): void {
  const { waiting, shown } = read(storage);
  write(storage, { waiting: waiting.filter((one) => !seen.some(same(one))), shown: [...shown, ...seen.filter((one) => isSide(one) && !shown.some(same(one)))].slice(-SHOWN_MAX) });
}
