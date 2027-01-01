import { describe, expect, it } from "vitest";
import { DEFAULT_MEMO_MARKERS } from "novel-ai-assistant/src/core/sceneMemo";
import { aboutChars, consultAiName, consultFailureText, renderConsultList, renderConsultParts } from "../src/app/consultPanel";
import { hardwareBackAction } from "../src/app/hardwareBack";
import { CONSULT_GROUND_PARTS, planConsult, type ConsultGroundPart } from "../src/platform/consult";

/** AIに相談の画面の中身（DOM なし） */
const item = (place: string, quote: string | undefined, question: string) => ({ at: 1, place, ...(quote ? { quote } : {}), question, reply: `${question}の答え` });

describe("やり取りの並び", () => {
  it("場所と選んだ所は、替わったときだけ出す。末はいまの話の名前", () => {
    const html = renderConsultList([item("第3話", "綱に", "一"), item("第3話", "綱に", "二"), item("第3話", undefined, "三"), item("第4話", "綱に", "四")], undefined, "第5話");
    expect(html.match(/<blockquote>/g)).toHaveLength(2);
    expect([...html.matchAll(/consult-place">([^<]+)/g)].map((match) => match[1])).toEqual(["第3話", "第4話", "第5話"]);
  });
  it("初めてなら、いまの話の名前だけ", () => {
    expect(renderConsultList([], undefined, "第4話")).toBe('<p class="consult-place">第4話</p>');
  });
  it("待っている問いと、答えの字は、そのままの字として出す（タグにしない）", () => {
    const html = renderConsultList([{ at: 1, place: "a", question: "<b>", reply: "<img src=x>" }], { question: "<i>", place: "a", quote: "<u>" }, "a");
    expect(html).not.toMatch(/<(b|i|u|img)[ >]/);
    expect(html).toContain("AI の回答を待っています");
  });
});

describe("送る物", () => {
  const input = {
    workTitle: "灯台守",
    placeLabel: "第4話",
    chapter: 4,
    text: "霧の中で、灯りが二つ見えた。",
    memoMarkers: DEFAULT_MEMO_MARKERS,
    question: "伝わる？",
    ground: { plot: "## テーマ\n家族", synopses: [{ chapter: 3, synopsis: "船が来た" }], materials: [], errors: [{ file: "chapter_synopses.json", message: "壊れ" }] },
    history: [],
  };
  const render = (include: ConsultGroundPart[], over = {}) =>
    renderConsultParts(planConsult({ ...input, ...over }), planConsult({ ...input, ...over, include }), new Set(include), input.ground.errors);

  it("在る物だけを並べ、外せるのは作品の材料だけ。外した物も字数ごと残し、合計は送る分だけ", () => {
    const html = render(["synopses"]);
    expect([...html.matchAll(/consult-part-name">([^<]+)/g)].map((match) => match[1])).toEqual(["この話の本文", "プロット", "前後の話のあらすじ", "質問", "AI への頼み方"]);
    expect([...html.matchAll(/data-consult-part="(\w+)"( checked)?/g)].map((match) => [match[1], !!match[2]])).toEqual([["plot", false], ["synopses", true]]);
    expect(html).toContain(aboutChars(planConsult({ ...input, include: ["synopses"] }).chars));
  });
  it("並べた字数の合計は、送る字の合計と同じ", () => {
    const html = render([...CONSULT_GROUND_PARTS]);
    const sum = [...html.matchAll(/consult-part-chars">([\d,]+)字/g)].reduce((total, match) => total + Number(match[1]!.replace(/,/g, "")), 0);
    expect(sum).toBe(planConsult(input).chars);
  });
  it("選んでいれば「選んだ所」。読めなかった物は黙って減らさず名前を出す", () => {
    const html = render([...CONSULT_GROUND_PARTS], { selection: "灯り" });
    expect(html).toContain("選択箇所");
    expect(html).not.toContain("この話の本文");
    expect(html).toContain("読み込めなかったため送信しない資料：chapter_synopses.json");
  });
});

describe("字数・AI の名前・失敗の訳", () => {
  it("約の数", () => {
    expect([aboutChars(24), aboutChars(3671), aboutChars(20049)]).toEqual(["約24字", "約3,700字", "約20,000字"]);
  });
  it("料金のかかる AI は有料と出す。手元の AI は宛先だけ", () => {
    expect(consultAiName({ displayName: "Claude（クラウド・有料）", local: false })).toBe("Claude（有料）");
    expect(consultAiName({ displayName: "Gemini（クラウド・無料枠あり）", local: false })).toBe("Gemini（無料枠あり・超えると有料）");
    expect(consultAiName({ displayName: "Ollama（mypc.ts.net）", local: true })).toBe("Ollama（mypc.ts.net）");
  });
  it("入りきらないときだけ、送る物を減らす道を足す", () => {
    expect(consultFailureText("この相談はモデルの文脈の上限を超えています")).toContain("［送信する内容］の選択を外すと");
    expect(consultFailureText("AI から回答がありませんでした")).toBe("AI から回答がありませんでした");
  });
});

describe("端末の［戻る］", () => {
  const doc = (...present: string[]) => ({ querySelector: (selector: string) => (present.includes(selector) ? {} : null), querySelectorAll: (selector: string) => (present.includes(selector) ? [{ getClientRects: () => [{}] }] : []) }) as unknown as Document;
  it("相談が出ていれば、話を離れずに相談を閉じる。窓が出ていれば窓が先", () => {
    expect(hardwareBackAction(doc(".consult:not([hidden])", ".appbar-back"), "#/episode/a/b")).toBe("consult");
    expect(hardwareBackAction(doc(".dialog-backdrop", ".consult:not([hidden])", ".appbar-back"), "#/episode/a/b")).toBe("dialog");
    expect(hardwareBackAction(doc(".consult:not([hidden])", ".own-kb", ".appbar-back"), "#/episode/a/b")).toBe("consult");
    expect(hardwareBackAction(doc(".own-kb", ".appbar-back"), "#/episode/a/b")).toBe("keyboard");
    expect(hardwareBackAction(doc(".appbar-back"), "#/episode/a/b")).toBe("back");
  });
});
