import type { DeviceCode } from "./githubDeviceFlow";
import type { SecretVault } from "./secretVault";

/**
 * 待っている途中の GitHub のサインイン（コードを出してから、許されるまで）を覚えておく。
 *
 * 2026-12-13 AQUOS：作者が GitHub Mobile とブラウザでコードを入れているあいだに、端末のメモリーが足りなくなって
 * アプリの WebView の描き手が落ち（19:10:52）、アプリへ戻った瞬間にアプリごと作り直された（19:11:23。Capacitor は
 * `onRenderProcessGone` で false を返すので、Android がプロセスを止める）。待ちは手元の変数にしか無かったので消え、
 * 「戻ってもサインインになっていない」になった（引継ぎ書 326章）。
 * コードを出したら、ここへ書いておき、アプリが作り直されても続きから待つ。
 *
 * 置き場は端末の鍵の置き場（device_code は、許されたあとの合言葉と引き換えられるので、ふつうの覚えに置かない）。
 * 許された・断られた・期限切れ・［やめる］で消す
 */

export const GITHUB_PENDING_SECRET = "github.pendingDevice";

/** 期限の残りがこれより短ければ、続きから待たない（すぐ切れるコードを見せない） */
export const PENDING_MIN_LEFT_MS = 10_000;

export interface PendingSignIn {
  code: DeviceCode;
  /** 取り寄せの画面の［サインイン］から来た（許されたら取り寄せの一覧へ戻る） */
  start: boolean;
}

export type PendingStore = Pick<SecretVault, "get" | "set" | "remove">;

export function encodePending(pending: PendingSignIn): string {
  return JSON.stringify({ ...pending.code, start: pending.start });
}

/** 読めない・期限が近い・切れたものは「無い」 */
export function decodePending(text: string | undefined, now: number): PendingSignIn | undefined {
  if (!text) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null) return undefined;
  const d = data as Record<string, unknown>;
  if (typeof d.deviceCode !== "string" || d.deviceCode === "") return undefined;
  if (typeof d.userCode !== "string" || typeof d.verificationUri !== "string") return undefined;
  if (typeof d.expiresAt !== "number" || typeof d.intervalMs !== "number") return undefined;
  if (d.expiresAt - now < PENDING_MIN_LEFT_MS) return undefined;
  return {
    code: { deviceCode: d.deviceCode, userCode: d.userCode, verificationUri: d.verificationUri, expiresAt: d.expiresAt, intervalMs: d.intervalMs },
    start: d.start === true,
  };
}

export async function readPending(store: PendingStore, now: number): Promise<PendingSignIn | undefined> {
  try {
    return decodePending(await store.get(GITHUB_PENDING_SECRET), now);
  } catch {
    return undefined;
  }
}

export async function writePending(store: PendingStore, pending: PendingSignIn): Promise<void> {
  // 書けなくても、いまの待ちは続ける（作り直されたときに続きから待てないだけ）
  await store.set(GITHUB_PENDING_SECRET, encodePending(pending)).catch(() => undefined);
}

export async function clearPending(store: PendingStore): Promise<void> {
  await store.remove(GITHUB_PENDING_SECRET).catch(() => undefined);
}

/** ブラウザ（E2E・パソコンでの試し）では、作り直し（読み込み直し）でも消えないよう localStorage に置く */
export function localPendingStore(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">): PendingStore {
  const key = `novelai.${GITHUB_PENDING_SECRET}`;
  return {
    get: async (name) => (name === GITHUB_PENDING_SECRET ? (storage.getItem(key) ?? undefined) : undefined),
    set: async (name, value) => {
      if (name === GITHUB_PENDING_SECRET) storage.setItem(key, value);
    },
    remove: async (name) => {
      if (name === GITHUB_PENDING_SECRET) storage.removeItem(key);
    },
  };
}
