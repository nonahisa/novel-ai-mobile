import git from "isomorphic-git";
import { changesOutsideLedger, parseProposalLines } from "../shared";
import { EDITOR_PROPOSALS_PATH } from "./editorProposals";
import type { createGitFs } from "./gitFs";
import { readTouched } from "./touchedPaths";
import { collectChanges } from "./workPush";
import { workRepo } from "./workSync";

/**
 * **編集部の作品を外す前の、送っていない提案の書き出し**（2026-12-10 作者の答え「外す前に、送っていない提案を書き出してから外す」。
 * 引継ぎ書 291章）。
 *
 * 編集部として受け取った作品は、送っていない台帳があると外せない（`workRemove.ts`）。作者がリポジトリを消した・サインアウトしたときは
 * 送れないので、端末に残り続けた。送っていない分を1つの文書にし、端末の外へ出せたのを確かめてから外す。
 *
 * - 文書の前半は人が読む形（どの話の何行目を、どう直すか）、後半は台帳の行そのまま（読む形に出ない鍵・編集履歴も落とさない）
 * - 比べる相手は手元の HEAD。手元が遅れていれば送った分も混ざるが、落とすより多く書き出すほうへ倒す
 * - 台帳（`.aiwriter/` と `.gitignore`）の外が変わっている・消えたファイルがある・字として読めないときは作らない（書き出せていない物を
 *   残したまま外さない）
 */
type GitFs = ReturnType<typeof createGitFs>;

export type UnsentExport =
  | { kind: "none" }
  | { kind: "refused"; reason: string }
  /** `proposals` は送っていない提案・メモの数。`body` は文書の中身（時刻を含まない。外す直前に同じかを見る） */
  | { kind: "ready"; proposals: number; body: string };

export async function buildUnsentExport(fs: GitFs, root: string, title: string, base = ""): Promise<UnsentExport> {
  const { dir, prefix } = workRepo(root, base);
  if (prefix) return { kind: "refused", reason: "書庫の中の作品は外せません" };
  const changes = (await collectChanges(fs, dir, await readTouched(fs, dir))).filter((change) => !("waiting" in change));
  if (changes.length === 0) return { kind: "none" };
  const outside = changesOutsideLedger(changes.map((change) => change.path));
  if (outside.length > 0) return { kind: "refused", reason: `提案のほかに変わったファイルが ${outside.length} つあるため外せません（${outside[0]}）` };
  const head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  const readable: string[] = [];
  const raw: string[] = [];
  let proposals = 0;
  for (const change of changes) {
    if ("deleted" in change) return { kind: "refused", reason: `消えたファイルがあるため外せません（${change.path}）` };
    let added: string[];
    try {
      const after = decode(change.bytes);
      const before = await git
        .readBlob({ fs, dir, oid: head, filepath: change.path })
        .then(({ blob }) => blob)
        .catch(() => new Uint8Array());
      added = change.path.endsWith(".jsonl") ? newLines(decode(before), after) : after.split("\n");
    } catch {
      return { kind: "refused", reason: `書き出せないファイルがあるため外せません（${change.path}）` };
    }
    raw.push(`【${change.path}】`, ...added, "");
    if (change.path !== EDITOR_PROPOSALS_PATH) continue;
    for (const line of parseProposalLines(added.join("\n"))) {
      if (line.kind !== "proposal") continue;
      proposals += 1;
      readable.push(
        `${proposals}. ${line.file} ${line.line}行目`,
        `   その行：${line.original}`,
        ...(line.suggestion === "" || line.suggestion === line.target ? [`   意見のある箇所：${line.target}`] : [`   直す箇所：${line.target}`, `   直した案：${line.suggestion}`]),
        ...(line.reason ? [`   理由・意見：${line.reason}`] : []),
        ""
      );
    }
  }
  const body = [
    `「${title}」の、作者へ未送信の提案・メモ（${proposals}件）`,
    "",
    ...(readable.length > 0 ? readable : ["（提案・メモはありません。下は、未送信の記録だけです）", ""]),
    "――― ここから下は、アプリの記録の行そのままです ―――",
    "",
    ...raw,
  ].join("\n");
  return { kind: "ready", proposals, body };
}

/** 字として読む。読めないバイトがあれば投げる（化けたまま書き出さない） */
const decode = (bytes: Uint8Array): string => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

/** 前の版に無い行（同じ行が増えていれば、増えた分だけ） */
function newLines(before: string, after: string): string[] {
  const left = new Map<string, number>();
  for (const line of before.split("\n")) left.set(line, (left.get(line) ?? 0) + 1);
  return after.split("\n").filter((line) => {
    if (line.trim() === "") return false;
    const count = left.get(line) ?? 0;
    if (count === 0) return true;
    left.set(line, count - 1);
    return false;
  });
}

/** 書き出すファイルの名前。作品の題から、ファイルの名前に使えない字を外す */
export function unsentExportName(title: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const safe = [...title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")].slice(0, 40).join("").trim() || "作品";
  return `未送信の提案_${safe}_${stamp}.txt`;
}
