import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ollamaCaller } from "../src/platform/localCallers";
import { checkEpisodeTypos } from "../src/platform/typoCheck";
import { checkEpisodeDeviation, deviationTypesFor } from "../src/platform/deviationCheck";
import { checkEpisodeContradictions, contradictionCapabilityFor, readContradictionGround } from "../src/platform/contradictionCheck";
import { checkEpisodeForeshadows } from "../src/platform/foreshadowCheck";
import { checkEpisodeResolutions } from "../src/platform/foreshadowResolve";
import { emptyForeshadow } from "novel-ai-assistant/src/models/foreshadow";
import { ollamaContextWindow } from "../src/platform/localCallers";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { emptyCharacter } from "novel-ai-assistant/src/models/character";
import { contradictionNotes, typoResultText } from "../src/app/typoScreen";
import { checkEpisodeIjiDokun, ijiDokunCandidatesOf, ijiDokunNarrowOf } from "../src/platform/ijiDokunCheck";
import { adviseNotation, notationAdviceMaterial } from "../src/platform/notationAdvice";
import { DEFAULT_MEMO_MARKERS, type EpisodeFile } from "../src/shared";

/**
 * **本物の Ollama に作り物の本文を1回送る試し**（引継ぎ書 222章。2026-11-30 作者の答え：PC を使っていないときに）。
 * ふだんは流れない（`NOVELAI_REAL_OLLAMA=1` のときだけ。CI には入れない）。作品は作り物の1行だけ。
 *
 * 手元の AI の札（本体のスキル ai-bench：`%TEMP%\novelai-ollama.lock`。フォルダーを作れたら自分のもの）を、
 * 温めの前から、モデルを下ろしたあとまで持ち続ける。札がほかの持ち物なら流さずに止める
 */
const REAL = process.env.NOVELAI_REAL_OLLAMA === "1";
const MODEL = process.env.NOVELAI_REAL_OLLAMA_MODEL ?? "gemma4:e4b";
const BASE = process.env.NOVELAI_REAL_OLLAMA_URL ?? "http://localhost:11434";
const LOCK = path.join(os.tmpdir(), "novelai-ollama.lock");

/** 端末の通信（全部そろってから返す）と同じく、node の fetch で送る */
const sent: Array<{ path: string; chars: number; numCtx?: number }> = [];
const fetcher = (url: string, init: RequestInit, timeoutMs: number) => {
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as { options?: { num_ctx?: number } }) : undefined;
  sent.push({ path: new URL(url).pathname, chars: typeof init.body === "string" ? init.body.length : 0, ...(body?.options?.num_ctx ? { numCtx: body.options.num_ctx } : {}) });
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
};

const PLOT_LINES = [
  "# 灯台守",
  "",
  "## あらすじ",
  "",
  "海辺の町の灯台を、姉の澪が亡くなった父から継ぐ。",
  "第2話で、澪は灯台の鍵を開け、止まっていた灯りをともす方法を探す。",
  "第3話で、霧の夜に弟の船が戻らず、澪は霧笛を鳴らして弟を港へ導く。",
  "澪が、父のように人を待つ仕事を引き受けるまでの話。",
];
const ON_PLOT = [
  "　鍵は重かった。澪は両手で回し、灯台の扉を開けた。",
  "　階段は百二十段あった。上までのぼると、灯りは冷えて黙っていた。",
  "　父の手帳に、灯りのともし方が書いてある。澪は一行ずつ指で追った。",
  "「油を足して、芯を切る。それから待つ」",
  "　声に出すと、父がそばにいるようだった。",
  "　日が落ちるころ、小さな火がともった。澪は海を見て、明日もここへ来ようと思った。",
];
const OFF_PLOT = [
  "　澪は朝から小麦粉をこねていた。町の真ん中に開いた菓子屋は、今日で三日目だった。",
  "「いらっしゃいませ。焼きたてですよ」",
  "　栗の菓子がよく売れた。澪は値札を書き直し、明日は桃の菓子も並べようと決めた。",
  "　夕方、隣の花屋と売り上げを比べて笑った。灯台のことは、もう思い出さなかった。",
  "　澪は売り上げを箱にしまい、菓子の新しい形を紙に描いた。",
  "　都の大きな店に負けない菓子を作る。それが澪の夢だった。",
];

