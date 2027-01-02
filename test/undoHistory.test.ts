import { describe, expect, test } from "vitest";
import { KEPT_EPISODES, MAX_STEPS, MERGE_MS, UndoHistory, diffStep, keepHistory, takeHistory } from "../src/app/undoHistory";

/** 取り消し・やり直しの手の積み方（設計書 5.5。`src/app/undoHistory.ts`） */

describe("変わった1か所", () => {
  test("前と後の違う所だけを取り出す", () => {
    expect(diffStep("吾輩は猫である", "吾輩は犬である")).toEqual({ start: 3, removed: "猫", inserted: "犬" });
    expect(diffStep("abc", "abXc")).toEqual({ start: 2, removed: "", inserted: "X" });
    expect(diffStep("同じ", "同じ")).toBeUndefined();
  });

  test("同じ字が続く所でも、元に戻せる形で取り出す", () => {
    const diff = diffStep("ああ", "あああ")!;
    expect("ああ".slice(0, diff.start) + diff.inserted + "ああ".slice(diff.start + diff.removed.length)).toBe("あああ");
  });
});

describe("取り消し・やり直し", () => {
  test("1手戻し、もう一度当てる。カーソルは変わった字のすぐ後", () => {
    const history = new UndoHistory();
    history.record("吾輩は猫", "吾輩は猫である", "other", 0);
    expect(history.undo("吾輩は猫である")).toEqual({ text: "吾輩は猫", caret: 4 });
    expect(history.canUndo()).toBe(false);
    expect(history.redo("吾輩は猫")).toEqual({ text: "吾輩は猫である", caret: 7 });
    expect(history.canRedo()).toBe(false);
  });

  test("note の中身の無い太字を打たずに片づけたら、手を残さない。やり直しでは記号の真ん中に置く", () => {
    const history = new UndoHistory();
    history.record("冬", "冬に", "type", 0);
    history.record("冬に", "冬に****", "other", 1, undefined, 4);
    history.record("冬に****", "冬に", "other", 2, 4, undefined);
    expect(history.undo("冬に")).toEqual({ text: "冬", caret: 1 });
    expect(history.redo("冬")).toEqual({ text: "冬に", caret: 2 });
    history.record("冬に", "冬に****", "other", 3, undefined, 4);
    expect(history.undo("冬に****")).toEqual({ text: "冬に", caret: 2 });
    expect(history.redo("冬に")).toEqual({ text: "冬に****", caret: 4, emptyPair: true });
    // 中へ打った字を戻すと、また中身の無い記号に戻る
    history.record("冬に****", "冬に**灯**", "type", 4, 4, undefined);
    expect(history.undo("冬に**灯**")).toEqual({ text: "冬に****", caret: 4, emptyPair: true });
  });

  test("作者が自分で入れた ****（貼る・打つ）は、消しても手に残り、やり直しても作者の字のまま", () => {
    const history = new UndoHistory();
    history.record("彼は", "彼は****", "other", 0);
    history.record("彼は****", "彼は", "other", 1);
    expect(history.undo("彼は")).toEqual({ text: "彼は****", caret: 6 });
    expect(history.undo("彼は****")).toEqual({ text: "彼は", caret: 2 });
    expect(history.redo("彼は")).toEqual({ text: "彼は****", caret: 6 });
  });

  test("続けて打った字は1手にまとめる", () => {
    const history = new UndoHistory();
    history.record("", "わ", "type", 0);
    history.record("わ", "わが", "type", 100);
    history.record("わが", "わがは", "type", 200);
    expect(history.undo("わがは")).toEqual({ text: "", caret: 0 });
    expect(history.canUndo()).toBe(false);
  });

  test("変換で、打ったばかりの読みを漢字に替えた手は、読みを打った手にまとめる（取り消すと読みも残らない）", () => {
    // 2026-11-17 左の線の欄の e2e：［取り消し］で「とうだい」が残った
    const history = new UndoHistory();
    history.record("姉。", "姉。と", "type", 0);
    history.record("姉。と", "姉。とう", "type", 100);
    history.record("姉。とう", "姉。とうだい", "type", 200);
    // 候補を選ぶのに時間がかかっても
    history.record("姉。とうだい", "姉。灯台", "type", 200 + MERGE_MS * 3);
    expect(history.undo("姉。灯台")).toEqual({ text: "姉。", caret: 2 });
    expect(history.canUndo()).toBe(false);
    expect(history.redo("姉。")?.text).toBe("姉。灯台");
  });

  // 受付 T0127（2027-01-02 作者、AQUOS）：確定した字を30秒以内に ⌫ で消すと、［取り消し］で戻らなかった
  for (const [name, word] of [["変換した字", 7], ["変換しない字", undefined]] as const) {
    for (const gap of [200, 1_500, 31_000]) {
      test(`${name}を打って ${gap} ミリ秒あとに ⌫ で消した手は、打った手に混ぜない（［取り消し］で字が戻り、もう1回で打つ前へ）`, () => {
        const history = new UndoHistory();
        history.record("朝。", "朝。の束", "type", 0, undefined, undefined, word);
        history.record("朝。の束", "朝。の", "type", gap);
        history.record("朝。の", "朝。", "type", gap + 300);
        expect(history.undo("朝。")).toEqual({ text: "朝。の束", caret: 4 });
        expect(history.undo("朝。の束")).toEqual({ text: "朝。", caret: 2 });
        expect(history.canUndo()).toBe(false);
        expect(history.redo("朝。")?.text).toBe("朝。の束");
        expect(history.redo("朝。の束")?.text).toBe("朝。");
      });
    }
  }

  test("打った字の真ん中を消しても戻せる。消したあとに打ち直した字は、消した手と1つになる", () => {
    const history = new UndoHistory();
    history.record("", "灯台の守", "type", 0, undefined, undefined, 3);
    history.record("灯台の守", "灯台守", "type", 1_500);
    history.record("灯台守", "灯台と守", "type", 1_800);
    expect(history.undo("灯台と守")?.text).toBe("灯台の守");
    expect(history.undo("灯台の守")?.text).toBe("");
  });

  test("打った字の外まで替える手は、まとめない", () => {
    const history = new UndoHistory();
    history.record("姉。", "姉。と", "type", 0);
    history.record("姉。と", "姉、灯", "type", 100);
    expect(history.undo("姉、灯")?.text).toBe("姉。と");
  });

  test(`間が ${MERGE_MS} ミリ秒あいたら別の手`, () => {
    const history = new UndoHistory();
    history.record("", "わ", "type", 0);
    history.record("わ", "わが", "type", MERGE_MS);
    expect(history.undo("わが")?.text).toBe("わ");
  });

  test("続けて ⌫ で消した字も1手にまとめる", () => {
    const history = new UndoHistory();
    history.record("吾輩は猫", "吾輩は", "type", 0);
    history.record("吾輩は", "吾輩", "type", 100);
    expect(history.undo("吾輩")).toEqual({ text: "吾輩は猫", caret: 4 });
  });

  test("改行・ルビ・傍点は、前の打った字とまとめない", () => {
    const history = new UndoHistory();
    history.record("", "猫", "type", 0);
    history.record("猫", "{猫|ねこ}", "other", 10);
    expect(history.undo("{猫|ねこ}")?.text).toBe("猫");
    expect(history.undo("猫")?.text).toBe("");
  });

  test("改行を含む字はまとめない", () => {
    const history = new UndoHistory();
    history.record("", "一", "type", 0);
    history.record("一", "一\n", "type", 10);
    expect(history.undo("一\n")?.text).toBe("一");
  });

  test("ルビの塊は記法の字のまま戻す（戻した本文はいつも記法として正しい）", () => {
    const history = new UndoHistory();
    history.record("{吾輩|わがはい}は猫", "は猫", "other", 0);
    expect(history.undo("は猫")).toEqual({ text: "{吾輩|わがはい}は猫", caret: 9 });
  });

  test("取り消したあとに新しく打つと、やり直しの手は捨てる", () => {
    const history = new UndoHistory();
    history.record("", "猫", "other", 0);
    history.undo("猫");
    expect(history.canRedo()).toBe(true);
    history.record("", "犬", "other", 10);
    expect(history.canRedo()).toBe(false);
  });

  test("手と本文が合わなければ戻さず、手を捨てる", () => {
    const history = new UndoHistory();
    history.record("", "猫", "other", 0);
    expect(history.undo("犬")).toBeUndefined();
    expect(history.canUndo()).toBe(false);
  });

  test(`手は ${MAX_STEPS} まで持つ`, () => {
    const history = new UndoHistory();
    let text = "";
    for (let i = 0; i < MAX_STEPS + 10; i++) {
      history.record(text, `${text}\n`, "other", i);
      text += "\n";
    }
    let count = 0;
    while (history.canUndo()) {
      text = history.undo(text)!.text;
      count++;
    }
    expect(count).toBe(MAX_STEPS);
    expect(text).toBe("\n".repeat(10));
  });
});

