import { describe, expect, it } from "vitest";
import { readSuiteChoice, renderSuiteSheet, suiteConfirmGroups, suiteRunIds, SUITE_STORAGE_KEY, writeSuiteChoice, type SuiteChoice } from "../src/app/proofreadSuite";
import { paidConfirmGroupsHtml } from "../src/app/paidConfirm";

/** 上のバーの［校正］のまとめ実行（2026-12-14 作者の答え「案の2」・念押し「校正で選んだ内容は覚えてください」。引継ぎ書 332章） */
const memory = (initial?: string) => {
  const items = new Map<string, string>(initial === undefined ? [] : [[SUITE_STORAGE_KEY, initial]]);
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
};

describe("覚えた選び（readSuiteChoice・writeSuiteChoice）", () => {
  it("はじめは「この話」。印は統合の既定（この話は表記ゆれを除く）", () => {
    expect(readSuiteChoice(memory())).toEqual({ scope: "episode", episode: ["typo", "proofread", "contradiction"], work: ["notation", "typo", "proofread", "contradiction"] });
  });

  it("切り替えと印を、書いたとおりに読み戻す（アプリを閉じても残る）", () => {
    const storage = memory();
    const choice: SuiteChoice = { scope: "work", episode: ["ijidokun"], work: ["notation", "deviation"] };
    writeSuiteChoice(choice, storage);
    expect(readSuiteChoice(storage)).toEqual(choice);
  });

  it("知らない名前・この話に並ばない表記ゆれは捨て、並びの順にそろえる。読めない控えは既定", () => {
    expect(readSuiteChoice(memory(JSON.stringify({ scope: "work", episode: ["notation", "contradiction", "foreshadow", "typo"], work: ["contradiction", "notation", 3] }))))
      .toEqual({ scope: "work", episode: ["typo", "contradiction"], work: ["notation", "contradiction"] });
    expect(readSuiteChoice(memory("{壊れた"))).toEqual(readSuiteChoice(memory()));
  });
});

describe("窓（renderSuiteSheet・suiteRunIds）", () => {
  const choice: SuiteChoice = { scope: "episode", episode: ["typo", "deviation"], work: ["notation", "typo"] };

  it("AI が使えない校正は灰色。印は残すが、まとめて実行の数に入れない", () => {
    const html = renderSuiteSheet(choice, new Set(["deviation"]));
    // 押せる（訳と［AIの設定］へ。行き止まりにしない）が、印は変えない
    expect(html).toContain('data-suite-off="deviation"');
    expect(html).toContain('data-suite-check="deviation" checked aria-disabled="true"');
    expect(html).toContain("まとめて実行（1）");
    expect(suiteRunIds(choice, new Set(["deviation"]))).toEqual(["typo"]);
  });

  it("表記ゆれは「作品全体」のときだけ出す", () => {
    expect(renderSuiteSheet(choice, new Set())).toMatch(/<label class="pick-row" hidden><input type="checkbox" data-suite-check="notation"/);
    const work = renderSuiteSheet({ ...choice, scope: "work" }, new Set());
    expect(work).toMatch(/<label class="pick-row"><input type="checkbox" data-suite-check="notation" checked/);
    expect(work).toContain('data-suite-scope="work" aria-pressed="true"');
    expect(work).toContain("まとめて実行（2）");
  });

  it("実行する物が無ければ［まとめて実行］は押せない", () => {
    expect(renderSuiteSheet({ ...choice, episode: [] }, new Set())).toContain('id="suiteRun" disabled');
  });
});

describe("確認の窓は、まとめても1回（suiteConfirmGroups・paidConfirmGroupsHtml）", () => {
  const rows = [
    { label: "誤字脱字", providerId: "claude", providerName: "Claude", model: "claude-a", calls: 3, sends: "本文 約900字（1話）" },
    { label: "推敲", providerId: "claude", providerName: "Claude", model: "claude-a", calls: 2, sends: "本文 約900字（1話）" },
    { label: "矛盾検知", providerId: "ollama", providerName: "Ollama", model: "gemma", calls: 4, sends: "本文と設定資料" },
  ];

  it("同じ AI とモデルの校正は1組にまとめ、回数を足す", () => {
    const groups = suiteConfirmGroups(rows);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ labels: ["誤字脱字", "推敲"], providerId: "claude", notice: { calls: 5, sends: "誤字脱字：本文 約900字（1話）／推敲：本文 約900字（1話）" } });
    expect(groups[1]).toMatchObject({ labels: ["矛盾検知"], providerId: "ollama", notice: { calls: 4 } });
  });

  it("有料の組だけを1枚に並べる。手元の AI だけなら窓を出さない", () => {
    const html = paidConfirmGroupsHtml("校正", suiteConfirmGroups(rows))!;
    expect(html).toContain("校正を実行しますか");
    expect(html).toContain("誤字脱字・推敲");
    expect(html).not.toContain("矛盾検知");
    expect(html.match(/class="paid-group"/g)).toHaveLength(1);
    expect(paidConfirmGroupsHtml("校正", suiteConfirmGroups(rows.slice(2)))).toBeUndefined();
  });
});
