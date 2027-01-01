import { undecidedSet } from "./undecidedSet";
import { decideFeatureAI, paidUsageNotice, type MemoMarkers } from "../shared";
import { readAiChoices } from "../platform/aiAssignment";
import { CLOUD_PROVIDERS } from "../platform/aiKeys";
import { backgroundWork, whileWorking } from "../platform/backgroundWork";
import { CONSULT_GROUND_PARTS, planConsult, readConsultGround, type ConsultGround, type ConsultGroundPart, type ConsultPart, type ConsultPlan } from "../platform/consult";
import { replyCallerFor } from "../platform/consultCallers";
import type { ConsultExchange } from "../platform/consultHistory";
import type { DeviceSettings } from "../platform/deviceSettings";
import { manuscriptEpisodePlotChapter } from "../platform/episodePlotView";
import { noteFailure } from "../platform/failureLog";
import type { FileStore } from "../platform/fileStore";
import { toStorePath } from "../platform/paths";
import type { SecretVault } from "../platform/secretVault";
import { loadUsableAis, localMachinesOf, type AiEntry, type AiProviderId, type UsableAis } from "../platform/usableAi";
import { readWorkLayout, scanWorkFolder } from "../platform/workScan";
import type { EpisodeFile } from "../shared";
import { chooseAiForRun } from "./aiChoose";
import { pressAiOff, shortAiName, type AiBlock } from "./aiReach";
import { consultSessionFor, type ConsultPending } from "./consultSession";
import { askChoice, chooseFrom } from "./dialog";
import { escapeHtml, ICON_BACK } from "./menuScreen";
import { confirmPaidUsage } from "./paidConfirm";

/**
 * **AIに相談の画面**（作者の答え 2026-12-23。`docs/AIに相談の案.md` と、その絵4枚）。話の画面（`episodeScreen.ts`）の中に載せる。
 *
 * - 電話と iPad の縦は全画面、iPad の横は本文の右に並べる。**段は CSS だけで決める**（`style.css` の `.consult`。回しても、
 *   打ちかけの問いと原稿の欄を作り直さない）
 * - 送る本文は、送るときに原稿の欄から読む（保存前の字も）。**選んでいる所があれば、そこだけを送る**。選びを外せば話の本文に戻る
 * - 料金の確かめは、始めるときに1回（AI とモデルの組で覚える。`consultSession.ts`）。そのあとは［送信］の上に、AI の名前・有料・
 *   送る字数をいつも出す
 * - 本文も設定も書き換えない。やり取りはこの端末の中だけに残す
 */

/** 話の画面から、送るときのたびに読むもの */
export interface ConsultSource {
  text: string;
  start: number;
  end: number;
}

/** 話の画面が渡すもの（`shell.ts` から） */
export interface ConsultServices {
  settings: () => Promise<DeviceSettings>;
  vault: SecretVault;
  /** 選んでいない競合のある話（AI を当てない。設計書 6章） */
  undecidedConflicts: () => Promise<readonly string[]>;
}

export interface ConsultPanelDeps extends ConsultServices {
  store: FileStore;
  root: string;
  path: string;
  placeLabel: string;
  /** 欄の本文と選び。まだ開けていなければ undefined */
  source: () => ConsultSource | undefined;
  /** 待たせている字を本文へ入れる（送る直前だけ。字数の数え直しで呼ぶと、打っている途中の字が早く入る） */
  settle: () => void;
  toast: (text: string) => void;
  /** 開け閉めしたとき */
  onToggle: (open: boolean) => void;
}

export interface ConsultPanel {
  open(): void;
  close(): void;
  destroy(): void;
}

export const CONSULT_CONFLICT_REASON = "競合が残っている話は、AI の処理の対象外です";

/** 「約3,700字」（1,000字より少なければ、そのままの数） */
export function aboutChars(chars: number): string {
  return `約${(chars < 1000 ? chars : Math.round(chars / 100) * 100).toLocaleString("ja-JP")}字`;
}

/** ［送信］の上の AI の名前。料金のかかる AI は、本体の料金の確認と同じ言い方で「（有料）」を添える。手元の AI は宛先を見せる */
export function consultAiName(entry: Pick<AiEntry, "displayName" | "local">): string {
  if (entry.local) return entry.displayName;
  const head = paidUsageNotice(entry.displayName, "", { sends: "" }).lines[0];
  return head.endsWith("で送ります") ? head.slice(0, -"で送ります".length) : `${shortAiName(entry.displayName)}（有料）`;
}

