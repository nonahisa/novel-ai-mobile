/**
 * 本体の `core/writingStatsFiles.ts` の、モバイル版が使う関数の形（型検査だけに使う。組み立てと試験は本体のファイルをそのまま使う）。
 *
 * そのファイルは `./writingStats` を読むので、`writingStatsCore.d.ts` と同じ理由（`verbatimModuleSyntax` を通らない）で、
 * `tsconfig.json` の `paths` で型検査のときだけここを読ませる。**中身は写さない**。形が変わったら
 * `test/writingStatsRecord.test.ts` の「基準だけ」の試験が落ちる
 */
export declare function isBaselineOnlyStatsChange(before: string | undefined, after: string | undefined): boolean;
