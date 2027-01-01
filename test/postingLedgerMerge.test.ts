import { describe, expect, test } from "vitest";
import { changedPostPaths, mergePostingLedgers, sameLedger, type FollowStory } from "../src/platform/postingLedgerMerge";
import { followStories } from "../src/platform/postingStoryFollow";
import { isPosted, parsePostingLedger, postingDoubt } from "../src/shared";

/** 投稿の記録の合わせ：印が、出した話に付いたまま動くこと（引継ぎ書 380章） */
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

/** 1台の中の作品：話の並び（話の名札と、直した回数）と印 */
interface Side { stories: string[]; edits: Map<string, number>; posts: Post[]; published: Set<string> }
type Op = { kind: "post" | "insert" | "swap" | "remove" | "edit"; at: number };
function run(side: Side, op: Op, day: number): Side | undefined {
  if (op.at >= side.stories.length) return undefined;
  const next: Side = { stories: [...side.stories], edits: new Map(side.edits), posts: side.posts.map((one) => ({ ...one })), published: new Set(side.published) };
  const numberOf = (one: Post) => Number(/\d+/.exec(one.episodePath)![0]);
  const move = (to: (n: number) => number) => next.posts.forEach((one) => (one.episodePath = file(to(numberOf(one)))));
  const name = side.stories[op.at]!;
  switch (op.kind) {
    case "post":
      if (next.posts.some((one) => one.episodePath === file(op.at + 1))) return undefined;
      next.posts.push(post(op.at + 1, day, about(name)));
      next.published.add(name);
      break;
    case "insert":
      next.stories.splice(op.at, 0, `差し込み${day}`);
      move((n) => (n > op.at ? n + 1 : n));
      break;
    case "swap":
      if (op.at + 1 >= next.stories.length) return undefined;
      [next.stories[op.at], next.stories[op.at + 1]] = [next.stories[op.at + 1]!, name];
      move((n) => (n === op.at + 1 ? n + 1 : n === op.at + 2 ? n - 1 : n));
      break;
    case "remove":
      next.stories.splice(op.at, 1);
      next.posts = next.posts.filter((one) => numberOf(one) !== op.at + 1);
      move((n) => (n > op.at + 1 ? n - 1 : n));
      break;
    case "edit":
      next.edits.set(name, (next.edits.get(name) ?? 0) + 1);
  }
  return next;
}
/**
 * 話の中身。直すと1行だけ替わる。`alike`：ひな形だけの話（どれも同じ中身。直した物だけ違う）・`near`：ひな形に2行だけ足した話
 */
type Look = "" | "alike" | "near";
const TEMPLATE = "# 題\n\n登場人物を書く所です。\n\n出来事を書く所です。ここに書き始めてください。\n終わりの一文を書く所です。\n";
const bodyOf = (side: Side, name: string, look: Look = "") =>
  look !== "" && ["乙", "丙", "丁"].includes(name) ? `${TEMPLATE}${look === "near" ? `${name}だけの一行。\n${name}だけのもう一行。\n` : ""}${side.edits.get(name) ? `書き足し${name}${side.edits.get(name)}` : ""}` : [1, 2, 3, 4, 5].map((n) => `${name}の${n}行目の文。${n === 3 ? `直し${side.edits.get(name) ?? 0}` : ""}`).join("\n");
const treeOf = (side: Side, look: Look) => new Map(side.stories.map((name, at) => [file(at + 1), bodyOf(side, name, look)]));

