import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { REPORT_FOLDER } from "./issueReportScreen";

/**
 * 文書を端末の外から見える所へ置き、**置けたのを確かめる**（編集部の作品を外す前の書き出し。引継ぎ書 291章）。
 *
 * - Android：「Documents/小説執筆」に書き、読み戻して同じかを見る（障害報告用の記録と同じ置き場）
 * - iOS：アプリの中に書いて読み戻し、共有の画面へ渡す。閉じただけ・しくじりは「置けていない」（部品が投げる）。［コピー］も、次に何かを
 *   写すと消えるので「置けていない」とみなす
 */
export type PlacedFile = { ok: true; where: string } | { ok: false; cancelled: boolean };

const COPY_ACTIVITY = "com.apple.UIKit.activity.CopyToPasteboard";

export async function placeTextFile(name: string, text: string, platform: string = Capacitor.getPlatform()): Promise<PlacedFile> {
  const ios = platform === "ios";
  const place = ios ? { path: `export/${name}`, directory: Directory.Cache } : { path: `${REPORT_FOLDER}/${name}`, directory: Directory.Documents };
  await Filesystem.writeFile({ ...place, data: text, encoding: Encoding.UTF8, recursive: true });
  const { data } = await Filesystem.readFile({ ...place, encoding: Encoding.UTF8 });
  if (data !== text) return { ok: false, cancelled: false };
  if (!ios) return { ok: true, where: `Documents › ${REPORT_FOLDER} の ${name}` };
  const { uri } = await Filesystem.getUri(place);
  try {
    const { activityType } = await Share.share({ title: name, files: [uri] });
    return activityType === COPY_ACTIVITY ? { ok: false, cancelled: true } : { ok: true, where: name };
  } catch {
    return { ok: false, cancelled: true };
  }
}
