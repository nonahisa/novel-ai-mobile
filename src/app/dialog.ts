/**
 * **画面の中に出す、日本語のボタンの確認**（2026-11-07 Mac：`window.confirm` は、ボタンが端末の
 * 言葉（iOS のシミュレーターでは Cancel／OK）になる。作者には［保存しないで戻る］［とどまる］のように、
 * 何が起きるかが分かる日本語のボタンで訊く）。
 *
 * 答えは Promise で返す（`window.confirm` と違い、待つあいだ画面は止まらない）。
 * 背景を押したときと［とどまる］側は「いいえ」。いちばんに焦点を置くのも「いいえ」（押し間違いで捨てない）。
 * `stacked` は、字の長いボタンを2段に積む形（「いいえ」が上。文が長くて画面に入らないときは、文だけを送ってボタンを残す）。
 */
export function askChoice(message: string, yesLabel: string, noLabel: string, options: { stacked?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    backdrop.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true"><p class="dialog-message"></p><div class="dialog-actions"><button type="button" data-answer="no"></button><button type="button" class="danger" data-answer="yes"></button></div></div>`;
    backdrop.querySelector<HTMLElement>(".dialog-message")!.textContent = message;
    if (options.stacked) backdrop.querySelector(".dialog")!.classList.add("dialog-stacked");
    const yes = backdrop.querySelector<HTMLButtonElement>('[data-answer="yes"]')!;
    const no = backdrop.querySelector<HTMLButtonElement>('[data-answer="no"]')!;
    yes.textContent = yesLabel;
    no.textContent = noLabel;
    const answer = (value: boolean) => {
      backdrop.remove();
      resolve(value);
    };
    yes.addEventListener("click", () => answer(true));
    no.addEventListener("click", () => answer(false));
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) answer(false);
    });
    document.body.appendChild(backdrop);
    no.focus({ preventScroll: true });
  });
}

/**
 * 済むまで画面を覆い、下の物を押せなくする（名前を変えているあいだに、前の名前の話を開かせないなど）。終わったら返した関数を呼ぶ。
 * ボタンが無いので、端末の［戻る］でも閉じない（`hardwareBack.ts`）
 */
export function coverScreen(message: string): () => void {
  const backdrop = document.createElement("div");
  backdrop.className = "dialog-backdrop";
  backdrop.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true" tabindex="-1"><p class="dialog-message"></p></div>`;
  backdrop.querySelector<HTMLElement>(".dialog-message")!.textContent = message;
  // つないだキーボードの Tab・Enter でも、下の行を押せないように
  const under = [...document.body.children].filter((element): element is HTMLElement => element instanceof HTMLElement && !element.inert);
  for (const element of under) element.inert = true;
  document.body.appendChild(backdrop);
  backdrop.querySelector<HTMLElement>(".dialog")!.focus({ preventScroll: true });
  return () => {
    for (const element of under) element.inert = false;
    backdrop.remove();
  };
}

/**
 * 2択に［あとで］を添えた窓（ボタンは積む）。**背景・端末の［戻る］は［あとで］**（undefined）：うっかり閉じただけで「いいえ」と決めない
 */
export function askOrLater(message: string, yesLabel: string, noLabel: string, laterLabel = "あとで"): Promise<boolean | undefined> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    backdrop.innerHTML =
      `<div class="dialog dialog-stacked" role="alertdialog" aria-modal="true"><p class="dialog-message"></p>` +
      `<div class="dialog-actions"><button type="button" data-answer="no"></button><button type="button" data-answer="decline"></button><button type="button" class="danger" data-answer="yes"></button></div></div>`;
    backdrop.querySelector<HTMLElement>(".dialog-message")!.textContent = message;
    const answer = (value: boolean | undefined) => {
      backdrop.remove();
      resolve(value);
    };
    // data-answer="no" は、端末の［戻る］が押す所（`hardwareBack.ts`）
    for (const [key, label, value] of [["no", laterLabel, undefined], ["decline", noLabel, false], ["yes", yesLabel, true]] as const) {
      const button = backdrop.querySelector<HTMLButtonElement>(`[data-answer="${key}"]`)!;
      button.textContent = label;
      button.addEventListener("click", () => answer(value));
    }
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) answer(undefined);
    });
    document.body.appendChild(backdrop);
    backdrop.querySelector<HTMLButtonElement>('[data-answer="no"]')!.focus({ preventScroll: true });
  });
}

