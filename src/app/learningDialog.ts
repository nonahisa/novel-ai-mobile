import type { LearningState } from "../platform/learningSync";

/**
 * **学習した文字変換の同期の窓**。文と並びは、作者が選んだ見本のとおり（D0333。`docs/試作/辞書連携の案/見本.png`）。
 * 見本に無いのは、⑤の「ほかの人も閲覧できます」より後ろの訳だけ
 */
const DETAILS = [
  ["GitHub に記録されるもの", "読みと、選択した表記（「かざみ」→「風見」など）。削除した語も、削除の記録として残ります", "操作の種類（選択・取り消し・登録・登録の解除）", "日付。送信した時刻も、原稿と同じく GitHub に残ります", "端末・作品・記録の番号と、行数。番号から、ほかの作品を含めた学習の件数が推測できます"],
  ["GitHub に記録されないもの", "句読点・カギかっこ・！？・改行を含むもの、読みが17字以上のもの", "ほかの作品やアプリで学習した内容", "Rittoku IME の設定の［辞書］に登録した語", "端末の名前"],
  ["注意事項", "作品を公開したり、ほかの人を招待したりすると、その人も閲覧できます。次回の同期で確認し、記録を停止してお知らせします", "削除しても、GitHub の変更履歴と、同期済みの端末には残ります"],
] as const;

const ONLY_HERE = "学習した文字変換は、この端末だけで使用します。";
/** 同期していない訳。`offline`：サインインしていない・この端末だけの作品 */
const REASONS: Record<Exclude<LearningState, "private"> | "local", string> = {
  shared: `この作品の GitHub は、ほかの人も閲覧できます。${ONLY_HERE}`,
  public: `この作品の GitHub は公開されています。${ONLY_HERE}`,
  editor_copy: `編集部へ渡した作品です。${ONLY_HERE}`,
  local: `この作品は GitHub と同期していません。${ONLY_HERE}`,
  no_uid: "パソコンの統合小説執筆環境で Rittoku IME との連動を有効にし、この作品を開いてから、受信してください。",
  unknown: "GitHub の公開範囲を確認できませんでした。通信できる状態で、もう一度お試しください。",
};
export type LearningStatus = LearningState | "local";

interface Button {
  id: string;
  label: string;
  className?: string;
}
/** `list` は縦に積むボタン、`actions` はいちばん下の並び。背景と端末の［戻る］は、`actions` の1つ目 */
export function openWindow(body: readonly HTMLElement[], list: readonly Button[], actions: readonly Button[]): Promise<string> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    const dialog = document.createElement("div");
    dialog.className = "dialog dialog-choices learning-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    const rows = document.createElement("div");
    rows.className = "dialog-list";
    const foot = document.createElement("div");
    foot.className = "dialog-actions";
    const put = (into: HTMLElement, { id, label, className }: Button) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.answer = id;
      button.textContent = label;
      if (className) button.className = className;
      button.addEventListener("click", () => close(id));
      into.append(button);
      return button;
    };
    const close = (id: string) => {
      backdrop.remove();
      resolve(id);
    };
    for (const button of list) put(rows, button);
    for (const button of actions) put(foot, button);
    const text = document.createElement("div");
    text.className = "learning-body";
    text.append(...body);
    dialog.append(text, ...(list.length > 0 ? [rows] : []), foot);
    backdrop.append(dialog);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close(actions[0]!.id);
    });
    document.body.append(backdrop);
    foot.querySelector("button")!.focus({ preventScroll: true });
  });
}
export const element = (tag: string, text: string, className = "") => {
  const made = document.createElement(tag);
  made.textContent = text;
  if (className) made.className = className;
  return made;
};

async function showDetails(): Promise<void> {
  const body = DETAILS.flatMap(([title, ...lines]) => {
    const list = document.createElement("ul");
    list.append(...lines.map((line) => element("li", line)));
    return [element("h3", title), list];
  });
  await openWindow(body, [], [{ id: "no", label: "戻る" }]);
}

const DETAIL_BUTTON: Button = { id: "details", label: "記録される内容と注意事項" };

/** ①：同期するか。［あとで］・背景・端末の［戻る］は false */
export async function askLearningSync(): Promise<boolean> {
  for (;;) {
    const answer = await openWindow(
      [
        element("h2", "学習した文字変換を、パソコンとスマホで同期しますか"),
        element("p", "執筆中に学習した文字変換を、原稿と一緒に、その作品の GitHub に記録します。未公開の人物名や、短い台詞が含まれることがあります。"),
        element("p", "対象は、あなただけが閲覧できる非公開の作品に限ります。"),
      ],
      [DETAIL_BUTTON],
      [{ id: "no", label: "あとで" }, { id: "yes", label: "同期する", className: "primary" }]
    );
    if (answer !== "details") return answer === "yes";
    await showDetails();
  }
}

/** GitHub の記録を消すかの問い。どこから来たか（見本は `docs/試作/辞書連携の案2/見本.png` の A-1〜A-4。D0357） */
export type RemovalReason = "asked" | "stopped" | "shared" | "public";
const REMOVAL: Record<RemovalReason, readonly string[]> = {
  asked: ["GitHub の記録を削除しますか", "この作品の GitHub から、学習した文字変換の記録を削除します。この端末での同期も、すべての作品で停止します。"],
  stopped: ["GitHub の記録も削除しますか", "同期を停止しました。この作品の GitHub には、これまでの記録が残っています。"],
  shared: ["ほかの人も、学習した文字変換の記録を閲覧できます", "この作品の GitHub を、ほかの人も閲覧できるようになりました。新しい記録は停止しています。これまでの記録を削除しますか。"],
  public: ["学習した文字変換の記録が公開されています", "この作品の GitHub が公開されました。新しい記録は停止しています。これまでの記録を削除しますか。"],
};
const REMOVAL_NOTE = "削除しても、GitHub の変更履歴と、同期済みの端末には残ります。ほかの端末で同期を続けていると、もう一度記録されることがあります。";

/** 背景と端末の［戻る］は、消さない側 */
export async function askLearningRemoval(title: string, reason: RemovalReason): Promise<boolean> {
  const [heading, text] = REMOVAL[reason];
  const answer = await openWindow([element("h2", heading!), element("p", `「${title}」`), element("p", text!), element("p", REMOVAL_NOTE, "learning-note")], [], [{ id: "no", label: reason === "asked" ? "やめる" : "残す" }, { id: "yes", label: "削除する", className: "primary" }]);
  return answer === "yes";
}

/** ④⑤：入のときの窓。`recorded` は、この作品の GitHub に記録が在るか（在るときだけ削除のボタンを出す） */
export async function showLearningStatus(title: string, status: LearningStatus, recorded: boolean): Promise<"stop" | "remove" | undefined> {
  for (;;) {
    const state = element("p", `「${title}」：`, "learning-state");
    if (status === "private") state.append("同期しています");
    else state.append(element("b", "同期していません"), document.createElement("br"), REASONS[status]);
    const answer = await openWindow([element("h2", "学習した文字変換の同期：入"), state], [DETAIL_BUTTON, { id: "stop", label: "同期の停止" }, ...(recorded ? [{ id: "remove", label: "GitHub の記録の削除" }] : [])], [{ id: "no", label: "閉じる" }]);
    if (answer !== "details") return answer === "stop" || answer === "remove" ? answer : undefined;
    await showDetails();
  }
}
