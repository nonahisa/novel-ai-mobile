import { normalizeStorePath } from "./fileStore";

/**
 * ファイルの場所（設計書 2.3。本体の `core/paths.ts` の差し替え）。
 *
 * 本体の `paths.ts` は、場所を**文字列のまま**持ち回る（`C:\...` か、ブラウザ版の
 * `vscode-vfs://github/...` のような URI の文字列）。組み立て（`join`・`dirname`・
 * `isPathInside` など）は `pathText.ts` にあり、`vscode` に頼るのは `toUri`・`fromUri` だけ。
 *
 * モバイル版では、場所を **`novelai-device:/works/<作品>/...` という URI の文字列**で持つ。
 *
 * - 本体の `pathText.ts` は URI の文字列を必ず `/` 区切りで扱う。OS のパスの形にすると、
 *   テストを Windows で走らせたときだけ `\` で繋がり、端末と違う答えになる
 * - ブラウザ版の作品（`vscode-vfs:`）と同じ道を通るので、本体がブラウザ版のために
 *   直してきたこと（日本語の符号化・`..` で始まる名前の取り違えなど）がそのまま効く
 *
 * `toUri`・`fromUri` の代わりは `toStorePath`・`fromStorePath`（置き場の相対パスとの往復）。
 * 組み立ては本体の `pathText.ts` を使う（写さない。名前の `#`・`?`・`%` のために薄く包む。`./pathText.ts`）。
 */
export * from "./pathText";

export const DEVICE_SCHEME = "novelai-device";
/** 置き場（`CapacitorFileStore` の根 `works/`）を指す場所 */
export const DEVICE_ROOT = `${DEVICE_SCHEME}:/works`;

/** 置き場の相対パス（`作品/原稿/第1話.txt`）を、持ち回る場所の文字列にする */
export function fromStorePath(storePath: string): string {
  const normalized = normalizeStorePath(storePath);
  if (normalized.split("/").includes("..")) {
    throw new Error(`保存先の外を指しています: ${storePath}`);
  }
  return normalized === "" ? DEVICE_ROOT : `${DEVICE_ROOT}/${normalized}`;
}

/**
 * 持ち回る場所の文字列を、置き場の相対パスへ戻す。
 *
 * **置き場の外は `undefined`**（呼ぶ側が書かずに止める）。パソコンの場所（`C:\...`）・
 * ブラウザ版の場所・`..` で外へ出る場所は、端末では読み書きできない。
 * 外を指す場所を黙って置き場の中へ寄せると、別の話を上書きしうる。
 *
 * **`%` は名前の字のまま扱う（符号として解かない）。** 場所は `fromStorePath` と本体の `join` が生の字で組むだけで、符号化した場所は
 * どこも作らない。解いていたときは、名前に `%41` のある話が、別の話（`A`）を読み書きした（引継ぎ書 393章）
 */
export function toStorePath(location: string): string | undefined {
  if (location === DEVICE_ROOT || location === `${DEVICE_ROOT}/`) return "";
  if (!location.startsWith(`${DEVICE_ROOT}/`)) return undefined;
  const rest = location.slice(DEVICE_ROOT.length + 1);
  if (rest.split("/").includes("..")) return undefined;
  return normalizeStorePath(rest);
}

/**
 * 話のファイル（`.txt`・`.md`。大文字も）か。新しい話の名前の決まり（`newEpisode.ts`）・作品の一覧（`workScan.ts`）と同じ
 * （2026-12-04 Mac の 0.2.52：.md の話を開く道が .txt だけを通していた。引継ぎ書 253章）
 */
export function isEpisodeFileName(name: string): boolean {
  return /\.(txt|md)$/i.test(name);
}

/** 話の題（道の最後の名前から、話の拡張子 `.txt`・`.md` を除く） */
export function episodeNameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.(txt|md)$/i, "");
}

/** 1件1ファイルの設定資料なら、その種類の名前（人物・場所など） */
export function materialKindOf(path: string): string | undefined {
  const parts = path.split("/");
  return /\.json$/i.test(path) ? MATERIAL_KINDS[parts.at(-2) ?? ""] : undefined;
}
const MATERIAL_KINDS: Readonly<Record<string, string>> = { characters: "人物", abilities: "能力", organizations: "組織", locations: "場所", world: "世界観", foreshadows: "伏線" };

/** 設定資料の中に書いてある名前（伏線は短い名） */
export function recordName(text: string): string | undefined {
  try {
    const { name, label } = JSON.parse(text) as { name?: unknown; label?: unknown };
    return [name, label].find((one): one is string => typeof one === "string" && one.trim() !== "");
  } catch {
    return undefined;
  }
}

/** ほかの記録・設定の呼び名（英字のファイルの名前を画面に出さない） */
const FILE_LABELS: Readonly<Record<string, string>> = {
  "config.json": "作品の設定",
  "keep_words.json": "指摘対象外の語",
  "iji_dokun_choices.json": "異字同訓の選択",
  "notation_choices.json": "表記の選択",
  "paren_ruby_kept.json": "丸括弧ルビの選択",
  "allowed_fact_contradictions.json": "意図的な食い違い",
  "custom_fields.json": "追加した項目の種類",
  "timeline.json": "年表",
  "chapter_synopses.json": "各話あらすじ",
  "proposals.jsonl": "提案の記録",
  "locks.jsonl": "校閲中の話の記録",
};

/** 競合の行に出す名前と種類。`name` は資料の中に書いてある名前（無ければファイルの名前から） */
export function conflictNameOf(path: string, name?: string): { name: string; kind?: string } {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const kind = materialKindOf(path);
  if (kind) return { name: name ?? (file.replace(/\.json$/i, "").replace(/^[a-z]+_\d+_?/, "") || kind), kind };
  return { name: FILE_LABELS[file] ?? episodeNameOf(path).replace(/\.jsonl?$/i, "") };
}

/** 競合の数の言い方。設定資料（`.json`）は「話」と数えない（引継ぎ書 450章） */
export function conflictAmount(paths: readonly string[]): string {
  return `${paths.length}${paths.some((path) => /\.json$/i.test(path)) ? "件" : "話"}`;
}
