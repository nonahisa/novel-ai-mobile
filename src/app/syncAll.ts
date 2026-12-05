import { nextAction } from "../platform/githubCommitApi";
import {
  fetchFailure,
  outcomeText,
  type SyncOutcome,
} from "../platform/workSyncRun";

/**
 * **全体同期**（2026-12-03 作者「上のバーに全体同期のボタン」。引継ぎ書 247章）。
 *
 * ［作品］タブの上のバーの［全体同期］で、GitHub とつないだ作品（リポジトリ。書庫も1つ）を1つずつ、
 * 同期の画面の［GitHub から受信］と同じ取り方で受け取ってから、［GitHub へ送信］と同じ送り方で送る。
 * 引き下げ（`pullRefresh.ts`）は受け取るだけ。こちらは「同期」なので送るところまでする。
 *
 * 止まり方：
 * - サインインしていなければ何もしない（画面はサインインの画面へ回す）
 * - 受信で競合が出た作品（両方で書き換えた話・まだ選んでいない話）は送らない。札を押して選ぶまでそのまま
 * - 消した話がある作品は送らない。消したことを同期の画面（「消した」の印）で見てから送る（見ないまま GitHub から消さない）
 * - 受信できなかった作品（通信・権限・置き場が分からない・取り込む途中で書き換わった）は送らない
 * - 送信で向こうが先だった作品は送らず、失敗に数える（受信のすぐあとなので、ふつうは起きない）
 * - 1つの作品で止まっても、ほかの作品は続ける。途中で原稿などを開いたら（`canRun`）、次の作品へは進まない
 */

/** `S` は送っていない話を数えた結果（受信のあとに1回だけ数え、送るときにそのまま渡す。数え直すと書庫ぜんぶをもう一度たどる） */
export interface SyncAllDeps<S = unknown> {
  /** GitHub とつないだ作品（リポジトリの名前） */
  listRepos(): Promise<string[]>;
  token(): Promise<string | undefined>;
  fetchOne(root: string, token: string): Promise<SyncOutcome>;
  sendOne(root: string, token: string, state: S): Promise<SyncOutcome>;
  /**
   * 送っていない話を数える（受信のあと）。`deleted` はそのうち消した話の数、`state` は数えた結果（`sendOne` へ渡す）。
   * 数えられなければ "unknown"（状態を読めない）
   */
  unsent(root: string): Promise<{ deleted: number; state: S } | "unknown">;
  canRun(): boolean;
  /**
   * 進み具合（何作品目か・どの作品か・受信か送信か）。受信・送信を始める前に呼ぶ（2026-12-05 iPad で「同期しています…」のまま
   * 26分、どこで止まっているか分からなかった。引継ぎ書 261章）
   */
  onProgress?(progress: SyncAllProgress): void;
  /** 受信・送信で投げられた誤り（障害報告用の記録へ。結果の1行は種類で分ける） */
  onError?(root: string, step: "receive" | "send", error: unknown): void;
  /**
   * あとに回す作品（自動の受信がいま触っている作品）と、それが済む合図。ほかの作品を先に済ませ、その作品は合図を待ってから
   * 受信する（同じ作品の git を重ねて触らない。2026-12-05 作者「並行して操作可能に」。引継ぎ書 264章）
   */
  later?(): { root: string; ready: Promise<void> } | undefined;
  /**
   * 今は触らない作品（その作品の話を開いている）。受信の前と送信の前に聞き、true なら次の同期に回す
   * （2026-12-05 作者の答え「同期中もほかの画面へ移れる。開いている作品は次に回し、そのことを出す」。引継ぎ書 264章）
   */
  skip?(root: string): boolean;
  /** ［中止］の合図。自動の受信を待っているあいだに押されたら、済むのを待たずに止める（0.2.61 の［中止］と同じ速さ） */
  cancelled?: Promise<void>;
}

export interface SyncAllProgress {
  /** 1から */
  index: number;
  total: number;
  root: string;
  step: "receive" | "send";
  /** 自動の受信が済むのを待っている（受信の前） */
  waiting?: boolean;
}

export interface SyncAllFailure {
  root: string;
  text: string;
  kind: string;
  /** 受信と送信のどちらで止まったか */
  step: "receive" | "send";
}

export interface SyncAllResult {
  /** サインインしていない（画面はサインインの画面へ） */
  signIn: boolean;
  /** 作者に出す1行 */
  message: string | undefined;
  failures: SyncAllFailure[];
}

const failureKind = (outcome: SyncOutcome): string =>
  outcome.kind === "failed" ? outcome.reason : outcome.kind;

