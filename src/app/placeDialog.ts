/**
 * **作品の置き場を選ぶ窓**（引継ぎ書 374章。絵は `docs/試作/GitHub無しの作品の案`。2026-12-24 作者の答え）。
 * ［クラウドに置く］［この端末だけ］→ 使えるクラウドが2つ以上なら、どこに置くか。1つだけなら、はじめの窓にその名前を書いて次の窓は出さない。
 *
 * 使えるクラウドの一覧と、［この端末だけ］の注意の文は、製品ごとに違うので外から渡す（Windows版の頼み）。
 */
export interface CloudChoice<Id extends string> {
  id: Id;
  label: string;
}

export const LOCAL_ONLY_NOTE = "［この端末だけ］は、原稿がこの端末にしかありません。アプリを消したり端末をなくしたりすると、戻せません。";

/** 選んだクラウド・"local"（この端末だけ）・undefined（やめた）。使えるクラウドが無ければ、訊かずに "local" */
export async function choosePlace<Id extends string>(title: string, clouds: readonly CloudChoice<Id>[], localNote = LOCAL_ONLY_NOTE): Promise<Id | "local" | undefined> {
  if (clouds.length === 0) return "local";
  const only = clouds.length === 1 ? clouds[0] : undefined;
  for (;;) {
    const first = await ask(
      `「${title}」の保存先`,
      [
        { id: "cloud", label: only ? `クラウド（${only.label}）に保存` : "クラウドに保存", primary: true },
        { id: "local", label: "この端末だけ" },
      ],
      "やめる",
      localNote
    );
    if (first !== "cloud") return first === "local" ? "local" : undefined;
    if (only) return only.id;
    const picked = await ask("どのクラウドに保存しますか", clouds, "戻る");
    const cloud = clouds.find((candidate) => candidate.id === picked);
    if (cloud) return cloud.id;
  }
}

function ask(message: string, options: readonly { id: string; label: string; primary?: boolean }[], cancelLabel: string, note?: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    const dialog = document.createElement("div");
    dialog.className = "dialog dialog-stacked";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    const head = document.createElement("p");
    head.className = "dialog-message";
    head.textContent = message;
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const close = (value: string | undefined) => {
      backdrop.remove();
      resolve(value);
    };
    const add = (label: string, value: string | undefined): HTMLButtonElement => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", () => close(value));
      actions.append(button);
      return button;
    };
    for (const option of options) {
      const button = add(option.label, option.id);
      button.dataset.choice = option.id;
      if (option.primary) button.className = "primary";
    }
    // 端末の［戻る］が押す所（`hardwareBack.ts`）
    const cancel = add(cancelLabel, undefined);
    cancel.dataset.answer = "no";
    dialog.append(head, actions);
    if (note) {
      const line = document.createElement("p");
      line.className = "dialog-caution";
      line.textContent = note;
      dialog.append(line);
    }
    backdrop.append(dialog);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close(undefined);
    });
    document.body.append(backdrop);
    cancel.focus({ preventScroll: true });
  });
}
