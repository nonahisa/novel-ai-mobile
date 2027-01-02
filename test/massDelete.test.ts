import { describe, expect, it } from "vitest";
import { massDeletion, massDeletionQuestion } from "../src/platform/massDelete";
import { outcomeText } from "../src/platform/workSyncRun";

/** 消えた物が多すぎるときの見分け（2026-12-24） */
const stories = (folder: string, n: number) => Array.from({ length: n }, (_, i) => `${folder}/第${i + 1}話.txt`);

describe("多すぎるか", () => {
  it("フォルダーの話の半分から。半分より少なければ訊かない", () => {
    const before = stories("本文", 10);
    expect(massDeletion(before, before.slice(0, 4))).toBeUndefined();
    expect(massDeletion(before, before.slice(0, 5))?.stories).toHaveLength(5);
    expect(massDeletion(before, before)?.stories).toHaveLength(10);
    expect(massDeletion(stories("本文", 1), stories("本文", 1))).toBeDefined();
  });
  it("書庫の1作品・1つの章だけが丸ごと消えたときも、全体では少しでも訊く", () => {
    const before = [...stories("作品A/本文", 40), ...stories("作品B/本文", 3), ...stories("作品A/本文/第二章", 4)];
    expect(massDeletion(before, stories("作品B/本文", 3))?.stories).toHaveLength(3);
    expect(massDeletion(before, stories("作品A/本文/第二章", 4))?.stories).toHaveLength(4);
  });
  it("設定資料・台帳は、2つ以上で半分から。1つだけなら訊かない", () => {
    const before = [...stories("本文", 10), "設定/plot.md", "設定/characters/a.json", "設定/characters/b.json", "設定/characters/c.json", ".aiwriter/config.json"];
    expect(massDeletion(before, ["設定/plot.md"])).toBeUndefined();
    expect(massDeletion(before, ["設定/characters/a.json"])).toBeUndefined();
    expect(massDeletion(before, ["設定/characters/a.json", "設定/characters/b.json"])).toEqual({ stories: [], others: ["設定/characters/a.json", "設定/characters/b.json"] });
  });
  it("設定・台帳がフォルダーごとに1つずつでも、まとめて全部消えたら訊く。別の作品の設定とは混ぜない", () => {
    const settings = ["設定/plot.md", "設定/characters/a.json", "設定/world/b.json"];
    const ledger = [".aiwriter/config.json", ".aiwriter/stats/a.jsonl"];
    const before = [...stories("本文", 10), ...settings, ...ledger];
    expect(massDeletion(before, settings)?.others).toEqual(settings);
    expect(massDeletion(before, ledger)?.others).toEqual(ledger);
    expect(massDeletion(["作品A/設定/plot.md", "作品A/設定/x/a.json", ...Array.from({ length: 9 }, (_, i) => `作品B/設定/${i}/a.json`)], ["作品A/設定/plot.md", "作品A/設定/x/a.json"])).toBeDefined();
  });
  it("承認待ちの置き場（.aiwriter/pending-…）は数えない。ほかの台帳と一緒に消えても、出すのは台帳だけ", () => {
    const waiting = [".aiwriter/pending-updates/a.json", ".aiwriter/pending-updates/b.json", "作品/.aiwriter/pending-x.json"];
    const ledger = [".aiwriter/config.json", ".aiwriter/stats/a.jsonl"];
    expect(massDeletion([...stories("本文", 10), ...waiting, ...ledger], waiting)).toBeUndefined();
    expect(massDeletion([...waiting, ...ledger], [...waiting, ...ledger])).toEqual({ stories: [], others: ledger });
  });
  it("何も消えていなければ訊かない", () => expect(massDeletion(stories("本文", 3), [])).toBeUndefined());
});

describe("窓の文", () => {
  it("件数と題を出す。多ければ8つまでと、残りの数", () => {
    expect(massDeletionQuestion({ stories: stories("本文", 12), others: [] }).split("\n")).toEqual([
      "原稿が12話、この端末で見つからなくなっています。",
      "このまま同期すると、GitHub からも削除されます。ほかの端末でも、次の同期で削除されます。",
      "ご自身で削除しましたか？",
      "",
      ...Array.from({ length: 8 }, (_, i) => `・第${i + 1}話`),
      "ほか 4話",
    ]);
  });
  it("話のほかのファイルも無くなっていれば、分けて数える", () => {
    const text = massDeletionQuestion({ stories: stories("本文", 12), others: ["設定/plot.md"] });
    expect(text.split("\n")[0]).toBe("原稿が12話と、ほかのファイルが1件、この端末で見つからなくなっています。");
    expect(text).toContain("・第1話\n");
    expect(text.match(/^・/gm)).toHaveLength(8);
    expect(text).toMatch(/\nほか 5件$/);
    expect(massDeletionQuestion({ stories: [], others: ["設定/a.json", "設定/b.json"] })).toMatch(/^ファイルが2件、この端末で見つからなくなっています。/);
  });
  it("止めたときの同期の結果も、何が起きているかを言う", () =>
    expect(outcomeText({ kind: "mass_delete", found: { stories: stories("本文", 12), others: [] } })).toBe(
      "原稿が12話、この端末で見つからないため、送信を中止しました。GitHub からは削除していません。自分で削除した場合は、同期の画面の［GitHub へ送信］から同期できます"
    ));
});