export async function syncAllWorks<S>(deps: SyncAllDeps<S>): Promise<SyncAllResult> {
  const token = await deps.token();
  if (!token) return { signIn: true, message: undefined, failures: [] };
  const listed = await deps.listRepos();
  const deferred = deps.later?.();
  const later = deferred && listed.includes(deferred.root) ? deferred : undefined;
  // 自動の受信がいま触っている作品は最後へ
  const repos = later ? [...listed.filter((root) => root !== later.root), later.root] : listed;
  if (repos.length === 0)
    return {
      signIn: false,
      message: "GitHub とつないだ作品はありません",
      failures: [],
    };
  let received = 0;
  let sent = 0;
  let conflicts = 0;
  let withDeleted = 0;
  /** 状態を読めない作品（消した話があるか分からない。同期の画面から作者が選んで送る） */
  let unreadable = 0;
  let offline = 0;
  let stopped = false;
  /** 話を開いていたので次に回した作品 */
  const skipped: string[] = [];
  const failures: SyncAllFailure[] = [];
  const fail = (
    root: string,
    outcome: SyncOutcome,
    step: SyncAllFailure["step"],
  ) => {
    if (outcome.kind === "failed" && outcome.reason === "offline") offline += 1;
    failures.push({
      root,
      text:
        outcome.kind === "failed"
          ? nextAction(outcome.reason)
          : outcomeText(outcome),
      kind: failureKind(outcome),
      step,
    });
  };
  const attempt = async (
    root: string,
    step: SyncAllFailure["step"],
    run: () => Promise<SyncOutcome>,
  ): Promise<SyncOutcome> => {
    try {
      return await run();
    } catch (error) {
      deps.onError?.(root, step, error);
      return { kind: "failed", reason: fetchFailure(error) };
    }
  };
  for (const [index, root] of repos.entries()) {
    if (!deps.canRun()) {
      stopped = true;
      break;
    }
    if (later && root === later.root) {
      deps.onProgress?.({ index: index + 1, total: repos.length, root, step: "receive", waiting: true });
      await Promise.race([later.ready.catch(() => undefined), deps.cancelled ?? new Promise<void>(() => undefined)]);
      if (!deps.canRun()) {
        stopped = true;
        break;
      }
    }
    if (deps.skip?.(root)) {
      skipped.push(root);
      continue;
    }
    deps.onProgress?.({ index: index + 1, total: repos.length, root, step: "receive" });
    const incoming = await attempt(root, "receive", () =>
      deps.fetchOne(root, token),
    );
    if (incoming.kind === "conflicts") {
      conflicts += 1;
      continue;
    }
    if (incoming.kind !== "fetched" && incoming.kind !== "up_to_date") {
      fail(root, incoming, "receive");
      continue;
    }
    if (incoming.kind === "fetched") received += 1;
    if (!deps.canRun()) {
      stopped = true;
      break;
    }
    if (deps.skip?.(root)) {
      skipped.push(root);
      continue;
    }
    // 送る前の数え（書庫ぜんぶをたどる）も「送信」に含める
    deps.onProgress?.({ index: index + 1, total: repos.length, root, step: "send" });
    const counted = await deps.unsent(root).catch((): "unknown" => "unknown");
    if (counted === "unknown") {
      unreadable += 1;
      continue;
    }
    if (counted.deleted > 0) {
      withDeleted += 1;
      continue;
    }
    const outgoing = await attempt(root, "send", () =>
      deps.sendOne(root, token, counted.state),
    );
    if (outgoing.kind === "pushed") sent += 1;
    else if (outgoing.kind !== "nothing_to_push") fail(root, outgoing, "send");
  }
  const tail =
    (skipped.length > 0 ? `。開いていた作品（${skipped.join("・")}）は次の同期に回しました` : "") +
    (stopped ? "。残りの作品は止めました" : "");
  if (
    failures.length > 0 &&
    received === 0 &&
    sent === 0 &&
    conflicts === 0 &&
    withDeleted === 0 &&
    unreadable === 0
  ) {
    if (offline === failures.length)
      return {
        signIn: false,
        message: `通信できないので、前のままです${tail}`,
        failures,
      };
    const reasons = [...new Set(failures.map((failure) => failure.text))];
    return {
      signIn: false,
      message: `${reasons.length === 1 ? reasons[0] : `できなかった作品：${failures.length}`}${tail}`,
      failures,
    };
  }
  const parts: string[] = [];
  if (received > 0) parts.push(`受け取りました（${received}作品）`);
  if (sent > 0) parts.push(`送りました（${sent}作品）`);
  // 全部を次に回したなら、何も確かめていないので「新しい変更はありません」と言わない
  if (parts.length === 0 && conflicts === 0 && withDeleted === 0 && unreadable === 0 && skipped.length < repos.length)
    parts.push("新しい変更はありません");
  if (conflicts > 0)
    parts.push(
      `両方で書き換えた話がある作品は送っていません（${conflicts}作品）。「競合」の札を押して選んでください`,
    );
  if (withDeleted > 0)
    parts.push(
      `消した話がある作品は送っていません（${withDeleted}作品）。札を押して、同期の画面で確かめてから送ってください`,
    );
  if (unreadable > 0)
    parts.push(`状態を読めない作品は送っていません（${unreadable}作品）。札を押して、同期の画面から送ってください`);
  if (failures.length > 0) parts.push(`できなかった作品：${failures.length}`);
  const message = parts.join("。") + tail;
  return { signIn: false, message: message.startsWith("。") ? message.slice(1) : message, failures };
}
