import { expect, test } from "vitest";
import { storyText } from "../src/platform/sameStory";

const files = (value: Record<string, string>) => new Map(Object.entries(value));
const of = (head: Record<string, string>, theirs: Record<string, string>, noted?: string) =>
  storyText([...new Set([...Object.keys(head), ...Object.keys(theirs)])], files(head), files(theirs), noted);

test("同じ中身の2つの片方だけが変わった：変わったほうの中身の、1つの話とみなす", () => {
  expect(of({ a: "い", b: "い" }, { a: "ろ", b: "い" })).toEqual({ was: "い", now: "ろ" });
  expect(of({ a: "い", b: "い", c: "い" }, { a: "ろ", b: "い", c: "ろ" })).toEqual({ was: "い", now: "ろ" });
});

test("もう在る話の別の書き方が、前と同じ中身か、どれも同じ中身で増えた：1つの話とみなす", () => {
  expect(of({ a: "い" }, { a: "い", b: "い" })).toEqual({ was: "い", now: "い" });
  expect(of({ a: "い" }, { a: "ろ", b: "い" })).toEqual({ was: "い", now: "ろ" });
  expect(of({ a: "い" }, { a: "ろ", b: "ろ" })).toEqual({ was: "い", now: "ろ" });
});

test("もともと違う・増えたほうだけが違う・別々に変わった・片方が消された：1つの話とみなさない", () => {
  expect(of({ a: "い", b: "ろ" }, { a: "は", b: "ろ" })).toBeUndefined();
  expect(of({ a: "い" }, { a: "い", b: "ろ" })).toBeUndefined();
  expect(of({ a: "い" }, { a: "ろ", b: "は" })).toBeUndefined();
  expect(of({ a: "い", b: "い" }, { a: "ろ", b: "は" })).toBeUndefined();
  expect(of({ a: "い", b: "い" }, { a: "ろ" })).toBeUndefined();
  expect(of({ a: "い" }, { b: "い" })).toBeUndefined();
});

test("前の回に1つの話と控えた組：古いほうがそのままでも、そろえられても、もう一度変わっても、続けて1つの話", () => {
  expect(of({ a: "ろ", b: "い" }, { a: "は", b: "い" }, "ろ")).toEqual({ was: "ろ", now: "は" });
  expect(of({ a: "ろ", b: "い" }, { a: "ろ", b: "ろ" }, "ろ")).toEqual({ was: "ろ", now: "ろ" });
  expect(of({ a: "ろ", b: "い" }, { a: "は", b: "ろ" }, "ろ")).toEqual({ was: "ろ", now: "は" });
  expect(of({ a: "ろ", b: "い" }, { a: "い", b: "い" }, "ろ")).toEqual({ was: "ろ", now: "い" });
  // 新しいほうが消されても、古い中身へは戻さない
  expect(of({ a: "ろ", b: "い" }, { b: "い" }, "ろ")).toEqual({ was: "ろ", now: "ろ" });
  expect(of({ a: "ろ", b: "い" }, { a: "は", b: "に" }, "ろ")).toBeUndefined();
  // 古いほうだけが別に直った。新しいほうの続きではない
  expect(of({ a: "ろ", b: "い" }, { a: "ろ", b: "は" }, "ろ")).toBeUndefined();
  expect(of({ a: "ろ", b: "い" }, {}, "ろ")).toBeUndefined();
});
