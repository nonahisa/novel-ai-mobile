import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** 用語の色を付けた欄のカーソルの色（引継ぎ書 381章）。iOS は手元で動かせないので、効く順を字で押さえる */
const css = readFileSync("src/style.css", "utf8").replace(/\r\n/g, "\n");
const at = (text: string) => {
  expect(css.split(text), text).toHaveLength(2);
  return css.indexOf(text);
};

test("iOS だけカーソルの色を端末に任せ、縦書きでこちらの印を出すあいだは、そのあとの決まりで隠す", () => {
  const usual = at(".ms-editor-wrap .ms-editor-over {\n  position: absolute;");
  const ios = at("@supports (-webkit-touch-callout: none) {\n  .ms-editor-wrap .ms-editor-over {\n    caret-color: auto;\n  }\n}");
  const own = at(".ms-editor-wrap .ms-editor-over.own-caret-shown {\n  caret-color: transparent;");
  expect(usual).toBeLessThan(ios);
  expect(ios).toBeLessThan(own);
  // ほかの端末は、色を決めたまま（字が透明なので、決めないとカーソルも消える）
  expect(css.slice(usual, css.indexOf("}", usual))).toContain("caret-color: var(--ink);");
  // iOS の外で auto にしない
  expect(css.split("caret-color: auto")).toHaveLength(2);
});
