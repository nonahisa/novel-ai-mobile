import { describe, expect, it } from "vitest";
import { MemoryFileStore } from "../src/platform/memoryFileStore";
import { applyFindingCarrying } from "../src/platform/sameLine";
import { EDITOR_PROPOSALS_PATH, acceptEditorProposalInFile, decideEditorProposal, decisionFailedText, handPlaceOf, placeDetectedProposal, placeHandProposal, readEditorProposals } from "../src/platform/editorProposals";

/**
 * 編集者の提案を、届いたときの行の文で当てる（本体 1.15.8。統合 #128・作者の決定 2026-12-10「厳しくする」「控えの道を外す」
 * 「設定が読めないときは断る」。引継ぎ書 292章）。
 *
 * 原稿を書き換える所なので、置く → 台帳 → 読む → ［採る］を通しで見て、最後の本文の字まで照らす。作品は作り物だけ
 */
const WORK = "灯台守_確認用";
const FILE = "本文/第1話 手紙.txt";
const PATH = `${WORK}/${FILE}`;
const CONFIG = `${WORK}/.aiwriter/config.json`;
const utf8 = (s: string) => new TextEncoder().encode(s);
const BODY = "霧が出た。\n姉は笑った。\n弟は黙っていた。\n";

function setup(text = BODY) {
  const store = new MemoryFileStore();
  store.putExternally(PATH, utf8(text));
  const body = async () => new TextDecoder().decode(await store.readFile(PATH));
  /** 選んだ字に、手書きの提案を置く（`nth` は同じ字の何番目か） */
  const place = async (target: string, suggestion: string, nth = 0) => {
    const saved = await body();
    let start = saved.indexOf(target);
    for (let i = 0; i < nth; i++) start = saved.indexOf(target, start + 1);
    const picked = handPlaceOf(saved, { start, end: start + target.length }, "edit");
    if (!picked.ok) throw new Error(picked.reason);
    const result = await placeHandProposal({ store, workRoot: WORK, file: FILE, savedText: saved, place: picked, kind: "edit", suggestion, reason: "", editor: "henshu", now: new Date("2026-12-10T05:00:00Z") });
    expect(result).toEqual({ ok: true });
    return (await readEditorProposals(store, WORK)).at(-1)!;
  };
  const accept = async (id: string) => acceptEditorProposalInFile(store, PATH, (await readEditorProposals(store, WORK)).find((view) => view.id === id)!, WORK);
  const rows = async () => new TextDecoder().decode(await store.readFile(`${WORK}/${EDITOR_PROPOSALS_PATH}`)).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
  return { store, body, place, accept, rows, write: (next: string) => store.putExternally(PATH, utf8(next)), config: (next: string) => store.putExternally(CONFIG, utf8(next)) };
}

describe("置くとき：届いたときの行を台帳に持たせる", () => {
  it("手書きの提案に、行の文と、上のメモでない行の数を持たせる（メモの行は数えない）", async () => {
    const env = setup(`// メモ\n${BODY}`);
    await env.place("姉", "兄");
    expect((await env.rows())[0]).toMatchObject({ line: 3, lineText: "姉は笑った。", bodyLine: 1, bodyLineAt: 1 });
  });
  it("作品が選んだメモの印で数える。印が読めなければ行の文だけ", async () => {
    const env = setup(`%% メモ\n${BODY}`);
    env.config(JSON.stringify({ memoMarkers: ["percent"] }));
    await env.place("姉", "兄");
    expect((await env.rows())[0]).toMatchObject({ bodyLineAt: 1 });
    const broken = setup();
    broken.config("{ 壊れ");
    await broken.place("姉", "兄");
    const row = (await broken.rows())[0]!;
    expect(row.lineText).toBe("姉は笑った。");
    expect(row).not.toHaveProperty("bodyLine");
    expect(row).not.toHaveProperty("bodyLineAt");
  });
  it("機械の検出から置く提案にも持たせる。話を読めなければ、今までどおりの形で置く", async () => {
    const env = setup();
    const finding = { line: 2, original: "姉は笑った。", target: "笑った", suggestion: "微笑んだ", reason: "" };
    await placeDetectedProposal({ store: env.store, workRoot: WORK, path: PATH, finding, kind: "proofread", editor: "henshu" });
    expect((await env.rows())[0]).toMatchObject({ lineText: "姉は笑った。", bodyLine: 1, bodyLineAt: 1 });
    const missing = new MemoryFileStore();
    await placeDetectedProposal({ store: missing, workRoot: WORK, path: PATH, finding, kind: "proofread", editor: "henshu" });
    expect((await readEditorProposals(missing, WORK))[0]).toMatchObject({ target: "笑った" });
  });
});