describe("変換のあいだの手", () => {
  test("同じ変換の変わり目は、間が空いても、消して入れ直しても1手", () => {
    const history = new UndoHistory();
    history.record("霧", "霧。", "other", 0);
    for (const [before, after, at] of [["霧。", "霧。な", 5000], ["霧。な", "霧。なつ", 9000], ["霧。なつ", "霧。", 50_000], ["霧。", "霧。夏", 50_001]] as const) history.record(before, after, "type", at, undefined, undefined, 1);
    expect(history.undo("霧。夏")).toEqual({ text: "霧。", caret: 2 });
    expect(history.redo("霧。")).toEqual({ text: "霧。夏", caret: 3 });
    expect(history.undo("霧。夏")).toBeDefined();
    expect(history.undo("霧。")).toEqual({ text: "霧", caret: 1 });
  });

  test("変換の途中で本文が外から替わったら、前の手とまとめず、外から入った字を消さない", () => {
    const history = new UndoHistory();
    history.record("霧", "霧な", "type", 0, undefined, undefined, 1);
    history.record("朝の霧な", "朝の霧なつ", "type", 5000, undefined, undefined, 1);
    expect(history.undo("朝の霧なつ")).toEqual({ text: "朝の霧な", caret: 4 });
    expect(history.undo("朝の霧な")).toBeUndefined();
  });

  test("変換の終わりより先に改行・貼り付けが届いても、語の手とまとめない", () => {
    for (const [added, kind] of [["\n", "other"], ["貼った字", "other"], ["\n", "type"]] as const) {
      const history = new UndoHistory();
      history.record("霧", "霧な", "type", 0, undefined, undefined, 1);
      history.record("霧な", `霧な${added}`, kind, 10, undefined, undefined, 1);
      expect(history.undo(`霧な${added}`)).toEqual({ text: "霧な", caret: 2 });
      expect(history.undo("霧な")).toEqual({ text: "霧", caret: 1 });
    }
  });

  test("別の変換は、間が空けば別の手。選んだ字を打ち替えた変換は、元の字に戻る", () => {
    const history = new UndoHistory();
    history.record("霧", "霧亜", "type", 0, undefined, undefined, 1);
    history.record("霧亜", "霧い", "type", 40_000, undefined, undefined, 2);
    history.record("霧い", "霧いぬ", "type", 45_000, undefined, undefined, 2);
    expect(history.undo("霧いぬ")).toEqual({ text: "霧亜", caret: 2 });
    expect(history.undo("霧亜")).toEqual({ text: "霧", caret: 1 });
  });

  test("変換のあいだに打った読みを消しきった手は残さず、その前の手はそのまま戻せる", () => {
    const history = new UndoHistory();
    history.record("", "霧", "other", 0);
    history.record("霧", "霧あ", "type", 5000, undefined, undefined, 3);
    history.record("霧あ", "霧", "type", 5100, undefined, undefined, 3);
    expect(history.undo("霧")).toEqual({ text: "", caret: 0 });
    expect(history.canUndo()).toBe(false);
  });

  test("確定の知らせのあとに、消して同じ字を入れ直しても、何も変わらない手を残さない", () => {
    const history = new UndoHistory();
    history.record("霧", "霧夏", "type", 0, undefined, undefined, 1);
    history.record("霧夏", "霧", "type", 10);
    history.record("霧", "霧夏", "type", 12);
    expect(history.undo("霧夏")).toEqual({ text: "霧", caret: 1 });
    expect(history.canUndo()).toBe(false);
  });
});