const bubble = (item: ConsultPending, showQuote: boolean) =>
  `<div class="consult-ask">${showQuote && item.quote ? `<blockquote>${escapeHtml(item.quote)}</blockquote>` : ""}<p>${escapeHtml(item.question)}</p></div>`;

/** やり取りの並び。場所と選んだ所は、前のやり取りから替わったときだけ出す */
export function renderConsultList(exchanges: readonly ConsultExchange[], pending: ConsultPending | undefined, here: string): string {
  let place: string | undefined;
  let quote = "";
  const head = (next: string) => {
    if (next === place) return "";
    place = next;
    quote = "";
    return `<p class="consult-place">${escapeHtml(next)}</p>`;
  };
  const ask = (item: ConsultPending) => {
    const html = head(item.place) + bubble(item, item.quote !== quote);
    quote = item.quote;
    return html;
  };
  const rows = exchanges.map((item) => ask({ question: item.question, place: item.place, quote: item.quote ?? "" }) + `<div class="consult-reply"><p>${escapeHtml(item.reply)}</p></div>`);
  if (pending) rows.push(ask(pending) + `<div class="consult-reply consult-wait" role="status"><p>AI の回答を待っています</p></div>`);
  else rows.push(head(here));
  return rows.join("");
}

const PART_LABELS: Readonly<Record<ConsultPart, string>> = {
  text: "この話の本文",
  plot: "プロット",
  synopses: "前後の話のあらすじ",
  names: "登場人物の名前",
  settings: "設定資料",
  history: "これまでの会話",
  question: "質問",
  rules: "AI への頼み方",
};

/**
 * ［送る物］の中身。`all` は材料を全部入れたとき（外した物の字数も見せる）、`now` はいまの印で送る物。
 * 合計は `now`。外せるのは作品の材料だけ
 */
export function renderConsultParts(all: ConsultPlan, now: ConsultPlan, include: ReadonlySet<ConsultGroundPart>, errors: ConsultGround["errors"]): string {
  const cuts = (plan: ConsultPlan, part: ConsultPart): string => {
    switch (part) {
      case "text":
        return plan.textTruncated ? "一部だけ" : "";
      case "plot":
        return plan.plotTruncated ? "一部だけ" : "";
      case "settings":
        return [plan.settingNames.join("・"), plan.settingsLeftOut > 0 ? `送信量の上限を超えた ${plan.settingsLeftOut}件` : ""].filter(Boolean).join("／");
      case "history":
        return `${plan.historySent}回分`;
      default:
        return "";
    }
  };
  const rows = all.parts.map(({ part, chars }) => {
    const ground = (CONSULT_GROUND_PARTS as readonly ConsultPart[]).includes(part) ? (part as ConsultGroundPart) : undefined;
    const name = part === "text" && all.fromSelection ? "選択箇所" : PART_LABELS[part];
    const note = cuts(all, part);
    // 見出しの字は「AI への頼み方」に入れて数えるので、外した材料があると変わる。いま送る分の数を出す
    const count = ground ? chars : (now.parts.find((entry) => entry.part === part)?.chars ?? 0);
    const body = `<span class="consult-part-name">${escapeHtml(name)}${note ? `<small>${escapeHtml(note)}</small>` : ""}</span><span class="consult-part-chars">${count.toLocaleString("ja-JP")}字</span>`;
    return ground
      ? `<label class="consult-part${include.has(ground) ? "" : " out"}"><input type="checkbox" data-consult-part="${ground}"${include.has(ground) ? " checked" : ""} />${body}</label>`
      : `<div class="consult-part">${body}</div>`;
  });
  const unread = errors.length > 0 ? `<p class="flag shu long">読み込めなかったため送信しない資料：${escapeHtml(errors.map((entry) => entry.file).join("、"))}</p>` : "";
  return `<div class="consult-parts">${rows.join("")}</div><p class="consult-total"><span>合わせて</span><span>${aboutChars(now.chars)}</span></p>${unread}`;
}

/** 手元の AI の文脈に入りきらないときは、送る物を減らす道も言う（部品の文はモデルの変更だけを勧める） */
export function consultFailureText(message: string): string {
  return message.includes("の上限を超えています") ? `${message}。［送信する内容］の選択を外すと、送信量を減らせます`.replace("。。", "。") : message;
}

/** 開いたときに1度読むもの */
interface Loaded {
  title: string;
  memoMarkers: MemoMarkers;
  scanned: EpisodeFile | undefined;
  ground: ConsultGround;
  usable: UsableAis;
  settings: DeviceSettings;
  choice: { provider: AiProviderId; model: string } | undefined;
  /** 送らない訳 */
  problem: string | undefined;
}

