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

test("GitHub の内容が前回の続きでないときの窓：作者が決めた文のまま", () => {
  expect(REMOTE_QUESTIONS.rewritten).toBe("GitHub の内容が、この端末で前回同期した内容の続きになっていません。ほかのアプリで、GitHub の変更履歴が作り直された可能性があります。\n\nGitHub の内容に合わせると、前回までに同期した文章のうち、GitHub に残っていないものは、この端末からも消えます。");
  expect(REMOTE_QUESTIONS.unchecked).toBe("GitHub の内容が、前回同期した内容の続きかどうかを確認できませんでした。少し待ってから、もう一度受信してください。\n\nこのまま GitHub の内容に合わせると、GitHub に残っていない文章が、この端末からも消えることがあります。");
  expect(REMOTE_QUESTION_BUTTONS).toEqual({ take: "GitHub の内容に合わせる", keep: "受信しない" });
});
