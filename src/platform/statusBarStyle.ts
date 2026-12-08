import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from "@capacitor/core";
import type { ColorScheme } from "../app/colorScheme";

/**
 * **上の状態バーと下の操作の帯の印の色を、アプリの明るさに合わせる**（2026-12-08 AQUOS で見つけた。引継ぎ書 274・275章）。
 *
 * 端末が暗いままアプリを「明るい」にすると、状態バーの字（時刻・電池）と下の ◀ ● ■ が白のまま明るい地に重なって読めなかった。
 * 合わせるのは、**アプリが帯の下まで描いているとき**（帯の高さ `env(safe-area-inset-*)` が 0 より大きい）だけ。
 * 帯の下まで描かない端末（WebView が古く、Capacitor が余白で避ける。エミュレーターの WebView 133 など）では、
 * 帯の地は端末の明るさのままなので、印も端末に任せる（`Default`）。合わせると暗い地に暗い印になる。
 * 「端末の設定」ではいつも端末に任せる。口は Capacitor 8 の SystemBars（上と下を別々に）。ブラウザー（試し・e2e）では何もしない
 */
export function barStyleFor(scheme: ColorScheme, drawsUnder: boolean): SystemBarsStyle {
  if (!drawsUnder) return SystemBarsStyle.Default;
  // Dark は「暗い地に明るい印」、Light は「明るい地に暗い印」
  return scheme === "dark" ? SystemBarsStyle.Dark : scheme === "light" ? SystemBarsStyle.Light : SystemBarsStyle.Default;
}

/** 上と下の帯の高さ（CSS の画素）。帯の下まで描いていなければ 0 */
function barInsets(doc: Document): { top: number; bottom: number } {
  const probe = doc.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)";
  doc.body.append(probe);
  const style = getComputedStyle(probe);
  const insets = { top: parseFloat(style.paddingTop) || 0, bottom: parseFloat(style.paddingBottom) || 0 };
  probe.remove();
  return insets;
}

export function syncStatusBar(scheme: ColorScheme, doc: Document = document): void {
  if (!Capacitor.isNativePlatform() || !doc.body) return;
  const { top, bottom } = barInsets(doc);
  void SystemBars.setStyle({ style: barStyleFor(scheme, top > 0), bar: SystemBarType.StatusBar }).catch(() => undefined);
  void SystemBars.setStyle({ style: barStyleFor(scheme, bottom > 0), bar: SystemBarType.NavigationBar }).catch(() => undefined);
}
