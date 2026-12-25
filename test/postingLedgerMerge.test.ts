import { describe, expect, test } from "vitest";
import { mergePostingLedgers, weakenShiftedPosts } from "../src/platform/postingLedgerMerge";
import { mergeSettingsTexts } from "../src/platform/settingsMerge";
import { isPosted, parsePostingLedger, postingDoubt } from "../src/shared";

/** 投稿の記録の合わせ：公開済みの話が、訊かずに新しい話として出ないこと（引継ぎ書 380章） */
const PATH = "設定/投稿状態.json";
const SITE = "kakuyomu";
const file = (n: number) => `本文/第${n}話.txt`;
type Post = { episodePath: string; site: string; postedAt: string; answeredAlone?: boolean; siteEpisodeId?: string; bodyHash?: string };
const post = (n: number, day: number, extra: object = {}): Post => ({ episodePath: file(n), site: SITE, postedAt: `2026-12-${String(day).padStart(2, "0")}T00:00:00.000Z`, ...extra });
const ledger = (posts: Post[], extra: object = {}) => JSON.stringify({ schemaVersion: "1", sites: [{ site: SITE, newEpisodeUrl: "https://kakuyomu.jp/my/works/1177354054/episodes/new" }], posts, ...extra });

/** 話そのものに付く番号と印（別の話に付いて残っていないかを見る） */
const about = (name: string) => {
  const id = [...name].map((one) => one.codePointAt(0)!.toString(16).padStart(4, "0")).join("");
  return { siteEpisodeId: id, bodyHash: id.padEnd(64, "0").slice(0, 64) };
};

/** 1台の中の作品：話の並び（話の名札）と印 */
interface Side { stories: string[]; posts: Post[]; published: Set<string>; changed: Set<string> }
type Op = { kind: "post"; at: number } | { kind: "insert"; at: number } | { kind: "swap"; at: number };
function run(side: Side, op: Op, day: number): Side | undefined {
  const next: Side = { stories: [...side.stories], posts: side.posts.map((one) => ({ ...one })), published: new Set(side.published), changed: new Set(side.changed) };
  const move = (to: (n: number) => number) => {
    for (const one of next.posts) one.episodePath = file(to(Number(/\d+/.exec(one.episodePath)![0])));
    next.stories.forEach((name, at) => name !== side.stories[at] && next.changed.add(file(at + 1)));
  };
  if (op.at >= side.stories.length) return undefined;
  if (op.kind === "post") {
    if (next.posts.some((one) => one.episodePath === file(op.at + 1))) return undefined;
    next.posts.push(post(op.at + 1, day, about(next.stories[op.at]!)));
    next.published.add(next.stories[op.at]!);
  } else if (op.kind === "insert") {
    next.stories.splice(op.at, 0, `差し込み${day}`);
    move((n) => (n > op.at ? n + 1 : n));
  } else {
    if (op.at + 1 >= next.stories.length) return undefined;
    [next.stories[op.at], next.stories[op.at + 1]] = [next.stories[op.at + 1]!, next.stories[op.at]!];
    move((n) => (n === op.at + 1 ? n + 1 : n === op.at + 2 ? n - 1 : n));
  }
  return next;
}
const ops: Op[] = (["post", "insert", "swap"] as const).flatMap((kind) => [0, 1, 2, 3, 4].map((at) => ({ kind, at })));

