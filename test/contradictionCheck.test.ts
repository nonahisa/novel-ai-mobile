import { describe, expect, it } from "vitest";
import { emptyCharacter } from "novel-ai-assistant/src/models/character";
import { emptyWorldItem } from "novel-ai-assistant/src/models/world";
import { CONTRADICTION_CHECK_SYSTEM_PROMPT_STRICT, CONTRADICTION_VERIFY_SYSTEM_PROMPT, DEFAULT_MEMO_MARKERS, type EpisodeFile } from "../src/shared";
import {
  checkEpisodeContradictions,
  contradictionCapabilityFor,
  contradictionSendsOf,
  readContradictionGround,
  type ContradictionGround,
  type ContradictionInput,
} from "../src/platform/contradictionCheck";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import type { ModelCall } from "../src/platform/typoCheck";
import { contradictionNotes } from "../src/app/typoScreen";
import { addProposals, parseProposals } from "../src/app/typoProposals";

/**
 * **矛盾検知**（本体の設計書6.10。引継ぎ書 309章）。材料の選び方・頼みの文・検算・確かめは本体の部品。ここではモバイル版の流れ
 * （資料が無ければ走らせない・先の話を前の話として渡さない・確かめで取り下げる・失敗を0件にしない・元の行へ戻す）を見る。
 * 作品は作り物だけ
 */
const ROOT = "灯台守_確認用";
const PATH = `${ROOT}/本文/第3話 霧笛.txt`;
const encoder = new TextEncoder();
const CHIHARU = {
  ...emptyCharacter("char_001", "千晴"),
  summary: "灯台守の姉",
  appearance: "左目の下にほくろがある",
  appearedChapters: [1, 2, 3, 5],
  changes: [{ field: "role", value: "灯台の元の持ち主の孫だと分かる", chapters: [5] }],
};
const BODY = "　霧が出た。\n　千晴の右目の下のほくろが動いた。\n// 付箋：ここは秘密のメモ\n　鐘が鳴る。\n";
const EPISODES = {
  "本文/第1話 手紙.txt": "　千晴は手紙を読んだ。\n",
  "本文/第2話 鍵.txt": "　千晴は鍵を受け取った。十月三日のことだ。\n",
  "本文/第3話 霧笛.txt": BODY,
  "本文/第4話 先の話.txt": "　千晴は島を出て、遠い町に着いた。\n",
};

async function ground(files: Record<string, string> = {}, people: object[] = [CHIHARU]): Promise<ContradictionGround | undefined> {
  const store = new MemoryFileStore();
  const all: Record<string, string> = { ...EPISODES, ...files };
  for (const person of people) all[`設定/characters/${(person as { id: string }).id}.json`] = JSON.stringify(person);
  for (const [name, text] of Object.entries(all)) store.putExternally(`${ROOT}/${name}`, encoder.encode(text));
  return readContradictionGround(store, ROOT);
}
const input = (text = BODY): ContradictionInput => ({
  path: PATH,
  text,
  memoMarkers: DEFAULT_MEMO_MARKERS,
  episode: { fileName: "第3話 霧笛.txt", chapterStart: 3, chapterEnd: 3, kind: "本編" } as EpisodeFile,
  label: "第3話 霧笛",
});
const big = contradictionCapabilityFor("claude", "claude-a");
const issue = (over: object = {}) => ({
  line: 2,
  excerpt: "千晴の右目の下のほくろ",
  category: "人物",
  settingSays: "左目の下にほくろがある",
  textSays: "右目の下にほくろがある",
  note: "左右が逆です",
  severity: "high",
  confidence: "high",
  ...over,
});
const found = (items: object[]) => JSON.stringify({ perspective_taking: [], joint_attention: [], contradictions: items });
const verdict = (over: object = {}) => JSON.stringify({ verdict: "採用", reason: "", explanation: "設定と左右が違う", confidence: "high", ...over });
/** 照らす頼みと確かめの頼みを見分けて答える口 */
const answering = (check: (user: string, nth: number) => string, verify: (user: string) => string, asked: string[] = []): ModelCall => {
  let nth = 0;
  return async ({ system, user }) => {
    asked.push(user);
    return system === CONTRADICTION_VERIFY_SYSTEM_PROMPT ? verify(user) : check(user, nth++);
  };
};

