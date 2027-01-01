import { escapeHtml } from "./menuScreen";
import type { EpisodePlotView } from "../platform/episodePlotView";

/**
 * **単話プロットを、原稿を書きながら見る**（2026-12-12 作者の答え「案A と C の複合」「帯を押すとキーボードを下げて全部」。引継ぎ書 318章。
 * 絵は `docs/試作/単話プロットを書きながら見る案.html#combo`）。読むだけ。
 *
 * - 電話の縦（幅 600 未満）：道具帯のすぐ上（＝キーボードのすぐ上）に細い帯。展開の箇条書きを1つずつ出し、左右の矢印で送る。
 *   上のバーの［プロット］で、原稿の所をプロット全体に入れ替える（キーボードは出したまま）。帯を押すと、キーボードを下げて全部を出す
 * - 中・広い段：横の板の［単話プロット］のタブ（`episodeScreen.ts`）。中身は `renderEpisodePlotBody`
 *
 * **キーボードを出したまま**にするため、帯の矢印と［プロット］は押しても欄の焦点を外さない（道具帯・向きの切り替えと同じ）。
 * 入れ替えても原稿の欄は消さず、上に重ねる（消すと焦点が外れてキーボードが閉じる）。重ねているあいだに本文が変わったら
 * （打った・変換を確定した）、その場で原稿へ戻す（見えない所へ字が入り続けないように。`textChanged`）
 */
export interface EpisodePlotStrip {
  /** 読んだ結果を入れ直す（話を開いたとき・合本でカーソルの話が替わったとき） */
  show(view: EpisodePlotView): void;
  /** 本文が変わった（打った・道具帯・取り消し）。重ねていれば原稿へ戻す */
  textChanged(): void;
  /** 原稿に重ねているか */
  covering(): "swap" | "all" | undefined;
}

const ARROW_LEFT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`;
const ARROW_RIGHT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>`;

/** 読めないとき・無いときの1行。「無い」と「在るのに読めない」を混ぜない */
export function episodePlotProblem(view: EpisodePlotView): string | undefined {
  switch (view.kind) {
    case "noChapter":
      return "この話は話数を読み取れないため、単話プロットを表示できません";
    case "none":
      return `第${view.chapter}話の単話プロットは、まだありません`;
    case "unreadable":
      return `第${view.chapter}話の単話プロットを読み込めません：${view.reason}`;
    case "ok":
      return undefined;
  }
}

/**
 * プロットの全部。**ファイルの文を上から全部**出す（作者のメモも知らない節も消さない）。見出し・箇条書きは見た目で分け、
 * 記号（`#`・`-`）は出さない。読むだけなので、字は替えない
 */
export function renderEpisodePlotBody(view: EpisodePlotView): string {
  const problem = episodePlotProblem(view);
  if (problem !== undefined || view.kind !== "ok") return `<p class="plot-empty">${escapeHtml(problem ?? "")}</p>`;
  const out: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length > 0) out.push(`<ul>${list.join("")}</ul>`);
    list = [];
  };
  for (const line of view.text.split("\n")) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    const bullet = /^\s*(?:[-*+・]|\d+[.)])\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      out.push(heading[1]!.length === 1 ? `<h3>${escapeHtml(heading[2]!)}</h3>` : `<h4>${escapeHtml(heading[2]!)}</h4>`);
    } else if (bullet) list.push(`<li>${escapeHtml(bullet[1]!)}</li>`);
    else if (line.trim() === "") flush();
    else {
      flush();
      out.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  flush();
  return out.join("");
}

