import { isConflictSideFile } from "novel-ai-assistant/src/core/conflictFile";
import { isPreviousVersionsPath } from "../shared";
import { FileNotFoundError, joinStorePath, type FileStore } from "./fileStore";
import { deleteTextFileWithRecovery, readTextFile, type TextFileContent } from "./textFile";

/**
 * **別に残した内容**（受付 T0114・決定 D0351。記録 434章）。競合の［両方残す］と、GitHub からの追加のやり直しは、片方の内容を
 * 「元の名前.conflict-年-月-日-時分.拡張子」で同じフォルダーに残す（本体の `sideFileName`）。話には数えないので、話の一覧にも字数にも出ず、
 * 使う人には消えたように見えた。ここで探し、同期の画面と話の一覧の下に出す
 */
export interface KeptFile {
  /** `root` からの道 */
  path: string;
  /** 元の話の道（`root` から）。いまも在るとは限らない（名前を変更したあとなど） */
  of: string;
  /** 残した日時（名前から読む。手元の時刻）。パソコンの古い形の名前には無い */
  when?: { year: number; month: number; day: number; hour: number; minute: string };
  /** 同じ分に2つ以上残したときの番号（2から） */
  nth?: number;
}

const hidden = (path: string): boolean => path.split("/").some((part) => part.startsWith("."));
/** 一覧に出る物か。隠したフォルダーの中と、変換前の写しのフォルダーの中は出さない */
export const isKeptPath = (path: string): boolean => isConflictSideFile(path.slice(path.lastIndexOf("/") + 1)) && !hidden(path) && !isPreviousVersionsPath(path);

/** 名前から、元の話と日時を読む */
export function readKeptPath(path: string): KeptFile {
  const slash = path.lastIndexOf("/") + 1;
  const name = path.slice(slash);
  const at = name.lastIndexOf(".conflict-");
  const tail = name.slice(at + ".conflict-".length);
  const dot = tail.lastIndexOf(".");
  const extension = dot >= 0 ? tail.slice(dot) : "";
  const stamp = /^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)(?:-(\d+))?$/.exec(dot >= 0 ? tail.slice(0, dot) : tail);
  return {
    path,
    of: path.slice(0, slash) + name.slice(0, at) + extension,
    ...(stamp ? { when: { year: Number(stamp[1]), month: Number(stamp[2]), day: Number(stamp[3]), hour: Number(stamp[4]), minute: stamp[5]! } } : {}),
    ...(stamp?.[6] ? { nth: Number(stamp[6]) } : {}),
  };
}

/** 探す深さ（書庫の中の作品の、本文のフォルダーの中の章まで） */
const DEPTH = 8;

/** 残した内容を探す（名前だけを見る。中身は読まない）。新しい物が先。読めないフォルダーは飛ばし、`onSkipped` へ訳を渡す */
export async function listKept(store: FileStore, root: string, onSkipped?: (error: unknown) => void): Promise<KeptFile[]> {
  const walk = async (folder: string, depth: number): Promise<string[]> => {
    const entries = await store.listEntries(joinStorePath(root, folder)).catch((error: unknown) => {
      if (!(error instanceof FileNotFoundError)) onSkipped?.(error);
      return [];
    });
    const found = await Promise.all(
      entries.map(async ([name, kind]): Promise<string[]> => {
        const path = folder ? `${folder}/${name}` : name;
        if (kind === "directory") return depth < DEPTH && !hidden(name) ? walk(path, depth + 1) : [];
        return kind === "file" && isKeptPath(path) ? [path] : [];
      })
    );
    return found.flat();
  };
  const order = ({ when, nth = 1 }: KeptFile) => (when ? [when.year, when.month, when.day, when.hour, Number(when.minute), nth].map((value) => String(value).padStart(4, "0")).join("") : "");
  return (await walk("", 0)).map(readKeptPath).sort((a, b) => order(b).localeCompare(order(a)) || a.path.localeCompare(b.path, "ja"));
}

export interface KeptContent {
  kept: TextFileContent;
  /** いまの話。無ければ undefined */
  current?: TextFileContent;
  /** いまの話が在るのに読めなかった（「無い」とは言わない） */
  unreadable?: true;
}

/** 残した内容と、いまの話を読む。残した内容を読めなければ投げる */
export async function readKept(store: FileStore, root: string, path: string): Promise<KeptContent> {
  const kept = await readTextFile(store, joinStorePath(root, path));
  try {
    return { kept, current: await readTextFile(store, joinStorePath(root, readKeptPath(path).of)) };
  } catch (error) {
    return error instanceof FileNotFoundError ? { kept } : { kept, unreadable: true };
  }
}

/** 残した内容を削除する（見せた中身のままのときだけ。消す前に端末の退避へ写す）。残した内容でない物は消さない */
export async function deleteKept(store: FileStore, root: string, path: string, shown: TextFileContent): Promise<boolean> {
  if (!isKeptPath(path)) return false;
  return (await deleteTextFileWithRecovery(store, joinStorePath(root, path), shown.hash)).ok;
}