describe.skipIf(!REAL)("本物の Ollama（作り物の本文）", () => {
  let held = false;
  beforeAll(() => {
    mkdirSync(LOCK); // 作れなければ投げる（ほかが持っている。流さない）
    held = true;
    writeFileSync(path.join(LOCK, "owner.txt"), `製品：モバイル版（localCallers の本物の試し）\n${MODEL}\n${new Date().toISOString()}\n`);
  });
  afterAll(async () => {
    // モデルを下ろしてから札を返す
    await fetch(`${BASE}/api/generate`, { method: "POST", body: JSON.stringify({ model: MODEL, keep_alive: 0 }) }).catch(() => undefined);
    if (held) rmSync(LOCK, { recursive: true, force: true });
  });

  it("誤字脱字の頼みを1話（作り物の1行）送り、答えを読める", async () => {
    const call = ollamaCaller({ kind: "ollama", url: BASE }, MODEL, fetcher);
    const started = Date.now();
    const result = await checkEpisodeTypos({ path: "作り物_確認用/本文/第1話.txt", text: "姉から手紙がが届いた。\n", memoMarkers: DEFAULT_MEMO_MARKERS, properNouns: [] }, call);
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(JSON.stringify({ model: MODEL, seconds, sent, calls: result.calls, findings: result.findings.map((f) => [f.target, f.suggestion]), failures: result.failures.map((f) => f.reason) }));
    expect(result.failures).toEqual([]);
    expect(result.calls).toBe(1);
  }, 600_000);

  // プロット逸脱（引継ぎ書 304章）：プロットから外した話と、プロットどおりの話を1話ずつ。答えの当たり外れは合否にせず、記録に出す
  it("プロット逸脱を、外した話とプロットどおりの話で送り、答えを読める", async () => {
    const call = ollamaCaller({ kind: "ollama", url: BASE }, MODEL, fetcher);
    const plot = PLOT_LINES.join("\n");
    const ground = { plot, synopses: [{ chapter: 1, synopsis: "姉の澪が、亡くなった父の灯台の鍵を受け取る。" }] };
    for (const [name, chapter, lines] of [["第2話 鍵", 2, ON_PLOT], ["第3話 菓子屋", 3, OFF_PLOT]] as const) {
      const episode = { fileName: `${name}.txt`, chapterStart: chapter, chapterEnd: chapter, kind: "本編" } as EpisodeFile;
      const started = Date.now();
      const result = await checkEpisodeDeviation({ path: `作り物_確認用/本文/${name}.txt`, text: lines.join("\n"), memoMarkers: DEFAULT_MEMO_MARKERS, episode }, ground, deviationTypesFor("ollama", MODEL), call);
      console.log(JSON.stringify({ model: MODEL, name, seconds: Math.round((Date.now() - started) / 1000), shown: typoResultText(result, "本文やプロット"), findings: result.findings.map((f) => [f.line, f.reason, f.explanation, ...f.compare.map((c) => c.text)]) }));
      expect(result.failures).toEqual([]);
    }
  }, 900_000);

  // 異字同訓（引継ぎ書 270章。実機確認リストの「計る → 量る」）：画面と同じ絞り方で。答えの当たり外れは合否にせず、記録に出す
  it("異字同訓を、「体重を計る。米を量る。」の話で送り、答えを読める", async () => {
    const call = ollamaCaller({ kind: "ollama", url: BASE }, MODEL, fetcher);
    const text = "　体重を計る。米を量る。\n";
    const input = { path: "作り物_確認用/本文/第1話.txt", text, memoMarkers: DEFAULT_MEMO_MARKERS, keepWords: [], narrow: ijiDokunNarrowOf([text], DEFAULT_MEMO_MARKERS, []) };
    const started = Date.now();
    const result = await checkEpisodeIjiDokun(input, call);
    const record = { model: MODEL, seconds: Math.round((Date.now() - started) / 1000), asked: ijiDokunCandidatesOf(input).map((c) => c.sentence), calls: result.calls, rejected: result.rejected, findings: result.findings.map((f) => [f.target, f.suggestion, f.reason, f.explanation]), failures: result.failures };
    // vitest は記録の行を出さないことがあるので、ファイルにも残す
    if (process.env.NOVELAI_REAL_OLLAMA_OUT) writeFileSync(process.env.NOVELAI_REAL_OLLAMA_OUT, JSON.stringify(record, null, 2));
    console.log(JSON.stringify(record));
    expect(result.failures).toEqual([]);
    expect(result.calls).toBe(1);
  }, 600_000);

  // 矛盾検知（引継ぎ書 309章）：設定と食い違う所を2つ仕込んだ話と、食い違いの無い話を1話ずつ。当たり外れは合否にせず、記録に出す
  it("矛盾検知を、食い違いを仕込んだ話と無い話で送り、確かめまで読める", async () => {
    const call = ollamaCaller({ kind: "ollama", url: BASE }, MODEL, fetcher);
    const root = "作り物_確認用";
    const episodes: Record<string, string[]> = {
      "第1話 手紙": ["　澪は、亡くなった父の手紙を読んだ。", "　灯台の鍵が入っていた。"],
      "第2話 鍵": ON_PLOT,
      "第3話 霧笛": [
        "　霧の夜だった。澪は右目の下のほくろに指を当てて、海を見た。",
        "「僕が鳴らすよ」と澪は言い、霧笛のひもを引いた。",
        "　低い音が、港のほうへ流れていった。",
        "　しばらくして、小さな船の灯りが見えた。",
      ],
    };
    const store = new MemoryFileStore();
    const put = (name: string, text: string) => store.putExternally(`${root}/${name}`, new TextEncoder().encode(text));
    for (const [name, lines] of Object.entries(episodes)) put(`本文/${name}.txt`, lines.join("\n"));
    const mio = {
      ...emptyCharacter("char_001", "澪"),
      summary: "灯台を継いだ姉",
      appearance: "左目の下にほくろがある",
      speechStyle: "ていねいな話し方",
      firstPerson: { default: "わたし", variants: [] },
      appearedChapters: [1, 2, 3],
    };
    put("設定/characters/char_001.json", JSON.stringify(mio));
    const ground = (await readContradictionGround(store, root))!;
    const capability = contradictionCapabilityFor("ollama", MODEL, await ollamaContextWindow({ kind: "ollama", url: BASE }, MODEL, fetcher));
    for (const [name, chapter] of [["第2話 鍵", 2], ["第3話 霧笛", 3]] as const) {
      const episode = { fileName: `${name}.txt`, chapterStart: chapter, chapterEnd: chapter, kind: "本編" } as EpisodeFile;
      const started = Date.now();
      const result = await checkEpisodeContradictions({ path: `${root}/本文/${name}.txt`, text: episodes[name]!.join("\n"), memoMarkers: DEFAULT_MEMO_MARKERS, episode, label: name }, ground, capability, call);
      console.log(
        JSON.stringify({
          model: MODEL,
          name,
          seconds: Math.round((Date.now() - started) / 1000),
          calls: result.calls,
          shown: typoResultText(result, "本文や設定資料") + contradictionNotes({ ...result, badSettings: 0, skippedEpisodes: 0 }),
          findings: result.findings.map((f) => [f.line, f.reason, f.explanation, ...f.compare.map((c) => c.text)]),
        })
      );
      expect(result.failures).toEqual([]);
    }
  }, 900_000);

  // 伏線検知（引継ぎ書 310章）：意味ありげな小道具を仕込んだ話と、何も仕込んでいない話を1話ずつ。当たり外れは合否にしない
  it("伏線検知を、仕込んだ話と仕込んでいない話で送り、答えを読める", async () => {
    const call = ollamaCaller({ kind: "ollama", url: BASE }, MODEL, fetcher);
    const planted = [...ON_PLOT, "　手帳のあいだから、知らない名前の書かれた切符が落ちた。澪はすぐに拾い、誰にも言わなかった。", "　奥の扉だけは、どの鍵でも開かなかった。"];
    for (const [name, lines] of [["第2話 鍵", planted], ["第3話 菓子屋", OFF_PLOT]] as const) {
      const started = Date.now();
      const result = await checkEpisodeForeshadows({ path: `作り物_確認用/本文/${name}.txt`, text: lines.join("\n"), chapter: { chapterStart: 2, chapterEnd: 2 }, memoMarkers: DEFAULT_MEMO_MARKERS, properNouns: [] }, name, [], call);
      console.log(JSON.stringify({ model: MODEL, name, seconds: Math.round((Date.now() - started) / 1000), shown: typoResultText(result, undefined, "候補"), findings: result.findings.map((f) => [f.line, f.reason, f.explanation, f.original]) }));
      expect(result.failures).toEqual([]);
    }
  }, 900_000);

  // 伏線回収確認（引継ぎ書 313章）：2つの伏線のうち1つだけを回収する話と、どちらも回収しない話。当たり外れは合否にしない
  it("伏線回収確認を、回収する話としない話で送り、答えを読める", async () => {
    const call = ollamaCaller({ kind: "ollama", url: BASE }, MODEL, fetcher);
    const open = [
      { ...emptyForeshadow("foreshadow_001", "名前の書かれた切符"), note: "父が誰かを待っていたらしい", plantedChapter: 2, plantedQuote: "手帳のあいだから、知らない名前の書かれた切符が落ちた" },
      { ...emptyForeshadow("foreshadow_002", "開かない扉"), note: "奥に何かがある", plantedChapter: 2, plantedQuote: "奥の扉だけは、どの鍵でも開かなかった" },
    ];
    const resolves = [...ON_PLOT, "　切符の名前は、父の妹のものだった。父は毎晩、その人の乗った船を待って灯りをともしていたのだ。"];
    for (const [name, lines] of [["第4話 切符", resolves], ["第5話 菓子屋", OFF_PLOT]] as const) {
      const started = Date.now();
      const result = await checkEpisodeResolutions({ path: `作り物_確認用/本文/${name}.txt`, text: lines.join("\n"), chapter: { chapterStart: 4, chapterEnd: 4 }, memoMarkers: DEFAULT_MEMO_MARKERS, properNouns: [] }, name, open, new Set(), call);
      console.log(JSON.stringify({ model: MODEL, name, seconds: Math.round((Date.now() - started) / 1000), shown: typoResultText(result, "本文や伏線", "候補"), findings: result.findings.map((f) => [f.line, f.reason, f.explanation, f.original]) }));
      expect(result.failures).toEqual([]);
    }
  }, 900_000);
  // 表記ゆれの助言（引継ぎ書 320章）：地の文はひらがな・台詞だけ漢字の組。当たり外れは合否にしない。答えはファイルへ書く（vitest が記録の行を出さないことがある）
  it("表記ゆれの助言を1組送り、答えを読める", async () => {
    const call = ollamaCaller({ kind: "ollama", url: BASE }, MODEL, fetcher);
    const at = (lineText: string, line: number) => ({ filePath: "作り物_確認用/本文/第1話.txt", line, lineText, column: 0 });
    const group = {
      kind: "kana_kanji" as const,
      key: "よい",
      label: "よい ↔ 良い",
      forms: [
        { surface: "よい", occurrences: [at("　よい風が吹いていた。", 1), at("　波の音がよい。", 2), at("　灯りはよい具合に揺れた。", 3), at("　よい夜だった。", 4)] },
        { surface: "良い", occurrences: [at("「良い天気だな」と父は言った。", 5)] },
      ],
    };
    const started = Date.now();
    const outcome = await adviseNotation(notationAdviceMaterial(group), "作り物_確認用", call);
    const record = { model: MODEL, seconds: Math.round((Date.now() - started) / 1000), outcome };
    writeFileSync(path.join(os.tmpdir(), "novelai-real-notation-advice.json"), JSON.stringify(record, null, 2));
    console.log(JSON.stringify(record));
    expect(outcome.kind).toBe("answered");
  }, 300_000);
});