describe("照らす設定資料", () => {
  it("1件も無い・モブだけなら undefined（走らせない）", async () => {
    expect(await ground({}, [])).toBeUndefined();
    expect(await ground({}, [{ ...CHIHARU, isMob: true }])).toBeUndefined();
  });
  it("在るのに1件も読めないときは、「無い」と言わずに投げる", async () => {
    await expect(ground({ "設定/characters/char_009.json": "{ 壊れ" }, [])).rejects.toThrow("設定資料を読み込めないため、照合できません（1件");
  });
  it("壊れた資料・競合が残った話は、黙って減らさずに返す", async () => {
    const read = await ground({ "設定/characters/char_009.json": "{ 壊れ", "本文/第2話 鍵.txt": "<<<<<<< ours\n船\n=======\n舟\n>>>>>>> theirs\n" });
    expect(read!.errors.map((item) => item.file)).toEqual(["characters/char_009.json"]);
    expect(read!.skippedEpisodes).toEqual([`${ROOT}/本文/第2話 鍵.txt`]);
  });
  it("本文に照らす相手が出てこない区切りは送らず、数を返す（指摘なしと混ぜない）", async () => {
    const onlyOther = await ground({ "本文/第1話 手紙.txt": "　朝。\n", "本文/第2話 鍵.txt": "　昼。\n" });
    const result = await checkEpisodeContradictions(input("　鐘が鳴る。\n"), onlyOther!, big, async () => {
      throw new Error("呼ばない");
    });
    expect(result).toMatchObject({ calls: 0, unmatched: 1, findings: [], failures: [] });
  });
});

describe("送る物", () => {
  it("本文の人物の設定と、前の話の場面を渡す。付箋と先の話の本文は渡さない", async () => {
    const { sends } = contradictionSendsOf(input(), (await ground())!, big);
    expect(sends).toHaveLength(1);
    expect(sends[0]!.settled).toContain("左目の下にほくろがある");
    expect(sends[0]!.settled).toContain("千晴は鍵を受け取った");
    expect(sends[0]!.settled).not.toContain("秘密のメモ");
    expect(sends[0]!.settled).not.toContain("遠い町");
  });
  it("先の話で分かることは、設定としては渡さず、あとで分かる事実としてだけ照らす", async () => {
    const { sends } = contradictionSendsOf(input(), (await ground())!, big);
    expect(sends[0]!.settled).not.toContain("持ち主の孫");
    expect(sends[0]!.future!.user).toContain("持ち主の孫");
  });
  it("名前が出ない話でも、直前の話に出た人物を引き継ぐ", async () => {
    const { sends, unmatched } = contradictionSendsOf(input("　右目の下のほくろに触れた。\n"), (await ground())!, big);
    expect(unmatched).toBe(0);
    expect(sends[0]!.settled).toContain("左目の下にほくろがある");
  });
  it("あらすじは前の話だけ", async () => {
    const synopsis = (chapter: number, text: string) => ({ chapter, episodeFile: `第${chapter}話.txt`, synopsis: text });
    const read = (await ground())!;
    const { sends } = contradictionSendsOf(input(), { ...read, synopses: [synopsis(2, "鍵の話"), synopsis(3, "この話"), synopsis(4, "先の話")] }, big);
    expect(sends[0]!.settled).toContain("第2話: 鍵の話");
    expect(sends[0]!.settled).not.toContain("第3話: この話");
    expect(sends[0]!.settled).not.toContain("第4話: 先の話");
  });
  it("小さいモデルには、抑えた頼みの文と絞った観点を使う（大きさは名前から読む）", () => {
    expect(contradictionCapabilityFor("ollama", "gemma4:e4b").system).toBe(CONTRADICTION_CHECK_SYSTEM_PROMPT_STRICT);
    expect(contradictionCapabilityFor("ollama", "gemma4:26b").smallModel).toBe(false);
    expect(contradictionCapabilityFor("ollama", "gemma4:26b").categories.length).toBeGreaterThan(contradictionCapabilityFor("ollama", "gemma4:e4b").categories.length);
    expect(big.smallModel).toBe(false);
  });
  it("文脈の短いモデルには、世界観の項目を減らして渡す", async () => {
    const world = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => {
        const id = `world_${String(i + 1).padStart(3, "0")}`;
        return [`設定/world/${id}.json`, JSON.stringify({ ...emptyWorldItem(id, `灯台の決まり${i + 1}`), description: "灯りを絶やさない。".repeat(40) })];
      })
    );
    const read = (await ground(world))!;
    const long = contradictionSendsOf(input(), read, contradictionCapabilityFor("ollama", "gemma4:26b"));
    const short = contradictionSendsOf(input(), read, contradictionCapabilityFor("ollama", "gemma4:26b", 8192));
    expect(short.sends[0]!.settled.length).toBeLessThan(long.sends[0]!.settled.length);
  });
});

