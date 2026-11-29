import { webVoiceChoices, type WebVoiceLike } from "../platform/speech";

/**
 * **声の一覧を書き出す口**（試しのときだけ。2026-11-29 作者の答え「(ア) 書き出す口を足す」）。
 *
 * iPad mini 6 で［設定］→［読み上げ］に「Kyoko（標準）」が2つ並び、どちらが高品質か分からない。iOS のアプリを起動の引数
 * `-novelaiVoiceDump` で起こしたときだけ、`MainViewController.swift` がページに印（`window.__novelaiVoiceDumpOn`）と
 * 受け口（`novelaiVoiceDump`）を入れる。印があれば、端末の声をすべて（voiceURI・name・lang・localService・default）
 *
 * - 端末の記録（NSLog の `[novelai-voices] …`。長い行は切られるので声1つずつ）へ送り、
 * - Documents の直下の決め打ちのファイル `novelai-voice-dump.json` へ書く（作者の作品の `works/` の外。Mac が devicectl で取り出す）
 *
 * 印が無ければ（普段の起動・Android・ブラウザ）何もしない。本文も作品も読まない
 */
export const VOICE_DUMP_FILE = "novelai-voice-dump.json";

export interface DumpVoice extends WebVoiceLike {
  localService: boolean;
  default: boolean;
}

export function voiceDumpText(voices: readonly DumpVoice[], at: Date, userAgent: string): string {
  return JSON.stringify({
    at: at.toISOString(),
    userAgent,
    voices: voices.map((voice) => ({ name: voice.name, voiceURI: voice.voiceURI, lang: voice.lang, localService: voice.localService, default: voice.default })),
    // 設定の画面に並ぶ見出し（日本語の声だけ）
    choices: webVoiceChoices(voices),
  });
}

interface DumpWindow {
  __novelaiVoiceDumpOn?: boolean;
  speechSynthesis?: { getVoices(): readonly DumpVoice[]; addEventListener(type: "voiceschanged", fn: () => void, options?: { once: boolean }): void };
  navigator: { userAgent: string };
}

export interface VoiceDumpDeps {
  write(path: string, data: string): Promise<void>;
  post(line: string): void;
  /** 声の一覧が遅れて届くときに待つ（届いたか、時間が過ぎたら終わる） */
  wait(): Promise<void>;
  now(): Date;
}

export async function startVoiceDump(win: DumpWindow, deps: VoiceDumpDeps): Promise<void> {
  if (win.__novelaiVoiceDumpOn !== true) return;
  const synth = win.speechSynthesis;
  if (!synth) {
    deps.post(JSON.stringify({ error: "speechSynthesis が無い" }));
    return;
  }
  if (synth.getVoices().length === 0) await deps.wait();
  const voices = synth.getVoices();
  const text = voiceDumpText(voices, deps.now(), win.navigator.userAgent);
  // 端末の記録は長い行を切るので、声1つずつの行で送り、最後に数と書いた先
  for (const line of JSON.parse(text).voices as unknown[]) deps.post(JSON.stringify(line));
  deps.post(JSON.stringify({ count: voices.length, file: `Documents/${VOICE_DUMP_FILE}` }));
  try {
    await deps.write(VOICE_DUMP_FILE, text);
  } catch (error) {
    deps.post(JSON.stringify({ error: `書き出せなかった：${String(error)}` }));
  }
}

/** 本物の窓で使う待ち：`voiceschanged` か 3 秒 */
export function waitForVoices(win: DumpWindow): () => Promise<void> {
  return () =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, 3000);
      win.speechSynthesis?.addEventListener(
        "voiceschanged",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    });
}