/** すべての組み合わせを回す（`theirDepth`・`ourDepth`：操作の数）。`hidden` なら、話の行き先が分からないことにする */
async function sweep(gaps: string[][], kinds: Op["kind"][], theirDepth: number, ourDepth: number, hidden: boolean, look: Look = "", again: Op["kind"][] = []) {
  const found = { checked: 0, asked: 0, numbers: [] as string[], silent: [] as string[], attached: [] as string[], secondSilent: [] as string[], secondAttached: [] as string[], differs: [] as string[] };
  const names = ["甲", "乙", "丙", "丁", "戊"];
  const all = (from: Side, some: Op[], depth: number, day: number): [string, Side][] => {
    let layer: [string, Side][] = [["", from]];
    const out = [...layer];
    for (let step = 0; step < depth; step++) {
      layer = layer.flatMap(([label, side]) => some.flatMap((op) => { const next = run(side, op, day + step); return next ? [[`${label}→${op.kind}${op.at + 1}`, next] as [string, Side]] : []; }));
      out.push(...layer);
    }
    return out;
  };
  const ops = (list: Op["kind"][]) => list.flatMap((kind) => names.map((_, at) => ({ kind, at })));
  for (const done of gaps) {
    const base: Side = { stories: names, edits: new Map(), posts: done.map((name, n) => post(names.indexOf(name) + 1, n + 1, about(name))), published: new Set(done) };
    const b = ledger(base.posts);
    const ourSides = all(base, ops(["post"]), ourDepth, 20);
    const paths = names.map((_, at) => file(at + 1));
    for (const [theirName, theirs] of all(base, ops(kinds), theirDepth, 10)) {
      const [from, to] = [treeOf(base, look), treeOf(theirs, look)];
      const known = await followStories(paths, { base: from, theirs: to, read: async (oid) => oid });
      const follow: FollowStory = hidden ? (path) => (from.get(path) === to.get(path) ? path : undefined) : known;
      for (const [ourName, ours] of ourSides) {
        const label = `済み ${done.join("")}｜GitHub ${theirName}｜この端末 ${ourName}`;
        found.checked++;
        const merged = mergePostingLedgers({ path: PATH, base: b, ours: ledger(ours.posts), theirs: ledger(theirs.posts), follow });
        if (merged === undefined) { found.asked++; continue; }
        // 送らないまま、もう一度受信する
        for (const op of ops(again)) {
          const later = run(theirs, op, 40);
          if (!later) continue;
          const [t1, t2] = [ledger(theirs.posts), ledger(later.posts)];
          const next = await followStories(changedPostPaths(t1, merged), { base: to, theirs: treeOf(later, look), read: async (oid) => oid });
          const second = mergePostingLedgers({ path: PATH, base: t1, ours: merged, theirs: t2, follow: next });
          const book = parsePostingLedger(JSON.parse(second!));
          const list = later.stories.map((_, at) => ({ path: file(at + 1), chapter: at + 1, collected: false }));
          const out = new Set([...ours.published, ...later.published]);
          later.stories.forEach((name, at) => {
            const target = { episodePath: file(at + 1) };
            if (out.has(name) && !isPosted(book, target, SITE) && postingDoubt(book, target, SITE, list) === "none") found.secondSilent.push(`${label}→受信→${op.kind}${op.at + 1}｜${name}`);
            const mark = book.posts.find((entry) => entry.episodePath === file(at + 1));
            if (mark?.siteEpisodeId !== undefined && mark.siteEpisodeId !== about(name).siteEpisodeId) found.secondAttached.push(`${label}→受信→${op.kind}${op.at + 1}｜${name}`);
          });
        }
        const read = parsePostingLedger(JSON.parse(merged));
        const places = theirs.stories.map((_, at) => ({ path: file(at + 1), chapter: at + 1, collected: false }));
        const published = new Set([...ours.published, ...theirs.published]);
        // あちらの記録に在った番号は、1つも消えない。こちらの番号も、話の行き先が分かるなら消えない
        const numbers = new Set(read.posts.map((one) => one.siteEpisodeId));
        for (const one of theirs.posts) if (!numbers.has(one.siteEpisodeId)) found.numbers.push(`${label}｜GitHubの ${one.episodePath}`);
        if (!hidden && look === "" && !theirName.includes("edit")) for (const name of ours.published) if (theirs.stories.includes(name) && !numbers.has(about(name).siteEpisodeId)) found.numbers.push(`${label}｜この端末の ${name}`);
        theirs.stories.forEach((name, at) => {
          const target = { episodePath: file(at + 1) };
          const marked = isPosted(read, target, SITE);
          // こちらで印を付けた話を、あちらが消していた回は、印の行き場が無いので比べない
          const lost = [...ours.published].some((one) => !theirs.stories.includes(one) && !base.published.has(one));
          // あちらが動かしたうえに直した話は追わない（次に訊く）ので、比べるのは直していない回だけ
          if (marked !== published.has(name) && !lost && !theirName.includes("edit")) found.differs.push(`${label}｜${name}`);
          if (published.has(name) && !marked && postingDoubt(read, target, SITE, places) === "none") found.silent.push(`${label}｜${name}`);
          const one = read.posts.find((entry) => entry.episodePath === file(at + 1));
          if (one && ((one.siteEpisodeId ?? about(name).siteEpisodeId) !== about(name).siteEpisodeId || (one.bodyHash ?? about(name).bodyHash) !== about(name).bodyHash)) found.attached.push(`${label}｜${name}`);
        });
      }
    }
  }
  return found;
}
const GAPS = [[], ["甲"], ["甲", "乙"], ["甲", "乙", "丙"], ["甲", "乙", "戊"], ["乙", "丁"]];
const EVERY: Op["kind"][] = ["post", "insert", "swap", "remove", "edit"];

