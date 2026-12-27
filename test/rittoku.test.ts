import { describe, expect, it } from "vitest";
import { RittokuEngine, type RittokuBridge } from "../src/platform/rittoku";

/** 作り物のエンジン。頼まれた物を覚える */
function fake(answers: Record<string, unknown> = {}) {
  const asked: Record<string, unknown>[] = [];
  const bridge: RittokuBridge = {
    available: async () => ({ available: true }),
    modelSizes: async ({ paths }) => ({ sizes: paths.map(() => -1) }),
    fetchModel: async () => {},
    call: async ({ line }) => {
      const request = JSON.parse(line) as Record<string, unknown>;
      asked.push(request);
      return { answer: JSON.stringify(answers[request.op as string] ?? { ok: true }) };
    },
  };
  return { asked, engine: new RittokuEngine(bridge), answers, ops: () => asked.map((request) => request.op) };
}
const WORK = { id: "c-01234567", title: "灯台守_確認用", words: [{ surface: "風見", reading: "かざみ", kind: "character" as const, partOfSpeech: "人名" }] };

describe("端末の中の変換のエンジンを呼ぶ", () => {
  it("はじめの頼みで1度だけ起こし、作品の語を渡してから変換する", async () => {
    const { engine, asked, ops } = fake({ ask: { id: 1, candidates: ["風", "風邪"], learn_key: "c-01234567" } });
    await engine.setWork(WORK);
    expect(asked).toEqual([]);
    const [first] = await Promise.all([engine.convert("かぜ", "あ".repeat(500)), engine.convert("かぜの", "")]);
    expect(first).toEqual({ words: ["風", "風邪"], learnKey: "c-01234567" });
    expect(ops()).toEqual(["start", "work", "ask", "ask"]);
    expect(asked[1]).toMatchObject({ id: "c-01234567", words: [["風見", "かざみ", "character"]] });
    expect((asked[2]!.context as string).length).toBe(200);
  });

  it("起きたあとに作品を替えると、すぐ渡す。止めたあとは、起こし直して渡し直す", async () => {
    const { engine, ops } = fake();
    await engine.convert("か", "");
    await engine.setWork(WORK);
    await engine.stop();
    await engine.stop();
    await engine.convert("か", "");
    expect(ops()).toEqual(["start", "ask", "work", "stop", "start", "work", "ask"]);
  });

  it("起きられなければ投げ、直ればまた起こす。変換の失敗も投げる", async () => {
    const { engine, answers, ops } = fake({ start: { error: "モデルが無い" }, ask: { error: "落ちた", candidates: [] } });
    await expect(engine.convert("か", "")).rejects.toThrow("モデルが無い");
    delete answers.start;
    await expect(engine.convert("か", "")).rejects.toThrow("落ちた");
    expect(ops()).toEqual(["start", "start", "ask"]);
  });
});
