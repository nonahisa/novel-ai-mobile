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
 * 端末の橋は大きい物を一度に渡すと止まるので、切れごとに書き・読む。途中で失敗したら、書きかけを消してから投げる
 */
export async function placeZipFile(name: string, chunks: AsyncIterable<Uint8Array>, platform: string = Capacitor.getPlatform()): Promise<PlacedFile> {
  const ios = platform === "ios";
  const place = ios ? { path: `export/${name}`, directory: Directory.Cache } : { path: `${REPORT_FOLDER}/${name}`, directory: Directory.Documents };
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
    const back = crc32Of();
    let at = 0;
    while (at < size) {
      const { data } = await Filesystem.readFile({ ...place, offset: at, length: DEVICE_PART_BYTES });
      const part = typeof data === "string" ? base64ToBytes(data) : new Uint8Array(await data.arrayBuffer());
      if (part.length === 0) break;
      back.add(part);
      at += part.length;
    }
    if (at !== size || back.value() !== written.value()) throw new Error("書き出したファイルを読み戻すと、中身が違いました");
  } catch (error) {
    await Filesystem.deleteFile(place).catch(() => undefined);
    throw error;
  }
  if (!ios) return { ok: true, where: `Documents › ${REPORT_FOLDER} の ${name}` };
  const { uri } = await Filesystem.getUri(place);
  try {
    const { activityType } = await Share.share({ title: name, files: [uri] });
    return activityType === "com.apple.UIKit.activity.CopyToPasteboard" ? { ok: false, cancelled: true } : { ok: true, where: name };
  } catch {
    // やめたときだけ片づける。渡したあとは、渡した先が写し終えたか分からないので消さない（端末が片づける一時の置き場）
    await Filesystem.deleteFile(place).catch(() => undefined);
    return { ok: false, cancelled: true };
  }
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

export function rememberExport(root: string, at: Date): void {
  try {
    globalThis.localStorage?.setItem(LAST_EXPORT_KEY, JSON.stringify({ ...readAll(), [root]: at.getTime() }));
  } catch {
    // 覚えられなくても、書き出しは済んでいる
  }
}
