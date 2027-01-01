// 選択変換と、打つ手数を減らす案の絵。リポジトリの頭で：node "docs/試作/選択変換の案/絵を作る.mjs"（文は作り物）
import { chromium } from "@playwright/test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));

const css = `
*{box-sizing:border-box;margin:0}
body{background:#e9e7e1;color:#222;font:15px/1.5 "Yu Gothic UI","Noto Sans JP",sans-serif;padding:24px;width:820px}
h1{font-size:25px;margin-bottom:2px}.lead{font-size:16px;margin-bottom:18px;color:#444}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:26px 24px}
figure figcaption{font-size:17px;font-weight:700;margin-bottom:8px;min-height:52px}
figure figcaption small{display:block;font-weight:400;font-size:14px;color:#555}
.ph{background:#0c0c11;color:#eceaf4;border-radius:22px;padding:14px 10px 12px;height:600px;display:flex;flex-direction:column;gap:8px;position:relative;overflow:hidden}
.top{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700;padding:2px 6px}.top i{margin-left:auto;font-style:normal;font-weight:400;font-size:13px;border:1px solid #3a3a48;border-radius:20px;padding:4px 12px}
.ms{background:#1e1e25;border-radius:8px;padding:14px;flex:1;font-size:23px;line-height:1.75}
.typing{text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:6px;text-decoration-color:#8ea6f2}
.car{display:inline-block;width:2px;height:1.1em;background:#8ea6f2;vertical-align:-3px}
.kb{background:#262630;border-radius:8px;padding:8px}
.strip{display:flex;gap:6px;align-items:center;height:44px;overflow:hidden}
.c{background:#34343f;border-radius:7px;padding:7px 11px;font-size:17px;white-space:nowrap}.c.on{background:#8ea6f2;color:#14141b}
.b{border:1px solid #5a5a6c;border-radius:7px;padding:7px 9px;font-size:14px;white-space:nowrap;margin-left:auto}.b.hit,.hit{outline:3px solid #ffb84d;outline-offset:1px}
.keys{display:grid;grid-template-columns:.8fr 1fr 1fr 1fr .8fr;gap:6px;margin-top:6px}
.k{background:#1b1b22;border-radius:7px;height:42px;display:grid;place-items:center;font-size:19px}.k.s{background:#262630;font-size:13px;border-bottom:1px solid #5a5a6c}.k.go{background:#8ea6f2;color:#14141b;grid-row:span 2;height:auto;font-size:14px}
.full{flex:1;display:flex;flex-direction:column;justify-content:center;gap:16px;text-align:center}
.sent{font-size:33px;line-height:1.9}.seg{padding:5px 3px;border-bottom:3px solid #4a4a5a;margin:0 3px}.seg.on{background:#33406e;border-color:#8ea6f2;border-radius:6px 6px 0 0}.seg.kana{background:#5b4420;border-color:#ffb84d;border-radius:6px 6px 0 0}
.cands{display:grid;gap:7px;padding:0 10px}.cands .c{font-size:23px;text-align:center;padding:9px}
.fing{position:absolute;width:42px;height:42px;border-radius:50%;background:#ffb84dbb;border:3px solid #ffb84d}
.arr{position:absolute;color:#ffb84d;font-size:44px;font-weight:700;line-height:1}
.hint{font-size:14px;color:#a9a8b8;text-align:center}.row{display:flex;gap:8px}.row .c{flex:1;text-align:center}
.pt{margin-top:18px;background:#fff;border-radius:10px;padding:14px 18px;font-size:16px}.pt li{margin:3px 0 3px 18px}`;

const keys = (o = {}) => {
  const k = ["取消", "あ", "か", "さ", "⌫", "←", "た", "な", "は", "空白", "かな", "ま", "や", "ら", null, "゛゜小", "わ", "、。", "？！"];
  return `<div class="keys">${k.map((t) => (t === null ? `<div class="k go">確定</div>` : `<div class="k ${/^[あかさたなはまやらわ]$/.test(t) ? "" : "s"} ${o.hit === t ? "hit" : ""}">${t}</div>`)).join("")}</div>`;
};
const top = `<div class="top">‹　第1話 手紙<i>縦で書く</i></div>`;
const ph = (inner) => `<div class="ph">${top}${inner}</div>`;
const fig = (t, s, body) => `<figure><figcaption>${t}<small>${s}</small></figcaption>${body}</figure>`;
const typed = `霧が出ていた。<br><span class="typing">灯台の日を<wbr>落とした</span><span class="car"></span>`;
const S = (on, text = {}, cls = "on") => `<div class="sent">${["灯台の", "日を", "落とした"].map((w, i) => `<span class="seg ${i === on ? cls : ""}">${text[i] ?? w}</span>`).join("")}</div>`;
const strip = (chips, btn) => `<div class="strip">${chips}${btn ?? ""}</div>`;
const page = (title, lead, figs, pts) => `<!doctype html><meta charset="utf-8"><style>${css}</style><h1>${title}</h1><p class="lead">${lead}</p><div class="grid">${figs.join("")}</div><ul class="pt">${pts.map((p) => `<li>${p}</li>`).join("")}</ul>`;

