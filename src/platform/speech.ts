import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * **端末の声**（読み上げ。本体の設計書 6.42「声は OS のもの」。モバイル版の設計書 3章 #11「読み上げは端末の読み上げ」）。
 *
 * - Android：WebView に `speechSynthesis` が無いので、アプリの中の口（`ReadAloudPlugin.java`。端末の TextToSpeech）
 * - iOS・ブラウザ：Web Speech API の `speechSynthesis`
 *
 * **日本語の声だけで読む**（本体と同じ。日本語以外の声で無理に読まない）。無ければ押せなくして訳を出す。
 * AI もネットワークも使わず、料金もかからない。止めるのは `stop()` だけ（本体と同じく一時停止は使わない）
 */
export type SpeakEnd = "done" | "stopped";

export interface Speaker {
  /** 使えないときの訳（使えれば undefined） */
  unavailable(): Promise<string | undefined>;
  /**
   * 1文を読む。読み終えたら "done"、止めた・読めなかったら "stopped"。`voice` は声の名前（［設定］→［読み上げ］で選んだもの。
   * 空・端末に無いときは端末の決まりの日本語の声）
   */
  speak(text: string, rate: number, voice?: string): Promise<SpeakEnd>;
  /** この端末の日本語の声（名前と見出し） */
  voices(): Promise<SpeakerVoice[]>;
  stop(): void;
}

export interface SpeakerVoice {
  id: string;
  label: string;
  /** 高品質の声（iOS の enhanced・premium、Android の品質 400 以上） */
  high?: true;
  /** 高品質の声を入れる案内の出し分け（Apple の声なら iOS、Android の声なら Android。分からなければ無し） */
  hintKind?: "ios" | "android";
}

/**
 * 高品質の声の案内（［設定］→［読み上げ］の声の一覧の下。2026-11-29 作者の頼み「ユーザーに案内できるようにしてください」）。
 * 端末の設定で高品質の声を入れられることと、入れる場所
 */
export const IOS_VOICE_HINT =
  "もっと聞きやすい声は、端末の［設定］→［アクセシビリティ］→［読み上げコンテンツ］→［声］→［日本語］で、「Kyoko（拡張）」の行の右端の雲のボタンを押すと追加できます。追加したら、この画面を開き直してください";
export const ANDROID_VOICE_HINT =
  "もっと聞きやすい声は、端末の設定の「テキスト読み上げの出力」で、使っている読み上げエンジンの設定から日本語の音声データを入れると使えます（場所は機種で違います）。入れたら、この画面を開き直してください";

/** 高品質の声が1つも無いときの案内。声が無い・たどる場所が分からない声なら出さない */
export function betterVoiceHint(voices: readonly SpeakerVoice[]): string | undefined {
  if (voices.length === 0 || voices.some((voice) => voice.high)) return undefined;
  if (voices.some((voice) => voice.hintKind === "ios")) return IOS_VOICE_HINT;
  if (voices.some((voice) => voice.hintKind === "android")) return ANDROID_VOICE_HINT;
  return undefined;
}

/** iOS の声（アプリの中の口 `ReadAloudPlugin.swift` が返すもの。`quality` は AVSpeechSynthesisVoiceQuality：1 標準・2 拡張・3 プレミアム） */
export interface IosVoiceRow {
  id: string;
  name: string;
  quality: number;
  language: string;
}

const IOS_QUALITY: Readonly<Record<number, string>> = { 2: "拡張", 3: "プレミアム" };

/**
 * iOS の Eloquence の声（Eddy・Flo・Grandma・Grandpa・Reed・Rocko・Sandy・Shelley）。古い機械音声で、多くの言語の声として
 * 渡ってくる。2026-11-29 作者の答え「外す」で、一覧には並べない。名前ではなく識別子（`com.apple.eloquence.ja-JP.Eddy` の形）で見分ける
 */
