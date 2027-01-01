import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { base64ToBytes, bytesToBase64 } from "../platform/capacitorFileStore";
import { DEVICE_PART_BYTES } from "../platform/gitFs";
import { crc32Of } from "../platform/workZip";
import { REPORT_FOLDER } from "./issueReportScreen";
import type { PlacedFile } from "./placeTextFile";

/**
 * ZIP を端末の外から見える所へ置き、**読み戻して同じかを確かめる**（引継ぎ書 376章）。置き場は `placeTextFile.ts` と同じ
 * （Android は「Documents/小説執筆」、iOS は共有の画面）。
 *
 * 端末の橋は大きい物を一度に渡すと止まるので、切れごとに書き・読む。**仕上がるまでは `.part` の付いた名前**で、合っていたら名前を替える
 * （途中でアプリが止められても、壊れた ZIP を本物と見間違えない）。`stillHere` が false なら、iOS の共有の画面は開かない
 */
export async function placeZipFile(name: string, chunks: AsyncIterable<Uint8Array>, stillHere: () => boolean = () => true, platform: string = Capacitor.getPlatform()): Promise<PlacedFile> {
  const ios = platform === "ios";
  const folder = ios ? { path: "export", directory: Directory.Cache } : { path: REPORT_FOLDER, directory: Directory.Documents };
  const done = { path: `${folder.path}/${name}`, directory: folder.directory };
  const place = { path: `${done.path}.part`, directory: folder.directory };
  // 前に止まった書きかけと、iOS の一時の置き場に残った前の写しを片づける
  const { files } = await Filesystem.readdir(folder).catch(() => ({ files: [] }));
  for (const file of files) {
    // 書き出しが付ける名前の形だけ。iOS の前の写しは、渡した先がまだ写しているかもしれないので、1日たった物だけ
    const old = ios && /_\d{8}-\d{6}\.zip$/.test(file.name) && Number.isFinite(file.mtime) && Date.now() - Number(file.mtime) > 24 * 60 * 60_000;
    if (/_\d{8}-\d{6}\.zip\.part$/.test(file.name) || old) await Filesystem.deleteFile({ path: `${folder.path}/${file.name}`, directory: folder.directory }).catch(() => undefined);
  }
  const written = crc32Of();
  let size = 0;
  try {
    let started = false;
    for await (const part of inParts(chunks)) {
      const data = bytesToBase64(part);
      if (started) await Filesystem.appendFile({ ...place, data });
      else await Filesystem.writeFile({ ...place, data, recursive: true });
      started = true;
      written.add(part);
      size += part.length;
    }
    await check(place, size, written.value());
    await Filesystem.rename({ from: place.path, to: done.path, directory: folder.directory, toDirectory: folder.directory });
    // 名前を替えられずに写す端末がある：写し終えた物も照らす
    await check(done, size, written.value());
  } catch (error) {
    for (const left of [place, done]) await Filesystem.deleteFile(left).catch(() => undefined);
    throw error;
  }
  if (!ios) return { ok: true, where: `Documents › ${REPORT_FOLDER} の ${name}` };
  if (!stillHere()) return { ok: false, cancelled: true };
  const { uri } = await Filesystem.getUri(done);
  try {
    const { activityType } = await Share.share({ title: name, files: [uri] });
    return activityType === "com.apple.UIKit.activity.CopyToPasteboard" ? { ok: false, cancelled: true } : { ok: true, where: name };
  } catch {
    // やめたときだけ片づける。渡したあとは、渡した先が写し終えたか分からないので消さない（端末が片づける一時の置き場）
    await Filesystem.deleteFile(done).catch(() => undefined);
    return { ok: false, cancelled: true };
  }
}

/** 置いた物を読み戻し、書いた物と違えば投げる */
async function check(place: { path: string; directory: Directory }, size: number, expected: number): Promise<void> {
  const back = crc32Of();
  let at = 0;
  while (at < size) {
    const { data } = await Filesystem.readFile({ ...place, offset: at, length: DEVICE_PART_BYTES });
    const part = typeof data === "string" ? base64ToBytes(data) : new Uint8Array(await data.arrayBuffer());
    if (part.length === 0) break;
    back.add(part);
    at += part.length;
  }
  if (at !== size || back.value() !== expected) throw new Error("書き出したファイルの内容が、元の内容と一致しませんでした");
}

/** 決まった大きさの切れに詰め直す */
async function* inParts(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  let part = new Uint8Array(DEVICE_PART_BYTES);
  let used = 0;
  for await (const chunk of chunks) {
    for (let at = 0; at < chunk.length; ) {
      const take = Math.min(chunk.length - at, part.length - used);
      part.set(chunk.subarray(at, at + take), used);
      used += take;
      at += take;
      if (used < part.length) continue;
      yield part;
      part = new Uint8Array(DEVICE_PART_BYTES);
      used = 0;
    }
  }
  if (used > 0) yield part.subarray(0, used);
}

/** 最後に書き出した日（この端末で覚える） */
export const LAST_EXPORT_KEY = "novelai.lastExport";

function readAll(): Record<string, number> {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(LAST_EXPORT_KEY) ?? "{}") as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function readLastExport(root: string): Date | undefined {
  const at = readAll()[root];
  return typeof at === "number" && Number.isFinite(at) ? new Date(at) : undefined;
}

/** 作品を外した・同じ名前で作り直したとき（前の作品の日付を、別の作品に出さない） */
export function forgetExport(root: string): void {
  try {
    const { [root]: _gone, ...rest } = readAll();
    globalThis.localStorage?.setItem(LAST_EXPORT_KEY, JSON.stringify(rest));
  } catch {
    // 消せなければ、そのまま
  }
}

export function rememberExport(root: string, at: Date): void {
  try {
    globalThis.localStorage?.setItem(LAST_EXPORT_KEY, JSON.stringify({ ...readAll(), [root]: at.getTime() }));
  } catch {
    // 覚えられなくても、書き出しは済んでいる
  }
}
