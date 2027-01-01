import { Capacitor, CapacitorHttp, registerPlugin, type HttpOptions, type HttpResponse } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import type { GitHttpRequest, GitHttpResponse, HttpClient } from "isomorphic-git";
import { base64ToBytes } from "./capacitorFileStore";

/**
 * isomorphic-git に渡す通信の口（段0の試作。設計書 6章）。
 *
 * GitHub の git の口（`https://github.com/…/info/refs` など）は CORS を許していないので、
 * WebView の `fetch` からは届かない。端末の側の通信（`CapacitorHttp`）で投げる
 * （AI への通信と同じ理由。`fetchTimeouts.ts`）。
 *
 * ## 送る本文は文字だけ
 *
 * `CapacitorHttp` は本文を「文字」か「JSON」でしか受け取らない。取得（clone・fetch）で
 * 送るのは「この版が欲しい」という ASCII の行だけなので、文字のまま送れる。
 * **送信（push）は版の中身（圧縮した2進のデータ）を送るので、この口では送れない。**
 * 0x80 以上のバイトが混じったら、壊して送らずに止める（`GitBinaryBodyError`）。
 * 送信の道は、送信を試すときに別に作る（設計書 6章の【確かめる】）。
 */

export class GitBinaryBodyError extends Error {
  constructor() {
    super("この通信の口は、2進のデータ（git の送信）を送れません");
    this.name = "GitBinaryBodyError";
  }
}

async function collect(body: AsyncIterableIterator<Uint8Array> | undefined): Promise<Uint8Array | undefined> {
  if (!body) return undefined;
  const chunks: Uint8Array[] = [];
  for await (const chunk of body) chunks.push(chunk);
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

/** ASCII だけなら文字にする。それ以外は送れない */
export function asciiBody(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) {
    if (byte >= 0x80) throw new GitBinaryBodyError();
    text += String.fromCharCode(byte);
  }
  return text;
}

async function* once(bytes: Uint8Array): AsyncIterableIterator<Uint8Array> {
  yield bytes;
}

/**
 * 通信の時間切れ（2026-12-05 iPad の［全体同期］が終わらなかった。引継ぎ書 261章）。前は付けておらず、答えが来ないと端末の決まりの
 * 時間まで待っていた。つなぐまで30秒、届くのが止まってから2分で諦める（取得の pack が大きくても、届き続けていれば切れない）
 */
export const GIT_CONNECT_TIMEOUT_MS = 30_000;
export const GIT_READ_TIMEOUT_MS = 120_000;

/**
 * 端末の側の答えの本文をバイトに戻す。
 *
 * **失敗の答え（4xx・5xx）は、Android では base64 でなく素の文字で届く**（Capacitor の `HttpRequestHandler.readData` は
 * 失敗の流れ〔getErrorStream〕を `readStreamAsString` で読み、`responseType` を見ない）。前はそれも atob に渡していて、
 * 「Failed to execute 'atob'」で止まり、GitHub が何番で断ったのかが消えていた（2026-12-13 AQUOS。引継ぎ書 324章）。
 * 失敗の答えは、base64 として読めればそれを、読めなければ文字のまま UTF-8 にして git へ渡す（git が番号つきの HttpError にする）。
 * 成功の答えが読めないときは、番号と頭の字を添えて止める
 */
export function nativeBodyBytes(data: unknown, status: number): Uint8Array {
  if (typeof data !== "string") return new Uint8Array(0);
  try {
    return base64ToBytes(data);
  } catch (error) {
    if (status >= 400) return new TextEncoder().encode(data);
    const head = data.slice(0, 80).replace(/\s+/g, " ");
    throw new Error(`GitHub の応答（${status}）を2進として読み込めませんでした：${head}`, { cause: error });
  }
}

export type NativeHttpRequest =(options: HttpOptions) => Promise<HttpResponse>;

/**
 * 取得の本体（`git-upload-pack` への POST。答えは pack で、数十MB になる）を、端末の側で一時のファイルへ流して受ける口。
 *
 * 2026-12-13 AQUOS：`CapacitorHttp` は答えを丸ごと base64 の字にして橋を渡すので、34MB の pack で端末の側が
 * 「Failed to allocate a 47333664 byte allocation」（256MB の上限）で落ち、その失敗は JS へ返らず、取り寄せが止まったままになった
 * （Capacitor は Exception しか拾わず、OutOfMemoryError は Error。引継ぎ書 327章）。
 * Android は自前の口（`android/.../GitHttpPlugin.java`）でファイルへ流し、ここで1MBずつ読む。口が無い端末（iOS）は今までどおり
 */
