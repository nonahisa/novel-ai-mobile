/**
 * **JSON の文字のまま、いちばん外の1つの欄の字だけを差し替える**（伏線の状態を変えるとき。`foreshadowStore.ts`）。
 * 読んで書き直す（`JSON.stringify`）と、作者が手で書いた字下げ・`\u` の書き方・欄の並びまで変わるので、替える所のほかは
 * 1字も動かさない。替えたあとに読み直し、**ほかの欄が1つでも違えば undefined**（呼ぶ側は書かない）
 */
export function replaceTopLevelText(text: string, key: string, value: string): string | undefined {
  try {
    const before = JSON.parse(text) as unknown;
    if (typeof before !== "object" || before === null || Array.isArray(before)) return undefined;
    const span = findValue(text, key);
    let next: string;
    if (span) {
      if (text[span.start] !== '"') return undefined;
      next = text.slice(0, span.start) + JSON.stringify(value) + text.slice(span.end);
    } else {
      // 欄が無い（古い・手で書いた）台帳：いちばん前に、次の欄と同じ字下げで足す
      const open = text.indexOf("{") + 1;
      const gap = /^\s*/.exec(text.slice(open))![0];
      next = `${text.slice(0, open)}${gap}${JSON.stringify(key)}: ${JSON.stringify(value)},${text.slice(open)}`;
    }
    const after = JSON.parse(next) as Record<string, unknown>;
    const rest = (record: object) => JSON.stringify(Object.entries(record).filter(([name]) => name !== key));
    return after[key] === value && rest(after) === rest(before) ? next : undefined;
  } catch {
    return undefined;
  }
}

/** いちばん外の欄の値の場所。同じ名前が2度あれば後ろ（読むときに勝つほう） */
function findValue(text: string, key: string): { start: number; end: number } | undefined {
  let depth = 0;
  let found: { start: number; end: number } | undefined;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "{" || char === "[") depth++;
    else if (char === "}" || char === "]") depth--;
    else if (char === '"') {
      const end = stringEnd(text, i);
      const colon = skipSpace(text, end);
      if (depth === 1 && text[colon] === ":" && JSON.parse(text.slice(i, end)) === key) {
        const start = skipSpace(text, colon + 1);
        found = { start, end: text[start] === '"' ? stringEnd(text, start) : start };
      }
      i = end - 1;
    }
  }
  return found;
}

/** 字の値の終わり（閉じの引用符の次） */
function stringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
  return i + 1;
}

function skipSpace(text: string, start: number): number {
  let i = start;
  while (/\s/.test(text[i] ?? "")) i++;
  return i;
}
