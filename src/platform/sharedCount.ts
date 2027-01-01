/**
 * **同期の札の数えを、書庫ごとに1つだけ走らせる**（2027-01-01。AQUOS の記録で、書庫1つに28〜40秒）。
 *
 * ［作品］を開くたびに新しく数え始め、離れても止まらないので、行き来すると同じ書庫の数えが重なり、一覧まで遅くなっていた。
 *
 * - 数えている途中にもう一度頼まれたら、その結果を使う
 * - ただし、数え始めたあとに中が書き換わっていたら（`touch`）使わない。済むのを待って、1回だけ数え直す（書いたばかりの話が
 *   「送り済み」に見えないように）
 * - **終わった結果は覚えない**。次に頼まれたら新しく数える。送る・受け取る前の確かめには使わない（札を出すところだけ）
 */
export interface SharedCount<T> {
  count(repo: string): Promise<T>;
  /** 書き換わった所（置き場の根からの道。"" は全部） */
  touch(path: string): void;
}

interface Running<T> {
  result: Promise<T>;
  stale: boolean;
  /** 書き換わったので、済んだあとに走らせる1回 */
  next?: Promise<T>;
}

export function createSharedCount<T>(run: (repo: string) => Promise<T>): SharedCount<T> {
  const running = new Map<string, Running<T>>();

  const start = (repo: string): Promise<T> => {
    const entry: Running<T> = { stale: false, result: undefined as unknown as Promise<T> };
    running.set(repo, entry);
    entry.result = run(repo).finally(() => {
      if (running.get(repo) === entry) running.delete(repo);
    });
    return entry.result;
  };

  const count = (repo: string): Promise<T> => {
    const entry = running.get(repo);
    if (!entry) return start(repo);
    if (!entry.stale) return entry.result;
    // 前の数えの失敗は、前に頼んだほうへ返る。ここでは済むのを待つだけ
    entry.next ??= entry.result.then(
      () => count(repo),
      () => count(repo)
    );
    return entry.next;
  };

  return {
    count,
    touch(path) {
      const at = path.replace(/^\/+|\/+$/g, "");
      for (const [repo, entry] of running) {
        if (at === "" || at === repo || at.startsWith(`${repo}/`) || repo.startsWith(`${at}/`)) entry.stale = true;
      }
    },
  };
}
