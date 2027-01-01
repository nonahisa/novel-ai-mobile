import { HIDE_KEYBOARD } from "./ownKeyboard";

/**
 * **端末の［戻る］キー**（Android の戻るボタン・戻る身ぶり。設計書 4.3）。
 *
 * 押したときは、画面の中で押すのと同じ道を通す（別の戻り方を作らない）。
 *
 * 1. 真ん中の窓が出ていれば、窓を閉じる側（［とどまる］［やめる］［閉じる］）を押す。捨てる側は押さない
 * 1a. note の記事の［見出し］の一覧（`noteTools.ts`）が出ていれば、それを閉じる
 * 1b. 色の付いた名前の資料（`.term-sheet`。設計書 5.7）が出ていれば、それを閉じる（原稿は離れない）
 * 1c. AIに相談の画面（`.consult`。`consultPanel.ts`）が出ていれば、それを閉じる（原稿は離れない）
 * 1d. 自前のキーボードが出ていれば、それを閉じるだけ（途中の字は確定する。原稿は離れない。端末のキーボードと同じ。2026-12-30 作者の試し）
 * 2. 上のバーに［←］があれば、それを押す（原稿エディターなら保存を済ませてから話の一覧へ。`shell.ts`）
 * 3. 下のタブの［作品］以外にいれば、［作品］へ
 * 4. ［作品］にいれば、アプリを裏へ回す（閉じない。書きかけの控えや自動保存は裏へ回るときに済ませる）
 *
 * Capacitor の App は、聞き手を付けないと WebView の履歴を戻すだけで、
 * ［←］が `location.replace` で移る作りと食い違い、戻らないことがあった（2026-11-16 エミュレーター）。
 * 配線は `main.ts`
 */
export type HardwareBackAction = "dialog" | "menu" | "sheet" | "consult" | "keyboard" | "back" | "home" | "minimize";

/** 見えている自前のキーボード（ほかのタブの下に隠れている物は数えない） */
function shownKeyboard(doc: Document): HTMLElement | undefined {
  return [...doc.querySelectorAll<HTMLElement>(".own-kb")].find((part) => part.getClientRects().length > 0);
}

export function hardwareBackAction(doc: Document, hash: string): HardwareBackAction {
  if (doc.querySelector(".dialog-backdrop")) return "dialog";
  if (doc.querySelector(".note-heading-menu")) return "menu";
  if (doc.querySelector(".term-sheet:not([hidden])")) return "sheet";
  if (doc.querySelector(".consult:not([hidden])")) return "consult";
  if (shownKeyboard(doc)) return "keyboard";
  if (doc.querySelector(".appbar-back")) return "back";
  const tab = hash.replace(/^#\/?/, "");
  return tab === "" || tab === "works" ? "minimize" : "home";
}

export function handleHardwareBack(doc: Document, minimize: () => void): HardwareBackAction {
  const action = hardwareBackAction(doc, doc.location?.hash ?? "");
  switch (action) {
    case "dialog": {
      const dialogs = doc.querySelectorAll<HTMLElement>(".dialog-backdrop");
      const top = dialogs[dialogs.length - 1]!;
      (top.querySelector<HTMLElement>('[data-answer="no"]') ?? top.querySelector<HTMLElement>('[data-answer="ok"]'))?.click();
      break;
    }
    case "menu":
      doc.querySelector(".note-heading-menu")?.dispatchEvent(new Event("close"));
      break;
    case "sheet":
      doc.querySelector<HTMLElement>(".term-sheet:not([hidden]) #termSheetClose")?.click();
      break;
    case "consult":
      doc.querySelector<HTMLElement>(".consult:not([hidden]) #consultClose")?.click();
      break;
    case "keyboard":
      shownKeyboard(doc)?.dispatchEvent(new Event(HIDE_KEYBOARD, { bubbles: true }));
      break;
    case "back":
      doc.querySelector<HTMLElement>(".appbar-back")!.click();
      break;
    case "home":
      doc.location.replace("#/works");
      break;
    case "minimize":
      minimize();
      break;
  }
  return action;
}
