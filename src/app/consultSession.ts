import type { FileStore } from "../platform/fileStore";
import { readFormDraft, writeFormDraft } from "./formDraft";
import type { ReplyCall } from "../platform/consultCallers";
import { CONSULT_GROUND_PARTS, consultQuote, runConsult, type ConsultGroundPart, type ConsultPlan } from "../platform/consult";
import { createConsultHistory, type ConsultExchange, type ConsultHistory } from "../platform/consultHistory";

/**
 * **作品ごとの相談の状態**（AIに相談。DOM なし）。画面（`consultPanel.ts`）を閉じても、話を移っても、アプリが動いているあいだは残る。
 *
 * - 待っているあいだに画面を離れても**答えを捨てない**（送った分の料金はもうかかっている）。届いたら、送った作品の控えに残る
 * - 1つの作品で頼むのは1度に1回だけ（2度押し・画面の開き直しで重ねて払わない）
 * - 失敗と中止では、問いを欄（{@link draft}）へ戻す。待つあいだに打った字は消さない
 * - 料金の確かめ（{@link confirmedFor}）は AI とモデルの組で覚える。替わったら訊き直す（本体の `paidConfirmedFor` と同じ）。
 *   端末には残さない（アプリを起こし直したら、もう一度確かめる）
 */
export interface ConsultPending {
  question: string;
  place: string;
  quote: string;
}

export interface ConsultSend {
  plan: ConsultPlan;
  question: string;
  placeLabel: string;
  selection?: string;
  call: ReplyCall;
}

export class ConsultSession {
  private typed = "";
  /** 送る作品の材料（［送る物］の印） */
  include = new Set<ConsultGroundPart>(CONSULT_GROUND_PARTS);
  /** 料金を確かめた AI とモデルの組 */
  confirmedFor: string | undefined;
  exchanges: readonly ConsultExchange[] = [];
  pending: ConsultPending | undefined;
  /** いちばん新しい失敗の訳（次に送ると消える） */
  failure: string | undefined;
  /** 控えを読めない訳。在るあいだは送らない（答えを残せず、前のやり取りも送れない） */
  historyProblem: string | undefined;
  loaded = false;
  /** 答えは届いたが端末に残せなかったもの（この画面では見せ、次の相談にも送る） */
  private unsaved: ConsultExchange[] = [];
  private abort: AbortController | undefined;
  private readonly listeners = new Set<() => void>();

  /** `keep` は、打ちかけの問いを端末に控える所（アプリが落ちても、次に開いたとき欄へ戻る） */
  constructor(
    private readonly history: ConsultHistory,
    private keep?: { read(): string; write(text: string): void }
  ) {
    this.typed = keep?.read() ?? "";
  }

  /** 打ちかけの問い */
  get draft(): string {
    return this.typed;
  }
  set draft(text: string) {
    this.typed = text;
    // 頼んでいる途中で落ちたら、頼んだ問いも戻す（失敗したときと同じ形）
    const asked = this.pending?.question;
    this.keep?.write(asked === undefined ? text : text.trim() ? `${asked}\n${text}` : asked);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener();
  }

  async load(): Promise<void> {
    try {
      this.exchanges = [...(await this.history.load()), ...this.unsaved];
      this.historyProblem = undefined;
    } catch (error) {
      this.historyProblem = error instanceof Error ? error.message : "これまでの相談を読み込めませんでした";
    }
    this.loaded = true;
    this.changed();
  }

  /** 1回だけ頼む。頼んでいるあいだ・控えを読めていないあいだは何もせず false */
  async send(request: ConsultSend): Promise<boolean> {
    const question = request.question.trim();
    if (this.pending || !this.loaded || this.historyProblem !== undefined || !question) return false;
    const abort = new AbortController();
    this.abort = abort;
    this.pending = { question, place: request.placeLabel, quote: consultQuote(request.selection) };
    this.failure = undefined;
    this.draft = "";
    this.changed();
    let answered: ConsultExchange | undefined;
    const result = await runConsult({
      plan: request.plan,
      question,
      placeLabel: request.placeLabel,
      ...(request.selection === undefined ? {} : { selection: request.selection }),
      call: request.call,
      signal: abort.signal,
      history: {
        append: (exchange) => {
          answered = exchange;
          return this.history.append(exchange);
        },
      },
    });
    this.pending = undefined;
    this.abort = undefined;
    if (result.kind === "answered" && answered) {
      this.exchanges = [...this.exchanges, answered];
      // 答えが届いたので、控えから頼んだ問いを外す
      this.draft = this.typed;
      if (result.historyError !== undefined) {
        this.unsaved.push(answered);
        this.failure = "回答を端末に保存できませんでした。アプリを閉じると、この会話は消えます";
      }
    } else {
      if (result.kind === "failed") this.failure = result.message;
      this.draft = this.draft.trim() ? `${question}\n${this.draft}` : question;
    }
    this.changed();
    return true;
  }

  /** 控えるのをやめる（作品を端末から外したとき。待っていた頼みが失敗しても、問いを控えに書き戻さない） */
  forgetDraft(): void {
    this.typed = "";
    // 頼んでいる途中でも空にする（`draft` に入れると、頼んだ問いを書いてしまう）
    this.keep?.write("");
    this.keep = undefined;
  }

  /** いま頼んでいる1回をやめる（届いても捨てる） */
  stop(): void {
    this.abort?.abort();
  }

  /** やり取りを全部消す（作者が選んだときだけ）。料金の確かめも初めからになる */
  async clear(): Promise<void> {
    this.stop();
    await this.history.clear();
    this.exchanges = [];
    this.unsaved = [];
    this.failure = undefined;
    this.historyProblem = undefined;
    this.confirmedFor = undefined;
    this.changed();
  }
}

const sessions = new WeakMap<FileStore, Map<string, ConsultSession>>();

export function consultSessionFor(store: FileStore, root: string): ConsultSession {
  const byRoot = sessions.get(store) ?? new Map<string, ConsultSession>();
  sessions.set(store, byRoot);
  const session = byRoot.get(root) ?? new ConsultSession(createConsultHistory(store, root), {
    read: () => {
      const kept = readFormDraft(globalThis.localStorage, "consult", root);
      return typeof kept === "string" ? kept : "";
    },
    write: (text) => writeFormDraft(globalThis.localStorage, "consult", root, text),
  });
  byRoot.set(root, session);
  return session;
}

/** 作品を端末から外したとき：控えも消す（同じ名前で取り寄せ直した作品に、前のやり取りを出さない） */
export async function forgetConsult(store: FileStore, root: string): Promise<void> {
  const session = consultSessionFor(store, root);
  sessions.get(store)?.delete(root);
  session.forgetDraft();
  await session.clear();
}