describe("［採る］：届いたときの行を探して当てる", () => {
  it("上にメモの行を足してずれても、正しい行に当たる", async () => {
    const env = setup();
    const { id } = await env.place("姉", "兄");
    env.write(`// あとで直す\n// もう1つ\n${BODY}`);
    expect(await env.accept(id)).toBe("applied");
    expect(await env.body()).toBe("// あとで直す\n// もう1つ\n霧が出た。\n兄は笑った。\n弟は黙っていた。\n");
  });
  it("触っていなければ、今までどおり当たる", async () => {
    const env = setup();
    const { id } = await env.place("姉", "兄");
    expect(await env.accept(id)).toBe("applied");
    expect(await env.body()).toBe(BODY.replace("姉", "兄"));
  });
  it("本文の行を足してずれ、同じ字のある別の行が提案の行に来ても、その行を書き換えない", async () => {
    const env = setup("霧が出た。\n姉は笑った。\n");
    const { id } = await env.place("姉", "兄");
    const now = "霧が出た。\n姉は怒った。\n姉は笑った。\n";
    env.write(now);
    expect(await env.accept(id)).toBe("stale");
    expect(await env.body()).toBe(now);
  });
  it("同じ文の行が2つあるとき、もう片方の写しを書き換えない", async () => {
    const env = setup("姉は笑った。\n霧が出た。\n姉は笑った。\n");
    // 下の写し（3行目）に置き、頭の2行をメモで増やす形でなく、あいだの行をメモにして数だけずらす
    const { id } = await env.place("姉", "兄", 1);
    const now = "// 一\n// 二\n姉は笑った。\n霧が出た。\n姉は笑った。\n";
    env.write(now);
    expect(await env.accept(id)).toBe("stale");
    expect(await env.body()).toBe(now);
  });
  it("作者が手で直した行への提案は断る（作者の決定 2026-12-10）", async () => {
    const env = setup();
    const { id } = await env.place("姉", "兄");
    const now = BODY.replace("姉は笑った。", "姉は静かに笑った。");
    env.write(now);
    expect(await env.accept(id)).toBe("stale");
    expect(await env.body()).toBe(now);
  });
  it("同じ行の2件：片方を採ったあとのもう片方は断る（作者の決定 2026-12-10。行の文の無い古い提案は今までどおり付け替える）", async () => {
    const env = setup();
    const first = await env.place("姉", "兄");
    const second = await env.place("笑った", "微笑んだ");
    expect(await env.accept(first.id)).toBe("applied");
    const after = await env.body();
    expect(await env.accept(second.id)).toBe("stale");
    expect(await env.body()).toBe(after);
  });
  it("移した先で当てた書き換えは、移した先の行で控える（同じ行の AI の指摘が、そのあとも当たる）", async () => {
    const env = setup("霧が出た。\n妹から手紙がが届いた。\n");
    const { id } = await env.place("妹", "弟");
    env.write("// メモ\n霧が出た。\n妹から手紙がが届いた。\n");
    expect(await env.accept(id)).toBe("applied");
    const next = applyFindingCarrying(PATH, { line: 3, original: "妹から手紙がが届いた。", target: "がが", suggestion: "が" }, new Date(Date.now() - 5_000).toISOString(), await env.body());
    expect(next).toMatchObject({ kind: "applied", text: "// メモ\n霧が出た。\n弟から手紙が届いた。\n" });
  });
  it("採るときにメモの印が読めない：数を持つ提案は、触っていなくても断り、設定のせいだと分かる", async () => {
    const env = setup();
    const { id } = await env.place("姉", "兄");
    env.config("{ 壊れ");
    expect(await env.accept(id)).toBe("config");
    expect(await env.body()).toBe(BODY);
  });
  it("数を持たない提案は、印が読めなくても、行の文が一字違わず同じときだけ当てる", async () => {
    const env = setup();
    env.config("{ 壊れ");
    const { id } = await env.place("姉", "兄");
    const shifted = `// メモ\n${BODY}`;
    env.write(shifted);
    expect(await env.accept(id)).toBe("config");
    expect(await env.body()).toBe(shifted);
    env.write(BODY);
    expect(await env.accept(id)).toBe("applied");
    expect(await env.body()).toBe(BODY.replace("姉", "兄"));
  });
  it("行の文の無い古い提案は今までどおり。設定が壊れていても採れる", async () => {
    const env = setup();
    const { id } = await env.place("姉", "兄");
    const old = (await env.rows())[0]!;
    for (const key of ["lineText", "bodyLine", "bodyLineAt"]) delete old[key];
    env.store.putExternally(`${WORK}/${EDITOR_PROPOSALS_PATH}`, utf8(`${JSON.stringify(old)}\n`));
    env.config("{ 壊れ");
    expect(await env.accept(id)).toBe("applied");
    expect(await env.body()).toBe(BODY.replace("姉", "兄"));
  });
});

it("［採る］で本文は直ったのに記録を書けなかった：もう一度押すと、本文に二度当てずに記録だけをする（引継ぎ書 393章）", async () => {
  const env = setup(BODY);
  const { id } = await env.place("姉", "姉さん");
  expect(await env.accept(id)).toBe("applied");
  const after = await env.body();
  const real = env.store.writeFile.bind(env.store);
  env.store.writeFile = async () => Promise.reject(new Error("書けない（作り物）"));
  await expect(decideEditorProposal(env.store, WORK, id, "accepted", "sakka")).rejects.toThrow("書けない");
  expect(decisionFailedText(WORK, id)).toContain("本文は直しましたが");
  env.store.writeFile = real;
  expect(await env.accept(id)).toBe("applied");
  expect(await env.body()).toBe(after);
  await decideEditorProposal(env.store, WORK, id, "accepted", "sakka");
  expect((await readEditorProposals(env.store, WORK)).find((view) => view.id === id)?.status).toBe("accepted");
  // 記録できたら覚えを消す（本文が変わったあとの［採る］は、今までどおり断る）
  expect(await env.accept(id)).not.toBe("applied");
  expect(decisionFailedText(WORK, id)).toBe("採否を保存できませんでした");
});
