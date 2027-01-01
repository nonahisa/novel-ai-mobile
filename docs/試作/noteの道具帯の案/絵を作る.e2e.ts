/**
 * note の記事の道具帯の見本（受付 T0104 の3つ目）。今のアプリの画面に重ねて撮り、1枚に並べる。
 * 動かし方：このファイルを `e2e/zzNoteTools.e2e.ts` へ写し、`pnpm exec playwright test zzNoteTools --project=phone-light`。後で消す
 */
import { readFileSync } from "node:fs";
import { test } from "@playwright/test";
import { makeNoteLineRules } from "../src/platform/noteLinesBuilt";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

const DIR = "docs/試作/noteの道具帯の案/";
const MD = readFileSync("docs/試作/noteの記事の案/記事.md", "utf8").replace(/\r\n/g, "\n").trimEnd();
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const CSS = `
.nv{overflow:hidden!important;white-space:normal!important;padding:14px 14px!important}
.nv p{margin:0;min-height:1em;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
.nv p.gap{min-height:0;height:.8em}.nv .nmk{display:none}.nv .nb{font-weight:700}.nv .ns{text-decoration:line-through}
.nv p.nl-h2{font-size:1.35em;font-weight:700;line-height:1.45}.nv p.nl-h3{font-size:1.15em;font-weight:700;line-height:1.5}
.nv p.nl-quote{border-left:3px solid #cfd3dc;padding-left:.8em;opacity:.8}
.nv p.nl-bullet{position:relative;padding-left:1.3em}.nv p.nl-bullet::before{content:"・";position:absolute;left:0}
.nv p.raw{font-size:.86em;opacity:.62}
.nv .car{display:inline-block;width:2px;height:1.2em;background:#2f5fd0;vertical-align:-.15em;margin:0 -1px}
.ms-tools button.on{background:var(--accent);color:#fff;border-color:var(--accent)}
.hsel{position:fixed;display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 6px 20px rgba(20,30,60,.2);overflow:hidden;z-index:9}
.hsel button{border:0;border-radius:0;background:none;text-align:left;padding:12px 20px;min-height:48px;color:var(--ink);border-bottom:1px solid var(--line)}
.hsel button:last-child{border-bottom:0}.hsel .b{font-size:20px;font-weight:700}.hsel .s{font-size:17px;font-weight:700}.hsel .now::after{content:"✓";margin-left:14px;color:var(--accent)}`;
const REST = ["太字", "箇条書き", "引用", "番号つき", "取り消し線", "区切り線", "リンク", "目次", "コード", "ルビ", "傍点", "AIに相談", "「」", "――", "……"];
const A = ["取り消し", "やり直し", "見出し", ...REST];
const B = ["取り消し", "やり直し", "大見出し", "小見出し", ...REST];

function body(): string {
  const rules = makeNoteLineRules();
  const lines = MD.split("\n");
  const infos = rules.noteLineInfos(lines, undefined, () => false);
  return lines
    .map((line, n) => {
      const info = infos[n]!;
      const { head, ranges } = rules.noteLineLayout(line, info, "curly");
      let out = "";
      let at = head;
      for (const r of ranges) {
        out += esc(line.slice(at, r.start)) + `<span class="${r.kind}">${esc(line.slice(r.start + r.open, r.end - r.close))}</span>`;
        at = r.end;
      }
      out += esc(line.slice(at));
      if (line.startsWith("## ")) out += '<span class="car"></span>';
      const raw = /^\s*(\||!\[)/.test(line) || info.url !== undefined;
      return `<p class="nl-${info.kind}${line === "" ? " gap" : ""}${raw ? " raw" : ""}">${out || "<br>"}</p>`;
    })
    .join("");
}

test("note の道具帯の見本", async ({ page }) => {
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, "note_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "noteの記事_確認用", noteArticles: true }), "note_確認用/記事/2027-01-01.md": `${MD}\n` });
  await page.evaluate((hash) => (location.hash = hash), `#/episode/${encodeURIComponent("note_確認用")}/${encodeURIComponent("記事/2027-01-01.md")}`);
  await page.locator("#msEditor").waitFor();
  await page.waitForTimeout(400);
  const shots: { title: string; note: string; src: string }[] = [];
  const shot = async (title: string, note: string, names: string[], on: string[], menu: boolean, scroll: number) => {
    await page.evaluate(
      ({ html, css, names, on, menu, scroll }) => {
        document.querySelector("#mockStyle")?.remove();
        document.querySelector(".hsel")?.remove();
        const style = document.createElement("style");
        style.id = "mockStyle";
        style.textContent = css;
        document.head.appendChild(style);
        const host = document.querySelector<HTMLElement>("#msHost")!;
        const size = (host.querySelector<HTMLElement>(".nv") ?? host.querySelector<HTMLElement>("#msEditor")!).getBoundingClientRect();
        const box = document.createElement("div");
        box.className = "ms-editor horizontal nv";
        box.style.height = `${size.height}px`;
        box.innerHTML = html;
        host.replaceChildren(box);
        const tools = document.querySelector<HTMLElement>("#msTools")!;
        tools.innerHTML = names.map((t) => `<button type="button"${on.includes(t) ? ' class="on"' : ""}>${t}</button>`).join("");
        tools.scrollLeft = scroll;
        if (menu) {
          const at = [...tools.children].find((b) => b.textContent === "見出し")!.getBoundingClientRect();
          const list = document.createElement("div");
          list.className = "hsel";
          list.innerHTML = '<button class="b now">大見出し</button><button class="s">小見出し</button><button>見出しを解除</button>';
          document.body.appendChild(list);
          list.style.left = `${at.left}px`;
          list.style.bottom = `${innerHeight - at.top + 8}px`;
        }
      },
      { html: body(), css: CSS, names, on, menu, scroll }
    );
    await page.waitForTimeout(150);
    shots.push({ title, note, src: `data:image/png;base64,${(await page.screenshot()).toString("base64")}` });
  };
  await shot("案1（勧め）", "［見出し］を押すと、大きさを選ぶ一覧が出る", A, ["見出し"], true, 0);
  await shot("案2", "［大見出し］［小見出し］を並べる（統合と同じ）", B, ["大見出し"], false, 0);
  await shot("続きのボタン（1）", "帯を左へ送ったところ。案1・案2で共通", A, [], false, 360);
  await shot("続きのボタン（2）", "さらに送ったところ。いちばん右まで", A, [], false, 9999);
  const width = 390;
  await page.setViewportSize({ width: (width + 24) * 4 + 24, height: 1000 });
  await page.setContent(
    `<style>body{margin:0;padding:20px 24px;background:#dfe3ea;font-family:"Noto Sans JP","Yu Gothic UI",sans-serif;color:#1a2233}main{display:flex;gap:24px}h2{margin:0;font-size:19px}p{margin:4px 0 12px;font-size:13px;min-height:20px}img{width:${width}px;display:block}footer{margin-top:16px;font-size:15px;line-height:1.8}</style><main>${shots.map((s) => `<section><h2>${s.title}</h2><p>${s.note}</p><img src="${s.src}"></section>`).join("")}</main><footer>青いボタンは、カーソルのある行に付いている書式です。同じ書式をもう一度選ぶと解除されます。<br>ボタンの順：${A.join("／").replace("／", " ／ ").replaceAll("／", " ／ ").replaceAll("  ", " ")}<br>小説の画面のボタンの並びは変わりません。</footer>`
  );
  await page.screenshot({ path: `${DIR}見本.png`, fullPage: true });
});
