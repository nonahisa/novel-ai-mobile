import UIKit
import WebKit

/**
 **キーボードが出終わったあと、WebView の高さを本当に見える高さにそろえる**（2026-12-20。引継ぎ書 338章）。

 iPad でキーボードを出したまま回すと、iOS は回している途中に、仮の枠（横へ回すとき 高さ 221・幅 493、縦へ戻すとき 高さ 279）を
 「出る」と知らせ、回し終わってすぐ正しい枠（428・340）を知らせ直す。`@capacitor/keyboard`（8.0.6。9.0.0 も同じ）は、はじめの
 知らせから出した高さを、隠れるまで使い続ける（`stageManagerOffset`）。そのため、本文の欄の下半分がキーボードの陰に隠れたまま、
 閉じるまで直らなかった（2026-12-20 Mac のシミュレーターの記録で確かめた）。

 ここでは部品の計算を替えず、落ち着いたあとにキーボードの枠（端末が知らせる、終わりの枠）と窓の重なりを測り、WebView の枠が
 それと違うときだけそろえる。どうして違ったかは見ない（回した・キーボードの種類を替えた、のどれでも同じに直る）。

 - iPad だけ（部品の計算が分かれるのは iPad だけ）
 - キーボードが画面の下に着いていないとき（浮かせた・分けた）や、知らせの枠が回す前の向きのままのときは、触らない
 - キーボードの高さか重なりが画面の高さの2割に満たないとき（外付けキーボードの帯）は、部品と同じく、無いものとして扱う
 - キーボードが隠れているときは、前にここでそろえた分を戻すだけ（部品が覚えている高さが 0 だと、部品は戻さない）

 起動の引数に `-novelaiKeyboardTrace` があるときだけ、数（枠と重なり。本文は入らない）を端末の記録（NSLog）に出す。
 `log stream --predicate 'eventMessage CONTAINS "[novelai-keyboard]"'` で読む
 */
final class KeyboardFrameFixer: NSObject {
    /** 部品は「出る長さ＋0.2秒」あとに枠を替える。それより後に見る */
    static let settle: TimeInterval = 0.35
    /** 端末が重いと部品の分が遅れて届くことがあるので、もう一度見る */
    static let again: TimeInterval = 0.8
    /** 隠れるときは、部品（0.01秒あと）と同じくすぐ戻す。待つと、閉じたあと下が空いて見える */
    static let hide: TimeInterval = 0.02
    /** これより小さいずれは直さない（部品は高さの端数を落とす） */
    static let tolerance: CGFloat = 1

    private weak var webView: WKWebView?
    private let tracing = ProcessInfo.processInfo.arguments.contains("-novelaiKeyboardTrace")
    /** 端末が知らせた、キーボードの終わりの枠（画面の座標） */
    private var keyboard: CGRect?
    private var shown = false
    /** 回している途中（枠が動いている間は触らない） */
    private var turning = false
    /** ここで高さを替えた（隠れたあとに戻すため） */
    private var fixed = false
    private var pending: [DispatchWorkItem] = []

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        guard UIDevice.current.userInterfaceIdiom == .pad else { return }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(changed(_:)), name: UIResponder.keyboardWillShowNotification, object: nil)
        center.addObserver(self, selector: #selector(changed(_:)), name: UIResponder.keyboardDidShowNotification, object: nil)
        center.addObserver(self, selector: #selector(changed(_:)), name: UIResponder.keyboardDidChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(changed(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
        center.addObserver(self, selector: #selector(changed(_:)), name: UIResponder.keyboardDidHideNotification, object: nil)
    }

    deinit {
        pending.forEach { $0.cancel() }
        NotificationCenter.default.removeObserver(self)
    }

    /** 画面の大きさが変わり始めた・変わり終えた（MainViewController から） */
    func turn(_ started: Bool) {
        guard UIDevice.current.userInterfaceIdiom == .pad else { return }
        turning = started
        trace(started ? "回し始め" : "回し終わり")
        if !started { schedule(after: 0) }
    }

    /** 見える高さ。測れないとき（下に着いていない・回す前の向きの枠）は nil */
    static func overlap(keyboard: CGRect, screen: CGRect, window: CGRect) -> CGFloat? {
        guard keyboard.width >= screen.width * 0.9 else { return nil }
        // 外付けキーボードの帯だけ。画面のキーボードを閉じて帯に替わると、下の端から離れた所（高さ 66・下の端まで 75〜117）に出る。
        // 前は「下に着いていない」と見て触らず、縮めたままの下半分が黒く残った（2026-12-20 Mac の 0.9.43）
        if keyboard.height < screen.height * 0.2 { return 0 }
        guard abs(keyboard.maxY - screen.maxY) <= 20 else { return nil }
        // 窓の座標での重なり（窓が画面いっぱいでないとき〔並べて使う・Stage Manager〕も合う）
        let covered = max(0, window.maxY - max(keyboard.minY, window.minY))
        return covered / screen.height < 0.2 ? 0 : covered
    }

    @objc private func changed(_ note: Notification) {
        if let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue { keyboard = frame }
        switch note.name {
        case UIResponder.keyboardWillShowNotification, UIResponder.keyboardDidShowNotification: shown = true
        case UIResponder.keyboardWillHideNotification, UIResponder.keyboardDidHideNotification: shown = false
        default: break
        }
        trace("知らせ \(note.name.rawValue)")
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0
        // 隠れるときに戻すのは、ここでそろえた分だけ（`fit`）。回している途中の「隠れる」では何もしない
        schedule(after: duration, early: shown ? nil : Self.hide)
    }

    /** 前の予約は取り消して、落ち着いたころに2回見る（`early` があれば、その前にもう1回） */
    private func schedule(after duration: TimeInterval, early: TimeInterval? = nil) {
        pending.forEach { $0.cancel() }
        let delays = [early, duration + Self.settle, duration + Self.settle + Self.again].compactMap { $0 }
        pending = delays.map { delay in
            let work = DispatchWorkItem { [weak self] in self?.fit() }
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
            return work
        }
    }

    private func fit() {
        guard !turning, let webView = webView, let window = webView.window else { return }
        var covered: CGFloat = 0
        if shown {
            guard let keyboard = keyboard,
                  let measured = Self.overlap(keyboard: keyboard, screen: window.screen.bounds, window: window.convert(window.bounds, to: window.screen.coordinateSpace)) else {
                trace("測れない")
                return
            }
            covered = measured
        } else if !fixed {
            return
        }
        // 枠の頭と幅は部品の決め方（`_updateFrame`）と同じにし、高さだけを測った重なりに合わせる
        let now = webView.frame
        let height = window.bounds.height - now.origin.y - covered
        if abs(now.height - height) > Self.tolerance, height > 0 {
            trace("そろえる \(now.height) → \(height)")
            webView.frame = CGRect(x: now.origin.x, y: now.origin.y, width: now.width, height: height)
            fixed = shown
        } else {
            trace("合っている")
            if !shown { fixed = false }
        }
    }

    private func trace(_ what: String) {
        guard tracing else { return }
        let frame = webView.map { NSCoder.string(for: $0.frame) } ?? "?"
        let window = webView?.window
        let bounds = window.map { NSCoder.string(for: $0.bounds) } ?? "?"
        let screen = window.map { NSCoder.string(for: $0.screen.bounds) } ?? "?"
        let keys = keyboard.map { NSCoder.string(for: $0) } ?? "?"
        NSLog("[novelai-keyboard] %@", "\(what) 出て\(shown ? "○" : "×") 枠\(frame) 窓\(bounds) 画面\(screen) 鍵盤\(keys)" as NSString)
    }
}
