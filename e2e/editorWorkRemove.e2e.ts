import { expect, test, type Page } from "@playwright/test";
import git from "isomorphic-git";
import nodeFs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FAKE_WORKS, listFakeFiles, openWithWorks, type FakeFile } from "./support/fakeWorks";

/**
 * **編集部の作品：送っていない提案を書き出してから外す**（2026-12-10 作者の答え「外す前に、送っていない提案を書き出してから外す」。
 * 引継ぎ書 291章）。作者の作品は今までどおり外さない。作品は作り物（`_確認用`）だけ
 */
const WORK = "灯台守_確認用";
const PROPOSALS = ".aiwriter/proposals/proposals.jsonl";
const LINE = `${JSON.stringify({ kind: "proposal", id: "p1", time: "2026-12-10T05:00:00Z", proposer: "henshu", file: "本文/第1話 手紙.txt", line: 1, original: "姉から手紙が届いた。", target: "姉", suggestion: "兄", reason: "前の話と合わない", category: "編集部の直し" })}\n`;

/** 作品をリポジトリにしてから、送っていない提案を1件足す */
async function repoWithUnsent(): Promise<Record<string, FakeFile>> {
  const tmp = nodeFs.mkdtempSync(path.join(os.tmpdir(), "novelai-remove-"));
  const dir = path.join(tmp, WORK);
  const author = { name: "確認用", email: "check@example.invalid", timestamp: 1_763_200_000, timezoneOffset: -540 };
  try {
    const own = Object.entries(FAKE_WORKS).filter(([p]) => p.startsWith(`${WORK}/`));
    await git.init({ fs: nodeFs, dir, defaultBranch: "main" });
    for (const [p, text] of own) {
      const file = path.join(tmp, p);
      nodeFs.mkdirSync(path.dirname(file), { recursive: true });
      nodeFs.writeFileSync(file, text);
      await git.add({ fs: nodeFs, dir, filepath: p.slice(WORK.length + 1) });
    }
    await git.commit({ fs: nodeFs, dir, message: "はじめ\n", author, committer: author });
    nodeFs.mkdirSync(path.dirname(path.join(dir, PROPOSALS)), { recursive: true });
    nodeFs.writeFileSync(path.join(dir, PROPOSALS), LINE);
    const files: Record<string, FakeFile> = { ...FAKE_WORKS };
    const walk = (folder: string) => {
      for (const name of nodeFs.readdirSync(folder)) {
        const full = path.join(folder, name);
        if (nodeFs.statSync(full).isDirectory()) walk(full);
        else files[path.relative(tmp, full).split(path.sep).join("/")] = { base64: nodeFs.readFileSync(full).toString("base64") };
      }
    };
    walk(dir);
    return files;
  } finally {
    nodeFs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** 端末の「Documents/小説執筆」に置かれた文書（名前 → 中身） */
async function exported(page: Page): Promise<{ path: string; text: string }[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("Disc", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise<{ path: string; type: string; content?: string }[]>((resolve, reject) => {
      const all = db.transaction(["FileStorage"], "readonly").objectStore("FileStorage").getAll();
      all.onsuccess = () => resolve(all.result as { path: string; type: string; content?: string }[]);
      all.onerror = () => reject(all.error);
    });
    db.close();
    return records.filter((r) => r.type === "file" && r.path.startsWith("/DOCUMENTS/小説執筆/")).map((r) => ({ path: r.path, text: r.content ?? "" }));
  });
}

async function pressRemove(page: Page): Promise<void> {
  await page.locator(".work-card", { hasText: "灯台守の手紙_確認用" }).click({ button: "right" });
  await page.locator(".dialog-choices button", { hasText: "登録の解除" }).click();
}

const asEditor = (page: Page) =>
  page.addInitScript((root) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.setItem("novelai.editorMode", "on");
    localStorage.setItem("novelai.editorWorks", JSON.stringify([root]));
    sessionStorage.setItem("seeded", "1");
  }, WORK);

test("編集部の作品：送っていない提案を書き出してから外れる。文書に提案が入っている", async ({ page }) => {
  await asEditor(page);
  await openWithWorks(page, "#/works", await repoWithUnsent());
  await pressRemove(page);
  const message = page.locator(".dialog[role=alertdialog] .dialog-message");
  await expect(message).toContainText("送っていない提案・メモが 1件あります");
  // 書き出すまでは何も置かない
  expect(await exported(page)).toEqual([]);
  await page.locator('.dialog[role=alertdialog] [data-answer="yes"]').click();
  await expect(message).toContainText("書き出しました");
  const files = await exported(page);
  expect(files.length).toBe(1);
  expect(files[0]!.path).toContain("送っていない提案_灯台守の手紙_確認用_");
  expect(files[0]!.text).toContain("直した案：兄");
  expect(files[0]!.text).toContain(LINE.trim());
  // まだ消えていない
  expect((await listFakeFiles(page, `${WORK}/`)).length).toBeGreaterThan(0);
  await page.locator('.dialog[role=alertdialog] [data-answer="yes"]').click();
  await expect(page.locator("#toast")).toHaveText("外しました");
  expect(await listFakeFiles(page, `${WORK}/`)).toEqual([]);
  // 書き出した文書は残る
  expect((await exported(page)).length).toBe(1);
});

test("編集部の作品：書き出したあとでも、やめれば外れない", async ({ page }) => {
  await asEditor(page);
  await openWithWorks(page, "#/works", await repoWithUnsent());
  await pressRemove(page);
  await page.locator('.dialog[role=alertdialog] [data-answer="yes"]').click();
  await expect(page.locator(".dialog[role=alertdialog] .dialog-message")).toContainText("書き出しました");
  await page.locator('.dialog[role=alertdialog] [data-answer="no"]').click();
  await expect(page.locator(".work-card", { hasText: "灯台守の手紙_確認用" })).toBeVisible();
  expect(await listFakeFiles(page, `${WORK}/${PROPOSALS}`)).toHaveLength(1);
});

test("作者の作品：同じ形でも書き出しの道は無く、今までどおり外さない", async ({ page }) => {
  await openWithWorks(page, "#/works", await repoWithUnsent());
  await pressRemove(page);
  await expect(page.locator(".dialog .dialog-message")).toContainText("送っていない変更が 1 つあるので外せません");
  await page.locator(".dialog [data-answer]").first().click();
  expect(await listFakeFiles(page, `${WORK}/${PROPOSALS}`)).toHaveLength(1);
  expect(await exported(page)).toEqual([]);
});
