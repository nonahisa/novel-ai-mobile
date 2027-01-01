import { registerPlugin } from "@capacitor/core";

/**
 * 書き終えた一時ファイルを、1手で置く自前の口（Android は `AtomicFilePlugin.java`、iOS は `AtomicFilePlugin.swift`。引継ぎ書 360章・362章）。
 * Filesystem の部品の `rename` は、置き先を消してから名前を変える2手なので、原稿にも `.git` にも使わない。
 *
 * - 道はアプリ専用の領域（`Directory.Data`）から。置けなければ投げ、置き先には触れない
 * - `target`：`exists`（既定。在る物だけを置き換える。外で消された話を生き返らせない）・`missing`（無いときだけ作る）・`any`（どちらでも）
 * - `sync`：置く前に、中身を記憶域へ書き切る（既定は true）。アプリが止められるだけなら省いても壊れない。電源が切れたときの備え
 * - `expected`：置き先の中身の SHA-256（`hashBytes`）。動く直前に照らし、違えば `CHANGED` で断る（引継ぎ書 404章）
 *
 * `remove` は、中身が `expected` のままのファイルだけを消す。部品の `deleteFile` は Android で別の流れで動くので、止まっているあいだに
 * 書かれた新しい字ごと消しうる。断る印は `CHANGED`・`MISSING`
 */
export interface AtomicPlace {
  from: string;
  to: string;
  target?: "exists" | "missing" | "any";
  sync?: boolean;
  expected?: string;
}

export const AtomicFile = registerPlugin<{ replace(options: AtomicPlace): Promise<void>; remove(options: { path: string; expected: string }): Promise<void> }>("AtomicFile");