describe("総当たり", () => {
  test("あちらの投稿・差し込み・入れ替え・削除・直しと、こちらの投稿（2回ずつ）：話が動いただけなら、合わせた印は本当に出した話とちょうど同じ。直しも混ざっていても、訊かずに出さない・番号を別の話に付けない・消さない", async () => {
    const found = await sweep(GAPS, EVERY, 2, 2, false);
    expect(found.checked).toBeGreaterThan(30_000);
    expect([found.asked, found.numbers.slice(0, 3), found.silent.slice(0, 3), found.attached.slice(0, 3), found.differs.slice(0, 5), found.differs.length]).toEqual([0, [], [], [], [], 0]);
  }, 60_000);
  test("あちらが3回動かしても同じ", async () => {
    const found = await sweep([["甲", "乙"], ["甲", "乙", "戊"]], ["insert", "swap", "remove", "post"], 3, 1, false);
    expect([found.asked, found.numbers.slice(0, 3), found.silent.slice(0, 3), found.attached.slice(0, 3), found.differs.slice(0, 5)]).toEqual([0, [], [], [], []]);
  }, 60_000);
  test("送らないまま、もう一度受信しても、訊く守りは外れない・番号も別の話に付かない", async () => {
    const found = await sweep([["甲", "乙"], ["甲", "乙", "戊"]], EVERY, 2, 1, false, "", ["remove", "edit", "swap", "insert"]);
    expect([found.secondSilent.length, found.secondSilent.slice(0, 5), found.secondAttached.length, found.secondAttached.slice(0, 5)]).toEqual([0, [], 0, []]);
  }, 120_000);
  test("同じ中身の話が並んでいる・ひな形がほとんどの話が並んでいる（空の下書きを足した・消した・直した）：別の話へ移さない・消えない・訊かずに出さない", async () => {
    for (const look of ["alike", "near"] as const) {
      const found = await sweep(GAPS, ["post", "insert", "remove", "edit"], 2, 1, false, look);
      expect([look, found.asked, found.numbers.slice(0, 3), found.silent.slice(0, 3), found.attached.slice(0, 3), found.silent.length, found.attached.length]).toEqual([look, 0, [], [], [], 0, 0]);
    }
  }, 60_000);
  test("話の行き先が分からないとき：公開済みの話を訊かずに新しい話として出さない・番号を別の話に付けない（付く話は違いうる）", async () => {
    const found = await sweep(GAPS, EVERY, 2, 2, true);
    expect([found.asked, found.numbers.slice(0, 3), found.silent.slice(0, 3), found.attached.slice(0, 3)]).toEqual([0, [], [], []]);
  }, 60_000);
});