function isEloquence(voice: IosVoiceRow): boolean {
  return voice.id.toLowerCase().startsWith("com.apple.eloquence.");
}

/**
 * iOS の声を設定の画面に並べる形に（2026-11-29 作者の答え「声を Swift で読む」）。見出しは iPad の設定に出る名前と同じ
 * （「Kyoko」「Kyoko（拡張）」）。それでも同じ見出しになる声は番号で見分け、同じ声（識別子が同じ）は1つにする
 */
export function iosVoiceChoices(voices: readonly IosVoiceRow[]): SpeakerVoice[] {
  const byId = new Map<string, IosVoiceRow>();
  for (const voice of voices) {
    if (!voice.language.toLowerCase().startsWith("ja") || byId.has(voice.id) || isEloquence(voice)) continue;
    byId.set(voice.id, voice);
  }
  // iOS の名前にはもともと「(Enhanced)」「(Premium)」が付くことがあるので、外してから品質の見出しを足す（二重にしない）
  const nameOf = (voice: IosVoiceRow) => voice.name.replace(/\s*[(（]\s*(enhanced|premium|拡張|プレミアム)\s*[)）]\s*$/i, "") || voice.name;
  const baseOf = (voice: IosVoiceRow) => (IOS_QUALITY[voice.quality] ? `${nameOf(voice)}（${IOS_QUALITY[voice.quality]}）` : nameOf(voice));
  const count = new Map<string, number>();
  for (const voice of byId.values()) count.set(baseOf(voice), (count.get(baseOf(voice)) ?? 0) + 1);
  const order = new Map<string, number>();
  return [...byId.values()].map((voice) => {
    const base = baseOf(voice);
    let label = base;
    if ((count.get(base) ?? 0) > 1) {
      const n = (order.get(base) ?? 0) + 1;
      order.set(base, n);
      label = IOS_QUALITY[voice.quality] ? `${nameOf(voice)}（${IOS_QUALITY[voice.quality]}・${n}）` : `${nameOf(voice)}（${n}）`;
    }
    const row: SpeakerVoice = { id: voice.id, label, hintKind: "ios" };
    if (voice.quality >= 2) row.high = true;
    return row;
  });
}

/** iOS の速さ（AVSpeechUtterance は 0〜1、ふつうは 0.5。WebKit と同じく 0.5 を掛ける＝今までと同じ速さに聞こえる） */
export function iosSpeechRate(rate: number): number {
  return Math.min(1, Math.max(0, rate * 0.5));
}

/** Android の声の品質の数（`Voice.QUALITY_HIGH`）。これ以上を高品質とみなす */
const ANDROID_QUALITY_HIGH = 400;

/**
 * Android の声の種類（女声・男声）。端末の名前（`ja-jp-x-htm` の `htm`）からは確かめられないので、作者が［試聴］で聞いて
 * 分かった声だけをここに足す（2026-12-06 作者の答え「見出しを付けて（例：女声1・男声1）」。いまの4つは 2026-12-26 に作者が AQUOS で聞いた）
 */
export const ANDROID_VOICE_KINDS: Readonly<Record<string, "女声" | "男声">> = { htm: "女声", jab: "女声", jac: "男声", jad: "男声" };

/** Google の読み上げの声の名前の形（`ja-jp-x-htm-local`・`ja-jp-x-htm-network`）。声の印（`htm`）と、端末の中かネットか */
const GOOGLE_VOICE = /^[a-z]{2}-[a-z]{2}-x-([a-z0-9]+)-(local|network)$/i;

/**
 * Android の声（アプリの中の口が返すもの）を、設定の画面に並べる形に。
 * 見出し（2026-12-06 作者の答え）：同じ声の「端末の中」「ネットが要る」は同じ番号（名前の順に 声1・声2…）。種類が分かっている声は
 * 「女声1」のように数える。`ja-JP-language` は「日本語の既定の声」。形の違う名前はそのまま出す。覚えるのは今までどおり名前（id）
 */
