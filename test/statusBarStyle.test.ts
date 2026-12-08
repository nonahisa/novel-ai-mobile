import { describe, expect, it } from "vitest";
import { Style } from "@capacitor/status-bar";
import { statusBarStyleFor } from "../src/platform/statusBarStyle";

/** 上の状態バーの字の色を、アプリの明るさに合わせる（2026-12-08 AQUOS。端末が暗くアプリが明るいと白い字が読めなかった） */
describe("statusBarStyleFor", () => {
  it("暗いなら明るい字、明るいなら暗い字、端末の設定なら端末に任せる", () => {
    expect(statusBarStyleFor("dark")).toBe(Style.Dark);
    expect(statusBarStyleFor("light")).toBe(Style.Light);
    expect(statusBarStyleFor("system")).toBe(Style.Default);
  });
});