/**
 * **画面の中に出す、字を1行打つ窓**（C 組んで書く の［ルビ］の読み。2026-11-13）。
 * ［決める］で打った字を、［やめる］・背景を押す・Esc で undefined を返す。
 * 変換を確定する Enter では決めない（`isComposing`。日本語入力で読みを打つため）
 */
export function askText(
  message: string,
  options: {
    initial?: string;
    okLabel?: string;
    cancelLabel?: string;
    note?: string;
    validate?: (value: string) => string | undefined;
    /** 打った字を伏せる（API キー。画面に出さない・端末の予測や控えに残さない） */
    password?: boolean;
    placeholder?: string;
  } = {}
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    backdrop.innerHTML =
      `<div class="dialog" role="dialog" aria-modal="true"><p class="dialog-message"></p>` +
      `<input class="dialog-input" id="dialogInput" type="text" lang="ja" autocomplete="off" />` +
      `<p class="dialog-note"></p>` +
      `<div class="dialog-actions"><button type="button" data-answer="no"></button><button type="button" class="primary" data-answer="yes"></button></div></div>`;
    backdrop.querySelector<HTMLElement>(".dialog-message")!.textContent = message;
    const input = backdrop.querySelector<HTMLInputElement>(".dialog-input")!;
    const note = backdrop.querySelector<HTMLElement>(".dialog-note")!;
    note.textContent = options.note ?? "";
    input.value = options.initial ?? "";
    input.setAttribute("aria-label", message);
    if (options.password) {
      input.type = "password";
      input.setAttribute("autocapitalize", "off");
      input.setAttribute("spellcheck", "false");
      input.removeAttribute("lang");
    }
    if (options.placeholder) input.placeholder = options.placeholder;
    const yes = backdrop.querySelector<HTMLButtonElement>('[data-answer="yes"]')!;
    const no = backdrop.querySelector<HTMLButtonElement>('[data-answer="no"]')!;
    yes.textContent = options.okLabel ?? "決める";
    no.textContent = options.cancelLabel ?? "やめる";
    const close = (value: string | undefined) => {
      backdrop.remove();
      resolve(value);
    };
    const submit = () => {
      const problem = options.validate?.(input.value);
      if (problem) {
        note.textContent = problem;
        note.classList.add("warn");
        return;
      }
      close(input.value);
    };
    yes.addEventListener("click", submit);
    no.addEventListener("click", () => close(undefined));
    input.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      } else if (e.key === "Escape") {
        close(undefined);
      }
    });
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(undefined);
    });
    document.body.appendChild(backdrop);
    input.focus({ preventScroll: true });
    input.select();
  });
}

/**
 * **画面の中に出す、知らせるだけの窓**（ボタン1つ。自動保存が止まった・保存できなかったとき。
 * 2026-11-15 作者の答え「その場で真ん中の窓」）。閉じたら解ける
 */
export function tell(message: string, okLabel = "閉じる"): Promise<void> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    backdrop.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true"><p class="dialog-message"></p><div class="dialog-actions"><button type="button" class="primary" data-answer="ok"></button></div></div>`;
    backdrop.querySelector<HTMLElement>(".dialog-message")!.textContent = message;
    const ok = backdrop.querySelector<HTMLButtonElement>('[data-answer="ok"]')!;
    ok.textContent = okLabel;
    const close = () => {
      backdrop.remove();
      resolve();
    };
    ok.addEventListener("click", close);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });
    document.body.appendChild(backdrop);
    ok.focus({ preventScroll: true });
  });
}

/**
 * **知らせに、外のページへのリンクを1つ添える窓**（［…］→ 書き出しのあとの［◯◯の投稿ページを開く］。本体の設計書 6.68.6）。
 * リンクは `<a>` のまま置く（押すと Capacitor が端末のブラウザへ渡す。ヘルプの Discord と同じ道）。押したときだけ開き、
 * 勝手には開かない。リンクを押しても［閉じる］・背景を押しても窓を閉じる
 */
export function tellWithLink(message: string, link: { label: string; url: string }, closeLabel = "閉じる"): Promise<void> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    backdrop.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true"><p class="dialog-message"></p><div class="dialog-actions"><button type="button" data-answer="ok"></button><a class="dialog-link primary" data-answer="link"></a></div></div>`;
    backdrop.querySelector<HTMLElement>(".dialog-message")!.textContent = message;
    const ok = backdrop.querySelector<HTMLButtonElement>('[data-answer="ok"]')!;
    ok.textContent = closeLabel;
    const anchor = backdrop.querySelector<HTMLAnchorElement>('[data-answer="link"]')!;
    anchor.textContent = link.label;
    anchor.href = link.url;
    const close = () => {
      backdrop.remove();
      resolve();
    };
    ok.addEventListener("click", close);
    anchor.addEventListener("click", close);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });
    document.body.appendChild(backdrop);
    ok.focus({ preventScroll: true });
  });
}

