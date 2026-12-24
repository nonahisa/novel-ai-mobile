/** 確定の知らせから、右傍線の受け口が残りの字を本文へ入れ終えるまで（`imeSinkPane.ts` は次の番で入れる） */
const COMMIT_MS = 50;

/**
 * 確定の合図（`compositionend`）から、確定した字が本文へ入りきるまでの間かを答える口を作る。変換中ではないが、面によっては字がまだ本文に
 * 無い（見たままの面は次の番で読む）。この間に欄を入れ替えると、確定した語が黙って消える（引継ぎ書 373章。統合 1.33.0 と同じ形）
 */
export function trackCommitting(host: EventTarget): () => boolean {
  let timer: ReturnType<typeof setTimeout> | undefined;
  host.addEventListener(
    "compositionend",
    () => {
      clearTimeout(timer);
      timer = setTimeout(() => (timer = undefined), COMMIT_MS);
    },
    true
  );
  return () => timer !== undefined;
}

/** 確定の字が入りきる前か、欄が見えていて、焦点が中にあり、変換中か（焦点が外れた・裏に回ったのに印だけ残った端末では、終わったとみなす） */
export function stillComposing(host: Node, composing: () => boolean, committing: () => boolean, doc: Document = document): boolean {
  return committing() || (composing() && doc.visibilityState !== "hidden" && host.contains(doc.activeElement));
}

/** 話を離れるときに、確定の合図を待つ上限 */
const LEAVE_WAIT_MS = 400;

/**
 * 話を離れるとき：変換の確定が本文へ入りきるまで待つ。焦点を外したあとに使うので、`whenSettled` と違って焦点は見ない
 * （合図が焦点より遅れて来る端末で、待たずに保存していた）。上限を過ぎてもまだ変換中なら false
 */
export async function waitCommitted(composing: () => boolean, committing: () => boolean): Promise<boolean> {
  for (let waited = 0; composing() || committing(); waited += 20) {
    if (waited >= LEAVE_WAIT_MS) return !composing();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return true;
}

/**
 * **変換が終わるまで待つ**（引継ぎ書 367章。2026-12-24 作者の答え「入れる」）。外の変更と合わせる前・合わせた本文を欄へ入れる前に使う。
 * 左傍線の欄では変換中のかなも欄の中身なので、待たないと、確定前のかなが合わせた本文に入って保存され、欄の書き換えで変換も途切れる。
 *
 * 変換していなければすぐ済む。`compositionend` が来ない端末に備え、欄から焦点が外れた・アプリが裏に回った・話を離れたときも済んだとみなす。
 * 時間では切らない（長く考えている変換を途切れさせない）
 */
export function whenSettled(host: Node, composing: () => boolean, gone: () => boolean, committing: () => boolean, doc: Document = document): Promise<void> {
  const busy = () => stillComposing(host, composing, committing, doc);
  if (!busy()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearInterval(timer);
      host.removeEventListener("compositionend", onEnd, true);
      host.removeEventListener("focusout", finish, true);
      doc.removeEventListener("visibilitychange", onHidden);
      resolve();
    };
    // 欄の聞き手が確定した字を本文へ入れたあとに見る。続けて次の変換が始まっていたら待ち続ける
    const onEnd = () => void setTimeout(() => !busy() && finish(), COMMIT_MS);
    const onHidden = () => {
      if (doc.visibilityState === "hidden") finish();
    };
    const timer = setInterval(() => (gone() || !busy()) && finish(), 500);
    host.addEventListener("compositionend", onEnd, true);
    host.addEventListener("focusout", finish, true);
    doc.addEventListener("visibilitychange", onHidden);
  });
}
