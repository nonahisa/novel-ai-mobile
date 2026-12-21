import { Capacitor } from "@capacitor/core";

/**
 * **textarea の写しの字の大きさを、欄と同じにそろえる**（2026-12-20 AQUOS。引継ぎ書 341章）。
 *
 * Android は、端末の設定「文字の大きさ」の倍率を、px で書いた字の大きさ・行の高さにも掛ける。欄の計算済みの値（倍率が掛かった
 * あとの値）を写しに px で書き写すと、倍率が2度掛かる（0.85倍の AQUOS で、23.8px の欄の写しが 20.2px になり、字の位置が
 * 2割近くずれた）。**Android だけ**。写しを画面に置いたあとで実際の値を読み、違っていれば、その分を割り戻して書き直す。倍率が無ければ何もしない
 */
export function matchMirrorFont(mirror: HTMLElement, area: HTMLElement): void {
  // Android だけ。iPad では、これを効かせると押した所とカーソルの所がずれた（2026-12-21 作者の iPad の 0.9.44。横書きで、
  // 字が押した所と別の所に入った）。iOS の WebKit は倍率を2度掛けないので、写しはそのままでそろう
  if (Capacitor.getPlatform() !== "android") return;
  const want = getComputedStyle(area);
  const got = getComputedStyle(mirror);
  for (const name of ["font-size", "line-height"]) {
    const px = unzoomedPx(parseFloat(want.getPropertyValue(name)), parseFloat(got.getPropertyValue(name)));
    if (px !== undefined) mirror.style.setProperty(name, `${px}px`);
  }
}

/** `want` px になるように書く値。いまの値 `got` は `want` をそのまま書いた結果。そろっている・px でない（`normal`）なら undefined */
export function unzoomedPx(want: number, got: number): number | undefined {
  if (!(want > 0) || !(got > 0) || Math.abs(want - got) < 0.01) return undefined;
  return (want * want) / got;
}
