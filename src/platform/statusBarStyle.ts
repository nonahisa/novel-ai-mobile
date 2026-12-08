import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import type { ColorScheme } from "../app/colorScheme";

/**
 * **上の状態バーの字の色を、アプリの明るさに合わせる**（2026-12-08 AQUOS で見つけた。引継ぎ書 274章）。
 *
 * 端末が暗いままアプリを「明るい」にすると、状態バーの字（時刻・電池）が白のまま明るい地に重なって読めなかった。
 * 逆に端末が明るいままアプリを「暗い」にすると、黒い字が暗い地に重なる（実機確認リスト 0.4.0 の項）。
 * 明るさを当てるたびに状態バーの字の色も合わせる。「端末の設定」では端末に任せる（`Style.Default`）。
 * ブラウザー（試し・e2e）では何もしない。失敗しても画面は替わる（字の色だけ前のまま）
 */
export function statusBarStyleFor(scheme: ColorScheme): Style {
  // Style.Dark は「暗い地に明るい字」、Style.Light は「明るい地に暗い字」
  return scheme === "dark" ? Style.Dark : scheme === "light" ? Style.Light : Style.Default;
}

export function syncStatusBar(scheme: ColorScheme): void {
  if (!Capacitor.isNativePlatform()) return;
  void StatusBar.setStyle({ style: statusBarStyleFor(scheme) }).catch(() => undefined);
}
