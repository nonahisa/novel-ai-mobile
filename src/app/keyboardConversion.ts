import { AIWRITER_DIR, CONFIG_FILE, createdAtOf, deriveWorkUid, workUidStateOf, type DictionaryEntry } from "../shared";
import { noteFailure } from "../platform/failureLog";
import { joinStorePath, type FileStore } from "../platform/fileStore";
import { Rittoku, RittokuEngine, type RittokuBridge } from "../platform/rittoku";
import { MODELS_BYTES, fetchModels, missingModels } from "../platform/rittokuModels";
import type { Clause } from "./clauseEdit";
import type { KanaConverter } from "./kanaCandidates";

/**
 * **自前のキーボードと、変換のエンジンのつなぎ**（設計書 5.8）。
 *
 * - モデルが無いあいだは変換しない（かなと設定資料の語だけで打てる）。取り寄せは、作者が大きさを見て押したときだけ
 * - 覚えるのは、エンジンの1番目でない候補を選んだときだけ（パソコンの Rittoku IME と同じ）。ほかの端末との同期は `learningFlow.ts`
 */
export type ConversionState = "none" | "needsModels" | "ready";

/** 鍵盤を閉じてから、エンジンを止めてメモリーを返すまで（話を続けて開き直すときに、起こし直さない） */
const REST_MS = 30_000;
const RECENT_MAX = 64;

/** 作品の番号（学習を分ける鍵）。`config.json` の番号 → 作った時刻から → 作品の場所から。ここからは書かない */
export async function workUidOf(store: FileStore, root: string): Promise<{ id: string; title: string }> {
  const folder = root.split("/").pop() ?? root;
  try {
    const config = JSON.parse(new TextDecoder().decode(await store.readFile(joinStorePath(root, AIWRITER_DIR, CONFIG_FILE)))) as Record<string, unknown>;
    const title = typeof config.workTitle === "string" && config.workTitle ? config.workTitle : folder;
    const state = workUidStateOf(config);
    if (state.kind === "present") return { id: state.workUid, title };
    return { id: deriveWorkUid(createdAtOf(config) ?? root), title };
  } catch {
    return { id: deriveWorkUid(root), title: folder };
  }
}

export class KeyboardConversion {
  private state: ConversionState = "none";
  /** 近ごろの答え（読み → 答え）。選ばれた候補を覚えるときに見る。文節ごとに頼むので、1つでは足りない */
  private readonly recent = new Map<string, { words: string[]; learnKey: string }>();
  private rest: ReturnType<typeof setTimeout> | undefined;
  private failed = false;
  /** 学習した文字変換の同期（`learningFlow.ts`）も、同じエンジンに頼む */
  readonly engine: RittokuEngine;

  constructor(private readonly bridge: RittokuBridge = Rittoku) {
    this.engine = new RittokuEngine(bridge);
  }

  readonly convert: KanaConverter = async (reading, before) => {
    if (this.state !== "ready") return [];
    try {
      const { words, learnKey } = await this.engine.convert(reading, before);
      this.recent.delete(reading);
      this.recent.set(reading, { words, learnKey });
      if (this.recent.size > RECENT_MAX) this.recent.delete(this.recent.keys().next().value!);
      this.failed = false;
      return words;
    } catch (error) {
      // 打つたびに同じ失敗を書かない
      if (!this.failed) noteFailure("漢字の変換", error);
      this.failed = true;
      return [];
    }
  };

  /** 文節に分ける。分けられなければ空 */
  async segments(text: string, before: string, reading?: string): Promise<readonly Clause[]> {
    if (this.state !== "ready") return [];
    try {
      return await this.engine.segments(text, before, reading);
    } catch (error) {
      noteFailure("文節の区切り", error);
      return [];
    }
  }

  /** 候補で確定した。エンジンの答えの1番目でなければ覚える */
  picked(reading: string, text: string): void {
    const answer = this.recent.get(reading);
    if (!answer || answer.words.indexOf(text) < 1) return;
    void this.engine.learn(reading, text, answer.learnKey).catch((error: unknown) => noteFailure("変換の候補を覚える", error));
  }

  async setWork(work: { id: string; title: string }, words: readonly DictionaryEntry[]): Promise<void> {
    await this.engine.setWork({ ...work, words }).catch((error: unknown) => noteFailure("設定資料の語を変換に渡す", error));
  }

  /** 鍵盤を出したとき。エンジンの無い端末（iOS・ブラウザー・古い組み立て）では none */
  async open(): Promise<ConversionState> {
    clearTimeout(this.rest);
    try {
      this.state = !(await this.bridge.available()).available ? "none" : (await missingModels(this.bridge)).length > 0 ? "needsModels" : "ready";
    } catch {
      this.state = "none";
    }
    return this.state;
  }

  /** エンジンを先に起こす。はじめの1字を待たせない（起きるまでに確定した字は、かなのまま入る） */
  async wake(): Promise<void> {
    if (this.state !== "ready") return;
    await this.engine.start().catch((error: unknown) => noteFailure("変換のエンジンを起こす", error));
  }

  /** モデルを取り寄せる。`progress` は 0〜100 */
  async fetch(progress: (percent: number) => void): Promise<void> {
    await fetchModels(this.bridge, (done) => progress(Math.floor((done / MODELS_BYTES) * 100)));
    this.state = "ready";
  }

  /** 鍵盤をしまったとき */
  close(): void {
    clearTimeout(this.rest);
    this.rest = setTimeout(() => void this.engine.stop().catch(() => undefined), REST_MS);
  }
}

let shared: KeyboardConversion | undefined;
/** エンジンはアプリに1つ */
export function keyboardConversion(): KeyboardConversion {
  return (shared ??= new KeyboardConversion());
}