describe("話を離れて戻る", () => {
  const made = (before: string, after: string) => {
    const history = new UndoHistory();
    history.record(before, after, "other", 0);
    return history;
  };

  test("本文が同じなら前の手で戻せる。1字でも違えば渡さず、そのあと同じに戻っても出さない", () => {
    keepHistory("a", "霧が出た", made("霧", "霧が出た"));
    expect(takeHistory("a", "霧が出た")!.undo("霧が出た")).toEqual({ text: "霧", caret: 1 });
    expect(takeHistory("a", "霧が出た")).toBeUndefined();
    keepHistory("a", "霧が出た", made("霧", "霧が出た"));
    expect(takeHistory("a", "霧が出た。")).toBeUndefined();
    expect(takeHistory("a", "霧が出た")).toBeUndefined();
  });

  test("話ごとに持つ。手の無い話で上書きすると忘れ、数を越えたら古い話から忘れる", () => {
    for (let i = 0; i <= KEPT_EPISODES; i++) keepHistory(`話${i}`, `本文${i}`, made("", `本文${i}`));
    expect(takeHistory("話0", "本文0")).toBeUndefined();
    expect(takeHistory("話2", "本文2")?.canUndo()).toBe(true);
    keepHistory("話3", "本文3", new UndoHistory());
    expect(takeHistory("話3", "本文3")).toBeUndefined();
  });
});
