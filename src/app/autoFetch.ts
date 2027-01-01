import type { SyncOutcome } from "../platform/workSyncRun";

/**
 * **自動の取得**（設計書 6章「取ってくるのは自動：アプリを開いたとき・前に出たとき。早送りできるときだけ取り込む」。
 * 引継ぎ書 66章）。
 *
 * - 走らせるのは、原稿エディター・競合を選ぶ画面・縦書きの試しを開いていないときだけ（`canRun`）。
 *   開いている話を取り込みで書き換えない（取り込むと自動保存のハッシュが合わなくなり「外で変わりました」になる）
 * - 作品（リポジトリ）ごとに1つずつ。途中で作者が原稿を開いたら、次の作品へは進まない
 * - 1回走ったら、次は `minIntervalMs`（既定 5分）たつまで走らせない。重ねて走らせない
 * - サインインしていなければ何もしない。失敗は黙って次へ（押した［取ってくる］で理由が出る）
 * - こちらに送っていない変更がある作品には触れない（`fetchWork` の `fastForwardOnly`）。書庫は、ほかの作品を取り込む
 *   （2026-12-04 作者の答え A。その作品にあちらの変更も来ていれば書庫ごと取り込まない。引継ぎ書 251章）
 */

export interface AutoFetchDeps {
  /** git で持っている作品（リポジトリの名前） */
  listRepos(): Promise<string[]>;
  token(): Promise<string | undefined>;
  fetchOne(root: string, token: string): Promise<SyncOutcome>;
  canRun(): boolean;
  now?: () => number;
  /**
   * いま確かめている作品（始めるときに名前、済んだら undefined）。一覧の上に「GitHub の新しい版を確かめています（○○）」と
   * 出すため（2026-12-05 作者「確認中はその旨を記載した上で表示し、並行して操作可能に」。引継ぎ書 264章）
   */
  onCurrent?(root: string | undefined): void;
  /** GitHub の版が前に同期した版の続きでないので、取り込まなかった（作品と訳ごとに、起こしてから1度だけ。失敗の記録に残す） */
  onHeld?(root: string, outcome: SyncOutcome): void;
}

export const AUTO_FETCH_INTERVAL_MS = 5 * 60_000;

export interface AutoFetch {
  /** 走らせる。走ったら取り込んだ作品を返す（走らなければ undefined） */
  run(): Promise<{ fetched: string[] } | undefined>;
  /** いま走っているか（引き下げての最新化と重ねない） */
  isRunning(): boolean;
  /** 走っている分が済むのを待つ（走っていなければすぐ。全体同期は断らずに待ってから始める） */
  whenIdle(): Promise<void>;
  /** いま確かめている作品（走っていなければ undefined） */
  current(): string | undefined;
  /** いまの作品が済んだら、この回は次の作品へ進まない（全体同期が残りを受け持つ。引継ぎ書 264章） */
  stopAfterCurrent(): void;
}

export function createAutoFetch(deps: AutoFetchDeps, minIntervalMs = AUTO_FETCH_INTERVAL_MS): AutoFetch {
  const now = deps.now ?? (() => Date.now());
  let last = Number.NEGATIVE_INFINITY;
  let running = false;
  let stopping = false;
  let currentRoot: string | undefined;
  const told = new Set<string>();
  const setCurrent = (root: string | undefined) => {
    currentRoot = root;
    deps.onCurrent?.(root);
  };
  /** いちばん新しい1回（`whenIdle` で待つ） */
  let current: Promise<{ fetched: string[] } | undefined> = Promise.resolve(undefined);
  const runOnce = async (): Promise<{ fetched: string[] } | undefined> => {
    try {
      const token = await deps.token();
      if (!token) return undefined;
      last = now();
      const fetched: string[] = [];
      for (const root of await deps.listRepos()) {
        if (stopping || !deps.canRun()) break;
        setCurrent(root);
        try {
          const outcome = await deps.fetchOne(root, token);
          if (outcome.kind === "fetched") fetched.push(root);
          if (outcome.kind === "rewound" || outcome.kind === "rewritten" || outcome.kind === "unchecked" || outcome.kind === "same_names") {
            const once = `${outcome.kind}:${root}`;
            if (!told.has(once)) deps.onHeld?.(root, outcome);
            told.add(once);
          }
        } catch {
          // 黙って次の作品へ
        }
      }
      return { fetched };
    } finally {
      running = false;
      stopping = false;
      if (currentRoot !== undefined) setCurrent(undefined);
    }
  };
  return {
    isRunning: () => running,
    current: () => currentRoot,
    stopAfterCurrent: () => {
      if (running) stopping = true;
    },
    whenIdle: () => current.then(() => undefined, () => undefined),
    run() {
      if (running || !deps.canRun() || now() - last < minIntervalMs) return Promise.resolve(undefined);
      running = true;
      current = runOnce();
      return current;
    },
  };
}
