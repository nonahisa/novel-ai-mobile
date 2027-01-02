import { expect, test } from "vitest";
import { leaveNotice, takeNotice } from "../src/app/arrivalNotice";

test("預けた知らせは、移った先の画面で1度だけ出る", () => {
  leaveNotice("#/materials/a", "まとめました");
  expect(takeNotice("#/materials/a")).toBe("まとめました");
  expect(takeNotice("#/materials/a")).toBeUndefined();
});

test("ほかの画面へ移ったら捨てる。あとで同じ画面を開いても出ない", () => {
  leaveNotice("#/materials/a", "まとめました");
  expect(takeNotice("#/works")).toBeUndefined();
  expect(takeNotice("#/materials/a")).toBeUndefined();
});

test("知らせの無い移りでは、前に預けた文も捨てる", () => {
  leaveNotice("#/materials/a", "まとめました");
  leaveNotice("#/materials/a", undefined);
  expect(takeNotice("#/materials/a")).toBeUndefined();
});