export interface NativeGitStream {
  post(options: { url: string; headers: Record<string, string>; data: string; connectTimeout: number; readTimeout: number }): Promise<{
    status: number;
    url: string;
    headers: Record<string, string>;
    /** 一時のファイル（キャッシュの置き場からの道） */
    path: string;
    size: number;
  }>;
  read(path: string, offset: number, length: number): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
}

/** 一時のファイルを1回に読む大きさ（3の倍数。base64 で 1MB） */
export const STREAM_PART_BYTES = 3 * 256 * 1024;

async function* streamed(stream: NativeGitStream, path: string, size: number): AsyncIterableIterator<Uint8Array> {
  try {
    for (let at = 0; at < size; ) {
      const part = await stream.read(path, at, Math.min(STREAM_PART_BYTES, size - at));
      if (part.length === 0) throw new Error(`取得した内容を読み込めませんでした（${at}/${size}）`);
      yield part;
      at += part.length;
    }
  } finally {
    await stream.remove(path).catch(() => undefined);
  }
}

interface GitHttpNativePlugin {
  post(options: { url: string; headers: Record<string, string>; data: string; connectTimeout: number; readTimeout: number }): Promise<{
    status: number;
    url: string;
    headers: Record<string, string>;
    path: string;
    size: number;
  }>;
}

/** Android の自前の口。無い端末では undefined */
export function deviceGitStream(): NativeGitStream | undefined {
  if (!Capacitor.isPluginAvailable("GitHttp")) return undefined;
  const plugin = registerPlugin<GitHttpNativePlugin>("GitHttp");
  return {
    post: (options) => plugin.post(options),
    async read(path, offset, length) {
      const { data } = await Filesystem.readFile({ path, directory: Directory.Cache, offset, length });
      return typeof data === "string" ? base64ToBytes(data) : new Uint8Array(await data.arrayBuffer());
    },
    async remove(path) {
      await Filesystem.deleteFile({ path, directory: Directory.Cache });
    },
  };
}

/** 端末の側で投げる。`request`・`stream` はテストで差し替える */
export function createNativeGitHttp(
  request: NativeHttpRequest = (options) => CapacitorHttp.request(options),
  stream: NativeGitStream | undefined = undefined
): HttpClient {
  return {
    async request(req: GitHttpRequest): Promise<GitHttpResponse> {
      const body = await collect(req.body);
      if (stream && (req.method ?? "GET").toUpperCase() === "POST") {
        const answer = await stream.post({
          url: req.url,
          headers: req.headers ?? {},
          data: body && body.length > 0 ? asciiBody(body) : "",
          connectTimeout: GIT_CONNECT_TIMEOUT_MS,
          readTimeout: GIT_READ_TIMEOUT_MS,
        });
        const headers: Record<string, string> = {};
        for (const [key, value] of Object.entries(answer.headers ?? {})) headers[key.toLowerCase()] = value;
        return {
          url: answer.url || req.url,
          method: "POST",
          statusCode: answer.status,
          statusMessage: String(answer.status),
          headers,
          body: streamed(stream, answer.path, answer.size),
        };
      }
      const answer = await request({
        url: req.url,
        method: req.method ?? "GET",
        headers: req.headers ?? {},
        data: body && body.length > 0 ? asciiBody(body) : undefined,
        // 2進のまま受け取る（端末の側は base64 の文字にして返す）
        responseType: "arraybuffer",
        connectTimeout: GIT_CONNECT_TIMEOUT_MS,
        readTimeout: GIT_READ_TIMEOUT_MS,
      });
      const bytes = nativeBodyBytes(answer.data, answer.status);
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(answer.headers ?? {})) headers[key.toLowerCase()] = value;
      return {
        url: answer.url || req.url,
        method: req.method ?? "GET",
        statusCode: answer.status,
        statusMessage: String(answer.status),
        headers,
        body: once(bytes),
      };
    },
  };
}

/** 端末では端末の側の口。パソコンのブラウザでは、ふつうの fetch（GitHub には CORS で断られる） */
export async function gitHttp(): Promise<HttpClient> {
  if (Capacitor.isNativePlatform()) return createNativeGitHttp(undefined, deviceGitStream());
  return (await import("isomorphic-git/http/web")).default;
}