describe("話の行き先を中身で追う", () => {
  const text = (name: string, edit = "") => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${name}の${n}行目の、少し長い文です。${n === 2 ? edit : ""}`).join("\n");
  const follow = async (path: string, base: Record<string, string>, theirs: Record<string, string>, part = false) =>
    (await followStories([path], { base: new Map(Object.entries(base)), theirs: new Map(Object.entries(theirs)), read: async (oid) => oid }))(path, part);
  test("動いていない・差し込みでずれた・改名した・その場で直しただけなら追う。動いたうえに直したら追わない", async () => {
    const base = { "あ.md": text("甲"), "い.md": text("乙") };
    expect(await follow("い.md", base, { ...base, "う.md": text("丙") })).toBe("い.md");
    expect(await follow("い.md", base, { "あ.md": text("甲"), "い.md": text("丙"), "う.md": text("乙") })).toBe("う.md");
    expect(await follow("い.md", base, { "あ.md": text("甲"), "う.md": text("乙") })).toBe("う.md");
    expect(await follow("い.md", base, { "あ.md": text("甲"), "い.md": text("丙"), "う.md": text("乙", "直した。") })).toBeUndefined();
    expect(await follow("い.md", base, { "あ.md": text("甲"), "い.md": text("乙", "直した。") })).toBe("い.md");
    // その場で少し直しただけなら、次の話が足されていても追う
    expect(await follow("い.md", base, { "あ.md": text("甲"), "い.md": text("乙", "直した。"), "う.md": text("丙") })).toBe("い.md");
  });
  test("この端末で書いた話はそのまま。同じ名前が両側にできた・消えた・中身が空・同じ中身が2つ・大きく書き直したら、分からない", async () => {
    const base = { "あ.md": text("甲"), "い.md": text("乙"), "空.md": "" };
    expect(await follow("新.md", base, base)).toBe("新.md");
    expect(await follow("新.md", base, { ...base, "新.md": text("丙") })).toBeUndefined();
    expect(await follow("い.md", base, { "あ.md": text("甲") })).toBeUndefined();
    // その名前にもう居ないと分かる：前からの別の話が来ている
    expect(await follow("い.md", base, { "い.md": text("甲") })).toBeNull();
    expect(await follow("空.md", base, { ...base, "空.md": text("丙") })).toBeUndefined();
    expect(await follow("い.md", base, { "い.md": text("丙"), "う.md": text("乙"), "え.md": text("乙") })).toBeUndefined();
    expect(await follow("い.md", base, { "い.md": text("全部書き直した") })).toBeUndefined();
    // 同じ中身の下書きが2つ：片方の版にだけ1つでも、決めない。あちらで何も動いていなければ、そのまま
    const twins = { ...base, "下書き1.md": text("丁"), "下書き2.md": text("丁") };
    expect(await follow("下書き2.md", twins, { ...base, "下書き1.md": text("丁") })).toBeUndefined();
    expect(await follow("下書き2.md", twins, { ...base, "下書き1.md": text("丙"), "下書き2.md": text("丁"), "下書き3.md": text("丁") })).toBeUndefined();
    expect(await follow("下書き2.md", twins, twins)).toBe("下書き2.md");
    // ひな形だけの下書きが1つ。あちらで書き上げ、次の下書きを足した
    const draft = { ...base, "う.md": "ここに書く。\n" };
    expect(await follow("う.md", draft, { ...base, "う.md": text("丙"), "え.md": "ここに書く。\n" })).toBeUndefined();
  });
  test("分かれたあとにこの端末で書き上げた話は、分かれる前の下書きでは追わない。少し直しただけなら追う", async () => {
    const [base, theirs] = [new Map([["あ.md", text("甲")], ["い.md", text("下書き")]]), new Map([["あ.md", text("甲")], ["い.md", text("丙")], ["う.md", text("下書き")]])];
    const at = async (ours: string) => (await followStories(["い.md"], { base, theirs, read: async (oid) => oid, ours: async () => ours }))("い.md", false);
    expect(await at(text("書き上げた話"))).toBeUndefined();
    expect(await at(text("下書き", "少し直した。"))).toBe("う.md");
  });
  test("話でないファイルの写しへは移さない：変換前の写し・同期の写し・ほかのフォルダー", async () => {
    const base = { "本文/1.txt": text("甲"), "本文/2.txt": text("乙") };
    for (const copy of ["以前のバージョン/2（変換前 2026-12-25）.txt", "書き出し/2.txt", "本文/2.conflict-2026-12-25-1000.txt", "本文/2.txt.bak"]) {
      expect(await follow("本文/2.txt", base, { ...base, "本文/2.txt": text("乙", "直した。"), [copy]: text("乙") }), copy).toBe("本文/2.txt");
      expect(await follow("本文/2.txt", base, { ...base, "本文/2.txt": text("全部書き直した"), [copy]: text("乙") }), copy).toBeUndefined();
    }
    // 拡張子だけを替えた
    expect(await follow("本文/2.txt", base, { "本文/1.txt": text("甲"), "本文/2.md": text("乙") })).toBe("本文/2.md");
  });
  test("同じ前書きの新しい話へは移さない（消した・直して動かした）", async () => {
    const preface = "この物語は、海辺の町に住む人たちの、ある冬の出来事を書いた物です。史実とは関わりがありません。登場する人の名前も、町の名前も、すべて作り物です。\n";
    const base = { "1.md": text("甲"), "2.md": `${preface}丁の短い本文。港の灯が、ひとつずつ消えていく夜のことだった。\n` };
    expect(await follow("2.md", base, { "1.md": text("甲"), "2.md": `${preface}新しい話。\n`, "3.md": "大きく直した丁。\n" })).toBeUndefined();
    expect(await follow("2.md", base, { "1.md": `${preface}新しい話。\n`, "2.md": text("甲") })).toBeNull();
  });
  test("分かれたあとにこの端末で書いた・名前を替えた話：あちらの並びが動いていなければそのまま、動いていれば分からない", async () => {
    const base = { "1.md": text("甲"), "2.md": text("乙") };
    expect(await follow("2_霧.md", base, { ...base, "1.md": text("甲", "直した。") })).toBe("2_霧.md");
    expect(await follow("2_霧.md", base, { "1.md": text("甲"), "2.md": text("差し込み"), "3.md": text("乙") })).toBeUndefined();
  });
  test("似た話が在るとき：いちばん近い1つに決まらなければ、決めない", async () => {
    const base = { "あ.md": text("甲"), "い.md": text("乙") };
    expect(await follow("い.md", base, { "あ.md": text("甲"), "い.md": text("乙", "直した。"), "う.md": text("乙", "写して直した。") })).toBeUndefined();
  });
  test("1ファイルに何話も入っている話は、ファイルが変わっていれば追わない", async () => {
    expect(await follow("全話.txt", { "全話.txt": text("甲") }, { "全話.txt": text("甲") }, true)).toBe("全話.txt");
    expect(await follow("全話.txt", { "全話.txt": text("甲") }, { "全話.txt": text("甲", "直した。") }, true)).toBeUndefined();
  });
});

describe("両方の印を残す", () => {
  const base = ledger([post(1, 1)]);
  const stay: FollowStory = (path) => path;
  const merge = (ours: string, theirs: string, from: string | undefined = base, follow = stay) => {
    const text = mergePostingLedgers({ path: PATH, ...(from === undefined ? {} : { base: from }), ours, theirs, follow });
    return text === undefined ? undefined : JSON.parse(text);
  };
  test("別々の話に付けた印は、番号も本文の印もそのまま両方残る。あちらの知らない欄も", () => {
    const theirs = ledger([post(1, 1, { siteEpisodeId: "11" }), post(2, 4, { siteEpisodeId: "22" })], { futureField: "GitHub" });
    const merged = merge(ledger([post(1, 1), post(3, 5, { bodyHash: "a".repeat(64) })]), theirs);
    expect(merged.posts).toEqual([post(1, 1, { siteEpisodeId: "11" }), post(2, 4, { siteEpisodeId: "22" }), post(3, 5, { bodyHash: "a".repeat(64) })]);
    expect(merged.futureField).toBe("GitHub");
  });
  test("行き先の分からない印：こちらの印からは番号と本文の印を外す。あちらの印の番号は残す。どちらも、次の話の根拠にしない。ほかのサイトの印は変えない", () => {
    const note = { ...post(1, 1), site: "note" };
    const merged = merge(ledger([post(1, 1), post(3, 5, { siteEpisodeId: "33", bodyHash: "a".repeat(64) })]), ledger([post(1, 1, { siteEpisodeId: "11" }), note]), base, () => undefined);
    expect(merged.posts).toEqual([post(1, 1, { siteEpisodeId: "11", answeredAlone: true }), note, post(3, 5, { answeredAlone: true })]);
  });
  test("その名前に別の話が居ると分かるなら、印を置かない。次の話では訊く", () => {
    const merged = merge(ledger([post(1, 1), post(3, 5)]), ledger([post(1, 1)]), base, () => null);
    expect(merged.posts).toEqual([post(1, 1, { answeredAlone: true })]);
  });
  test("同じ話の印は1件に。実際に投稿した印を「もう出している」の答えより優先し、番号は残す", () => {
    const merged = merge(ledger([post(1, 1), post(2, 5)]), ledger([post(1, 1), post(2, 9, { importedBaseline: true, answeredAlone: true, siteEpisodeId: "22", siteEpisodeIdChecked: "22" })]));
    expect(merged.posts).toEqual([post(1, 1), post(2, 5, { siteEpisodeId: "22", siteEpisodeIdChecked: "22" })]);
  });
  test("こちらで話の名前を替え、別の話に印を付けた：あちらで届いた番号は、新しい名前の印に付く", () => {
    const named = (extra: object = {}) => ({ ...post(1, 1, extra), episodePath: "本文/第1話_手紙.txt" });
    expect(merge(ledger([named(), post(2, 5)]), ledger([post(1, 1, { siteEpisodeId: "11" })])).posts).toEqual([named({ siteEpisodeId: "11" }), post(2, 5)]);
    // あちらでも動いていたら、どちらの名前か決められないので、次の話の根拠にしない
    expect(merge(ledger([named()]), ledger([{ ...post(1, 1), episodePath: file(2) }])).posts).toEqual([post(2, 1, { answeredAlone: true }), { ...named(), answeredAlone: true }]);
  });
  test("まとめて付けた印（日時が同じ）の話の名前を替えても、届いた番号は新しい名前へ。2つ替えたら決めない", () => {
    const marks = (names: string[], ids: (string | undefined)[] = []) => ledger(names.map((name, n) => ({ ...post(1, 1, { importedBaseline: true, ...(ids[n] ? { siteEpisodeId: ids[n] } : {}) }), episodePath: `本文/${name}.txt` })));
    const from = marks(["第1話", "第2話", "第3話"]);
    const theirs = marks(["第1話", "第2話", "第3話"], ["11", "22", "33"]);
    const named = (text: any) => text.posts.map((one: Post) => [one.episodePath, one.siteEpisodeId, one.answeredAlone]);
    expect(named(merge(marks(["第1話", "第2話", "第3話_題"]), theirs, from))).toEqual([["本文/第1話.txt", "11", undefined], ["本文/第2話.txt", "22", undefined], ["本文/第3話_題.txt", "33", undefined]]);
    // 決められない回も、あちらの番号は消さず、番号を取り違えない
    const two = named(merge(marks(["第1話", "第2話_題", "第3話_題"]), theirs, from, () => undefined));
    expect(two.filter(([path]: [string]) => !path.includes("_"))).toEqual([["本文/第1話.txt", "11", true], ["本文/第2話.txt", "22", true], ["本文/第3話.txt", "33", true]]);
    expect(two.filter(([path]: [string]) => path.includes("_")).every(([, id]: [string, string | undefined]) => id === undefined)).toBe(true);
  });
  test("同じ日時の印の話の名前を替え、あちらが前に差し込んでいたら、隣の話の番号を付けない", () => {
    const mark = (name: string, id?: string) => ({ ...post(1, 1, { importedBaseline: true, ...(id ? { siteEpisodeId: id } : {}) }), episodePath: `本文/${name}.txt` });
    const from = ledger([mark("第1話", "101"), mark("第2話", "102"), mark("第3話", "103")]);
    // あちら：第2話の前へ差し込み。第3話は、前の第2話（102）
    const theirs = ledger([mark("第1話", "101"), mark("第3話", "102"), mark("第4話", "103")]);
    const ours = ledger([mark("第1話", "101"), mark("第2話", "102"), mark("第3話_題", "103")]);
    for (const at of [undefined, "本文/第4話.txt"]) {
      const merged = merge(ours, theirs, from, (path) => (path === "本文/第3話.txt" ? at : undefined));
      const numbers = Object.fromEntries(merged.posts.map((one: Post) => [one.episodePath, one.siteEpisodeId]));
      expect(numbers).toEqual({ "本文/第1話.txt": "101", "本文/第3話.txt": "102", "本文/第4話.txt": "103", "本文/第3話_題.txt": undefined });
      expect(merged.posts.every((one: Post) => one.answeredAlone)).toBe(true);
    }
  });
  test("出し直しの印も両方残し、話の行き先へ移す。片方で消えた物は戻さない。「まだ1話も」は、印の在るサイトの分を落とす", () => {
    const revised = (n: number, day: number) => ({ episodePath: file(n), site: SITE, revisedAt: `2026-12-${day}T00:00:00.000Z` });
    const nothing = { nothingPostedYet: { answeredAt: "2026-12-01T00:00:00.000Z", sites: [SITE] } };
    const from = ledger([post(1, 1)], { revisions: [revised(1, 10)] });
    const merged = merge(ledger([post(1, 1), post(2, 5)], { revisions: [revised(1, 10), revised(1, 12)], ...nothing }), ledger([post(1, 1)], { revisions: [revised(1, 11)], ...nothing }), from, (path) => (path === file(1) ? file(4) : path));
    expect(merged.revisions).toEqual([revised(1, 11), revised(4, 12)]);
    expect(merged).not.toHaveProperty("nothingPostedYet");
  });
  test("壊れている・新しい形なら、合わせない。分かれる前の台帳が無くても、両方を残す", () => {
    expect(merge("{ 壊れた", base)).toBeUndefined();
    expect(merge(ledger([post(1, 1)], { schemaVersion: "3" }), ledger([]))).toBeUndefined();
    expect(mergePostingLedgers({ path: PATH, ours: ledger([post(1, 1)]), theirs: ledger([post(2, 2)]), follow: stay })).toContain("第1話");
  });
  test("こちらの台帳に名前が無いだけでは、あちらの印を消さない（途中で止まった受信のあと、行き先が分からない回）", () => {
    const from = ledger([post(1, 1), post(2, 2, { siteEpisodeId: "22" })]);
    const merged = merge(ledger([post(1, 1), post(3, 5)]), from, from, () => undefined);
    expect(merged.posts.find((one: Post) => one.episodePath === file(2))).toEqual(post(2, 2, { siteEpisodeId: "22", answeredAlone: true }));
    // 動いていないと分かるなら、消したとみる
    expect(merge(ledger([post(1, 1), post(3, 5)]), from, from).posts).toEqual([post(1, 1), post(3, 5)]);
  });
  test("こちらが足した印の話・並びの違いだけか", () => {
    expect(changedPostPaths(base, ledger([post(1, 1), post(3, 5)], { revisions: [{ episodePath: file(1), site: SITE, revisedAt: "2026-12-10T00:00:00.000Z" }] }))).toEqual([file(3), file(1)]);
    expect(sameLedger(ledger([post(1, 1), post(2, 2)]), ledger([post(2, 2), post(1, 1)]))).toBe(true);
    expect(sameLedger(ledger([post(1, 1)]), ledger([post(1, 2)]))).toBe(false);
  });
});
