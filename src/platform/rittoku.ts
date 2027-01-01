import { registerPlugin } from "@capacitor/core";
import type { DictionaryEntry } from "../shared";
import type { LearningEngine } from "./learningSync";

/**
 * **端末の中の変換のエンジン（Rittoku IME）を呼ぶ**（設計書 5.8）。Android は `RittokuPlugin.java`、中身は `native/rittoku`。
 *
 * - 1行の JSON を渡し、1行の JSON を受ける。頼みはエンジンの側で1つずつ順に答える
 * - モデルの置き場とエンジンの書く所は、アプリの側が決める（ここからは渡さない）
 * - 作品の設定資料の語は {@link RittokuEngine.setWork} で渡す。エンジンが読みと合わせて候補の上に出す
 */
export interface RittokuBridge {
  available(): Promise<{ available: boolean }>;
  call(options: { line: string }): Promise<{ answer: string }>;
  /** モデルの置き場にあるファイルの大きさ（無ければ -1）。頼んだ順 */
  modelSizes(options: { paths: string[] }): Promise<{ sizes: number[] }>;
  /** 1つ取り寄せ、大きさと SHA-256 が合えば置く。合わなければ何も置かずに投げる */
  fetchModel(options: { to: string; url: string; bytes: number; sha256: string }): Promise<void>;
}

export const Rittoku = registerPlugin<RittokuBridge>("Rittoku");

/** エンジンに見せる、カーソルの前の字の長さ */
const BEFORE_MAX = 200;

export interface RittokuWork {
  /** 作品の番号（学習を分ける鍵） */
  id: string;
  title: string;
  words: readonly DictionaryEntry[];
}

export interface Conversion {
  words: string[];
  /** 覚えるときに渡す鍵（作品ごとに分かれる） */
  learnKey: string;
}

export class RittokuEngine implements LearningEngine {
  private started: Promise<void> | undefined;
  private work: RittokuWork | undefined;
  private id = 0;
  private syncs: Promise<boolean> | undefined;

  constructor(private readonly bridge: RittokuBridge = Rittoku) {}

  /** 打つ作品を替える。まだ起きていなければ、起きたときに渡す */
  async setWork(work: RittokuWork): Promise<void> {
    this.work = work;
    if (!this.started) return;
    await this.started;
    await this.sendWork();
  }

  async convert(reading: string, before: string): Promise<Conversion> {
    await this.start();
    const answer = await this.ask({ op: "ask", id: ++this.id, reading, context: before.slice(-BEFORE_MAX) });
    const words = Array.isArray(answer.candidates) ? answer.candidates.filter((word): word is string => typeof word === "string") : [];
    return { words, learnKey: typeof answer.learn_key === "string" ? answer.learn_key : "" };
  }

  /** 字を文節に分ける。`reading` を省くと、読みも引く（確定した字を直すとき）。つないで元の字に戻らなければ投げる */
  async segments(text: string, before: string, reading?: string): Promise<{ text: string; reading: string }[]> {
    await this.start();
    const answer = await this.ask({ op: "segments", text, context: before.slice(-BEFORE_MAX), ...(reading === undefined ? {} : { reading }) });
    const parts = (Array.isArray(answer.segments) ? answer.segments : []) as { text: string; reading: string }[];
    if (parts.map((part) => part.text).join("") !== text) throw new Error("文節をつないでも、元の字に戻らない");
    return parts;
  }

  /** 選んだ候補を覚える */
  async learn(reading: string, text: string, learnKey: string): Promise<void> {
    await this.start();
    await this.ask({ op: "learn", reading, text, key: learnKey });
  }

  /**
   * 学習を書き出せるエンジンか。**いま組み込んでいるエンジン（0.12.4）は、この頼みを知らずにエラーを返すので false**。
   * 学習の3つの頼みは、起きていなくても答える（送信のためだけに、大きいモデルを読み込ませない）
   */
  canSync(): Promise<boolean> {
    return (this.syncs ??= this.ask({ op: "learning" }).then((answer) => answer.sync === true, () => false));
  }

  async exportWork(workUid: string): Promise<{ device: string; text: string; lines: number }> {
    const { device, text, lines } = await this.ask({ op: "export", id: workUid });
    if (typeof device !== "string" || typeof text !== "string" || typeof lines !== "number") throw new Error("学習の書き出しの結果を解釈できない");
    return { device, text, lines };
  }

  async importWork(workUid: string, text: string): Promise<void> {
    await this.ask({ op: "import", id: workUid, text });
  }

  /** 止めて、メモリーを返す。次に頼めば、また起きる */
  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = undefined;
    await this.ask({ op: "stop" });
  }

  /** 起こす。起きていれば何もしない（呼ばなくても、はじめて頼んだときに起きる） */
  start(): Promise<void> {
    this.started ??= (async () => {
      await this.ask({ op: "start" });
      await this.sendWork();
    })().catch((error: unknown) => {
      // 起きられなかったことを覚え続けない（モデルを取り寄せたあとに、もう一度起こせる）
      this.started = undefined;
      throw error;
    });
    return this.started;
  }

  private async sendWork(): Promise<void> {
    if (!this.work) return;
    const { id, title, words } = this.work;
    await this.ask({ op: "work", id, title, words: words.map((word) => [word.surface, word.reading, word.kind]) });
  }

  private async ask(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { answer } = await this.bridge.call({ line: JSON.stringify(request) });
    const value = JSON.parse(answer) as Record<string, unknown>;
    if (typeof value.error === "string") throw new Error(value.error);
    return value;
  }
}