export function mountConsultPanel(element: HTMLElement, deps: ConsultPanelDeps): ConsultPanel {
  const session = consultSessionFor(deps.store, deps.root);
  let opened = false;
  let destroyed = false;
  /** 開くたびに増やす（前に開いたときの読み終わりで、いまの画面を書き換えない） */
  let run = 0;
  let loaded: Loaded | undefined;
  let loadProblem: string | undefined;
  /** その相談だけ替えた AI（設定は変えない。誤字脱字の見積もりと同じ） */
  let override: Loaded["choice"];
  /** 送る支度（確かめの窓など）の途中。2度押しで2回送らない */
  let starting = false;
  let closeParts: (() => void) | undefined;

  const $ = <T extends HTMLElement>(selector: string) => element.querySelector<T>(selector);
  const choiceNow = () => override ?? loaded?.choice;
  const entryNow = () => {
    const choice = choiceNow();
    return choice && loaded?.usable.entry(choice.provider);
  };

  const planNow = (include: ReadonlySet<ConsultGroundPart>): { plan: ConsultPlan; selection?: string } | undefined => {
    const source = deps.source();
    if (!loaded || !source) return undefined;
    const selection = source.text.slice(source.start, source.end);
    const line = source.text.slice(0, source.start).split("\n").length;
    const plan = planConsult({
      workTitle: loaded.title,
      placeLabel: deps.placeLabel,
      chapter: manuscriptEpisodePlotChapter(deps.path.slice(deps.path.lastIndexOf("/") + 1), source.text, line, loaded.scanned),
      text: source.text,
      memoMarkers: loaded.memoMarkers,
      ...(selection.trim() ? { selection } : {}),
      caret: source.start,
      question: session.draft,
      ground: loaded.ground,
      history: session.exchanges,
      include: [...include],
    });
    return { plan, ...(selection.trim() ? { selection } : {}) };
  };

  const problemNow = () => loadProblem ?? loaded?.problem ?? session.historyProblem;

  /** ［送信］の上の行・押せるか・知らせ（問いと本文の字数で変わる所） */
  const paintMeta = () => {
    if (!opened) return;
    const ai = $<HTMLButtonElement>("#consultAi")!;
    const parts = $<HTMLButtonElement>("#consultParts")!;
    const send = $<HTMLButtonElement>("#consultSend")!;
    const note = $("#consultNote")!;
    const entry = entryNow();
    ai.hidden = !loaded;
    ai.textContent = entry ? consultAiName(entry) : "AI がありません";
    const plan = planNow(session.include)?.plan;
    parts.hidden = !plan;
    if (plan) parts.innerHTML = `<span>送信する内容</span><span>${aboutChars(plan.chars)}</span>`;
    const problem = problemNow();
    const text = problem ?? session.failure;
    note.hidden = text === undefined;
    note.textContent = text ?? "";
    const waiting = session.pending !== undefined;
    send.textContent = waiting ? "中止" : "送信";
    send.classList.toggle("primary", !waiting);
    send.disabled = !waiting && (starting || !plan || !session.loaded || problem !== undefined || !session.draft.trim());
  };

  let metaTimer: ReturnType<typeof setTimeout> | undefined;
  const paintMetaSoon = () => {
    if (!opened) return;
    clearTimeout(metaTimer);
    metaTimer = setTimeout(paintMeta, 200);
  };

  const growInput = () => {
    const input = $<HTMLTextAreaElement>("#consultInput");
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
  };

  const paint = () => {
    if (!opened) return;
    const list = $("#consultList")!;
    if (session.loaded) {
      list.innerHTML = renderConsultList(session.exchanges, session.pending, deps.placeLabel);
      // いちばん新しい問いを頭に（答えが長くても、読み始めが見える）。短ければ末まで送った形になる
      const asks = list.querySelectorAll<HTMLElement>(".consult-ask");
      const last = asks[asks.length - 1];
      if (last) list.scrollTop = last.offsetTop - list.offsetTop - 12;
    }
    const input = $<HTMLTextAreaElement>("#consultInput")!;
    if (input.value !== session.draft) {
      input.value = session.draft;
      growInput();
    }
    paintMeta();
  };
  const unsubscribe = session.subscribe(paint);

  const load = async (): Promise<void> => {
    const current = ++run;
    loadProblem = undefined;
    void session.load();
    try {
      const [layout, work, settings, undecided] = await Promise.all([
        readWorkLayout(deps.store, deps.root),
        scanWorkFolder(deps.store, deps.root),
        deps.settings(),
        undecidedSet(deps.undecidedConflicts),
      ]);
      const ground = await readConsultGround(deps.store, layout.settings);
      const usable = await loadUsableAis({ vault: deps.vault, machines: localMachinesOf(settings) });
      const { assignments, defaultChoice } = readAiChoices(settings);
      const choice = decideFeatureAI("chat", assignments, defaultChoice, (id) => usable.has(id)).choice;
      const scanned = work.episodes.find((episode) => toStorePath(episode.filePath) === deps.path);
      if (current !== run || destroyed) return;
      loaded = {
        title: layout.title,
        memoMarkers: layout.memoMarkers,
        scanned,
        ground,
        usable,
        settings,
        choice: choice && usable.has(choice.provider) ? { provider: choice.provider as AiProviderId, model: choice.model } : undefined,
        problem: scanned?.hasConflictMarkers === true || undecided.has(deps.path) ? CONSULT_CONFLICT_REASON : undefined,
      };
    } catch (error) {
      if (current !== run || destroyed) return;
      noteFailure("AIに相談（読み込み）", error);
      loadProblem = error instanceof Error ? error.message : String(error);
    }
    paintMeta();
  };

  const blockNow = (): AiBlock | undefined => {
    const entry = entryNow();
    if (!entry) return { kind: "none" };
    return navigator.onLine === false ? { kind: "offline", ai: shortAiName(entry.displayName) } : undefined;
  };

  const send = async (): Promise<void> => {
    if (session.pending) return session.stop();
    if (starting || !loaded || !session.loaded || problemNow() !== undefined || !session.draft.trim()) return;
    if (blockNow()) return void pressAiOff("consult", async () => blockNow(), () => void send());
    starting = true;
    paintMeta();
    try {
      const choice = choiceNow()!;
      const entry = entryNow()!;
      const question = session.draft;
      deps.settle();
      const ready = planNow(session.include);
      if (!ready) return;
      const key = `${choice.provider}:${choice.model}`;
      if (!entry.local && session.confirmedFor !== key) {
        const ok = await confirmPaidUsage({
          actionLabel: "AIへの相談",
          providerId: entry.id,
          providerName: entry.displayName,
          model: choice.model,
          notice: {
            sends: `質問・本文・資料・これまでの会話（1回目は${aboutChars(ready.plan.chars)}）`,
            more: ["会話が長くなるほど、送信量が増えます（これまでの会話も送信するため）。", "この確認は、相談を始めるときに一度だけです。AI を替えると、もう一度確認します。"],
          },
        });
        if (!ok || destroyed) return;
        session.confirmedFor = key;
      }
      const call = await replyCallerFor({ vault: deps.vault, providers: CLOUD_PROVIDERS, machines: localMachinesOf(loaded.settings) }, choice.provider, choice.model);
      if (!call) return deps.toast("APIキーが見つかりません");
      if (destroyed) return;
      // 裏に回しても、頼んだ1回は続ける（Android の前面サービス・iOS の猶予）。画面を離れても止めない（`consultSession.ts`）
      const asked: typeof call = async (request) => {
        try {
          return await call(request);
        } catch (error) {
          if (request.signal?.aborted) throw error;
          noteFailure("AIに相談", error, { 使用中のAI: `${entry.displayName} / ${choice.model}` });
          throw error instanceof Error ? new Error(consultFailureText(error.message)) : error;
        }
      };
      await whileWorking(backgroundWork(), "AIに相談", 1, () =>
        session.send({ plan: ready.plan, question, placeLabel: deps.placeLabel, ...(ready.selection === undefined ? {} : { selection: ready.selection }), call: asked })
      );
    } finally {
      starting = false;
      paintMeta();
    }
  };

  /** ［送る物］：下から出す窓。印を替えると、字数がその場で変わる */
  const showParts = () => {
    if (!loaded || closeParts) return;
    const errors = loaded.ground.errors;
    const backdrop = document.createElement("div");
    backdrop.className = "dialog-backdrop note-sheet consult-sheet";
    backdrop.innerHTML = `<div class="note-sheet-body" role="dialog" aria-modal="true" aria-labelledby="consultPartsTitle"><div class="note-sheet-head"><h2 id="consultPartsTitle">送信する内容</h2><button type="button" data-answer="no">閉じる</button></div><div id="consultPartsBody"></div></div>`;
    const body = backdrop.querySelector<HTMLElement>("#consultPartsBody")!;
    const fill = () => {
      const all = planNow(new Set(CONSULT_GROUND_PARTS));
      const now = planNow(session.include);
      if (all && now) body.innerHTML = renderConsultParts(all.plan, now.plan, session.include, errors);
    };
    fill();
    body.addEventListener("change", (event) => {
      const box = event.target as HTMLInputElement;
      const part = box.dataset.consultPart as ConsultGroundPart | undefined;
      if (!part) return;
      if (box.checked) session.include.add(part);
      else session.include.delete(part);
      fill();
      body.querySelector<HTMLElement>(`[data-consult-part="${part}"]`)?.focus({ preventScroll: true });
      paintMeta();
    });
    closeParts = () => {
      backdrop.remove();
      closeParts = undefined;
    };
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop || (event.target as HTMLElement).closest('[data-answer="no"]')) closeParts?.();
    });
    document.body.appendChild(backdrop);
    backdrop.querySelector<HTMLElement>('[data-answer="no"]')!.focus({ preventScroll: true });
  };

  const switchAi = async () => {
    if (!loaded) return;
    if (loaded.usable.entries.length === 0) return pressAiOff("consult", async () => blockNow(), () => undefined);
    const next = await chooseAiForRun(loaded.usable, deps.toast);
    if (!next || destroyed) return;
    override = next;
    paintMeta();
  };

  const more = async () => {
    if ((await chooseFrom([{ id: "clear", label: "会話の削除" }])) !== "clear" || destroyed) return;
    if (!(await askChoice("この作品の相談の会話を、この端末からすべて削除します。元に戻せません", "消す", "やめる"))) return;
    await session.clear().catch((error: unknown) => {
      noteFailure("相談の会話の削除", error);
      deps.toast("会話を削除できませんでした");
    });
  };

  /** 本文の選び・字が変わったら、送る字数を数え直す（iPad の横は、相談を開いたまま本文を触れる） */
  const watched = ["selectionchange", "pointerup", "keyup"] as const;
  const watch = (on: boolean) => {
    for (const type of watched) document[on ? "addEventListener" : "removeEventListener"](type, paintMetaSoon);
  };

  const close = () => {
    if (!opened) return;
    opened = false;
    run++;
    clearTimeout(metaTimer);
    closeParts?.();
    watch(false);
    element.hidden = true;
    element.innerHTML = "";
    deps.onToggle(false);
  };

  return {
    open() {
      if (opened || destroyed) return;
      opened = true;
      element.hidden = false;
      element.innerHTML =
        `<header class="appbar consult-bar"><button type="button" class="appbar-back consult-back" aria-label="戻る">${ICON_BACK}</button><span class="appbar-title">AIに相談</span>` +
        `<button type="button" class="appbar-action" id="consultMore" aria-label="相談の操作">…</button><button type="button" class="appbar-action" id="consultClose">閉じる</button></header>` +
        `<div class="consult-list" id="consultList" role="log" aria-label="会話"></div>` +
        `<div class="consult-compose"><p class="flag shu long" id="consultNote" role="status" hidden></p>` +
        `<div class="consult-meta"><button type="button" id="consultAi" hidden></button><button type="button" id="consultParts" hidden></button></div>` +
        `<div class="consult-row"><textarea id="consultInput" rows="1" lang="ja" aria-label="質問" placeholder="質問"></textarea><button type="button" class="primary" id="consultSend" disabled>送信</button></div></div>`;
      $(".consult-back")!.addEventListener("click", close);
      $("#consultClose")!.addEventListener("click", close);
      $("#consultMore")!.addEventListener("click", () => void more());
      $("#consultAi")!.addEventListener("click", () => void switchAi());
      $("#consultParts")!.addEventListener("click", showParts);
      $("#consultSend")!.addEventListener("click", () => void send());
      $<HTMLTextAreaElement>("#consultInput")!.addEventListener("input", (event) => {
        session.draft = (event.target as HTMLTextAreaElement).value;
        growInput();
        paintMetaSoon();
        // 押せるかだけは待たずに替える
        if (loaded && session.loaded && !session.pending && !starting && problemNow() === undefined) $<HTMLButtonElement>("#consultSend")!.disabled = !session.draft.trim();
      });
      watch(true);
      deps.onToggle(true);
      paint();
      void load();
    },
    close,
    destroy() {
      destroyed = true;
      close();
      unsubscribe();
    },
  };
}

