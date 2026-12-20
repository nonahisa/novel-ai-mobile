import { describe, expect, it } from "vitest";
import { unzoomedPx } from "../src/app/mirrorFont";

describe("unzoomedPx（写しの字の大きさから、端末の倍率の2度掛けを取る）", () => {
  it("倍率が無ければ書き直さない", () => {
    expect(unzoomedPx(16, 16)).toBeUndefined();
    expect(unzoomedPx(16, 16.005)).toBeUndefined();
  });
  it("0.85倍の端末：23.8px の欄の写しが 20.23px になったら、28px と書く（掛かると 23.8px）", () => {
    const px = unzoomedPx(23.8, 20.23)!;
    expect(px).toBeCloseTo(28, 5);
    expect(px * 0.85).toBeCloseTo(23.8, 5);
  });
  it("大きくする端末（1.3倍）でも同じ", () => {
    expect(unzoomedPx(20.8, 27.04)! * 1.3).toBeCloseTo(20.8, 5);
  });
  it("行の高さが normal（数でない）なら触らない", () => {
    expect(unzoomedPx(Number.NaN, Number.NaN)).toBeUndefined();
  });
});
