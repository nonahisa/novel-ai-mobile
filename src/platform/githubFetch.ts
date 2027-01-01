/**
 * **GitHub の API へ投げる `fetch` に、時間切れを付ける**（2027-01-01。引継ぎ書 403章）。
 *
 * 受信（`gitHttp.ts`）には前から時間切れがあるが、送信・リポジトリ作り・招待の読み取りには無かった。答えが返らないと待ち続け、その作品は
 * アプリを起こし直すまで「同期しています」のまま、つなぐ口はほかの作品でも使えないままになる。
 *
 * - 切ったときは `fetch` が断るので、呼ぶ側では「通信できない」と同じ扱い（途中で電波が切れたのと同じ道。新しい失敗の形を作らない）
 * - 答えの本文を読むあいだも同じ時計で切る
 * - 送る本文が大きいほど長く待つ（遅い回線で送っている途中を切らない）
 */
export const GITHUB_WAIT_MS = 120_000;
/** 送る本文は、1秒に10KBは進むとみる */
const BYTES_PER_MS = 10;

export function githubWaitMs(body: unknown): number {
  return GITHUB_WAIT_MS + Math.ceil((typeof body === "string" ? body.length : 0) / BYTES_PER_MS);
}

export function githubFetch(url: string | URL | Request, init: RequestInit = {}, send: typeof fetch = globalThis.fetch): Promise<Response> {
  // `AbortSignal.timeout` は iOS 15 の WebView に無い。答えのあとに切っても何も起きないので、時計は止めない
  const stop = new AbortController();
  setTimeout(() => stop.abort(), githubWaitMs(init.body));
  return send(url, { ...init, signal: stop.signal });
}