export function androidVoiceChoices(voices: readonly { name: string; network: boolean; quality?: number }[]): SpeakerVoice[] {
  const marks = [...new Set(voices.map((voice) => GOOGLE_VOICE.exec(voice.name)?.[1]?.toLowerCase()).filter((mark): mark is string => !!mark))].sort();
  const numbers = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const mark of marks) {
    const kind = ANDROID_VOICE_KINDS[mark] ?? "声";
    const n = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, n);
    numbers.set(mark, `${kind}${n}`);
  }
  const labelOf = (voice: { name: string; network: boolean }): string => {
    if (/^[a-z]{2}-[a-z]{2}-language$/i.test(voice.name)) return "日本語の既定の声";
    const found = GOOGLE_VOICE.exec(voice.name);
    const head = found ? numbers.get(found[1]!.toLowerCase()) : undefined;
    if (!head) return voice.network ? `${voice.name}（インターネット接続が必要）` : voice.name;
    return `${head}（${voice.network || found![2]!.toLowerCase() === "network" ? "インターネット接続が必要" : "端末に保存済み"}）`;
  };
  return voices.map((voice) => {
    const row: SpeakerVoice = { id: voice.name, label: labelOf(voice) };
    // 品質を返さない古い口では、案内を出さない（高いか分からない）
    if (typeof voice.quality === "number") {
      row.hintKind = "android";
      if (voice.quality >= ANDROID_QUALITY_HIGH) row.high = true;
    }
    return row;
  });
}

export const NO_JAPANESE_VOICE = "この端末には日本語の読み上げの音声が見つかりません（端末の設定の「テキスト読み上げ」で日本語の音声を追加すると使えます）";

/** 声の見分けに使う所だけ（`SpeechSynthesisVoice` の一部。試験で作れるように） */
export interface WebVoiceLike {
  name: string;
  voiceURI: string;
  lang: string;
}

const QUALITY: ReadonlyArray<[RegExp, string]> = [
  [/premium/i, "最高品質"],
  [/enhanced/i, "高品質"],
  [/compact/i, "標準"],
];

/**
 * 設定の画面に並べる日本語の声（iOS・ブラウザ）。**鍵は voiceURI**（2026-11-29 Mac が iPad mini 6 で見つけた：「Kyoko」が
 * 標準と高品質で2つあり、名前では見分けられない）。同じ名前が2つ以上あれば、voiceURI から品質を読んで見出しに添える
 * （読めなければ番号）
 */
export function webVoiceChoices(voices: readonly WebVoiceLike[]): SpeakerVoice[] {
  // 同じ声（鍵が同じ）が2回届いたら1つにする（選んでも見分けられない）
  const byId = new Map<string, WebVoiceLike>();
  for (const voice of voices) {
    if (!voice.lang.toLowerCase().startsWith("ja")) continue;
    const id = voice.voiceURI || voice.name;
    if (!byId.has(id)) byId.set(id, voice);
  }
  const named = new Map<string, number>();
  for (const voice of byId.values()) named.set(voice.name, (named.get(voice.name) ?? 0) + 1);
  // 同じ名前なら品質を添える。品質を添えても同じ見出しになる（どちらも「標準」。2026-11-29 iPad mini 6 の 0.2.5）なら番号も添える
  const rows = [...byId].map(([id, voice]) => {
    const quality = (named.get(voice.name) ?? 0) > 1 ? QUALITY.find(([pattern]) => pattern.test(voice.voiceURI))?.[1] : undefined;
    const shared = (named.get(voice.name) ?? 0) > 1;
    return { id, name: voice.name, quality, base: shared ? `${voice.name}（${quality ?? ""}）` : voice.name, shared };
  });
  const sameBase = new Map<string, number>();
  for (const row of rows) sameBase.set(row.base, (sameBase.get(row.base) ?? 0) + 1);
  const order = new Map<string, number>();
  const labelOf = (row: (typeof rows)[number]): string => {
    if (!row.shared) return row.name;
    if ((sameBase.get(row.base) ?? 0) < 2) return row.base;
    const n = (order.get(row.base) ?? 0) + 1;
    order.set(row.base, n);
    return row.quality ? `${row.name}（${row.quality}・${n}）` : `${row.name}（${n}）`;
  };
  return rows.map((row) => {
    const choice: SpeakerVoice = { id: row.id, label: labelOf(row) };
    const uri = byId.get(row.id)?.voiceURI ?? "";
    if (/enhanced|premium/i.test(uri)) choice.high = true;
    // iOS の案内は付けない：WebKit は初めから入っている声しか見せない（WebKit の票 203689）ので、入れても選べない
    return choice;
  });
}