const pages = {
  "1_全画面で選ぶ": page("案1　全画面で選ぶ（いただいた案）", "「火を」が「日を」になったので直す、という例です。", [
    fig("① 帯の［選択変換］を押す", "打つそばから漢字になっている途中", ph(`<div class="ms">${typed}</div><div class="kb">${strip(`<span class="c on">灯台の日を落とした</span>`, `<span class="b hit">選択変換</span>`)}${keys()}</div>`)),
    fig("② 一文が大きく出る", "文節ごとに区切る。直したい所を上へ弾く", ph(`<div class="full">${S(1)}<p class="hint">上へ弾く：候補　／　なぞる：範囲を選び直す</p></div><div class="row"><span class="c">戻る</span><span class="c on">確定</span></div><div class="fing" style="left:160px;top:262px"></div><div class="arr" style="left:159px;top:200px">↑</div>`)),
    fig("③ 下に候補が並ぶ", "押すと替わり、次の文節へ移れる", ph(`<div class="full" style="justify-content:flex-start;padding-top:24px">${S(1, { 1: "火を" })}<div class="cands"><span class="c">日を</span><span class="c on hit">火を</span><span class="c">灯を</span><span class="c">陽を</span></div></div><div class="row"><span class="c">戻る</span><span class="c on">確定</span></div>`)),
    fig("④ なぞると、ひらがなに戻る", "離すと、その範囲で変換し直す", ph(`<div class="full"><div class="sent"><span class="seg">灯台の</span><span class="seg kana">ひをおとした</span></div><p class="hint" style="margin-top:34px">「日を」から「落とした」までなぞったところ</p></div><div class="row"><span class="c">戻る</span><span class="c on">確定</span></div><div class="fing" style="left:290px;top:312px"></div><div class="arr" style="left:236px;top:310px">→</div>`)),
  ], ["1か所直す手数：<b>4回</b>（ボタン・弾く・候補・確定）", "字が大きく、続けて何か所も直すときに見やすい", "直しているあいだ、前後の本文とキーボードは隠れる"]),
  "2_その場で選ぶ": page("案2と案3　キーボードを出したまま選ぶ", "同じ「日を → 火を」の例です。", [
    fig("案2　帯に文節を並べる", "帯の文節を押すと、下の段に候補が出る", ph(`<div class="ms">${typed}</div><div class="kb">${strip(`<span class="c">灯台の</span><span class="c on hit">日を</span><span class="c">落とした</span>`)}${strip(`<span class="c on">日を</span><span class="c">火を</span><span class="c">灯を</span><span class="c">陽を</span>`)}${keys()}</div>`)),
    fig("案3　原稿の字を押す", "打っている字を押すと、その文節の候補が帯に出る", ph(`<div class="ms">霧が出ていた。<br><span class="typing">灯台の<span class="seg on hit">日を</span>落とした</span></div><div class="kb">${strip(`<span class="c on">日を</span><span class="c">火を</span><span class="c">灯を</span><span class="c">陽を</span>`, `<span class="b">大きく</span>`)}${keys()}</div>`)),
  ], ["1か所直す手数：どちらも<b>2回</b>（文節・候補）。そのまま続きを打てば確定する", "案2：帯が2段になり、原稿の見える所が1行ぶん減る", "案3：ボタンが要らない。字が小さいと、狙った文節を押しにくい", "案3は、［大きく］を押すと案1の全画面へ移る形にもできる"]),
  "3_手数を減らす": page("打つ手数を減らす案", "選択変換とは別に、足せる物です。いくつでも選べます。", [
    fig("ア　⌫の長押しで文節ごとに消す", "いまは1字ずつ。長押しで「落とした」が1回で消える", ph(`<div class="ms">霧が出ていた。<br>灯台の火を<span style="opacity:.35;text-decoration:line-through">落とした</span><span class="car"></span></div><div class="kb">${strip("")}${keys({ hit: "⌫" })}</div>`)),
    fig("イ　［空白］を滑らせてカーソルを動かす", "指を左右に滑らせた分だけ動く。原稿を狙って押さなくてよい", ph(`<div class="ms">霧が出ていた。<br>灯台の<span class="car"></span>火を落とした</div><div class="kb">${strip("")}${keys({ hit: "空白" })}</div><div class="arr" style="right:52px;bottom:112px">←</div>`)),
    fig("ウ　続きの言葉を先に出す", "確定したあと、次に来そうな言葉を帯に並べる", ph(`<div class="ms">霧が出ていた。<br>灯台の<span class="car"></span></div><div class="kb">${strip(`<span class="c">火を</span><span class="c">明かりが</span><span class="c">階段を</span><span class="c">窓</span>`)}${keys()}</div>`)),
    fig("エ　入れたあとの字を押して直す", "確定した字も、選べば読みに戻して候補を出す", ph(`<div class="ms">霧が出ていた。<br>灯台の<span class="seg on hit">日を</span>落とした。</div><div class="kb">${strip(`<span class="c on">日を</span><span class="c">火を</span><span class="c">灯を</span>`)}${keys()}</div>`)),
  ], ["もう入っている物：見えている字のまま句読点を打てば確定／候補を選んだまま続きを打てば確定／「 を打つと 」 も入る／人物名は読みの途中から候補に出る"]),
};
const browser = await chromium.launch({ channel: "msedge" });
const tab = await browser.newPage({ viewport: { width: 820, height: 600 }, deviceScaleFactor: 1.5 });
for (const [name, html] of Object.entries(pages)) {
  await tab.setContent(html);
  await tab.screenshot({ path: join(here, `${name}.png`), fullPage: true });
}
await browser.close();
