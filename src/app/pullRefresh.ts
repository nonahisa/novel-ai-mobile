import { outcomeText, receiveNextAction, type SyncOutcome } from "../platform/workSyncRun";

/**
 * **引き下げての最新化**（2026-11-29 作者「作品タブで下にスライドさせたら、状況を最新化したりできないでしょうか？」。引継ぎ書 205章）。
 *
 * 作品の一覧のいちばん上で下へ引っぱって離すと、GitHub とつないだ作品だけ、いまの［取ってくる］と同じ取り方
 * （`fetchWork` の早送りに限らない取り込み。両方で書き換えた話は取り込まずに「競合」の札にする。原稿を壊さない守りは同じ）で
 * 作品ごとに1つずつ取ってきて、札（同期済み・未投稿など）と字数を出し直す。結果は1行だけ知らせる。
 *
 * - サインインしていなければ取りに行かない。GitHub とつないだ作品が無ければ何も言わない（出し直しだけ）
 * - 通信できなければ前の札のまま「通信できないので、前のままです」
 * - 途中で原稿などを開いたら（`canRun`）、次の作品へは進まない（自動の取得と同じ）
 */

export const PULL_READY_PX = 64;

export type PullStage = "idle" | "pulling" | "ready";

/** 引いた長さ（px）から：引いていない・まだ足りない・離せば取る */
export function pullStage(distance: number): PullStage {
  if (distance <= 0) return "idle";
  return distance >= PULL_READY_PX ? "ready" : "pulling";
}

/**
 * 一覧が下がる長さ（2026-12-06 作者「ちょっと下がってぐるぐる回り出すUI」。引継ぎ書 272章）。
 * 指の半分ほどついて行き、`PULL_MAX_OFFSET_PX` で止まる（引きすぎても一覧が画面の下まで行かない）
 */
export const PULL_MAX_OFFSET_PX = 88;
/** 離して受け取っているあいだ、一覧を下げておく長さ（回る印の入る隙間） */
export const PULL_REFRESH_OFFSET_PX = 52;

export function pullOffset(distance: number): number {
  if (distance <= 0) return 0;
  return Math.min(PULL_MAX_OFFSET_PX, Math.round(distance * 0.55));
}

/** 引いているあいだの回る印の向き（度）。引くほど回る */
export function pullAngle(distance: number): number {
  return distance <= 0 ? 0 : Math.round(distance * 4) % 360;
}

export interface RefreshDeps {
  /** GitHub とつないだ作品（リポジトリの名前） */
  listRepos(): Promise<string[]>;
  token(): Promise<string | undefined>;
  fetchOne(root: string, token: string): Promise<SyncOutcome>;
  canRun(): boolean;
}

export interface RefreshFailure {
  root: string;
  text: string;
  kind: string;
}

export interface RefreshResult {
  /** 作者に出す1行（出すことが無ければ undefined） */
  message: string | undefined;
  /** 取れなかった作品（失敗の記録へ） */
  failures: RefreshFailure[];
}

export async function refreshWorks(deps: RefreshDeps): Promise<RefreshResult> {
  const repos = await deps.listRepos();
  if (repos.length === 0) return { message: undefined, failures: [] };
  const token = await deps.token();
  if (!token) return { message: "GitHub にサインインしていないため、受信していません", failures: [] };
  let fetched = 0;
  let conflicts = 0;
  let offline = 0;
  const failures: RefreshFailure[] = [];
  for (const root of repos) {
    if (!deps.canRun()) break;
    let outcome: SyncOutcome;
    try {
      outcome = await deps.fetchOne(root, token);
    } catch {
      outcome = { kind: "failed", reason: "offline" };
    }
    if (outcome.kind === "fetched") fetched += 1;
    else if (outcome.kind === "conflicts") conflicts += 1;
    else if (outcome.kind === "failed") {
      if (outcome.reason === "offline") offline += 1;
      failures.push({ root, text: receiveNextAction(outcome.reason), kind: outcome.reason });
    } else if (outcome.kind === "unchecked_loss" || outcome.kind === "rewound" || outcome.kind === "rewritten" || outcome.kind === "unchecked" || outcome.kind === "half_import" || outcome.kind === "same_names") {
      failures.push({ root, text: outcomeText(outcome), kind: outcome.kind });
    } else if (outcome.kind === "changed_meanwhile" || outcome.kind === "no_remote") {
      failures.push({ root, text: outcome.kind === "no_remote" ? "この作品の GitHub のリポジトリが見つかりません" : "受信中にファイルが変更されたため、中止しました", kind: outcome.kind });
    }
  }
  if (conflicts > 0) return { message: "この端末と GitHub の両方で変更された内容があります。作品の一覧の「競合」を押して選んでください", failures };
  if (failures.length > 0 && fetched === 0) {
    if (offline === failures.length) return { message: "通信できないため、更新していません", failures };
    const reasons = [...new Set(failures.map((failure) => failure.text))];
    return { message: reasons.length === 1 ? reasons[0] : `取れなかった作品：${failures.length}`, failures };
  }
  const head = fetched > 0 ? `${fetched}作品を受信しました` : "新しい変更はありません";
  return { message: failures.length > 0 ? `${head}。取れなかった作品：${failures.length}` : head, failures };
}

/**
 * 画面のいちばん上で下へ引っぱる手つきを見る（指の動きだけ。ページの送りは止めない）。
 * 引いているあいだ `onStage` で見た目を変え、`ready` で離したら `onPull`。走っているあいだ（`busy`）は受けない
 */
export function watchPullDown(
  target: HTMLElement,
  handlers: { onStage(stage: PullStage, distance: number): void; onPull(): void; busy(): boolean; atTop(): boolean }
): () => void {
  let startY: number | undefined;
  let distance = 0;
  const start = (event: TouchEvent) => {
    if (event.touches.length !== 1 || handlers.busy() || !handlers.atTop()) {
      startY = undefined;
      return;
    }
    startY = event.touches[0]!.clientY;
    distance = 0;
  };
  const move = (event: TouchEvent) => {
    if (startY === undefined) return;
    if (!handlers.atTop() && distance <= 0) {
      startY = undefined;
      return;
    }
    distance = event.touches[0]!.clientY - startY;
    handlers.onStage(pullStage(distance), Math.max(0, distance));
  };
  const end = () => {
    if (startY === undefined) return;
    const ready = pullStage(distance) === "ready";
    startY = undefined;
    distance = 0;
    handlers.onStage("idle", 0);
    if (ready) handlers.onPull();
  };
  target.addEventListener("touchstart", start, { passive: true });
  target.addEventListener("touchmove", move, { passive: true });
  target.addEventListener("touchend", end);
  target.addEventListener("touchcancel", end);
  return () => {
    target.removeEventListener("touchstart", start);
    target.removeEventListener("touchmove", move);
    target.removeEventListener("touchend", end);
    target.removeEventListener("touchcancel", end);
  };
}