/** 覚えた声を引く。voiceURI で探し、無ければ名前（0.2.4 は名前で覚えていた）で最初の声 */
export function findWebVoice<T extends WebVoiceLike>(voices: readonly T[], id: string): T | undefined {
  return voices.find((voice) => voice.voiceURI === id) ?? voices.find((voice) => voice.name === id);
}

/** iOS・ブラウザ：Web Speech API */
export class WebSpeaker implements Speaker {
  private voice: SpeechSynthesisVoice | undefined;
  private current: { resolve: (end: SpeakEnd) => void } | undefined;

  private japaneseVoices(): SpeechSynthesisVoice[] {
    return speechSynthesis.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith("ja"));
  }

  private async japaneseVoice(): Promise<SpeechSynthesisVoice | undefined> {
    if (typeof speechSynthesis === "undefined") return undefined;
    const pick = () => this.japaneseVoices()[0];
    const now = pick();
    if (now) return now;
    // 声の一覧は遅れて届く（`voiceschanged`）。来なければ「無い」
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(pick()), 1500);
      speechSynthesis.addEventListener(
        "voiceschanged",
        () => {
          clearTimeout(timer);
          resolve(pick());
        },
        { once: true }
      );
    });
  }

  async unavailable(): Promise<string | undefined> {
    if (typeof speechSynthesis === "undefined") return "この端末では読み上げを使えません";
    this.voice = await this.japaneseVoice();
    return this.voice ? undefined : NO_JAPANESE_VOICE;
  }

  async voices(): Promise<SpeakerVoice[]> {
    if (typeof speechSynthesis === "undefined") return [];
    if (!(await this.japaneseVoice())) return [];
    return webVoiceChoices(this.japaneseVoices());
  }

  speak(text: string, rate: number, voiceName?: string): Promise<SpeakEnd> {
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "ja-JP";
      const chosen = voiceName ? findWebVoice(this.japaneseVoices(), voiceName) : undefined;
      const voice = chosen ?? this.voice;
      if (voice) utterance.voice = voice;
      utterance.rate = rate;
      // 止めたあとに遅れて届く end・error は、次の文のものと取り違えない（この文の印で見分ける）
      const token = { resolve };
      this.current = token;
      const finish = (end: SpeakEnd) => {
        if (this.current !== token) return;
        this.current = undefined;
        resolve(end);
      };
      utterance.onend = () => finish("done");
      utterance.onerror = () => finish("stopped");
      speechSynthesis.speak(utterance);
    });
  }

  stop(): void {
    const current = this.current;
    this.current = undefined;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    current?.resolve("stopped");
  }
}

interface ReadAloudPlugin {
  check(): Promise<{ available: boolean }>;
  speak(options: { text: string; rate: number; voice?: string }): Promise<{ end: SpeakEnd }>;
  /** Android は name・network・quality、iOS は id・name・quality・language */
  voices(): Promise<{ voices: Array<{ name: string; network?: boolean; quality?: number; id?: string; language?: string }> }>;
  stop(): Promise<void>;
}

const readAloudPlugin = registerPlugin<ReadAloudPlugin>("ReadAloud");

