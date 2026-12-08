import { describe, expect, it } from "vitest";
import { SystemBarsStyle } from "@capacitor/core";
import { barStyleFor } from "../src/platform/statusBarStyle";

/**
 * 上と下の帯の印の色を、アプリの明るさに合わせる（2026-12-08 AQUOS。端末が暗くアプリが明るいと白い字が読めなかった）。
 * アプリが帯の下まで描いているときだけ合わせる（描かない端末では帯の地が端末の明るさのまま。引継ぎ書 275章）
 */
describe("barStyleFor", () => {
  it("帯の下まで描いているとき：暗いなら明るい印、明るいなら暗い印、端末の設定なら端末に任せる", () => {
    expect(barStyleFor("dark", true)).toBe(SystemBarsStyle.Dark);
    expect(barStyleFor("light", true)).toBe(SystemBarsStyle.Light);
    expect(barStyleFor("system", true)).toBe(SystemBarsStyle.Default);
  });
  it("帯の下まで描いていないとき（WebView が古い端末）：いつも端末に任せる", () => {
    expect(barStyleFor("dark", false)).toBe(SystemBarsStyle.Default);
    expect(barStyleFor("light", false)).toBe(SystemBarsStyle.Default);
  });
});
