import { GITHUB_API, type ApiFetch } from "./githubCommitApi";
import { githubFetch } from "./githubFetch";

/**
 * **競合した話・資料を、GitHub の側で変えたのは何か**（D0414「端末名で出せませんか？」。記録 452章）。送信の説明から、パソコンかモバイル版かまでを言う。
 *
 * **推測で名前を付けない。** 前に同期した版のあとで、その道を変えた送信が全部同じ種類のときだけ言う（混ざると、どちらの直しかは言えない）。
 * 説明を作者が書き換えた送信・GitHub で直に直した分・調べられないときは undefined（画面は「GitHub」）
 */
export type ChangeSender = "パソコン" | "モバイル版";

/** 統合の `syncCommitMessage` と、受け取る前の自動保存。Windows版は「Windows版で書いた」「Windows版で作品を書庫に入れた」（2027-01-02 に聞いた形）。モバイル版は `workSyncRun.ts` の送信の説明 */
export function senderOfMessage(message: string): ChangeSender | undefined {
  const first = message.split("\n")[0]!;
  if (/^モバイル版で書いた(：|$)/.test(first)) return "モバイル版";
  if (/^Windows版で(書いた(：|$)|作品を書庫に入れた$)/.test(first)) return "パソコン";
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} の執筆（\d+件）$/.test(first) || /^取り込む前の自動保存（\d+件）$/.test(first) ? "パソコン" : undefined;
}

interface Commit {
  sha?: unknown;
  commit?: { message?: unknown };
}

export async function findChangeSender(input: { owner: string; repo: string; token: string; base: string; theirs: string; path: string; fetcher?: ApiFetch; apiBase?: string }): Promise<ChangeSender | undefined> {
  const fetcher = input.fetcher ?? ((url, init) => githubFetch(url, init));
  const get = async (path: string): Promise<unknown> => {
    const response = await fetcher(`${input.apiBase ?? GITHUB_API}/repos/${input.owner}/${input.repo}${path}`, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${input.token}`, "x-github-api-version": "2022-11-28" },
    });
    if (response.status !== 200) throw new Error(`GitHub ${response.status}`);
    return response.json();
  };
  try {
    const [range, touched] = await Promise.all([
      get(`/compare/${input.base}...${input.theirs}?per_page=100`) as Promise<{ total_commits?: unknown; commits?: Commit[] }>,
      get(`/commits?sha=${input.theirs}&path=${encodeURIComponent(input.path)}&per_page=100`) as Promise<Commit[]>,
    ]);
    // 全部を見られなかったら言わない
    if (!Array.isArray(range.commits) || range.total_commits !== range.commits.length || !Array.isArray(touched)) return undefined;
    const fresh = new Set(range.commits.map((one) => one.sha));
    const senders = new Set(touched.filter((one) => fresh.has(one.sha)).map((one) => senderOfMessage(String(one.commit?.message ?? ""))));
    return senders.size === 1 ? [...senders][0] : undefined;
  } catch {
    return undefined;
  }
}
