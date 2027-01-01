import { describe, expect, it, vi } from "vitest";
import { DEFAULT_MEMO_MARKERS } from "novel-ai-assistant/src/core/sceneMemo";
import { ConsultSession, consultSessionFor, forgetConsult } from "../src/app/consultSession";
import { planConsult } from "../src/platform/consult";
import { CONSULT_SCHEMA_VERSION, consultPathFor, createConsultHistory, type ConsultExchange } from "../src/platform/consultHistory";
import { MemoryFileStore } from "../src/platform/memoryFileStore";

/** AIに相談：作品ごとの状態（画面なし）。AI は偽物 */
const plan = planConsult({ workTitle: "灯台守", placeLabel: "第4話", chapter: 4, text: "霧", memoMarkers: DEFAULT_MEMO_MARKERS, question: "伝わる？", ground: { synopses: [], materials: [], errors: [] }, history: [] });
const request = (call: () => Promise<string>, question = "伝わる？") => ({ plan, question, placeLabel: "第4話", selection: "綱に手を", call });
const memory = (initial: ConsultExchange[] = []) => {
  let kept = [...initial];
  return { load: async () => [...kept], append: vi.fn(async (item: ConsultExchange) => void kept.push(item)), clear: vi.fn(async () => void (kept = [])) };
};
function held() {
  let answer!: (text: string) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<string>((resolve, reject) => ((answer = resolve), (fail = reject)));
  return { call: vi.fn(() => promise), answer, fail };
}

describe("送る", () => {
  it("待つあいだは問いを並びに出し、欄を空ける。もう1度送っても AI を呼ばない。届いたら並びと控えに1つ足す", async () => {
    const history = memory();
    const session = new ConsultSession(history);
    await session.load();
    session.draft = "伝わる？";
    const ai = held();
    const sent = session.send(request(ai.call));
    expect(session.pending).toEqual({ question: "伝わる？", place: "第4話", quote: "綱に手を" });
    expect(session.draft).toBe("");
    const second = vi.fn(async () => "x");
    expect(await session.send(request(second, "二つ目"))).toBe(false);
    expect(second).not.toHaveBeenCalled();
    ai.answer("伝わります");
    expect(await sent).toBe(true);
    expect(session.pending).toBeUndefined();
    expect(session.exchanges).toMatchObject([{ place: "第4話", quote: "綱に手を", question: "伝わる？", reply: "伝わります" }]);
    expect(history.append).toHaveBeenCalledTimes(1);
  });

  it("失敗したら問いを欄へ戻し、待つあいだに打った字も残す。並びにも控えにも足さない。次に送ると訳は消える", async () => {
    const history = memory();
    const session = new ConsultSession(history);
    await session.load();
    const ai = held();
    const sent = session.send(request(ai.call));
    session.draft = "つぎの問い";
    ai.fail(new Error("AI の回答が途中で終了しました"));
    await sent;
    expect(session.draft).toBe("伝わる？\nつぎの問い");
    expect(session.failure).toBe("AI の回答が途中で終了しました");
    expect(session.exchanges).toEqual([]);
    expect(history.append).not.toHaveBeenCalled();
    const next = session.send(request(async () => "はい"));
    expect(session.failure).toBeUndefined();
    await next;
  });

  it("中止したら、あとから届いた答えを捨てて、問いを欄へ戻す（訳は出さない）", async () => {
    const history = memory();
    const session = new ConsultSession(history);
    await session.load();
    const ai = held();
    const sent = session.send(request(ai.call));
    session.stop();
    ai.answer("届いた");
    await sent;
    expect([session.draft, session.failure, session.exchanges]).toEqual(["伝わる？", undefined, []]);
    expect(history.append).not.toHaveBeenCalled();
  });

  it("端末に残せなくても答えは見せ、読み直しても消さず、残っていないことを知らせる", async () => {
    const session = new ConsultSession({ ...memory(), append: async () => Promise.reject(new Error("空きがありません")) });
    await session.load();
    await session.send(request(async () => "答え"));
    expect(session.exchanges.map((item) => item.reply)).toEqual(["答え"]);
    expect(session.failure).toContain("端末に保存できませんでした");
    expect(session.draft).toBe("");
    await session.load();
    expect(session.exchanges.map((item) => item.reply)).toEqual(["答え"]);
  });
});

describe("控え", () => {
  it("読み終える前・控えが壊れているあいだは送らない。消すと決めたら、また送れる", async () => {
    const store = new MemoryFileStore();
    store.putExternally(consultPathFor("作品"), new TextEncoder().encode("{ こわれ"));
    const session = new ConsultSession(createConsultHistory(store, "作品"));
    const call = vi.fn(async () => "答え");
    expect(await session.send(request(call))).toBe(false);
    await session.load();
    expect(session.historyProblem).toContain("読み込めませんでした");
    expect(await session.send(request(call))).toBe(false);
    expect(call).not.toHaveBeenCalled();
    await session.clear();
    expect(await session.send(request(call))).toBe(true);
    expect((await createConsultHistory(store, "作品").load()).map((item) => item.reply)).toEqual(["答え"]);
  });

  it("打ちかけの問いを控える：起こし直しても欄へ戻る。頼んでいる途中で落ちたら頼んだ問いも戻り、答えが届いたら消える", async () => {
    let kept = "";
    const keep = { read: () => kept, write: (text: string) => void (kept = text) };
    const session = new ConsultSession(memory(), keep);
    await session.load();
    session.draft = "伝わる？";
    expect(new ConsultSession(memory(), keep).draft).toBe("伝わる？");
    const ai = held();
    const sent = session.send(request(ai.call));
    expect([session.draft, kept]).toEqual(["", "伝わる？"]);
    session.draft = "次の問い";
    expect(kept).toBe("伝わる？\n次の問い");
    ai.answer("伝わります");
    await sent;
    expect([session.draft, kept]).toEqual(["次の問い", "次の問い"]);
    const failing = held();
    const again = session.send(request(failing.call, "次の問い"));
    session.forgetDraft();
    failing.fail(new Error("届かない（作り物）"));
    await again;
    expect(kept).toBe("");
  });

  it("やり取りを消すと、料金の確かめも初めからになる", async () => {
    const session = new ConsultSession(memory([{ at: 1, place: "a", question: "b", reply: "c" }]));
    await session.load();
    session.confirmedFor = "claude:x";
    await session.clear();
    expect([session.exchanges, session.confirmedFor]).toEqual([[], undefined]);
  });

  it("作品ごとに1つ。画面を開き直しても同じ状態で、待っていた答えがそこへ届く", async () => {
    const store = new MemoryFileStore();
    const first = consultSessionFor(store, "a");
    expect(consultSessionFor(store, "a")).toBe(first);
    expect(consultSessionFor(store, "b")).not.toBe(first);
  });

  it("作品を外したら控えを消し、待っていた答えも残さない（同じ名前で取り寄せ直しても、前のやり取りは出ない）", async () => {
    const store = new MemoryFileStore();
    const session = consultSessionFor(store, "a");
    await session.load();
    await session.send(request(async () => "前の答え"));
    expect(JSON.parse(new TextDecoder().decode(store.peek(consultPathFor("a"))!)).schemaVersion).toBe(CONSULT_SCHEMA_VERSION);
    const ai = held();
    const sent = session.send(request(ai.call));
    await forgetConsult(store, "a");
    ai.answer("遅れて届いた");
    await sent;
    expect(await createConsultHistory(store, "a").load()).toEqual([]);
    expect(consultSessionFor(store, "a")).not.toBe(session);
  });
});
