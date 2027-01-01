import { AIWRITER_DIR, workUidStateOf } from "../shared";
import { githubFetch } from "./githubFetch";
import { GITHUB_API, type ApiFetch, type RepoRef } from "./githubCommitApi";

/**
 * **学習した文字変換の同期の守り**（辞書連携②。受付 T0057・D0112〜D0115・D0329〜D0333。`docs/辞書連携の作り方.md`）。
 *
 * Rittoku IME のエンジンが書く写し `<作品>/.aiwriter/ime/<端末の番号>.jsonl` には、未公開の人物名などが入る。だから2つの所で止める：
 * - **ふつうは無いものとして扱う**（{@link isLearningPath}）：送る物・未送信の数・競合・書き出しに入れない（`workPush.ts` の
 *   `collectChanges` ほか）。送れるのは、送る側が名指しした自分の端末の分だけ（作品ごとに1つ。`pushWork` の `prepareLearning`）
 * - **名指しする前に、送るたびに確かめる**（{@link checkLearningRepo}）：自分だけが見られる非公開のリポジトリか。1つでも外れる・
 *   訊けないなら送らない。原稿の送信は止めない
 *
 * 写しは書く端末が1つずつ違い、元はエンジンの記録にある。だから受信ではいつもあちらの中身を取り、作者に選ばせない（`syncConflict.ts`）
 */
const LEARNING_DIR = `${AIWRITER_DIR}/ime`;

/** 学習の写しの置き場の中か（作品のリポジトリでも、書庫の中の作品でも。`.aiwriter/exports/ime/` は別の物） */
export function isLearningPath(path: string): boolean {
  return `/${path}`.includes(`/${LEARNING_DIR}/`);
}

/** この端末の写しの、リポジトリの中の道（`prefix` は書庫の中の作品の `作品/`。番号の形はエンジンの `valid_dev` と同じ） */
export function learningPathOf(prefix: string, machineId: string): string | undefined {
  return /^[0-9a-fA-F]{8,32}$/.test(machineId) ? `${prefix}${LEARNING_DIR}/${machineId}.jsonl` : undefined;
}

/**
 * 学習を分ける作品の番号。**`config.json` に在るものだけ**（作った時刻や道から決めた番号は、パソコンと食い違って黙って届かないことがある）。
 * `test-` で始まる試しの作品は、エンジンが運ばない
 */
export function learningWorkUid(configText: string): string | undefined {
  try {
    const state = workUidStateOf(JSON.parse(configText));
    return state.kind === "present" && !state.workUid.startsWith("test-") ? state.workUid : undefined;
  } catch {
    return undefined;
  }
}

export type LearningRepo =
  /** 自分だけが見られる非公開のリポジトリ */
  | "private"
  /** 公開されている（GitHub Pages を出しているときも。非公開のリポジトリからでも、中身が外から見えうる） */
  | "public"
  /** フォーク・持ち主が自分でない・組織の物・ほかの人がいる・返事待ちの招待がある */
  | "shared"
  /** 編集部へ渡した写し */
  | "editor_copy"
  /** 確かめられなかった（通信・権限・読めない答え） */
  | "unknown";

/** 送る直前に訊く。覚えておかない（前に訊いたあとで、公開した・人を招いたかもしれない） */
export async function checkLearningRepo(
  input: Pick<RepoRef, "owner" | "repo"> & { token: string },
  fetcher: ApiFetch = (url, init) => githubFetch(url, init),
  apiBase = GITHUB_API
): Promise<LearningRepo> {
  const root = `${apiBase}/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const get = async (path: string): Promise<unknown> => {
    const response = await fetcher(`${root}${path}`, {
      method: "GET",
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${input.token}`, "X-GitHub-Api-Version": "2022-11-28" },
      // 覚えた古い答え（公開にする前・招く前）で決めない
      cache: "no-store",
    });
    if (response.status !== 200) throw new Error(`GitHub ${response.status}`);
    return response.json();
  };
  try {
    const repo = (await get("")) as { name?: unknown; private?: unknown; has_pages?: unknown; fork?: unknown; owner?: { login?: unknown; type?: unknown }; permissions?: { admin?: unknown } } | null;
    if (repo?.private === false || repo?.has_pages === true) return "public";
    const login = repo?.owner?.login;
    // フォークは、元の側の人からも見えうる
    if (repo?.fork === true) return "shared";
    if (repo?.private !== true || repo.has_pages !== false || repo.fork !== false || typeof repo.name !== "string" || typeof login !== "string") return "unknown";
    // 渡した写しの名前（`editorShare.ts` の `copyRepositoryName`。同じ名前があれば末尾に -2〜）。名前を替えた物も見る
    if ([repo.name, input.repo].some((name) => /-editing(-\d+)?$/i.test(name))) return "editor_copy";
    // 個人の置き場で管理できるのは持ち主だけ
    if (repo.owner?.type !== "User" || repo.permissions?.admin !== true) return "shared";
    const people = (await get("/collaborators?affiliation=all&per_page=100")) as { login?: unknown }[];
    const invited = (await get("/invitations?per_page=100")) as unknown[];
    if (!Array.isArray(people) || !Array.isArray(invited)) return "unknown";
    if (people.some((person) => person?.login !== login) || invited.length > 0) return "shared";
    return people.length === 1 ? "private" : "unknown";
  } catch {
    return "unknown";
  }
}
