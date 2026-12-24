/**
 * **`crypto.randomUUID` の無い WebView の備え**（`main.ts` が最初に読む）。
 *
 * iOS の最低は 15.0 だが、WebView にこの命令が入ったのは 15.4 からで、無いと、`.git` への書き込み（取り寄せ・受信・送信）も、話を開いて
 * 最初の保存の退避（本体の部品 `randomUuid`）も失敗する。使う所ごとに備えると漏れるので、起動の頭で1度だけ補う。
 * `getRandomValues` は、どの端末にも在る
 */
export function installRandomUuid(target: Crypto = globalThis.crypto): void {
  if (typeof target.randomUUID === "function") return;
  const randomUUID = (): `${string}-${string}-${string}-${string}-${string}` => {
    const bytes = target.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  Object.defineProperty(target, "randomUUID", { value: randomUUID, configurable: true });
}
installRandomUuid();
