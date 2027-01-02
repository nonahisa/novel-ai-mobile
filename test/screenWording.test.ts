import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";
import { REMOTE_QUESTIONS, REMOTE_QUESTION_BUTTONS } from "../src/platform/rewoundRemote";

/**
 * **画面に出る文に、作り手だけに通じる言い回しを入れない**（作者 2026-12-26「版や道具など、Claude独特の言い回しが含まれています」。
 * 引継ぎ書 386章）。文字列だけを見る（コメントは見ない）。言い換えは、版 → バージョン・内容・状態、道具 → アプリ・機能、
 * 札 → 何の表示かを書く、控え → 何が残っているかを書く
 */
const NG = /(?<!モバイル|パソコン|ブラウザ|Windows|Android|iOS|試作|最新|出)版|道具|札|関所|核|束|枝|作業場|担当|(?<!書きかけの)控え/;
/** 画面に出ない文（記録用のログ）と、開発用のページ */
const LOG_ONLY = [/^作品一覧：/, /^版（HEAD）を読めません$/, /^控えを書けなかった：$/, /^控えから書きかけを戻した（$/];
const DEV_PAGE = "checkPage.ts";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : /(?<!\.test)\.ts$/.test(entry.name) ? [join(dir, entry.name)] : []));

function texts(file: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest));
  return found;
}

test("画面の文と README に、独特の言い回しを使わない", () => {
  const bad = files("src")
    .filter((file) => !file.endsWith(DEV_PAGE))
    .flatMap((file) => texts(file).filter((text) => NG.test(text) && !LOG_ONLY.some((log) => log.test(text.trim()))).map((text) => `${file}: ${text.trim().slice(0, 80)}`));
  expect(bad).toEqual([]);
  expect(readFileSync("README.md", "utf8").split("\n").filter((line) => NG.test(line))).toEqual([]);
});

/**
 * くだけた言い方（作者 2027-01-01「表のとおりでお願いします」。D0334・D0336。`docs/画面の言葉の直しの案.md` の言葉）。
 * 言い換えは表のとおり：取り寄せる → ダウンロード・追加／読めない → 読み込めない／〜ので → 〜ため など。「直す」［採る］［見送る］は見ない（D0335）
 */
const CASUAL = /取り寄せ|受け取り(?:ました|ます|直)|^送りました|済んでから|もう一度押してください|AI に見せて|AI を当て|照ら[しすせ]|確かめ(?:る|て|ま)|外で変わ|書けません|書きませんでした|読め(?:ま|な)|台帳|壊れて|置き場|合言葉|住所|あちら|こちら|写し(?:ま|の)|写せ|つながりま|無くなっ|送っていない|なので、|[るいた]ので、|引っかかり|とどまる/;
/** 画面に出ない文：失敗の記録の見出し・動作の記録・共有の記録に書き込む字・AI への頼み */
const CASUAL_LOG_FILES = /caretTrace|imeSinkPane|composedPane|editablePane|rangeGestures|failureLogFile/;
const CASUAL_KEEP = [
  /^(?:編集者の鍵の取り寄せ|GitHub から追加（|GitHub のサインイン（|台帳の送信（|変換の候補を|控え|版（HEAD）|同期（送れなかった)/,
  /^略図の置き場$/,
  /^送っていない話$/,
  /^あなたは/,
  // 通信先でなく、本当の住所（作者が選んだ見本の文。D0357）
  /^短縮よみに登録した、住所やメールアドレスも/,
];

test("画面の文に、くだけた言い方を戻さない", () => {
  const bad = files("src")
    .filter((file) => !file.endsWith(DEV_PAGE) && !CASUAL_LOG_FILES.test(file))
    .flatMap((file) => texts(file).filter((text) => CASUAL.test(text) && !CASUAL_KEEP.some((keep) => keep.test(text.trim()))).map((text) => `${file}: ${text.trim().slice(0, 80)}`));
  expect(bad).toEqual([]);
});

test("GitHub の内容が前回の続きでないときの窓：作者が決めた文のまま", () => {
  expect(REMOTE_QUESTIONS.rewritten).toBe("GitHub の内容が、この端末で前回同期した内容の続きになっていません。ほかのアプリで、GitHub の変更履歴が作り直された可能性があります。\n\nGitHub の内容に合わせると、前回までに同期した文章のうち、GitHub に残っていないものは、この端末からも消えます。");
  expect(REMOTE_QUESTIONS.unchecked).toBe("GitHub の内容が、前回同期した内容の続きかどうかを確認できませんでした。少し待ってから、もう一度受信してください。\n\nこのまま GitHub の内容に合わせると、GitHub に残っていない文章が、この端末からも消えることがあります。");
  expect(REMOTE_QUESTION_BUTTONS).toEqual({ take: "GitHub の内容に合わせる", keep: "受信しない" });
});
