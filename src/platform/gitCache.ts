/**
 * **isomorphic-git に渡す覚え（`cache`）**（2026-12-05 iPad の［全体同期］が終わらなかった。引継ぎ書 261章）。
 *
 * isomorphic-git は `cache` を渡さないと、中身を読むたびに pack の索引（.idx）と中身（.pack）を読み直す。取り込みの下調べは
 * 版の木を1つずつ開くので、18作品の書庫では1つの pack を数百回読み直し、端末ではそれが何十分にもなった。
 *
 * 同じ fs（`createGitFs` で作ったもの。受信・送信・数えの1回の仕事ごとに作る）には同じ覚えを渡す。fs が要らなくなれば覚えも消える。
 * pack の名前は中身から決まり、書き換わらない（新しく取ってきた pack は別の名前で足される）ので、覚えが古くなることは無い
 */
const caches = new WeakMap<object, object>();

export function gitCache(fs: object): object {
  let cache = caches.get(fs);
  if (!cache) {
    cache = {};
    caches.set(fs, cache);
  }
  return cache;
}
