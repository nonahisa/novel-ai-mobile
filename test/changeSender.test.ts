import { expect, test } from "vitest";
import { findChangeSender, senderOfMessage } from "../src/platform/changeSender";

/** GitHub の側で変えたのが、パソコンかモバイル版か（D0414。記録 452章）。推測では言わない */
test.each<[string, string | undefined]>([
  ["モバイル版で書いた", "モバイル版"],
  ["モバイル版で書いた：第1話、第2話 ほか3話\n", "モバイル版"],
  ["モバイル版の試し", undefined],
  ["2026-12-31 15:58 の執筆（3件）", "パソコン"],
  ["2026-12-31 15:58 の執筆（3件） 直した", undefined],
  ["取り込む前の自動保存（2件）", "パソコン"],
  ["Windows版で書いた：第1話・第2話・第3話 ほか2話", "パソコン"],
  ["Windows版で作品を書庫に入れた", "パソコン"],
  ["Windows版で試した", undefined],
  ["Update char_001.json", undefined],
  ["", undefined],
])("送信の説明「%s」→ %s", (message, expected) => expect(senderOfMessage(message)).toBe(expected));

const PC = "2026-12-31 15:58 の執筆（3件）";
const PHONE = "モバイル版で書いた";
const commit = (sha: string, message: string) => ({ sha, commit: { message } });
const ask = (range: unknown, touched: unknown, status = 200) => {
  const urls: string[] = [];
  const fetcher = async (url: string) => (urls.push(url), { status, json: async () => (url.includes("/compare/") ? range : touched) });
  return findChangeSender({ owner: "o", repo: "r", token: "t", base: "b", theirs: "h", path: "設定/人物 1.json", fetcher }).then((sender) => ({ sender, urls }));
};
const range = (...commits: ReturnType<typeof commit>[]) => ({ total_commits: commits.length, commits });

test("前に同期したあとで、その資料を変えた送信だけを見る", async () => {
  const { sender, urls } = await ask(range(commit("1", PHONE), commit("2", PC)), [commit("2", PC), commit("0", PHONE)]);
  expect(sender).toBe("パソコン");
  expect(urls).toEqual(["https://api.github.com/repos/o/r/compare/b...h?per_page=100", `https://api.github.com/repos/o/r/commits?sha=h&path=${encodeURIComponent("設定/人物 1.json")}&per_page=100`]);
});

test("混ざった・分からない送信がある・全部を見られない・調べられないときは言わない", async () => {
  const both = [commit("2", PC), commit("1", PHONE)];
  expect((await ask(range(...both), both)).sender).toBeUndefined();
  const odd = [commit("2", PC), commit("1", "直した")];
  expect((await ask(range(...odd), odd)).sender).toBeUndefined();
  expect((await ask({ total_commits: 300, commits: [commit("2", PC)] }, [commit("2", PC)])).sender).toBeUndefined();
  expect((await ask(range(commit("2", PC)), [])).sender).toBeUndefined();
  expect((await ask(range(commit("2", PC)), [commit("2", PC)], 403)).sender).toBeUndefined();
});