/**
 * **画面の中に出す、いくつかから1つ選ぶ窓**（［作品］の［＋］の「GitHub から取り寄せる／新しく作る」。設計書 4.4.3）。
 * 選んだものの `id` を返す。［やめる］・背景を押す・端末の［戻る］（`data-answer="no"`）は undefined。
 * まだ作っていないもの（`planned`）は灰色の「未」で出し、選ぶと `id` を返す（呼ぶ側が「まだ作っていません」と知らせる）
 */
export function chooseFrom(
  /** `off`：灰色で出す（押すと選んだことになる。押した先で訳を知らせる。`aiReach.ts`） */
  options: readonly { id: string; label: string; planned?: boolean; off?: boolean }[],
  cancelLabel = "やめる",
  /** 窓の頭に出す問い（何を選ぶのか。続けて2つ選ばせるときなど） */
  title?: string
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    backdrop.innerHTML = `<div class="dialog dialog-choices" role="dialog" aria-modal="true"><div class="dialog-list"></div><div class="dialog-actions"><button type="button" data-answer="no"></button></div></div>`;
    const list = backdrop.querySelector<HTMLElement>(".dialog-list")!;
    if (title) {
      const head = document.createElement("p");
      head.className = "dialog-message";
      head.textContent = title;
      list.before(head);
    }
    for (const option of options) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.choice = option.id;
      button.textContent = option.label;
      if (option.off) {
        button.classList.add("off");
        button.setAttribute("aria-disabled", "true");
      }
      if (option.planned) {
        button.classList.add("planned");
        const badge = document.createElement("span");
        badge.className = "menu-badge";
        badge.textContent = "未";
        button.appendChild(badge);
      }
      list.appendChild(button);
    }
    const no = backdrop.querySelector<HTMLButtonElement>('[data-answer="no"]')!;
    no.textContent = cancelLabel;
    const close = (value: string | undefined) => {
      backdrop.remove();
      resolve(value);
    };
    list.addEventListener("click", (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>("[data-choice]");
      if (target) close(target.dataset.choice);
    });
    no.addEventListener("click", () => close(undefined));
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(undefined);
    });
    document.body.appendChild(backdrop);
    no.focus({ preventScroll: true });
  });
}

/**
 * **画面の中に出す、いくつか選ぶ窓**（作品の長押しの［シリーズ］で、つなぐ作品を選ぶ。2026-11-20 夜）。
 * 印を付けたものの `id` を並べて返す（何も付けなければ空の並び＝「全部外す」）。［やめる］・背景を押すと undefined
 */
export function chooseMany(
  message: string,
  options: readonly { id: string; label: string; checked?: boolean }[],
  okLabel = "決める",
  cancelLabel = "やめる"
): Promise<string[] | undefined> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop";
    backdrop.innerHTML = `<div class="dialog dialog-many" role="dialog" aria-modal="true"><p class="dialog-message"></p><div class="dialog-list"></div><div class="dialog-actions"><button type="button" data-answer="no"></button><button type="button" class="primary" data-answer="yes"></button></div></div>`;
    backdrop.querySelector<HTMLElement>(".dialog-message")!.textContent = message;
    const list = backdrop.querySelector<HTMLElement>(".dialog-list")!;
    for (const option of options) {
      const label = document.createElement("label");
      label.className = "dialog-check";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = option.id;
      box.checked = option.checked === true;
      const text = document.createElement("span");
      text.textContent = option.label;
      label.append(box, text);
      list.appendChild(label);
    }
    const yes = backdrop.querySelector<HTMLButtonElement>('[data-answer="yes"]')!;
    const no = backdrop.querySelector<HTMLButtonElement>('[data-answer="no"]')!;
    yes.textContent = okLabel;
    no.textContent = cancelLabel;
    const close = (value: string[] | undefined) => {
      backdrop.remove();
      resolve(value);
    };
    yes.addEventListener("click", () => close([...list.querySelectorAll<HTMLInputElement>("input:checked")].map((box) => box.value)));
    no.addEventListener("click", () => close(undefined));
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(undefined);
    });
    document.body.appendChild(backdrop);
    no.focus({ preventScroll: true });
  });
}