export function mountEpisodePlotStrip(
  screen: HTMLElement,
  deps: {
    /** 押した時点で原稿の欄で書いていたか（iOS は指を離すと欄から焦点が外れる） */
    editorFocused(): boolean;
    /** 欄へ焦点を戻す（キーボードを出したままにする） */
    refocus(): void;
  }
): EpisodePlotStrip {
  const main = screen.querySelector<HTMLElement>(".ms-main")!;
  const host = screen.querySelector<HTMLElement>("#msHost")!;
  const tools = screen.querySelector<HTMLElement>("#msTools");
  const strip = document.createElement("div");
  strip.className = "plot-strip";
  strip.id = "plotStrip";
  strip.hidden = true;
  strip.innerHTML =
    `<button type="button" class="plot-strip-arrow" id="plotPrev" aria-label="前の展開">${ARROW_LEFT}</button>` +
    `<button type="button" class="plot-strip-text" id="plotStripText"><span class="plot-strip-label" id="plotStripLabel"></span><span class="plot-strip-item" id="plotStripItem"></span></button>` +
    `<button type="button" class="plot-strip-arrow" id="plotNext" aria-label="次の展開">${ARROW_RIGHT}</button>`;
  main.insertBefore(strip, tools ?? null);
  const cover = document.createElement("section");
  cover.className = "plot-cover";
  cover.id = "plotCover";
  cover.setAttribute("aria-label", "単話プロット");
  cover.hidden = true;
  main.appendChild(cover);
  const toggle = document.createElement("button");
  toggle.className = "appbar-action plot-toggle";
  toggle.id = "plotToggle";
  toggle.textContent = "プロット";
  toggle.setAttribute("aria-pressed", "false");
  toggle.hidden = true;
  screen.querySelector<HTMLElement>(".appbar")!.appendChild(toggle);

  let view: EpisodePlotView | undefined;
  let index = 0;
  let mode: "swap" | "all" | undefined;
  let focusedAtPress = false;

  const items = () => (view?.kind === "ok" ? view.doc.items : []);
  /** 重ねる所を原稿の欄に合わせる（キーボードが出入りして欄の高さが替わるたびに） */
  const fit = () => {
    if (!mode) return;
    cover.style.top = `${host.offsetTop}px`;
    cover.style.height = `${host.offsetHeight}px`;
  };
  const paintStrip = () => {
    const list = items();
    // 展開が無ければ帯は出さない（送る物が無い）。重ねているあいだも出さない（絵のとおり）
    const visible = list.length > 0 && mode === undefined;
    strip.hidden = !visible;
    main.style.setProperty("--plot-strip-h", visible ? "64px" : "0px");
    if (list.length === 0) return;
    index = Math.min(Math.max(index, 0), list.length - 1);
    screen.querySelector("#plotStripLabel")!.textContent = `展開 ${index + 1}/${list.length}`;
    screen.querySelector("#plotStripItem")!.textContent = list[index]!.text;
    screen.querySelector<HTMLButtonElement>("#plotPrev")!.disabled = index === 0;
    screen.querySelector<HTMLButtonElement>("#plotNext")!.disabled = index === list.length - 1;
  };
  const setMode = (next: "swap" | "all" | undefined) => {
    mode = next;
    cover.hidden = mode === undefined;
    toggle.setAttribute("aria-pressed", String(mode !== undefined));
    main.dataset.plot = mode ?? "";
    if (mode && view) cover.innerHTML = renderEpisodePlotBody(view);
    paintStrip();
    fit();
  };
  const keepFocus = (event: Event) => {
    event.preventDefault();
    focusedAtPress = deps.editorFocused();
  };
  /**
   * 押す前に書いていて、焦点が外れていたときだけ戻す（iOS は指を離すと欄から焦点を外す）。戻す係はいったん外して当て直すので、
   * 外れていないのに呼ぶと、押すたびに欄の焦点が揺れる
   */
  const afterPress = () => {
    if (focusedAtPress && !deps.editorFocused()) deps.refocus();
    focusedAtPress = false;
  };
  for (const id of ["#plotPrev", "#plotNext"]) {
    const button = screen.querySelector<HTMLElement>(id)!;
    button.addEventListener("pointerdown", keepFocus);
    button.addEventListener("click", () => {
      index += id === "#plotPrev" ? -1 : 1;
      paintStrip();
      afterPress();
    });
  }
  // 帯の本文を押す：キーボードを下げて、プロットを全部（2026-12-12 作者の答え）
  screen.querySelector<HTMLElement>("#plotStripText")!.addEventListener("click", () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    setMode("all");
  });
  toggle.addEventListener("pointerdown", keepFocus);
  toggle.addEventListener("click", () => {
    if (mode) {
      setMode(undefined);
      afterPress();
      return;
    }
    setMode("swap");
    afterPress();
  });
  globalThis.visualViewport?.addEventListener("resize", fit);
  globalThis.addEventListener("resize", fit);

  return {
    show(next) {
      const sameChapter = view && "chapter" in view && "chapter" in next && view.chapter === next.chapter;
      view = next;
      if (!sameChapter) index = 0;
      // 読めないことも知らせる（無い・話数が無いときは何も出さない。帯は展開があるときだけ）
      toggle.hidden = next.kind !== "ok" && next.kind !== "unreadable";
      if (toggle.hidden && mode) setMode(undefined);
      else if (mode) cover.innerHTML = renderEpisodePlotBody(next);
      paintStrip();
    },
    textChanged() {
      if (mode) setMode(undefined);
    },
    covering: () => mode,
  };
}
