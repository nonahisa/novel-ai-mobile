import type { RittokuBridge } from "./rittoku";

/**
 * **変換のモデルの一覧と取り寄せ**（作者 2026-12-27「使い始めるときに落とす」。設計書 5.8）。
 *
 * - 取り寄せ先は Hugging Face の、作った人の置き場から直に（自分では配らない。作者の 12-24 の答えと同じ形）。版は決まったコミット
 * - 一覧は Rittoku IME v0.14.0 の `installer/部品の一覧.json` と同じ値（読み辞書は、エンジンが読まないので入れない）
 * - 落とすのも照らすのも端末の側（`RittokuPlugin.java`）。大きさと SHA-256 が合った物だけを置く。途中でやめても、済んだ物は残り、続きからになる
 */
export interface ModelFile {
  /** モデルの置き場からの道（`native/rittoku` が読む名前） */
  to: string;
  url: string;
  bytes: number;
  sha256: string;
}

const HOST = "https://huggingface.co/esehe";

export const RITTOKU_MODELS: readonly ModelFile[] = [
  {
    to: "Diphylleia-v1.1-flash/Diphylleia-v1.1-flash.manifest.json",
    url: `${HOST}/Diphylleia-v1.1-flash/resolve/aa1731051c93a7e09e7b607a5a4601ebead86936/Diphylleia-v1.1-flash.manifest.json`,
    bytes: 887,
    sha256: "61e102bd2f3b46f0a4a0e8a139f00654477cfbe6e75eb68624836a28ccf10ff4",
  },
  {
    to: "Diphylleia-v1.1-flash/Diphylleia-v1.1-flash.encoder.safetensors",
    url: `${HOST}/Diphylleia-v1.1-flash/resolve/aa1731051c93a7e09e7b607a5a4601ebead86936/Diphylleia-v1.1-flash.encoder.safetensors`,
    bytes: 14609946,
    sha256: "ed86884a348da74399112c7cbaa91323ca7aa246df10ab8a3bc95e00fe219094",
  },
  {
    to: "Diphylleia-v1.1-flash/Diphylleia-v1.1-flash.ar_step.safetensors",
    url: `${HOST}/Diphylleia-v1.1-flash/resolve/aa1731051c93a7e09e7b607a5a4601ebead86936/Diphylleia-v1.1-flash.ar_step.safetensors`,
    bytes: 2209448,
    sha256: "05502ea539838948b632ccaf6896f8b933c3be9b7c39c3ed0a24cfd569b927d7",
  },
  {
    to: "Diphylleia-v1.1-flash/Diphylleia-v1.1-flash.vocab.hex.tsv",
    url: `${HOST}/Diphylleia-v1.1-flash/resolve/aa1731051c93a7e09e7b607a5a4601ebead86936/Diphylleia-v1.1-flash.vocab.hex.tsv`,
    bytes: 95166,
    sha256: "5a15c688b99120c68e72d7cb47f056ca0a82081a1a25ff0649d8bf873f895072",
  },
  {
    to: "Diphylleia-v1.1-flash/config.json",
    url: `${HOST}/Diphylleia-v1.1-flash/resolve/aa1731051c93a7e09e7b607a5a4601ebead86936/config.json`,
    bytes: 113,
    sha256: "77e769be52fef61c8b4d2f09a35069106f3f141b0a7ac918af6abe3ac8799c1b",
  },
  {
    to: "analyzer/nid-ma-v2-600k-tb-packed/analyzer.manifest.json",
    url: `${HOST}/setsuna-ime-dict/resolve/a211a4a57a589eb3ef1404a4a4863c755702f1e3/nid-ma-v2-600k-tb-packed/analyzer.manifest.json`,
    bytes: 2664,
    sha256: "fd6268dbda447edfa20ef49274a1b82f161f6e8c5ab6341115a4ef9e1a2f1dc1",
  },
  {
    to: "analyzer/nid-ma-v2-600k-tb-packed/system.dic.zst",
    url: `${HOST}/setsuna-ime-dict/resolve/a211a4a57a589eb3ef1404a4a4863c755702f1e3/nid-ma-v2-600k-tb-packed/system.dic.zst`,
    bytes: 7148196,
    sha256: "b64e2ff1e4b2e894c260704c103444b0d57b43a829b8380311b2afd8e5d92f39",
  },
  {
    to: "Nandina-v1.0-tiny/Nandina-v1.0-tiny.manifest.json",
    url: `${HOST}/Nandina-v1.0-tiny/resolve/9d72bb674e085846caa8123b4f0073c2050b843b/Nandina-v1.0-tiny.manifest.json`,
    bytes: 3681,
    sha256: "1d6ab5d2e4b8e305a3492449d244d2891db00b9a2970363b5e1b0e9e8dda4b4f",
  },
  {
    to: "Nandina-v1.0-tiny/Nandina-v1.0-tiny.encoder.safetensors",
    url: `${HOST}/Nandina-v1.0-tiny/resolve/9d72bb674e085846caa8123b4f0073c2050b843b/Nandina-v1.0-tiny.encoder.safetensors`,
    bytes: 4065808,
    sha256: "ffa053b8e30f4a65ae46cf36b418e7c31959e5c09d00defac784b704a27684d4",
  },
  {
    to: "Nandina-v1.0-tiny/Nandina-v1.0-tiny.vocab.hex.tsv",
    url: `${HOST}/Nandina-v1.0-tiny/resolve/9d72bb674e085846caa8123b4f0073c2050b843b/Nandina-v1.0-tiny.vocab.hex.tsv`,
    bytes: 95166,
    sha256: "5a15c688b99120c68e72d7cb47f056ca0a82081a1a25ff0649d8bf873f895072",
  },
  {
    to: "Nandina-v1.0-tiny/config.json",
    url: `${HOST}/Nandina-v1.0-tiny/resolve/9d72bb674e085846caa8123b4f0073c2050b843b/config.json`,
    bytes: 109,
    sha256: "43a49d7f6657dccc756734741dacb96065a3df3f17ad1f453a90cfac6cd288aa",
  },
];

export const MODELS_BYTES = RITTOKU_MODELS.reduce((sum, file) => sum + file.bytes, 0);

/** まだ端末に無い（大きさの違う）モデル */
export async function missingModels(bridge: RittokuBridge): Promise<ModelFile[]> {
  const { sizes } = await bridge.modelSizes({ paths: RITTOKU_MODELS.map((file) => file.to) });
  return RITTOKU_MODELS.filter((file, i) => sizes[i] !== file.bytes);
}

/** 足りない物だけを1つずつ取り寄せる。`progress` は、全体のうち済んだバイト。1つでも失敗したら投げる（済んだ物は残る） */
export async function fetchModels(bridge: RittokuBridge, progress: (done: number) => void): Promise<void> {
  const missing = await missingModels(bridge);
  let done = MODELS_BYTES - missing.reduce((sum, file) => sum + file.bytes, 0);
  progress(done);
  for (const file of missing) {
    await bridge.fetchModel(file);
    done += file.bytes;
    progress(done);
  }
}
