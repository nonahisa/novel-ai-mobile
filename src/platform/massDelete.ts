import { episodeNameOf, isEpisodeFileName } from "./paths";

/**
 * **消えた物が多すぎるときの見分け**（2026-12-24。PR 330 のレビューで残った形）：端末が、在る話を「無い」と言い切り、フォルダーの一覧も
 * 空で返したときは、作者がフォルダーの中の話を消した場合と見分けられない。そのまま送ると GitHub の側でも消えるので、
 * 送る前に作者に確かめる（呼ぶのは `workPush.ts` の `pushWork`。GitHub へも索引にも、まだ何もしていない所）。
 *
 * 数えるのは**フォルダーごと**：書庫や章のフォルダーの1つだけが読めなかったときも、全体の中では少しに見えて素通りしないように。
 * - 話：そのフォルダーの話の半分以上（1話だけのフォルダーなら、その1話）
 * - 話のほか（設定資料・台帳など）：2つ以上で、半分以上。`設定/characters/` のように分かれているので、設定・台帳のフォルダーの下を
 *   まとめた数でも見る（1つずつ別のフォルダーにある物が全部消えたときに、素通りしないように）
 */
export interface MassDeletion {
  /** 消えた話（リポジトリの中の道） */
  stories: string[];
  /** 話のほかの消えた物 */
  others: string[];
}

/**
 * 承認待ちの置き場（`.aiwriter/pending-…`）。まとめて承認すると全部消えるのがふつうで、消えても作り直せるので数えない
 * （2026-12-24 統合とそろえる決め）
 */
const isWaiting = (path: string): boolean => /(^|\/)\.aiwriter\/pending-/.test(path);

/** 話か（作品の設定を読まずに決める。設定・台帳のフォルダーの中は話に数えない） */
const isStory = (path: string): boolean => {
  const parts = path.split("/");
  return isEpisodeFileName(path) && !parts.slice(0, -1).some((part) => part === "設定" || part.startsWith("."));
};
/** 設定・台帳のフォルダーまでの道（`作品/設定/`・`.aiwriter/`）。どちらでもなければ、その物のフォルダー */
const settingsRootOf = (path: string): string => {
  const parts = path.split("/").slice(0, -1);
  const at = parts.findIndex((part) => part === "設定" || part.startsWith("."));
  return at < 0 ? folderOf(path) : `${parts.slice(0, at + 1).join("/")}/`;
};
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);

/**
 * `allBefore` は前の版にあった道（送る範囲の中）、`allDeleted` は消したことになる道（**名前を替えただけの物は、呼ぶ側で除く**）。
 * 多すぎなければ undefined。多すぎるときは、多すぎるフォルダーの分だけでなく、消える物を全部返す（作者が全部見て決める）
 */
export function massDeletion(allBefore: readonly string[], allDeleted: readonly string[], suspicious: ReadonlySet<string> = new Set()): MassDeletion | undefined {
  const before = allBefore.filter((path) => !isWaiting(path));
  const deleted = allDeleted.filter((path) => !isWaiting(path));
  const count = (paths: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const path of paths) {
      const keys = isStory(path) ? [`話:${folderOf(path)}`] : new Set([`他:${folderOf(path)}`, `他:${settingsRootOf(path)}`]);
      for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };
  const had = count(before);
  // 保存の途中で止まって無くなったのかもしれない物（`rescueLost.ts`）は、1つでも訊く
  const tooMany = deleted.some((path) => suspicious.has(path.normalize("NFC"))) || [...count(deleted)].some(([key, gone]) => gone * 2 >= (had.get(key) ?? gone) && (key.startsWith("話") || gone >= 2));
  if (!tooMany) return undefined;
  return { stories: deleted.filter(isStory), others: deleted.filter((path) => !isStory(path)) };
}

const SHOWN = 8;

/** 無くなった物の言い方（「原稿が12話」「原稿が12話と、ほかのファイルが3件」「ファイルが3件」） */
export function massDeletionCount({ stories, others }: MassDeletion): string {
  return [
    ...(stories.length > 0 ? [`原稿が${stories.length}話`] : []),
    ...(others.length > 0 ? [`${stories.length > 0 ? "ほかの" : ""}ファイルが${others.length}件`] : []),
  ].join("と、");
}

/** 窓のボタン（2026-12-24 作者の選択）。［消していない］が、送らずに止める側 */
export const MASS_DELETE_KEEP = "消していない（同期をやめる）";
export const MASS_DELETE_SEND = "自分で消した（同期する）";
/** 無くなった物を、前に同期した中身で戻す（2026-12-24 作者の答え「窓と同期の画面の両方」。`restoreDeleted.ts`） */
export const MASS_DELETE_RESTORE = "GitHub から戻す";

/**
 * 送る前の確かめの窓の文。何が起きているか・このまま同期するとどうなるかを先に言い、題を見せる（題は8つまで）。
 * 2026-12-24 作者「消したものとして送りますは意味がわからない。何が起きてるかわかるようにして」。
 * ほかの端末でも消えるのは、受信があちらで消えた話を端末からも消すため（`syncConflict.ts` の `integrateIncoming`。
 * その端末に送っていない書き換えがある話だけは、消さずにどちらを残すかを訊く）
 */
export function massDeletionQuestion(found: MassDeletion): string {
  const names = [...found.stories.map(episodeNameOf), ...found.others.map((path) => path.slice(path.lastIndexOf("/") + 1))];
  const rest = names.length - SHOWN;
  return [
    `${massDeletionCount(found)}、この端末で見つからなくなっています。`,
    "このまま同期すると、GitHub からも削除されます。ほかの端末でも、次の同期で削除されます。",
    "ご自身で削除しましたか？",
    "",
    ...names.slice(0, SHOWN).map((name) => `・${name}`),
    ...(rest > 0 ? [`ほか ${rest}${found.others.length > 0 ? "件" : "話"}`] : []),
  ].join("\n");
}
