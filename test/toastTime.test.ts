import { describe, expect, it } from "vitest";
import { toastTime } from "../src/app/toastTime";

describe("知らせの1行を出しておく長さ", () => {
  it("短い文は2.8秒のまま", () => {
    expect(toastTime("採りました")).toBe(2_800);
    expect(toastTime("あ".repeat(28))).toBe(2_800);
  });
  it("長い文は字数に合わせて延ばし、10秒を越えない", () => {
    expect(toastTime("あ".repeat(60))).toBe(6_000);
    expect(toastTime("あ".repeat(300))).toBe(10_000);
  });
});