describe("1話を見る", () => {
  it("確かめを通った指摘を、元の行で、設定と本文の2つを並べて返す。［採る］の字は無い", async () => {
    const asked: string[] = [];
    const result = await checkEpisodeContradictions(input(), (await ground())!, big, answering((_, nth) => found(nth === 0 ? [issue()] : []), () => verdict(), asked));
    expect(asked).toHaveLength(3); // 設定と照らす・あとで分かる事実と照らす・確かめ1件
    expect(result).toMatchObject({ calls: 3, rejected: 0, withdrawn: 0, unverified: 0, failures: [] });
    expect(result.findings).toEqual([
      {
        path: PATH,
        line: 2,
        original: "千晴の右目の下のほくろ",
        target: "千晴の右目の下のほくろ",
        suggestion: "",
        reason: "人物",
        explanation: "左右が逆です（検証: 設定と左右が違う）",
        confidence: "high",
        compare: [
          { label: "設定では", text: "左目の下にほくろがある" },
          { label: "本文では", text: "右目の下にほくろがある" },
        ],
      },
    ]);
  });
  it("確かめで却下された指摘は出さず、数を返す。確かめられなかった指摘は残し、その数も返す", async () => {
    const read = (await ground())!;
    const check = (_: string, nth: number) => found(nth === 0 ? [issue()] : []);
    const withdrawn = await checkEpisodeContradictions(input(), read, big, answering(check, () => verdict({ verdict: "却下", reason: "作中の変化", explanation: "途中で変わった" })));
    expect(withdrawn).toMatchObject({ findings: [], withdrawn: 1, unverified: 0 });
    const failed = await checkEpisodeContradictions(input(), read, big, answering(check, () => {
      throw new Error("通信が切れた");
    }));
    expect(failed).toMatchObject({ withdrawn: 0, unverified: 1 });
    expect(failed.findings).toHaveLength(1);
    expect(failed.findings[0]!.explanation).toBe("左右が逆です");
  });
  it("2つの照らし合わせから同じ指摘が出ても、並べるのは1つ。片方が却下されても、もう片方は残る", async () => {
    const read = (await ground())!;
    const both = await checkEpisodeContradictions(input(), read, big, answering(() => found([issue()]), () => verdict()));
    expect(both.findings).toHaveLength(1);
    let nth = 0;
    const half = await checkEpisodeContradictions(input(), read, big, answering(() => found([issue()]), () => (nth++ === 0 ? verdict({ verdict: "却下", reason: "作中の変化" }) : verdict())));
    expect(half).toMatchObject({ withdrawn: 1 });
    expect(half.findings).toHaveLength(1);
  });
  it("本文に無い引用は捨てる。読めない答え・断りは失敗として返し、0件にしない", async () => {
    const read = (await ground())!;
    const made = await checkEpisodeContradictions(input(), read, big, answering((_, nth) => found(nth === 0 ? [issue({ excerpt: "千晴は船を燃やした" })] : []), () => verdict()));
    expect(made).toMatchObject({ findings: [], rejected: 1, failures: [], calls: 2 });
    const broken = await checkEpisodeContradictions(input(), read, big, async () => "わかりません");
    // 設定との照らし合わせが読めなければ、あとの話とは照らさない（本体と同じ）
    expect(broken).toMatchObject({ calls: 1, findings: [], failures: [{ chunk: 1, reason: "AI の回答を読み込めませんでした" }] });
    const refused = await checkEpisodeContradictions(input(), read, big, async () => {
      throw new Error("鍵が違います");
    });
    expect(refused.failures).toEqual([{ chunk: 1, reason: "鍵が違います" }]);
  });
  it("途中で中止したら、続きを頼まず、確かめていない指摘も出さない", async () => {
    const stop = new AbortController();
    const result = await checkEpisodeContradictions(input(), (await ground())!, big, answering(() => {
      stop.abort();
      return found([issue()]);
    }, () => verdict()), stop.signal);
    expect(result).toMatchObject({ calls: 1, findings: [], failures: [], stopped: true });
    const all = await checkEpisodeContradictions(input(), (await ground())!, big, answering(() => found([]), () => verdict()), new AbortController().signal);
    expect(all.stopped).toBe(false);
  });
  it("確かめに頼む回数を、確かめる前に知らせる（進みの分母に足す）", async () => {
    const told: number[] = [];
    await checkEpisodeContradictions(input(), (await ground())!, big, answering(() => found([issue()]), () => verdict()), undefined, (more) => told.push(more));
    expect(told).toEqual([2]);
  });
});

describe("画面に出す形", () => {
  it("取り下げ・確かめられなかった・見ていない・読めなかったを、指摘の数と分けて言う。無ければ何も足さない", () => {
    const none = { withdrawn: 0, unverified: 0, unmatched: 0, badSettings: 0, skippedEpisodes: 0 };
    expect(contradictionNotes(none)).toBe("");
    expect(contradictionNotes({ ...none, withdrawn: 2, unmatched: 1 })).toBe("。もう一度確認し、2件を取り下げました。設定資料の名前が出てこない 1か所は確認していません");
    expect(contradictionNotes({ withdrawn: 0, unverified: 1, unmatched: 0, badSettings: 3, skippedEpisodes: 4 })).toContain("設定資料 3件は読み込めませんでした");
  });
  it("同じ文に別の観点の食い違いがあっても、片方を落とさずに覚える", async () => {
    const result = await checkEpisodeContradictions(
      input(),
      (await ground())!,
      big,
      answering((_, nth) => found(nth === 0 ? [issue(), issue({ category: "状態", settingSays: "ほくろは動かない", textSays: "ほくろが動いた" })] : []), () => verdict())
    );
    expect(result.findings).toHaveLength(2);
    const saved = addProposals([], ROOT, result.findings, "contradiction");
    expect(saved).toHaveLength(2);
    expect(parseProposals(JSON.stringify(saved)).map((item) => item.kind)).toEqual(["contradiction", "contradiction"]);
  });
});
