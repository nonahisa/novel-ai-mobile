import type { WorkListItem } from "./workScan";

/**
 * **［作品］タブの一覧を覚える**（2026-12-04 作者「［作品］に戻るたびに10秒ほど待つ」。引継ぎ書 250章）。
 *
 * 作品の一覧（題・話・字数）は、作品のすべての話を端から読んで数える（`scanWorkFolder`）。iPad の本物の書庫
 * （約2,550件・原稿 3.8MB）では、［作品］に戻るたびにこれをやり直して待たせていた。
 *
 * - 一度読んだ作品は覚えておく。二度目からは、そのあと書いた所（`touch`）を含む作品と、増えた作品だけを読み直す
 * - 書いた所は置き場の根からの道。作品の中なら、その作品だけ。書庫そのものや根（""）なら、その下の作品をみな
 * - 読んでいる途中に書かれた作品は、読み終えた中身を古いものとみなし、次にもう一度読む
 * - 読めなかった作品（作品の設定が壊れているなど）は覚えない
 * - `clear` で全部を読み直す（引き下げての最新化。アプリの外で書き換えられたときの逃げ道）
 *
 * 作品を探す（`findRoots`。フォルダーを並べるだけ）は毎回する。消えた作品は一覧から外れる
 *
 * `quick`（2027-01-01）は、探すのを待たずに、前に並べた作品だけですぐ出す口。書いた作品は読み直すので、字数も並びも新しい。
 * 作品が増えた・消えたかもしれないときは undefined（外した作品を一瞬でも出さない）。出したあとは必ず `list` で確かめる
 */
export interface WorkListCacheDeps {
  findRoots(): Promise<string[]>;
  scan(root: string): Promise<WorkListItem>;
  /** 書いた所の知らせ（`clear` は ""）。札の数えのまとめ（`sharedCount.ts`）へ渡す */
  onTouch?(path: string): void;
}

export interface WorkListCache {
  /** `findMs` は作品を探すのに掛かった時間 */
  list(): Promise<{ items: WorkListItem[]; scanned: number; reused: number; findMs: number }>;
  quick(): Promise<WorkListItem[] | undefined>;
  touch(path: string): void;
  clear(): void;
}

/** 書いた所 `path` が、作品 `root` に掛かるか */
function affects(path: string, root: string): boolean {
  return path === "" || path === root || path.startsWith(`${root}/`) || root.startsWith(`${path}/`);
}

export function createWorkListCache(deps: WorkListCacheDeps): WorkListCache {
  /** 書いた所に振る番号（増えるだけ） */
  let counter = 0;
  const touches: { path: string; at: number }[] = [];
  /** 作品ごとに覚えた中身と、読み始めたときの番号 */
  const entries = new Map<string, { item: WorkListItem; at: number }>();

  /** 前に並べた作品と、探し始めたときの番号 */
  let last: { roots: string[]; at: number } | undefined;

  const fresh = (root: string): WorkListItem | undefined => {
    const entry = entries.get(root);
    if (!entry) return undefined;
    return touches.some((touch) => touch.at > entry.at && affects(touch.path, root)) ? undefined : entry.item;
  };

  /** どの覚えにももう掛からない、古い書いた所を捨てる */
  const prune = () => {
    if (entries.size === 0) {
      touches.length = 0;
      return;
    }
    const oldest = Math.min(...[...entries.values()].map((entry) => entry.at));
    for (let i = touches.length - 1; i >= 0; i--) if (touches[i]!.at <= oldest) touches.splice(i, 1);
  };

  /** 覚えていれば覚えから、無ければ読む */
  const itemOf = async (root: string): Promise<{ item: WorkListItem; reused: boolean }> => {
    const kept = fresh(root);
    if (kept) return { item: kept, reused: true };
    const at = counter;
    const item = await deps.scan(root);
    if (item.ok) entries.set(root, { item, at });
    else entries.delete(root);
    return { item, reused: false };
  };

  return {
    async quick() {
      const known = last;
      if (!known) return undefined;
      const inside = (path: string) => known.roots.some((root) => path.startsWith(`${root}/`));
      // 作品の中だけの書き込みなら、並ぶ作品は変わらない。「.」で始まる置き場（控えなど）は作品でない
      if (touches.some((touch) => touch.at > known.at && !touch.path.startsWith(".") && !inside(touch.path))) return undefined;
      const items = (await Promise.all(known.roots.map(itemOf))).map((one) => one.item);
      return last === known ? items : undefined;
    },
    async list() {
      const at = counter;
      const started = performance.now();
      const roots = await deps.findRoots();
      const findMs = performance.now() - started;
      for (const root of [...entries.keys()]) if (!roots.includes(root)) entries.delete(root);
      let scanned = 0;
      let reused = 0;
      const items = await Promise.all(
        roots.map(async (root) => {
          const one = await itemOf(root);
          if (one.reused) reused += 1;
          else scanned += 1;
          return one.item;
        })
      );
      last = { roots, at };
      prune();
      return { items, scanned, reused, findMs };
    },
    touch(path: string) {
      counter += 1;
      touches.push({ path: path.replace(/^\/+|\/+$/g, ""), at: counter });
      deps.onTouch?.(path);
    },
    clear() {
      entries.clear();
      touches.length = 0;
      last = undefined;
      deps.onTouch?.("");
    },
  };
}
