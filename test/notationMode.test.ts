import { describe, expect, it } from "vitest";
import { tokenizeComposed } from "../src/app/composedText";
import { applyRuby, rubyPlan, toggleEmphasis } from "../src/app/manuscriptTools";

/**
 * **記法はファイルの名前で決める**（本体の `notationModeFor`・`rubyNotationFor` と同じ。本体の作者の裁定 2026-09-15）。
 * `.txt` は投稿サイトの書き方（`｜漢字《かんじ》`・`《《語》》`）、`.md` だけが拡張機能の書き方（`{漢字|かんじ}`・`{{語}}`）。
 * 0.1.44 から 0.2.15 までのモバイル版は、`.txt` にも `{漢字|かんじ}` を書いていた（投稿サイトへ貼ると波括弧のまま出る）
 */

const join = (text: string) =>
  tokenizeComposed(text, "site")
    .map((t) => (t.kind === "text" ? t.text : t.src))
    .join("");

describe("投稿サイトの書き方（.txt）の塊", () => {
  it("縦線ありのルビ・縦線なしのルビ・傍点を塊にする。本文は1字も落とさない", () => {
    const text = "｜吾輩《わがはい》は猫《ねこ》である。《《頓と》》見当がつかぬ。";
    const tokens = tokenizeComposed(text, "site");
    expect(tokens.filter((t) => t.kind !== "text").map((t) => [t.kind, t.kind === "ruby" ? `${t.base}/${t.reading}` : t.kind === "emphasis" ? t.inner : ""])).toEqual([
      ["ruby", "吾輩/わがはい"],
      ["ruby", "猫/ねこ"],
      ["emphasis", "頓と"],
    ]);
    expect(join(text)).toBe(text);
  });

  it("読みの空のルビは塊にしない。拡張機能の書き方は .txt では地の字", () => {
    const text = "｜漢字《》と{漢字|かんじ}と{{語}}";
    expect(tokenizeComposed(text, "site").every((t) => t.kind === "text")).toBe(true);
    expect(join(text)).toBe(text);
  });

  it("拡張機能の書き方（既定）は、いままでどおり", () => {
    expect(tokenizeComposed("{漢字|かんじ}{{語}}").map((t) => t.kind)).toEqual(["ruby", "emphasis"]);
    expect(tokenizeComposed("｜漢字《かんじ》").every((t) => t.kind === "text")).toBe(true);
  });
});

describe("道具帯の［ルビ］［傍点］（.txt）", () => {
  it("新しく振るルビは ｜漢字《かんじ》", () => {
    const text = "吾輩は猫である";
    const plan = rubyPlan(text, 0, 2, "site");
    expect(plan.kind).toBe("new");
    if (plan.kind === "none") return;
    const result = applyRuby(text, plan, "わがはい", "site");
    expect(result).toMatchObject({ ok: true, edit: { text: "｜吾輩《わがはい》は猫である" } });
  });

  it("振ってあるルビ（縦線なしも）を直すと、縦線ありで書く。読みを空にすると外す", () => {
    const text = "猫《ねこ》がいる";
    const plan = rubyPlan(text, 1, 1, "site");
    expect(plan.kind).toBe("edit");
    if (plan.kind === "none") return;
    expect(applyRuby(text, plan, "ねこさん", "site")).toMatchObject({ ok: true, edit: { text: "｜猫《ねこさん》がいる" } });
    expect(applyRuby(text, plan, "", "site")).toMatchObject({ ok: true, edit: { text: "猫がいる" } });
  });

  it("傍点は 《《語》》。付いている所で押すと外す", () => {
    expect(toggleEmphasis("頓と見当", 0, 2, "site")).toMatchObject({ ok: true, edit: { text: "《《頓と》》見当" } });
    expect(toggleEmphasis("《《頓と》》見当", 3, 3, "site")).toMatchObject({ ok: true, edit: { text: "頓と見当" } });
  });

  it("読みや親の字に記法の字（《 》 ｜）は使えない", () => {
    const plan = rubyPlan("吾輩", 0, 2, "site");
    if (plan.kind === "none") throw new Error("振れるはず");
    expect(applyRuby("吾輩", plan, "わが《はい", "site")).toMatchObject({ ok: false });
    expect(rubyPlan("吾《輩", 0, 3, "site").kind).toBe("none");
  });

  it(".md（既定）は、いままでどおり {漢字|かんじ}", () => {
    const plan = rubyPlan("吾輩", 0, 2);
    if (plan.kind === "none") throw new Error("振れるはず");
    expect(applyRuby("吾輩", plan, "わがはい")).toMatchObject({ ok: true, edit: { text: "{吾輩|わがはい}" } });
  });
});
