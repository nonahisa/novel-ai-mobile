import { RELEASE_BUILD, readEditorMode, readEditorShareEnabled, writeEditorMode, writeEditorShareEnabled } from "../platform/editorWorkspace";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { AIError, SHARED_VERSION, fetchJson, postingNotationTextHash } from "../shared";
import { CapacitorFileStore } from "../platform/capacitorFileStore";
import { readTextFile, writeTextFilePreservingFormat } from "../platform/textFile";
import { removeTree, shallowClone } from "../platform/git";
import { CapacitorGitFsBackend } from "../platform/gitFs";
import { chooseTransport } from "../platform/fetchTimeouts";
import { LedgerWriteGate } from "../platform/sharedVersionGate";
import { DeviceSettings, capacitorPreferencesBackend } from "../platform/deviceSettings";
import { confirmPaidUsage } from "./paidConfirm";
import { askChoice } from "./dialog";
import { pickTestWorkFolders } from "./testWorks";

/** 動作確認ページを描く（開発用。下のタブの［ほか］→ ヘルプから開く） */
import { DEVICE_KEYBOARD_KEY, OWN_KEYBOARD_KEY, wantsOwnKeyboard } from "./kanaKeys";
import { SEEING_DEBUG_KEY, wantsSeeingPane } from "./seeingPane";
export function mountCheckPage(app: HTMLElement): void {
/**
 * Android版の動作確認ページ。
 *
 * **これは製品の画面ではない。** 移植で最初に壊れそうな3点を、
 * 実機で一度に確かめるための足場である。
 *
 *   1. 縦書きの原稿欄に、日本語変換で入力できるか
 *      （パソコン版の原稿エディタは `writing-mode: vertical-rl` の textarea
 *        で縦書きにしている。Android の WebView で同じ手が使えるかは未知数で、
 *        ここが駄目なら設計が変わる）
 *   2. ルビと傍点が縦書きで正しい向きに出るか
 *   3. ファイルの書き込みと読み戻しができるか（原稿を失わないための最低条件）
 *
 * パソコンのブラウザ・スマホのブラウザ・APK の3通りで同じ画面が開くので、
 * どこから壊れるのかを切り分けられる。
 */


app.innerHTML = `
  <h1>動作確認（Android / iOS）</h1>

  <section class="card">
    <h2>1. いま動いている場所</h2>
    <dl id="env"></dl>
  </section>

  <section class="card">
    <h2>2. 縦書きの原稿欄</h2>
    <p class="note">
      ここに日本語で書いてみてください。変換候補が出るか、カーソルが縦に動くか、
      改行が右から左へ流れるかを見ます。
    </p>
    <textarea id="tategaki" rows="6">吾輩は猫である。名前はまだ無い。
どこで生れたか頓と見当がつかぬ。</textarea>
    <p class="count" id="count"></p>
  </section>

  <section class="card">
    <h2>3. ルビと傍点</h2>
    <p class="note">
      パソコン版と同じ書き方（<code>{漢字|かんじ}</code> と <code>{{強調}}</code>）が、
      縦書きで正しい向きに出るかを見ます。
    </p>
    <textarea id="rubySrc" rows="3">{吾輩|わがはい}は{{猫}}である。{名前|なまえ}はまだ無い。</textarea>
    <div id="rubyOut" class="tategaki-view"></div>
  </section>

  <section class="card">
    <h2>4. ファイルの書き込みと読み戻し</h2>
    <p class="note">
      2の原稿欄の中身を保存して、読み直します。<strong>ここが通らなければ、
      原稿を預けてはいけません。</strong>
    </p>
    <button id="save">保存して読み戻す</button>
    <pre id="fileResult" class="result">まだ試していません</pre>
    <p class="note">
      本体と同じ決まりで書き戻す（Shift_JIS・CRLF の原稿の1字を直し、文字コードと改行が保たれるか。退避も作る）。
    </p>
    <button id="saveShared">本体の決まりで書き戻す</button>
    <pre id="sharedFileResult" class="result">まだ試していません</pre>
  </section>

  <section class="card">
    <h2>5. AI への通信（本体の部品で投げる）</h2>
    <p class="note">
      本体の通信の部品（fetchJson）で、ネットの向こうへ1回投げます。続けて、答えが遅い相手に
      3秒の待ち時間で投げ、「タイムアウト」と出るか（端末の側を待たずに返るか）を見ます。
    </p>
    <button id="aiPing">通信を試す</button>
    <pre id="aiResult" class="result">まだ試していません</pre>
  </section>

  <section class="card">
    <h2>6. git で取ってくる（isomorphic-git）</h2>
    <p class="note">
      公開のリポジトリ（モバイル版そのもの）を、最新の1版だけ端末へ取ってきます。
      かかった時間と、出てきたファイルの数を見ます。
    </p>
    <button id="gitClone">取ってくる</button>
    <pre id="gitResult" class="result">まだ試していません</pre>
  </section>

  <section class="card">
    <h2>7. 中止で切れる道と、本体の版の関所</h2>
    <p class="note">
      偽の鍵で Claude の API へ投げ、「鍵が違う」と読めるか（WebView の fetch で投げたか）を見ます。
      続けて、本体の最新のタグを GitHub で確かめ、設定の台帳を書いてよいかを出します。
    </p>
    <button id="abortRoute">試す</button>
    <pre id="abortResult" class="result">まだ試していません</pre>
  </section>

  <section class="card">
    <h2>8. 有料の AI へ送る前の確認の窓</h2>
    <p class="note">本体と同じ文言の窓を出すだけです。どこにも送りません。</p>
    <button id="paidConfirm">窓を出す</button>
    <pre id="paidResult" class="result">まだ試していません</pre>
  </section>

  <section class="card">
    <h2>9. 裏でも続ける口（AiWork）</h2>
    <p class="note">AI は呼びません。口が登録されているかを、始める・止めるの返事で見ます（Android は通知が出て消える。iOS は猶予をもらって返す）。</p>
    <button id="aiWorkTry">口を試す</button>
    <pre id="aiWorkResult" class="result">まだ試していません</pre>
  </section>

  <section class="card">
    <h2>10. 作り物の作品を片づける</h2>
    <p class="note">名前が「_確認用」で終わる作品のフォルダーだけを消します。ほかの作品には触りません。</p>
    <button id="clearTestWorks">作り物を探す</button>
    <pre id="clearTestWorksResult" class="result">まだ試していません</pre>
  </section>

  <section class="card">
    <h2>11. 原稿エディターを見たままで開く（試し）</h2>
    <p class="note">入れると、話を開いたときにルビ・傍点を見た目のまま打てる欄で開きます。作品は「_確認用」で試してください。往復で1字でも変わるときは、記法のまま出します。</p>
    <button id="seeingToggle">入れる</button>
    <pre id="seeingResult" class="result"></pre>
  </section>

  <section class="card">
    <h2>12. 編集者として使う（作りかけ）</h2>
    <p class="note">入れると、［作品］には編集部の作品だけが並び、上に編集者メニューが出ます。作者の作品は、切ると元どおり並びます。会員に見える設定は、招待から作品を追加を作ってから置きます（設計書 13章）。</p>
    <button id="editorModeToggle">入れる</button>
    <pre id="editorModeResult" class="result"></pre>
  </section>

  <section class="card">
    <h2>13. 編集部へ渡す（試し）</h2>
    <p class="note">入れると、作者の作品の長押しに［編集部へ渡す］が出て、話の一覧に編集部の提案の［取り込み］と採否の［返す］が出ます。本物の GitHub にリポジトリを作り、招待を送ります。作品は「_確認用」、相手は試し専用の名前で試してください。</p>
    <button id="editorShareToggle"${__RELEASE_BUILD__ ? " disabled" : ""}>入れる</button>
    <pre id="editorShareResult" class="result"></pre>
  </section>

  <section class="card">
    <h2>14. 自前のキーボード（作りかけ）</h2>
    <p class="note">入れると、話を開いたときに端末のキーボードでなく、アプリのキーボード（フリック・トグル・ローマ字・五十音・JIS かな）で打ちます。漢字への変換は、Android で変換のデータを取り寄せると使えます。端末のキーボードへは［端末の⌨］、アプリのキーボードへは［アプリの⌨］で、いつでも替えられます。作品は「_確認用」で試してください。形は、キーボードの［形］で選びます。</p>
    <button id="ownKeyboardToggle">入れる</button>
    <pre id="ownKeyboardResult" class="result"></pre>
  </section>
`;

/* ---------- 1. 環境の表示 ---------- */

const envEl = document.querySelector("#env")!;
const platformName = (p: string): string => ({ android: "Android", ios: "iOS" })[p] ?? "ブラウザ";
/**
 * 本体と共有する部品が、この端末の WebView で動くか。
 * 投稿の台帳の印（SHA-256。本体の自前の実装）を1つ取ってみる。
 */
const sharedPartsLine = (): string => {
  try {
    // 記録に残す印（0.127.0 から `v3:`。ルビ・傍点の書き方を寄せてから取る）
    const hash = postingNotationTextHash("第1話", "{本文|ほんぶん}");
    return `${SHARED_VERSION}（印を取れた：${hash.slice(0, 10)}…）`;
  } catch (error) {
    return `${SHARED_VERSION}（動かない：${String(error)}）`;
  }
};
const renderEnv = () => {
  const platform = Capacitor.getPlatform();
  const viewport = window.visualViewport;
  const rows: [string, string][] = [
    ["土台", platform],
    ["ネイティブか", Capacitor.isNativePlatform() ? `はい（${platformName(platform)}）` : "いいえ（ブラウザ）"],
    ["本体の部品", sharedPartsLine()],
    ["画面の大きさ", `${window.innerWidth} × ${window.innerHeight}`],
    ["見えている高さ", viewport ? `${Math.round(viewport.height)}` : "取得できない"],
    ["画面の細かさ", String(window.devicePixelRatio)],
    ["縦書きに対応", CSS.supports("writing-mode", "vertical-rl") ? "はい" : "いいえ"],
    ["傍点に対応", CSS.supports("text-emphasis", "filled dot") ? "はい" : "いいえ"],
    ["ブラウザ", navigator.userAgent],
  ];
  envEl.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join("");
};
renderEnv();
/**
 * 画面の向きが変わったときと、**キーボードが出入りしたとき**に測り直す。
 * Androidでは日本語入力のキーボードが画面の半分近くを覆うので、
 * 縦書きの原稿欄がどれだけ潰れるかは、この数字を見ないと分からない。
 */
window.addEventListener("resize", renderEnv);
/**
 * iOS の WKWebView は、ソフトキーボードが出ても window の resize を送らないことがある。
 * 見えている範囲（visualViewport）の変化も拾わないと、キーボードで原稿欄が隠れたかが分からない。
 */
window.visualViewport?.addEventListener("resize", renderEnv);
window.visualViewport?.addEventListener("scroll", renderEnv);

/* ---------- 2. 文字数 ---------- */

const tategaki = document.querySelector<HTMLTextAreaElement>("#tategaki")!;
const count = document.querySelector<HTMLParagraphElement>("#count")!;
const updateCount = () => {
  // パソコン版と同じ数え方（改行を除く）にそろえる
  count.textContent = `${tategaki.value.replace(/\r?\n/g, "").length} 字`;
};
tategaki.addEventListener("input", updateCount);
updateCount();

/* ---------- 3. ルビと傍点 ---------- */

/**
 * 確認用の簡易版。**製品では `src/core/ruby.ts` を持ってくる。**
 * ここで本物を使わないのは、まだ共有コードの置き場所を決めていないため。
 */
function renderRuby(src: string): string {
  return escapeHtml(src)
    .replace(/\{\{(.+?)\}\}/g, '<em class="bouten">$1</em>')
    .replace(/\{(.+?)\|(.+?)\}/g, "<ruby>$1<rt>$2</rt></ruby>")
    .replace(/\r?\n/g, "<br>");
}

const rubySrc = document.querySelector<HTMLTextAreaElement>("#rubySrc")!;
const rubyOut = document.querySelector<HTMLDivElement>("#rubyOut")!;
const updateRuby = () => {
  rubyOut.innerHTML = renderRuby(rubySrc.value);
};
rubySrc.addEventListener("input", updateRuby);
updateRuby();

/* ---------- 4. ファイルの往復 ---------- */

const fileResult = document.querySelector<HTMLPreElement>("#fileResult")!;
document.querySelector<HTMLButtonElement>("#save")!.addEventListener("click", async () => {
  const path = "確認/原稿.txt";
  fileResult.textContent = "試しています…";
  try {
    await Filesystem.mkdir({ path: "確認", directory: Directory.Data, recursive: true }).catch(() => {
      // すでにあるときは失敗するが、それでよい
    });
    await Filesystem.writeFile({
      path,
      directory: Directory.Data,
      data: tategaki.value,
      encoding: Encoding.UTF8,
    });
    const back = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    const uri = await Filesystem.getUri({ path, directory: Directory.Data });
    const same = back.data === tategaki.value;
    fileResult.textContent = [
      same ? "✅ 書いた内容と読み戻した内容が一致しました" : "❌ 内容が変わってしまいました",
      `置き場所: ${uri.uri}`,
      `読み戻した字数: ${String(back.data).length}`,
    ].join("\n");
  } catch (e) {
    fileResult.textContent = `❌ 失敗しました\n${e instanceof Error ? e.message : String(e)}`;
  }
});

/**
 * 本体の決まりで書き戻す（`src/platform/textFile.ts`）。端末の置き場の上で、
 * Shift_JIS・CRLF の原稿を読み、1字直して書き戻し、読み直して形が保たれたかを見る。
 */
const sharedFileResult = document.querySelector<HTMLPreElement>("#sharedFileResult")!;
const SJIS_CRLF_SAMPLE = new Uint8Array([
  140, 225, 148, 121, 130, 205, 148, 76, 130, 197, 130, 160, 130, 233, 129, 66, 13, 10, 150, 188, 145,
  79, 130, 205, 130, 220, 130, 190, 150, 179, 130, 162, 129, 66, 13, 10,
]); // 「吾輩は猫である。（改行 CRLF）名前はまだ無い。（改行 CRLF）」の Shift_JIS
document.querySelector<HTMLButtonElement>("#saveShared")!.addEventListener("click", async () => {
  const store = new CapacitorFileStore();
  const file = "確認_確認用/原稿/第1話.txt";
  sharedFileResult.textContent = "試しています…";
  try {
    await store.createDirectory("確認_確認用/原稿");
    await store.deleteFile(file).catch(() => undefined);
    await store.writeFile(file, SJIS_CRLF_SAMPLE, { mode: "create" });
    const read = await readTextFile(store, file);
    const result = await writeTextFilePreservingFormat(store, file, read.text.replace("猫", "犬"), read, read.hash);
    const back = await readTextFile(store, file);
    const kept = back.encoding === read.encoding && back.eol === "\r\n" && back.text.startsWith("吾輩は犬である。");
    sharedFileResult.textContent = [
      result.ok && kept ? "✅ 文字コードと改行を保ったまま書き戻せました" : "❌ 形が変わった・書けなかった",
      `読んだ形: ${read.encoding}・${JSON.stringify(read.eol)}`,
      `書き戻した形: ${back.encoding}・${JSON.stringify(back.eol)}`,
      result.ok ? `退避先: ${result.recoveryPath}` : `理由: ${result.reason} ${result.detail ?? ""}`,
    ].join("\n");
  } catch (e) {
    sharedFileResult.textContent = `❌ 失敗しました\n${e instanceof Error ? e.message : String(e)}`;
  }
});

/* ---------- 5. AI への通信 ---------- */

const aiResult = document.querySelector<HTMLPreElement>("#aiResult")!;
document.querySelector<HTMLButtonElement>("#aiPing")!.addEventListener("click", async () => {
  aiResult.textContent = "試しています…";
  const lines: string[] = [];
  const show = () => (aiResult.textContent = lines.join("\n"));
  const describe = (e: unknown) =>
    e instanceof AIError ? `${e.kind}：${e.message}${e.detail ? `（${e.detail}）` : ""}` : String(e);
  try {
    const repo = await fetchJson<{ full_name?: string }>({
      url: "https://api.github.com/repos/nonahisa/novel-ai-mobile",
      headers: { Accept: "application/vnd.github+json" },
      timeoutMs: 30_000,
      label: "GitHub",
    });
    lines.push(`✅ 答えを読めました：${repo.full_name ?? "（名前なし）"}`);
  } catch (e) {
    lines.push(`❌ 1回目が失敗：${describe(e)}`);
  }
  show();
  const startedAt = Date.now();
  try {
    await fetchJson({ url: "https://httpbin.org/delay/10", timeoutMs: 3_000, label: "遅い相手" });
    lines.push("❌ 遅い相手から答えが来てしまった（待ち時間が効いていない）");
  } catch (e) {
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    const timedOut = e instanceof AIError && e.kind === "timeout";
    lines.push(`${timedOut ? "✅" : "❌"} ${seconds}秒で返った：${describe(e)}`);
  }
  show();
});

/* ---------- 6. git で取ってくる ---------- */

const gitResult = document.querySelector<HTMLPreElement>("#gitResult")!;
document.querySelector<HTMLButtonElement>("#gitClone")!.addEventListener("click", async () => {
  const backend = new CapacitorGitFsBackend();
  const dir = "/確認_git/novel-ai-mobile";
  gitResult.textContent = "前の試しを消しています…";
  try {
    await removeTree(backend, "/確認_git");
    await backend.mkdir("/確認_git");
    const result = await shallowClone("https://github.com/nonahisa/novel-ai-mobile.git", dir, backend, (phase, loaded, total) => {
      gitResult.textContent = `${phase} ${loaded}${total ? ` / ${total}` : ""}`;
    });
    gitResult.textContent = [
      "✅ 取ってこられました",
      `版: ${result.head.slice(0, 7)}（${result.message.split("\n")[0]}）`,
      `ファイルの数: ${result.fileCount}`,
      `かかった時間: ${(result.elapsedMs / 1000).toFixed(1)}秒`,
    ].join("\n");
  } catch (e) {
    gitResult.textContent = `❌ 失敗しました\n${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
  }
});

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/* ---------- 7. 中止で切れる道と、本体の版の関所 ---------- */

const abortResult = document.querySelector<HTMLPreElement>("#abortResult")!;
document.querySelector<HTMLButtonElement>("#abortRoute")!.addEventListener("click", async () => {
  const lines: string[] = [];
  const show = () => (abortResult.textContent = lines.join("\n"));
  const describe = (e: unknown) => (e instanceof AIError ? `${e.kind}：${e.message}` : String(e));
  const url = "https://api.anthropic.com/v1/messages";
  lines.push(`道：${chooseTransport(url, Capacitor.isNativePlatform()) === "webview" ? "WebView の fetch" : "CapacitorHttp"}`);
  show();
  performance.clearResourceTimings();
  try {
    await fetchJson({
      url,
      headers: { "x-api-key": "sk-ant-dummy", "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: { model: "claude-haiku-4-5", max_tokens: 1, messages: [{ role: "user", content: "a" }] },
      timeoutMs: 30_000,
      label: "Claude",
    });
    lines.push("❌ 偽の鍵なのに答えが来た");
  } catch (e) {
    const ok = e instanceof AIError && e.kind === "authentication_failed";
    lines.push(`${ok ? "✅" : "❌"} ${describe(e)}`);
  }
  const seen = performance.getEntriesByType("resource").some((entry) => entry.name.startsWith(url));
  lines.push(`${seen ? "✅ WebView の記録に残った（WebView の fetch で投げた）" : "❌ WebView の記録に無い"}`);
  show();

  const controller = new AbortController();
  const startedAt = Date.now();
  setTimeout(() => controller.abort(), 20);
  try {
    await fetchJson({ url: "https://api.openai.com/v1/models", timeoutMs: 30_000, label: "OpenAI", signal: controller.signal });
    lines.push("❌ 中止したのに答えが来た");
  } catch (e) {
    const aborted = e instanceof AIError && e.kind === "aborted";
    lines.push(`${aborted ? "✅" : "❌"} 中止：${Date.now() - startedAt}ミリ秒で返った（${describe(e)}）`);
  }
  show();

  const { settings } = await DeviceSettings.load(capacitorPreferencesBackend);
  const gate = new LedgerWriteGate(SHARED_VERSION, settings);
  const refreshed = await gate.refresh();
  lines.push(refreshed.ok ? `本体の最新のタグ：${refreshed.latest.version}（取り込んだ版 ${SHARED_VERSION}）` : `❌ 確かめられない：${refreshed.detail}`);
  const answer = gate.check();
  lines.push(answer.allowed ? "✅ 設定の台帳を書けます" : `⛔ ${answer.message}`);
  show();
});

/* ---------- 8. 有料の AI へ送る前の確認の窓（送らない。引継ぎ書 72章） ---------- */

const paidResult = document.querySelector<HTMLPreElement>("#paidResult")!;
document.querySelector<HTMLButtonElement>("#paidConfirm")!.addEventListener("click", async () => {
  const go = await confirmPaidUsage({
    actionLabel: "誤字脱字",
    providerId: "claude",
    providerName: "Claude（クラウド・有料）",
    model: "（見本のモデル）",
    notice: { sends: "本文 約4,321字（1話）", calls: 1 },
  });
  paidResult.textContent = go ? "［実行］を選びました（送っていません）" : "［やめる］を選びました";
});

/* ---------- 9. 裏でも続ける口（Android の前面サービス・iOS の beginBackgroundTask。引継ぎ書 114・121章） ---------- */

const aiWorkResult = document.querySelector<HTMLPreElement>("#aiWorkResult")!;
document.querySelector<HTMLButtonElement>("#aiWorkTry")!.addEventListener("click", async () => {
  // Mac のセッションがシミュレーターで押して確かめる（Safari のコンソールに打たずに済むように）
  const lines: string[] = [`端末：${platformName(Capacitor.getPlatform())}`];
  const show = () => (aiWorkResult.textContent = lines.join("\n"));
  if (!Capacitor.isNativePlatform()) {
    lines.push("ブラウザなので口はありません（端末で試してください）");
    return show();
  }
  const plugin = registerPlugin<{ start(o: object): Promise<void>; stop(): Promise<void> }>("AiWork");
  for (const [name, call] of [
    ["start", () => plugin.start({ title: "動作確認", text: "口を試しています", progress: 0, max: 1 })],
    ["stop", () => plugin.stop()],
  ] as const) {
    try {
      await call();
      lines.push(`✅ ${name}：返事あり`);
    } catch (error) {
      lines.push(`❌ ${name}：${error instanceof Error ? error.message : String(error)}`);
    }
    show();
  }
});

/* ---------- 10. 作り物の作品を片づける（`testWorks.ts`。2026-11-19 iPad 実機に作り物が残った） ---------- */

const clearResult = document.querySelector<HTMLPreElement>("#clearTestWorksResult")!;
// 11. 見たまま（引継ぎ書 213章）：端末の覚え書き `novelai.debug.seeing` を入れる・切る。会員に見える設定には置かない
const seeingToggle = document.querySelector<HTMLButtonElement>("#seeingToggle")!;
const seeingResult = document.querySelector<HTMLPreElement>("#seeingResult")!;
const paintSeeing = () => {
  const on = wantsSeeingPane(window.localStorage);
  seeingToggle.textContent = on ? "切る" : "入れる";
  seeingResult.textContent = on ? "入っています（話を開き直すと見たままで開きます）" : "切ってあります（いままでの欄で開きます）";
};
paintSeeing();
seeingToggle.addEventListener("click", () => {
  try {
    if (wantsSeeingPane(window.localStorage)) window.localStorage.removeItem(SEEING_DEBUG_KEY);
    else window.localStorage.setItem(SEEING_DEBUG_KEY, "on");
  } catch (error) {
    seeingResult.textContent = `❌ 覚えられませんでした：${error instanceof Error ? error.message : String(error)}`;
    return;
  }
  paintSeeing();
});

// 14. 自前のキーボード（設計書 5.8・引継ぎ書 293章）：端末の覚え書き `novelai.debug.ownKeyboard` を入れる・切る
const ownKeyboardToggle = document.querySelector<HTMLButtonElement>("#ownKeyboardToggle")!;
const ownKeyboardResult = document.querySelector<HTMLPreElement>("#ownKeyboardResult")!;
const paintOwnKeyboard = () => {
  const on = wantsOwnKeyboard(window.localStorage);
  ownKeyboardToggle.textContent = on ? "切る" : "入れる";
  ownKeyboardResult.textContent = on ? "入っています（話を開き直すと、自前のキーボードで開きます）" : "切ってあります（端末のキーボードで開きます）";
};
paintOwnKeyboard();
ownKeyboardToggle.addEventListener("click", () => {
  try {
    if (wantsOwnKeyboard(window.localStorage)) window.localStorage.removeItem(OWN_KEYBOARD_KEY);
    else {
      window.localStorage.setItem(OWN_KEYBOARD_KEY, "on");
      window.localStorage.removeItem(DEVICE_KEYBOARD_KEY);
    }
  } catch (error) {
    ownKeyboardResult.textContent = `❌ 覚えられませんでした：${error instanceof Error ? error.message : String(error)}`;
    return;
  }
  paintOwnKeyboard();
});

// 12. 編集者モード（設計書 13章。段 4-1 は隠し。会員に見える［ほか］→［設定］の切り替えは段 4-2 で置く）
const editorModeToggle = document.querySelector<HTMLButtonElement>("#editorModeToggle")!;
const editorModeResult = document.querySelector<HTMLPreElement>("#editorModeResult")!;
const paintEditorMode = () => {
  const on = readEditorMode(window.localStorage);
  editorModeToggle.textContent = on ? "切る" : "入れる";
  editorModeResult.textContent = on ? "入っています（［作品］は編集部の作品だけ）" : "切ってあります（［作品］は作者の作品だけ）";
};
paintEditorMode();
editorModeToggle.addEventListener("click", () => {
  writeEditorMode(window.localStorage, !readEditorMode(window.localStorage));
  paintEditorMode();
});

// 13. 編集部へ渡す（試し。段 4-6。2026-12-08 作者の答え「隠して入れておく」）
const editorShareToggle = document.querySelector<HTMLButtonElement>("#editorShareToggle")!;
const editorShareResult = document.querySelector<HTMLPreElement>("#editorShareResult")!;
const paintEditorShare = () => {
  // 配る版の組み立てでは使えない（会員が入れて本物の GitHub にリポジトリを作らないように。2026-12-08 作者の答え「会員には隠しておく」）
  if (RELEASE_BUILD) {
    editorShareResult.textContent = "配る版では使えません（試しの組み立てだけ）";
    return;
  }
  const on = readEditorShareEnabled(window.localStorage);
  editorShareToggle.textContent = on ? "切る" : "入れる";
  editorShareResult.textContent = on ? "入っています（［編集部へ渡す］が出ます）" : "切ってあります（会員と同じく出ません）";
};
paintEditorShare();
editorShareToggle.addEventListener("click", async () => {
  if (RELEASE_BUILD) return;
  const on = readEditorShareEnabled(window.localStorage);
  if (!on && !(await askChoice("入れると、［編集部へ渡す］で本物の GitHub にリポジトリを作り、招待を送ります。作品は「_確認用」、相手は試し専用の名前で試してください。", "入れる", "やめる"))) return;
  writeEditorShareEnabled(window.localStorage, !on);
  paintEditorShare();
});

document.querySelector<HTMLButtonElement>("#clearTestWorks")!.addEventListener("click", async () => {
  const backend = new CapacitorGitFsBackend();
  try {
    const found = pickTestWorkFolders(await backend.readdir("/").catch(() => []));
    if (found.length === 0) {
      clearResult.textContent = "作り物の作品はありません";
      return;
    }
    clearResult.textContent = ["見つかった作り物：", ...found].join("\n");
    const go = await askChoice([`作り物の作品 ${found.length} つを消します。`, ...found, "消したものは戻せません。"].join("\n"), "消す", "やめる");
    if (!go) {
      clearResult.textContent += "\n\nやめました";
      return;
    }
    const lines: string[] = [];
    for (const name of found) {
      try {
        await removeTree(backend, `/${name}`);
        lines.push(`✅ ${name}`);
      } catch (error) {
        lines.push(`❌ ${name}：${error instanceof Error ? error.message : String(error)}`);
      }
      clearResult.textContent = lines.join("\n");
    }
  } catch (error) {
    clearResult.textContent = `❌ 失敗しました\n${error instanceof Error ? error.message : String(error)}`;
  }
});
}
