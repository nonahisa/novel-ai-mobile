/**
 * **書き直す台帳の、知らない欄を残す**（引継ぎ書 372章）。部品の読み方は知っている欄だけを返すので、そのまま書くと、統合の新しい版や
 * Windows版が足した欄・作者が手で足した欄が消える。元の JSON の上に、書く値を重ねる。
 */
type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * `before` は元のファイルの字（無い・読めなければ `next` のまま）。`listKey` の並びは、`keyOf` が同じ件どうしを重ねる
 * （同じ鍵が2つ以上ある件は、どちらの欄か決められないので重ねない）
 */
export function keepUnknownFields(before: string | undefined, next: Fields, listKey: string, keyOf: (item: Fields) => unknown): Fields {
  let raw: unknown;
  try {
    raw = before === undefined ? undefined : JSON.parse(before);
  } catch {
    raw = undefined;
  }
  if (!isFields(raw)) return next;
  const old = new Map<unknown, Fields | undefined>();
  for (const item of Array.isArray(raw[listKey]) ? raw[listKey] : []) {
    if (!isFields(item)) continue;
    const key = keyOf(item);
    old.set(key, old.has(key) ? undefined : item);
  }
  const list = (next[listKey] as Fields[]).map((item) => ({ ...old.get(keyOf(item)), ...item }));
  return { ...raw, ...next, [listKey]: list };
}
