/**
 * note の記事を横書きで見ながら書く画面の見本（受付 T0104・D0322）。今のアプリの画面に、統合の部品（`core/noteLines.ts`）が見分けた行を重ねて撮る。
 * 動かし方：`core/noteLines.ts` を vite の build（lib・es）で `e2e/zzNoteLines.mjs` へまとめ、このファイルを `e2e/zzNoteMock.e2e.ts` へ写し、`pnpm exec playwright test zzNoteMock --project=phone-light`。2つとも後で消す
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
// 統合の部品は1つにまとめて隣へ置く（Playwright は拡張子の無い取り込みを解けない）
import { noteLineRules } from "./zzNoteLines.mjs";
import { FAKE_WORKS, openWithWorks } from "./support/fakeWorks";

const DIR = "docs/試作/noteの記事の案/";
const MD = readFileSync(`${DIR}記事.md`, "utf8").replace(/\r\n/g, "\n").trimEnd();
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const CSS = `
.nv{overflow:hidden!important;white-space:normal!important;padding:14px 14px!important}
.nv p{margin:0;min-height:1em;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
.nv p.gap{min-height:0;height:.8em}
.nv .nmk{display:none}.nv p.now .nmk{display:inline;opacity:.38;font-weight:400}
.nv .nb{font-weight:700}.nv .ns{text-decoration:line-through}
.nv p.nl-h2{font-size:1.35em;font-weight:700;line-height:1.45}.nv p.nl-h3{font-size:1.15em;font-weight:700;line-height:1.5}
.nv p.nl-quote{border-left:3px solid #cfd3dc;padding-left:.8em;opacity:.8}
.nv p.nl-bullet{position:relative;padding-left:1.3em}.nv p.nl-bullet::before{content:"・";position:absolute;left:0}
.nv p.raw{font-size:.86em;opacity:.62}
.nv .car{display:inline-block;width:2px;height:1.2em;background:#2f5fd0;vertical-align:-.22em;margin:0 -1px}`;

function html(always: boolean): string {
  const rules = noteLineRules();
  const lines = MD.split("\n");
  const infos = rules.noteLineInfos(lines, undefined, () => false);
  const shown = lines.map((line, n) => {
    const info = infos[n]!;
    const { head, ranges } = rules.noteLineLayout(line, info, "curly");
    const writing = line.startsWith("冬休み");
    let out = head ? `<span class="nmk">${esc(line.slice(0, head))}</span>` : "";
    let at = head;
    // 範囲は行の字の位置。見本の記事では重ならない
    for (const r of ranges) {
      out += esc(line.slice(at, r.start)) + `<span class="nmk">${esc(line.slice(r.start, r.start + r.open))}</span>`;
      out += `<span class="${r.kind}">${esc(line.slice(r.start + r.open, r.end - r.close))}</span>`;
      out += `<span class="nmk">${esc(line.slice(r.end - r.close, r.end))}</span>`;
      at = r.end;
    }
    out += esc(line.slice(at));
    if (writing) out = out.replace("作りました", '作りま<span class="car"></span>した');
    const raw = /^\s*(\||!\[)/.test(line) || info.url !== undefined;
    return `<p class="nl-${info.kind}${line === "" ? " gap" : ""}${raw ? " raw" : ""}${writing && !always ? " now" : ""}">${out || "<br>"}</p>`;
  });
  const host = shown.join("");
  // 見本でも、字は1字も変わらない
  const back = shown.map((p) => p.replace(/<br>|<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")).join("\n");
  expect(back).toBe(MD);
  return host;
}

test("note の見本", async ({ page }) => {
  const EP = "note_確認用/記事/2027-01-01.md";
  await openWithWorks(page, "#/works", { ...FAKE_WORKS, "note_確認用/.aiwriter/config.json": JSON.stringify({ workTitle: "noteの記事_確認用", noteArticles: true }), [EP]: `${MD}\n` });
  await page.locator(".work-card", { hasText: "noteの記事_確認用" }).click();
  await page.locator(".ep-list .ep").first().click();
  await page.waitForTimeout(500);
  await page.locator("#orientToggle").click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${DIR}0_今.png` });
  for (const [name, always] of [["1_書いている行だけ記号を出す", false], ["2_記号をいつも隠す", true]] as const) {
    await page.evaluate(
      ({ body, css }) => {
        document.querySelector("#mockStyle")?.remove();
        const style = document.createElement("style");
        style.id = "mockStyle";
        style.textContent = css;
        document.head.appendChild(style);
        const host = document.querySelector<HTMLElement>("#msHost")!;
        const size = (host.querySelector<HTMLElement>(".nv") ?? host.querySelector<HTMLElement>("#msEditor")!).getBoundingClientRect();
        const box = document.createElement("div");
        box.className = "ms-editor horizontal nv";
        box.style.height = `${size.height}px`;
        box.innerHTML = body;
        host.replaceChildren(box);
        document.querySelector("#orientToggle")?.remove();
        const tools = document.querySelector("#msTools")!;
        tools.innerHTML = ["取り消し", "やり直し", "見出し", "太字", "箇条書き", "引用", "ルビ"].map((t) => `<button type="button">${t}</button>`).join("");
      },
      { body: html(always), css: CSS }
    );
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${DIR}${name}.png` });
  }
});
