/** 取り込んでいる本体の版。`vite.config.ts` の `define` が埋める */
declare const __SHARED_VERSION__: string;
/** モバイル版の版（`package.json`）。`vite.config.ts` の `define` が埋める */
declare const __APP_VERSION__: string;
/** 配る版の組み立てか（`NOVELAI_RELEASE=1`）。試しの口を会員に出さない */
declare const __RELEASE_BUILD__: boolean;

/**
 * VS Code の型 `Thenable`（`PromiseLike` と同じもの）。本体の vscode に頼らない部品
 * （`core/device.ts`・`core/verifiedMemento.ts`）も、この名前を型にだけ使っている。
 * 実行のときには消えるので、型の検査のために名前だけを置く。
 */
type Thenable<T> = PromiseLike<T>;