/**
 * アプリの中の口（`ReadAloud`）。Android は端末の TextToSpeech（`ReadAloudPlugin.java`）、iOS は AVSpeechSynthesizer
 * （`ReadAloudPlugin.swift`。2026-11-29 作者の答え「声を Swift で読む」：WebKit は端末で入れた拡張の声を見せないため）
 */
export class NativeSpeaker implements Speaker {
  constructor(private readonly platform: "android" | "ios" = "android") {}
  private readonly plugin = readAloudPlugin;

  /** 口がこの組み立てに入っているか（古い組み立てでは「無い」と投げる） */
  async present(): Promise<boolean> {
    try {
      await this.plugin.check();
      return true;
    } catch {
      return false;
    }
  }

  async unavailable(): Promise<string | undefined> {
    try {
      return (await this.plugin.check()).available ? undefined : NO_JAPANESE_VOICE;
    } catch {
      return "この端末では読み上げを使えません";
    }
  }

  async voices(): Promise<SpeakerVoice[]> {
    try {
      // Android の声の名前は「ja-jp-x-htm-local」の形。ネットが要る声は見出しにそう添える
      const list = (await this.plugin.voices()).voices;
      if (this.platform === "ios") {
        return iosVoiceChoices(
          list.map((voice) => ({ id: voice.id ?? voice.name, name: voice.name, quality: voice.quality ?? 1, language: voice.language ?? "" }))
        );
      }
      return androidVoiceChoices(list.map((voice) => ({ name: voice.name, network: voice.network === true, ...(voice.quality === undefined ? {} : { quality: voice.quality }) })));
    } catch {
      return [];
    }
  }

  async speak(text: string, rate: number, voice?: string): Promise<SpeakEnd> {
    try {
      const sent = this.platform === "ios" ? iosSpeechRate(rate) : rate;
      return (await this.plugin.speak({ text, rate: sent, ...(voice ? { voice } : {}) })).end === "done" ? "done" : "stopped";
    } catch {
      return "stopped";
    }
  }

  stop(): void {
    void this.plugin.stop().catch(() => undefined);
  }
}

/**
 * アプリの中の口があればそれで、無ければ代わり（今までの WebKit の声）で読む。口があるかは1回だけ調べる。
 * iOS で口がうまく動かないときは、`deviceSpeaker` の iOS を `new WebSpeaker()` に戻せば今までの作りになる
 */
export class FallbackSpeaker implements Speaker {
  private chosen: Promise<Speaker> | undefined;
  private picked: Speaker | undefined;

  constructor(
    private readonly primary: Speaker,
    private readonly fallback: Speaker,
    private readonly hasPrimary: () => Promise<boolean>
  ) {}

  private pick(): Promise<Speaker> {
    this.chosen ??= this.hasPrimary()
      .catch(() => false)
      .then((ok) => (this.picked = ok ? this.primary : this.fallback));
    return this.chosen;
  }

  async unavailable(): Promise<string | undefined> {
    return (await this.pick()).unavailable();
  }

  async speak(text: string, rate: number, voice?: string): Promise<SpeakEnd> {
    return (await this.pick()).speak(text, rate, voice);
  }

  async voices(): Promise<SpeakerVoice[]> {
    return (await this.pick()).voices();
  }

  stop(): void {
    if (this.picked) return this.picked.stop();
    this.primary.stop();
    this.fallback.stop();
  }
}

let iosSpeaker: FallbackSpeaker | undefined;

export function deviceSpeaker(): Speaker {
  const platform = Capacitor.getPlatform();
  if (platform === "android") return new NativeSpeaker("android");
  if (platform === "ios") {
    // 口があるかを毎回調べないよう、1つを使い回す
    const native = new NativeSpeaker("ios");
    iosSpeaker ??= new FallbackSpeaker(native, new WebSpeaker(), () => native.present());
    return iosSpeaker;
  }
  return new WebSpeaker();
}