test("総当たり：あちらの差し込み・入れ替え・投稿（2回まで）と、こちらの投稿（2回まで）を合わせても、公開済みの話を訊かずに新しい話として出さない", () => {
  let checked = 0;
  let asked = 0;
  const wrong: string[] = [];
  const other: string[] = [];
  for (const posted of [0, 1, 2, 3]) {
    const base: Side = { stories: ["甲", "乙", "丙", "丁", "戊"], posts: Array.from({ length: posted }, (_, n) => post(n + 1, n + 1, about(["甲", "乙", "丙"][n]!))), published: new Set(["甲", "乙", "丙", "丁"].slice(0, posted)), changed: new Set() };
    const after = (from: Side, all: Op[], day: number): [string, Side][] => {
      const one = all.flatMap((op) => { const next = run(from, op, day); return next ? [[`${op.kind}${op.at + 1}`, next] as [string, Side]] : []; });
      return [["なし", from], ...one, ...one.flatMap(([name, side]) => all.flatMap((op) => { const next = run(side, op, day + 1); return next ? [[`${name}→${op.kind}${op.at + 1}`, next] as [string, Side]] : []; }))];
    };
    const ourSides = after(base, ops.filter((op) => op.kind === "post"), 20);
    for (const [theirName, theirs] of after(base, ops, 10)) {
      for (const [ourName, ours] of ourSides) {
        const [b, o, t] = [ledger(base.posts), ledger(ours.posts), ledger(theirs.posts)];
        const merged = o === b ? t : t === b ? (weakenShiftedPosts(b, o, theirs.changed) ?? o) : o === t ? o : mergeSettingsTexts({ path: PATH, base: b, ours: o, theirs: t });
        checked++;
        if (merged === undefined) { asked++; continue; }
        const read = parsePostingLedger(JSON.parse(merged));
        const places = theirs.stories.map((_, at) => ({ path: file(at + 1), chapter: at + 1, collected: false }));
        for (const one of read.posts) {
          const name = theirs.stories[Number(/\d+/.exec(one.episodePath)![0]) - 1]!;
          if ((one.siteEpisodeId ?? about(name).siteEpisodeId) !== about(name).siteEpisodeId || (one.bodyHash ?? about(name).bodyHash) !== about(name).bodyHash) other.push(`${posted}話まで済み｜あちら ${theirName}｜こちら ${ourName}｜${one.episodePath} に ${one.siteEpisodeId}`);
        }
        const published = new Set([...ours.published, ...theirs.published]);
        theirs.stories.forEach((name, at) => {
          const target = { episodePath: file(at + 1) };
          if (published.has(name) && !isPosted(read, target, SITE) && postingDoubt(read, target, SITE, places) === "none") wrong.push(`${posted}話まで済み｜あちら ${theirName}｜こちら ${ourName}｜${name}`);
        });
      }
    }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  // サイトの話の番号・本文の印が、別の話に付いていない（付くと、出し直しで別の話の編集画面が開き、公開済みの話に別の文を貼らせる）
  expect([other.length, other.slice(0, 5)]).toEqual([0, []]);
  expect(checked).toBeGreaterThan(5_000);
  // 作者に選ばせる（選ばなかった側の印が落ちる）回が無い
  expect(asked).toBe(0);
});

describe("両方の印を残す", () => {
  const base = ledger([post(1, 1)]);
  const merge = (ours: string, theirs: string, from: string | undefined = base) => {
    const text = mergePostingLedgers({ path: PATH, ...(from === undefined ? {} : { base: from }), ours, theirs });
    return text === undefined ? undefined : JSON.parse(text);
  };
  test("別々の話に付けた印は両方残り、次の話の根拠にしない印になる。前からの印は変えない", () => {
    const merged = merge(ledger([post(1, 1), post(3, 5)]), ledger([post(1, 1), post(2, 4, { siteEpisodeId: "22" })], { futureField: "あちら" }));
    expect(merged.posts).toEqual([post(1, 1), post(2, 4, { answeredAlone: true }), post(3, 5, { answeredAlone: true })]);
    expect(merged.futureField).toBe("あちら");
  });
  test("同じ話の印は1件に。実際に投稿した印を「もう出している」の答えより優先し、別の話を指しうる番号は外す", () => {
    const merged = merge(ledger([post(1, 1), post(2, 5)]), ledger([post(1, 1), post(2, 9, { importedBaseline: true, answeredAlone: true, siteEpisodeId: "22" })]));
    expect(merged.posts).toEqual([post(1, 1), post(2, 5, { answeredAlone: true })]);
  });
  test("出し直しの印も両方残す。片方で消えた物は戻さない。「まだ1話も」は、印の在るサイトの分を落とす", () => {
    const revised = (n: number, day: number) => ({ episodePath: file(n), site: SITE, revisedAt: `2026-12-${day}T00:00:00.000Z` });
    const nothing = { nothingPostedYet: { answeredAt: "2026-12-01T00:00:00.000Z", sites: [SITE] } };
    const from = ledger([post(1, 1)], { revisions: [revised(1, 10)] });
    const merged = merge(ledger([post(1, 1), post(2, 5)], { revisions: [revised(1, 10), revised(1, 12)], ...nothing }), ledger([post(1, 1)], { revisions: [revised(1, 11)], ...nothing }), from);
    expect(merged.revisions).toEqual([revised(1, 11), revised(1, 12)]);
    expect(merged).not.toHaveProperty("nothingPostedYet");
  });
  test("片方で消し、もう片方で変えた・壊れている・新しい形なら、合わせない", () => {
    expect(merge(ledger([]), ledger([post(1, 9)]))).toBeUndefined();
    expect(merge("{ 壊れた", base)).toBeUndefined();
    expect(merge(ledger([post(1, 1)], { schemaVersion: "2" }), ledger([]))).toBeUndefined();
  });
  test("分かれる前の台帳が無くても（2台が別々に作った）、両方を残す", () => {
    expect(mergePostingLedgers({ path: PATH, ours: ledger([post(1, 1)]), theirs: ledger([post(2, 2)]) })).toContain("第1話");
  });
});
