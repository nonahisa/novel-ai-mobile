import { memoLineMask, type MemoMarkers, type NoteFormatRequest } from "../shared";
import { noteRules } from "./noteShape";

/**
 * **note の記事の道具帯**（D0348「noteのボタンは案1でお願いします」。記録 426章）。［取り消し］［やり直し］の右に足す。
 * 名前は統合のボタンと同じ。書き換えの決まりも統合の `applyNoteFormat`（もう一度押すと外れる）
 */
export const NOTE_TOOLS = [
  { id: "heading", label: "見出し" },
  { id: "bold", label: "太字" },
  { id: "bullet", label: "箇条書き" },
  { id: "quote", label: "引用" },
  { id: "numbered", label: "番号つき" },
  { id: "strike", label: "取り消し線" },
  { id: "rule", label: "区切り線" },
  { id: "link", label: "リンク" },
  { id: "toc", label: "目次" },
  { id: "code", label: "コード" },
] as const;
export type NoteToolId = (typeof NOTE_TOOLS)[number]["id"];

/** ［見出し］の一覧 */
export const NOTE_HEADINGS = [
  { id: "heading2", label: "大見出し" },
  { id: "heading3", label: "小見出し" },
  { id: "headingOff", label: "見出しを解除" },
] as const satisfies readonly { id: NoteFormatRequest; label: string }[];

const KIND_ACTIONS: Readonly<Record<string, NoteFormatRequest>> = { h2: "heading2", h3: "heading3", quote: "quote", bullet: "bullet", num: "numbered", code: "code", fence: "code" };

/** カーソルのある所（選んでいれば、その頭の行）に付いている書式。`pair` は、ボタンで入れた中身の無い記号の真ん中（作者の書いた `****` は太字と見ない） */
export function noteFormatsAt(text: string, sel: { start: number; end: number }, mode: string, markers?: MemoMarkers, pair?: number): Set<NoteFormatRequest> {
  const on = new Set<NoteFormatRequest>();
  const lines = text.split("\n");
  const memo = memoLineMask(lines, markers);
  const info = noteRules.noteLineInfos(lines, memo)[text.slice(0, sel.start).split("\n").length - 1];
  const line = info && KIND_ACTIONS[info.kind];
  if (line) on.add(line);
  for (const pair of noteRules.notePairsAt(text, sel.start, memo, mode)) {
    if (sel.start >= pair.start + pair.open && sel.end <= pair.end - pair.close) on.add(pair.kind === "nb" ? "bold" : "strike");
  }
  const empty = pair === sel.start ? emptyPairAt(text, sel.start) : undefined;
  if (empty && sel.start === sel.end) on.add(empty);
  return on;
}

/** 位置が、中身の無い太字・取り消し線（`**|**`）の真ん中か。何も選ばずにボタンを押したときの形 */
export function emptyPairAt(text: string, at: number): "bold" | "strike" | undefined {
  for (const [mark, action] of [["*", "bold"], ["~", "strike"]] as const) {
    if (text.slice(at - 2, at + 2) === mark.repeat(4) && at >= 2 && text[at - 3] !== mark && text[at + 2] !== mark) return action;
  }
  return undefined;
}

/** 帯にボタンを足す（1度だけ）。いまあるボタンは消さず、並びも変えない */
export function addNoteTools(strip: HTMLElement): void {
  if (strip.querySelector("[data-note]")) return;
  const after = strip.querySelector('[data-tool="redo"]')!;
  after.insertAdjacentHTML("afterend", NOTE_TOOLS.map((tool) => `<button type="button" data-note="${tool.id}"${tool.id === "heading" ? ' aria-haspopup="menu"' : ""}>${tool.label}</button>`).join(""));
}

/** 付いている書式のボタンを青くする */
export function markNoteTools(strip: HTMLElement, on: ReadonlySet<NoteFormatRequest>): void {
  for (const button of strip.querySelectorAll<HTMLElement>("[data-note]")) {
    const id = button.dataset.note as NoteToolId;
    if (id === "rule" || id === "link" || id === "toc") continue;
    const pressed = id === "heading" ? on.has("heading2") || on.has("heading3") : on.has(id);
    button.setAttribute("aria-pressed", String(pressed));
  }
}

/** ［見出し］の一覧を、ボタンの上に出す。選ぶ・外を押す・端末の［戻る］（`hardwareBack.ts`）で閉じる。焦点は動かさない */
export function openHeadingMenu(button: HTMLElement, on: ReadonlySet<NoteFormatRequest>, onPick: (action: NoteFormatRequest) => void): () => void {
  const menu = document.createElement("div");
  menu.className = "note-heading-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "見出し");
  menu.innerHTML = NOTE_HEADINGS.map((item) => `<button type="button" role="menuitemradio" data-heading="${item.id}" aria-checked="${on.has(item.id)}">${item.label}</button>`).join("");
  document.body.appendChild(menu);
  // キーボードの出入りや端末の回転で帯が動いても、閉じずにボタンの上へ付いていく（大きさが変わったら閉じる形では、iOS でキーボードが動いた拍子に選べなかった）
  let frame = 0;
  const place = () => {
    const at = button.getBoundingClientRect();
    const left = `${Math.max(8, Math.min(at.left, innerWidth - menu.offsetWidth - 8))}px`;
    const top = `${Math.max((window.visualViewport?.offsetTop ?? 0) + 8, at.top - menu.offsetHeight - 8)}px`;
    if (menu.style.left !== left) menu.style.left = left;
    if (menu.style.top !== top) menu.style.top = top;
    frame = requestAnimationFrame(place);
  };
  place();
  const onOutside = (event: Event) => {
    if (!menu.contains(event.target as Node) && !button.contains(event.target as Node)) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
  };
  const close = () => {
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("keydown", onKey, true);
    cancelAnimationFrame(frame);
    menu.remove();
  };
  document.addEventListener("pointerdown", onOutside, true);
  document.addEventListener("keydown", onKey, true);
  menu.addEventListener("close", close);
  menu.addEventListener("pointerdown", (event) => event.preventDefault());
  menu.addEventListener("click", (event) => {
    const id = (event.target as HTMLElement).closest<HTMLElement>("[data-heading]")?.dataset.heading as NoteFormatRequest | undefined;
    if (!id) return;
    close();
    // いま付いている見出しをもう一度選んだら外す（「# 題」は大見出しに見えるが、統合の決まりでは「## 」へ替わるだけなので、こちらで外す）
    onPick(on.has(id) ? "headingOff" : id);
  });
  return close;
}
