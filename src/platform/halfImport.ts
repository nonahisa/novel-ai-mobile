import git from "isomorphic-git";
import { sideFileName } from "novel-ai-assistant/src/core/conflictFile";
import { hashBytes } from "novel-ai-assistant/src/core/hash";
import { createGitFs, type GitFsBackend } from "./gitFs";

/**
 * **取り寄せの途中で止まった作品**（引継ぎ書 377章。2026-12-24 Mac のシミュレーター：ファイルを置いている途中でアプリを止めると、一覧には
 * ふつうの作品に見え、画面から取り直せなかった）。
 *
 * 部品（isomorphic-git）は、取得 → 枝の印（`refs/heads/…`）→ ファイル → 索引（`.git/index`）→ HEAD の順に書く。だから**索引が無ければ、
 * ファイルを置き終えていない**。HEAD は初めから `master` を指すので、既定のブランチが `master` だと、置き終えていなくても HEAD は読めてしまう
 * （置いていないファイルが「消した」に見える）。
 */
type GitFs = ReturnType<typeof createGitFs>;

/** 置き終えていないか。`.git` が無い作品は false。調べに失敗したら投げる（「置き終えた」とも「途中」とも言わない） */
export async function isHalfImported(fs: GitFs, dir: string): Promise<boolean> {
  if (!(await present(fs, `${dir}/.git`))) return false;
  if (!(await present(fs, `${dir}/.git/index`))) return true;
  try {
    await git.resolveRef({ fs, dir, ref: "HEAD" });
    return false;
  } catch (error) {
    if ((error as { code?: string }).code !== "NotFoundError") throw error;
    // 索引と HEAD のあいだで止まると、HEAD はまだ `master` を指し、在るのは別の枝。枝が1つも無いのは、読みそこないかもしれないので言わない
    return (await git.listBranches({ fs, dir })).length > 0;
  }
}

async function present(fs: GitFs, path: string): Promise<boolean> {
  try {
    await fs.promises.stat(path);
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * 途中で止まった作品（`old`）にしか無い字を、取り寄せ直した物（`fresh`）へ移す。移した・別の名前で残した物の道を返す。
 *
 * - 取り寄せた中身のまま（前の版・新しい版のどちらかと同じ、または書きかけで切れた頭の部分）なら、移さない
 * - 取り寄せた物に無いファイルは、同じ場所へ
 * - 端末で書き足した話は、並べて別の名前で（本体の「両方残す」と同じ名前）。話のほかは、その場所の退避（`.novelai-recovery`）へ
 *
 * 1つでも読めなければ投げる（呼ぶ側は、元の物に触れずに止める）。`seen` を渡すと見た中身を覚え、2度目は、そのあとで変わった物だけを見る
 * （写しているあいだに保存された字のため）。同じ中身の写しがもう在れば、増やさない（`seen` を渡さないときは、在る写しの道も返す：
 * 前に残したまま、知らせる前に止まったのかもしれない）
 */
export async function carryLocalEdits(backend: GitFsBackend, old: string, fresh: string, seen?: Map<string, string>, now = new Date()): Promise<string[]> {
  const before = await oldTree(backend, old);
  const kept: string[] = [];
  const walk = async (relative: string): Promise<void> => {
    for (const name of await backend.readdir(relative ? `${old}/${relative}` : old)) {
      const path = relative ? `${relative}/${name}` : name;
      if (path === ".git") continue;
      const stat = await backend.stat(`${old}/${path}`);
      if (stat?.type === "dir") {
        await walk(path);
        continue;
      }
      const bytes = await backend.readFile(`${old}/${path}`);
      const hash = hashBytes(bytes);
      if (seen?.get(path) === hash) continue;
      seen?.set(path, hash);
      const was = before.get(path.normalize("NFC"));
      if (was && startsWith(await was(), bytes)) continue;
      if (!(await backend.stat(`${fresh}/${path}`))) {
        await put(backend, fresh, path, bytes);
        kept.push(path);
        continue;
      }
      if (startsWith(await backend.readFile(`${fresh}/${path}`), bytes)) continue;
      const folder = path.slice(0, path.lastIndexOf("/") + 1);
      const story = /\.(txt|md)$/i.test(name);
      const place = story ? folder : `${folder}.novelai-recovery/`;
      const shelf = `${fresh}/${place}`.replace(/\/$/, "");
      const names = (await backend.stat(shelf)) ? await backend.readdir(shelf) : [];
      const stem = story ? `${name.slice(0, name.lastIndexOf("."))}.conflict-` : `${name}.`;
      let already: string | undefined;
      for (const one of names) if (one.startsWith(stem) && hashBytes(await backend.readFile(`${fresh}/${place}${one}`)) === hash) already = `${place}${one}`;
      if (already !== undefined) {
        if (!seen) kept.push(already);
        continue;
      }
      // 一覧が空と返っても（端末は、開けなかったフォルダーを空と答えることがある）、在る写しには重ねない
      const taken = new Set(names);
      const next = () => (story ? sideFileName(name, now, taken) : `${name}.${now.getTime() + taken.size}.bak`);
      while (await backend.stat(`${fresh}/${place}${next()}`)) taken.add(next());
      const side = `${place}${next()}`;
      await put(backend, fresh, side, bytes);
      kept.push(side);
    }
  };
  await walk("");
  return kept;
}

/** `bytes` が `whole` と同じか、その頭の部分か（置いている途中で切れたファイル） */
function startsWith(whole: Uint8Array, bytes: Uint8Array): boolean {
  return bytes.length <= whole.length && bytes.every((byte, at) => whole[at] === byte);
}

/** 止まった取り寄せが置こうとしていた版の中身。読めなければ空（そのときは、新しい版とだけ比べる） */
async function oldTree(backend: GitFsBackend, dir: string): Promise<Map<string, () => Promise<Uint8Array>>> {
  const files = new Map<string, () => Promise<Uint8Array>>();
  const fs = createGitFs(backend);
  try {
    for (const branch of await git.listBranches({ fs, dir, remote: "origin" })) {
      if (branch === "HEAD") continue;
      const ref = `refs/remotes/origin/${branch}`;
      const oid = await git.resolveRef({ fs, dir, ref });
      await git.walk({
        fs,
        dir,
        trees: [git.TREE({ ref: oid })],
        map: async (path, [entry]) => {
          if (entry && (await entry.type()) === "blob") files.set(path.normalize("NFC"), async () => (await entry.content()) ?? new Uint8Array());
          return undefined;
        },
      });
    }
  } catch {
    // 取得の途中で止まった物は、版が読めない
  }
  return files;
}

async function put(backend: GitFsBackend, root: string, path: string, bytes: Uint8Array): Promise<void> {
  const parts = path.split("/");
  for (let depth = 1; depth < parts.length; depth++) {
    const folder = `${root}/${parts.slice(0, depth).join("/")}`;
    if (!(await backend.stat(folder))) await backend.mkdir(folder);
  }
  await backend.writeFile(`${root}/${path}`, bytes);
}
