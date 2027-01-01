import { describe, expect, it } from "vitest";
import { androidVoiceChoices } from "../src/platform/speech";

/**
 * **Android の声の見出し**（2026-12-06 作者の答え「見出しを付けてください」。母艦経由）。AQUOS の声は「ja-jp-x-htm-local」の
 * ような端末の中の名前のまま並び、どれがどの声か分からなかった。同じ声の「端末の中」と「ネットが要る」は同じ番号にそろえる。
 * 女声・男声は名前からは確かめられないので、作者が聞いて分かった声だけ表に足す（`ANDROID_VOICE_KINDS`）。選んだ声の覚えは今までどおり名前（id）
 */
const raw = (name: string, network = false) => ({ name, network, quality: 300 });

describe("Android の声の見出し", () => {
  it("同じ声の端末の中・ネットが要るを同じ番号にし、名前の順で番号を振る。言語の既定の声は「日本語の既定の声」", () => {
    const rows = androidVoiceChoices([
      raw("ja-JP-language"),
      raw("ja-jp-x-htm-local"),
      raw("ja-jp-x-htm-network", true),
      raw("ja-jp-x-jab-local"),
      raw("ja-jp-x-jab-network", true),
      raw("ja-jp-x-jac-local"),
      raw("ja-jp-x-jac-network", true),
      raw("ja-jp-x-jad-local"),
      raw("ja-jp-x-zzz-local"),
    ]);
    expect(rows.map((row) => row.label)).toEqual([
      "日本語の既定の声",
      "女声1（端末に保存済み）",
      "女声1（インターネット接続が必要）",
      "女声2（端末に保存済み）",
      "女声2（インターネット接続が必要）",
      "男声1（端末に保存済み）",
      "男声1（インターネット接続が必要）",
      "男声2（端末に保存済み）",
      // まだ聞いていない声
      "声1（端末に保存済み）",
    ]);
    // 覚えるのは今までどおり端末の名前
    expect(rows.map((row) => row.id)).toEqual(["ja-JP-language", "ja-jp-x-htm-local", "ja-jp-x-htm-network", "ja-jp-x-jab-local", "ja-jp-x-jab-network", "ja-jp-x-jac-local", "ja-jp-x-jac-network", "ja-jp-x-jad-local", "ja-jp-x-zzz-local"]);
  });

  it("形の違う名前はそのまま出す（読めない名前に番号を振らない）", () => {
    expect(androidVoiceChoices([raw("Samsung Japanese"), raw("ja-jp-x-jad-network", true)]).map((row) => row.label)).toEqual([
      "Samsung Japanese",
      "男声1（インターネット接続が必要）",
    ]);
  });
});
