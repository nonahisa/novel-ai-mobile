// @ts-nocheck
/* eslint-disable */
/**
 * 生成物：本体 `core/editorRules.ts` の `EDITOR_RULES_SOURCE` を、そのまま普通の関数の中へ書き出したもの。**手で直さない。**
 * 作り直しは `test/editorRulesBuilt.test.ts` の頭に書いた1行。モバイル版の CSP では `new Function` が使えないため
 * （`docs/原稿エディターの共有の試し.md` 5章）
 */
import type { EditorRules } from "novel-ai-assistant/src/core/editorRules";

export const RESCUE_MAX_AGE_MS = 604800000;

export function makeEditorRules(): EditorRules {

  const COMPOSE_NOTATION_RULES = {"curly":{"pattern":"\\{\\{([^{}\\r\\n]+)\\}\\}|\\{([^{}|\\r\\n]+)\\|([^{}|\\r\\n]*)\\}","emphasis":[1],"ruby":[[2,3]]},"site":{"pattern":"《《([^《》\\r\\n]+)》》|[|｜]([^|｜《》\\r\\n]+)《([^《》\\r\\n]*)》|([\\u4E00-\\u9FFF\\u3005々]+)《([^《》\\r\\n]*)》","emphasis":[1],"ruby":[[2,3],[4,5]]}};
  const RESCUE_MAX_AGE_MS = 604800000;

  /** 知らないモードが来ても、いままでの記法で組む（本文を壊さない側へ倒す） */
  function composeRules(mode) {
    const rules = COMPOSE_NOTATION_RULES[mode];
    return rules ? rules : COMPOSE_NOTATION_RULES.curly;
  }

  /** 平文はつなげて1つにする（テキストノードを無駄に増やさない） */
  function composePushText(parts, text) {
    if (text === "") return;
    const last = parts.length > 0 ? parts[parts.length - 1] : null;
    if (last && last.kind === "text") {
      last.src += text;
      return;
    }
    parts.push({ kind: "text", src: text, base: text, reading: "" });
  }

  /**
   * 記法つきの1行を、部品へ割る。
   *
   * **どの部品も src（元の記法そのもの）を持つ。** 読む面の tokenizeLine は
   * 読み仮名が空のルビを平文（親文字だけ）へ落とすが、それをこの面でやると
   * **記法が消えて本文が書き換わる**。ここでは元の文字列のまま平文として
   * 残す（書きかけのルビは記法のまま見えて、そのまま直せる）。
   *
   * @param mode "curly"（.md）か "site"（.txt）。省略すると curly
   */
  function composeParts(line, mode) {
    const rules = composeRules(mode);
    const parts = [];
    const pattern = new RegExp(rules.pattern, "g");
    let last = 0;
    let match = pattern.exec(line);
    while (match !== null) {
      // 長さ0の一致は位置が進まない（無限に回る）。念のため
      if (match[0].length === 0) break;
      if (match.index > last) {
        composePushText(parts, line.slice(last, match.index));
      }
      composePushMatch(parts, match, rules);
      last = match.index + match[0].length;
      match = pattern.exec(line);
    }
    if (last < line.length) composePushText(parts, line.slice(last));
    return parts;
  }

  /**
   * 当たった一致を部品にする。**どの番号が何なのかは rules が持つ。**
   *
   * .txt のルビは縦線あり（｜漢字《かんじ》）と縦線なし（漢字《かんじ》）の
   * 2通りあり、当たったほうの番号にだけ値が入る。
   */
  function composePushMatch(parts, match, rules) {
    for (const at of rules.emphasis) {
      if (match[at] === undefined) continue;
      parts.push({
        kind: "emphasis",
        src: match[0],
        base: match[at],
        reading: "",
      });
      return;
    }
    for (const pair of rules.ruby) {
      const base = match[pair[0]];
      if (base === undefined) continue;
      const reading = match[pair[1]] === undefined ? "" : match[pair[1]];
      if (reading.trim() === "") break;
      parts.push({ kind: "ruby", src: match[0], base: base, reading: reading });
      return;
    }
    // 読みが空のルビ・当たらなかった一致。**記法のまま平文で残す**
    composePushText(parts, match[0]);
  }

  /** 部品を記法へ戻す。並べ直すだけ（ここが崩れると本文が壊れる） */
  function composePartsToNotation(parts) {
    let text = "";
    for (const part of parts) text += part.src;
    return text;
  }

  /**
   * 改行の種類を揃える。
   *
   * **textarea が値へ行うのと同じこと**をする（打つ面は CRLF の原稿でも
   * LF として持つ）。ここで揃えておかないと、面ごとに送る本文が変わる。
   */
  function composeNormalizeNewlines(text) {
    return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }

  /**
   * contenteditable が入れる揺れを、原稿の文字へ戻す。
   *
   * **&nbsp;（U+00A0）を普通の空白に戻す。** 見た目が同じなので気づかず、
   * 原稿へ混ざると検索・文字数・投稿サイトで事故る。
   */
  function composeNormalizeText(text) {
    return composeNormalizeNewlines(text).replace(/\u00A0/g, " ");
  }

  /** 記法の本文を素の字へ戻す（ルビは親文字＋読み仮名、傍点は親文字） */
  function composeNotationPlain(text, mode) {
    const lines = composeNormalizeNewlines(text).split("\n");
    let plain = "";
    for (const line of lines) {
      for (const part of composeParts(line, mode)) {
        if (part.kind === "ruby") plain += part.base + part.reading;
        else if (part.kind === "emphasis") plain += part.base;
        else plain += part.src;
      }
      plain += "\n";
    }
    return plain;
  }

  /** 空白と改行を除いた字数（入れ物の形で揺れるものは数えない） */
  function composeSolidLength(value) {
    return value.replace(/[\s\u00A0]/g, "").length;
  }

  /**
   * 組み立てた本文と、画面に見えている素の字（shown）を字数で突き合わせる。
   * 画面の字を DOM から読むのは呼び側（composePlainMismatch）。
   *
   * @returns 食い違っていなければ null。食い違っていれば両方の字数と画面の字
   */
  function composePlainCountMismatch(shown, notation, mode) {
    const shownCount = composeSolidLength(shown);
    const builtCount = composeSolidLength(composeNotationPlain(notation, mode));
    if (shownCount === builtCount) return null;
    return { shown: shown, shownCount: shownCount, builtCount: builtCount };
  }

  /**
   * その矢印が、本文の流れの**先**へ進む向きか。
   *
   * **縦書きでは左右が入れ替わる**（行は右から左へ積むので、左が次の行）。
   * 上下はどちらの向きでも変わらない（下が先）。
   *
   * これは**動いた向きが測れなかったときの当て**でしかない
   * （composeEscapeAfterArrow は、まず動く前と後の位置を比べる）。
   */
  function composeArrowGoesForward(key, vertical) {
    if (key === "ArrowDown") return true;
    if (key === "ArrowUp") return false;
    if (vertical) return key === "ArrowLeft";
    return key === "ArrowRight";
  }

  /**
   * 本文（記法のまま）の、その範囲に掛かる傍点の範囲。無ければ null。
   * 範囲が空なら記法の内側と両端を当たりにする（findEmphasisSpans と同じ）。
   * 記法の規則は組むときと同じもの（composeRules）を使う——画面で傍点に
   * 見えているものだけが当たる。記法（mode）は呼び側が渡す
   */
  function emphasisRangeFor(text, start, end, mode) {
    const rules = composeRules(mode);
    const pattern = new RegExp(rules.pattern, "g");
    let found = null;
    let match = pattern.exec(text);
    while (match !== null) {
      if (match[0].length === 0) break;
      let isEmphasis = false;
      for (const at of rules.emphasis) {
        if (match[at] !== undefined) isEmphasis = true;
      }
      if (isEmphasis) {
        const from = match.index;
        const stop = from + match[0].length;
        const touches =
          start === end
            ? from <= start && start <= stop
            : from < end && stop > start;
        if (touches) {
          found = found
            ? { start: Math.min(found.start, from), end: Math.max(found.end, stop) }
            : { start: from, end: stop };
        }
      }
      match = pattern.exec(text);
    }
    return found;
  }

  /**
   * 選んだ範囲が、もう付いているルビ・傍点（塊）に重なるとき、振る頼みを出してよいか。
   *
   * **ルビ1つだけに重なっているなら、断らずに頼む**（設計書6.34.2）。
   * 拡張機能側が記法を探して「読みを直す」画面を出す。
   * 傍点と、2つ以上にまたがる範囲は、どう直したいのかが決められない。
   *
   * @param kind "ruby" か "emphasis"
   * @param chunkCount 範囲に重なる塊の数
   * @param onlyChunkIsRuby 塊がちょうど1つで、それがルビか
   */
  function notationOverlapAllowed(kind, chunkCount, onlyChunkIsRuby) {
    if (chunkCount === 0) return true;
    return kind === "ruby" && chunkCount === 1 && onlyChunkIsRuby === true;
  }

  /**
   * その控えを使えるか。別の文書の控え・古すぎる控え・形の崩れたものは使わない。
   *
   * @param docKey いま開いている文書の鍵
   * @param now いまの時刻（ミリ秒）
   * @param maxAgeMs これより古い控えは出さない
   */
  function rescueUsableAt(rescue, docKey, now, maxAgeMs) {
    if (!rescue || typeof rescue !== "object") return false;
    if (typeof rescue.text !== "string" || typeof rescue.at !== "number") return false;
    // 別の文書の控えは使わない
    if (rescue.docKey !== docKey) return false;
    return now - rescue.at <= maxAgeMs;
  }

  /** 控えと文書で違うところの長さ（頭と尻の一致を除いた、長いほう） */
  function diffLength(a, b) {
    let head = 0;
    const max = Math.min(a.length, b.length);
    while (head < max && a[head] === b[head]) head++;
    let tail = 0;
    while (
      tail < max - head &&
      a[a.length - 1 - tail] === b[b.length - 1 - tail]
    ) {
      tail++;
    }
    return Math.max(a.length - head - tail, b.length - head - tail);
  }

  /**
   * 開いて最初に、作者へ見せる控えを選ぶ。
   *
   * **両方あれば両方を見せる**（作者の裁定、2026-10-04。設計書6.25.9）。順は
   * 候補の順のまま（呼び側が 帯の控え → 未送信の字の控え → 拡張機能が持って来たもの
   * の順に並べて渡す）。同じ本文は1つにまとめ、文書と同じもの（もう入っている）・
   * 別の文書・古いものは除く
   *
   * @param candidates 控えの候補（null や形の崩れたものが混ざってよい）
   * @param docText いまの文書の本文
   */
  function rescueOffers(candidates, docKey, docText, now, maxAgeMs) {
    const offers = [];
    const seen = {};
    for (const candidate of candidates) {
      if (!rescueUsableAt(candidate, docKey, now, maxAgeMs)) continue;
      if (candidate.text === docText) continue;
      if (seen[candidate.text] === true) continue;
      seen[candidate.text] = true;
      offers.push(candidate);
    }
    return offers;
  }

  return { composeRules, composeParts, composePartsToNotation, composeNormalizeNewlines, composeNormalizeText, composeNotationPlain, composeSolidLength, composePlainCountMismatch, composeArrowGoesForward, emphasisRangeFor, notationOverlapAllowed, rescueUsableAt, diffLength, rescueOffers };
}
