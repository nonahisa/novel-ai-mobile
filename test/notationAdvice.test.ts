import { describe, expect, it } from "vitest";
import { adviseNotation, describeNotationAdvice, notationAdviceExcerptChars, notationAdviceMaterial } from "../src/platform/notationAdvice";
import type { ModelCall } from "../src/platform/typoCheck";
import type { NotationVariantGroup } from "../src/shared";

const at = (lineText: string, line: number) => ({ filePath: "works/灯台守_確認用/本文/第1話.txt", line, lineText, column: 0 });
const GROUP: NotationVariantGroup = {
  kind: "kana_kanji",
  key: "よい",
  label: "良い ↔ よい",
  forms: [
    { surface: "良い", occurrences: [at("　良い朝だ。", 1), at("「良い天気」", 2), at("良い、と思った。", 3), at("四つめの良い", 4)] },
    { surface: "よい", occurrences: [at(`　${"あ".repeat(90)}よい`, 5)] },
  ],
};

describe("表記ゆれの助言の材料", () => {
  it("書き方ごとに数と、出てくる行を3つまで・1行80字まで（本文全体は入れない）", () => {
    const material = notationAdviceMaterial(GROUP);
    expect(material.label).toBe("良い ↔ よい");
    expect(material.forms[0]).toEqual({ surface: "良い", count: 4, excerpts: ["良い朝だ。", "「良い天気」", "良い、と思った。"] });
    expect(material.forms[1]!.count).toBe(1);
    expect([...material.forms[1]!.excerpts[0]!].length).toBe(80);
    expect(notationAdviceExcerptChars(material)).toBe(5 + 6 + 8 + 80);
  });
});

describe("表記ゆれの助言を訊く", () => {
  const answer = (json: object): ModelCall => async () => JSON.stringify(json);

  it("1回だけ訊き、選択肢の中の答えを返す。頼みには組の行が入り、選択肢を縛る形を渡す", async () => {
    const sent: Parameters<ModelCall>[0][] = [];
    const call: ModelCall = async (request) => {
      sent.push(request);
      return JSON.stringify({ choice: "よい", reason: "地の文はひらがなに揃っている" });
    };
    const result = await adviseNotation(notationAdviceMaterial(GROUP), "灯台守の手紙_確認用", call);
    expect(result).toEqual({ kind: "answered", advice: { choice: "よい", noUnify: false, reason: "地の文はひらがなに揃っている" } });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.user).toContain("良い朝だ。");
    expect(sent[0]!.user).not.toContain("四つめの良い");
    expect(JSON.stringify(sent[0]!.schema)).toContain("よい");
  });

  it("選択肢に無い書き方は読まない（AI の字を出さない）。形の違う答えも同じ", async () => {
    expect(await adviseNotation(notationAdviceMaterial(GROUP), "", answer({ choice: "宜しい", reason: "古風" }))).toEqual({ kind: "unreadable" });
    expect(await adviseNotation(notationAdviceMaterial(GROUP), "", async () => "わかりません")).toEqual({ kind: "unreadable" });
  });

  it("訊けなかった・中止を混ぜない", async () => {
    const failing: ModelCall = async () => {
      throw new Error("鍵が違います");
    };
    expect(await adviseNotation(notationAdviceMaterial(GROUP), "", failing)).toEqual({ kind: "failed", reason: "鍵が違います" });
    const abort = new AbortController();
    const slow: ModelCall = async ({ signal }) =>
      new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const pending = adviseNotation(notationAdviceMaterial(GROUP), "", slow, abort.signal);
    abort.abort();
    expect(await pending).toEqual({ kind: "cancelled" });
  });

  it("揃えないの答え・理由の無い答えの言い方。揃える先は画面のボタンと同じ名前で出す", () => {
    expect(describeNotationAdvice({ choice: "揃えない", noUnify: true, reason: "台詞だけ崩している" })).toBe("AIの答え：揃えないほうがよい——台詞だけ崩している");
    expect(describeNotationAdvice({ choice: "て", noUnify: false, reason: "" }, (surface) => (surface === "て" ? "て行く" : surface))).toBe("AIの答え：「て行く」に揃える（理由は返りませんでした）");
    expect(describeNotationAdvice({ choice: "全角", noUnify: false, width: "full", reason: "縦書き" })).toBe("AIの答え：全角に揃える——縦書き");
  });
});
