import UIKit
import WebKit
import Capacitor

/**
 アプリの中に置いた口（Capacitor のプラグイン）を登録するための画面の土台（Capacitor 6 からの登録の仕方）。
 AiWorkPlugin（長い AI の処理のあいだの裏の猶予）と ReadAloudPlugin（読み上げ）と AtomicFilePlugin（保存の置き換え）。SceneDelegate と Main.storyboard がこれを使う。

 試しの記録：起動の引数に `-novelaiTouchTrace` があるときだけ、押しの道筋（`window.__novelaiTapTrace` の行。位置の数と
 要素の名前だけで、本文は入らない）を端末の記録（NSLog）にも出す。Mac が Safari の Web インスペクタなしで読むため
 （`xcrun simctl launch --console-pty booted com.nonahisa.novelai -novelaiTouchTrace`、または UI テストの
 `app.launchArguments = ["-novelaiTouchTrace"]` と `log stream --predicate 'eventMessage CONTAINS "[novelai-touch]"'`）。
 引数が無ければ何も足さない（Capacitor の記録は切ったまま）

 声の一覧：起動の引数に `-novelaiVoiceDump` があるときだけ、ページに印（`window.__novelaiVoiceDumpOn`）と受け口
 （`novelaiVoiceDump`）を入れる。ページは端末の声をすべて（voiceURI・name・lang・localService）この受け口へ送り
 （NSLog の `[novelai-voices] …`）、Documents の直下の `novelai-voice-dump.json` にも書く（`src/app/voiceDump.ts`。
 2026-11-29 作者の答え「(ア) 書き出す口を足す」）。引数が無ければ何も足さない
 */
class MainViewController: CAPBridgeViewController {
    /** キーボードを出したまま回したあとの、WebView の高さの直し（引継ぎ書 338章） */
    private var keyboardFixer: KeyboardFrameFixer?
    /** 裏へ回したときの、保存の猶予（引継ぎ書 405章） */
    private let saveGrace = SaveGrace()
    /** 画面が頭より下へずれたまま止まったときの直し（記録 431章） */
    private var topKeeper: PageTopKeeper?

    override open func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        keyboardFixer?.turn(true)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.keyboardFixer?.turn(false) }
    }

    override open func capacitorDidLoad() {
        saveGrace.watch()
        if let webView = bridge?.webView {
            keyboardFixer = KeyboardFrameFixer(webView: webView)
            topKeeper = PageTopKeeper(scrollView: webView.scrollView)
        }
        bridge?.registerPluginInstance(AiWorkPlugin())
        // 読み上げ（AVSpeechSynthesizer。端末で入れた拡張の声も使える。2026-11-29 作者の答え「声を Swift で読む」）
        bridge?.registerPluginInstance(ReadAloudPlugin())
        // 保存で、在るファイルを1手で置き換える（引継ぎ書 360章）
        bridge?.registerPluginInstance(AtomicFilePlugin())
        if ProcessInfo.processInfo.arguments.contains("-novelaiTouchTrace"), let controller = bridge?.webView?.configuration.userContentController {
            controller.addUserScript(WKUserScript(source: "window.__novelaiTouchTraceOn = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
            controller.add(TouchTraceHandler(), name: "novelaiTouchTrace")
        }
        if ProcessInfo.processInfo.arguments.contains("-novelaiVoiceDump"), let controller = bridge?.webView?.configuration.userContentController {
            controller.addUserScript(WKUserScript(source: "window.__novelaiVoiceDumpOn = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
            controller.add(VoiceDumpHandler(), name: "novelaiVoiceDump")
        }
    }
}

/**
 裏へ回したとき、書きかけの保存が終わるまで、iOS に少し待ってもらう（引継ぎ書 405章）。

 画面は裏へ回った知らせで本文と控えを書き始めるが、何も頼まないと、iOS は数秒でアプリを止め、書く前に止まることがある。
 画面から頼むと、その往復のあいだに止まりうるので、ここで知らせを直に受けて頼む。前へ戻るか、`seconds` が過ぎるか、iOS に
 「もう終わり」と言われたら返す（返さないと、iOS がアプリを止める）。長い AI の仕事の猶予（AiWorkPlugin）とは別に持つ
 */
final class SaveGrace {
    private static let seconds: TimeInterval = 15
    private var task: UIBackgroundTaskIdentifier = .invalid
    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []

    func watch() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in self?.begin() },
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.begin() },
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in self?.end() },
        ]
    }

    /** もう頼んであれば、その猶予のまま、返すまでの時計だけを数え直す */
    private func begin() {
        if task == .invalid {
            task = UIApplication.shared.beginBackgroundTask(withName: "save") { [weak self] in self?.end() }
        }
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: Self.seconds, repeats: false) { [weak self] _ in self?.end() }
    }

    private func end() {
        timer?.invalidate()
        timer = nil
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }

    deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }
}

/**
 **ページが頭より下へずれたまま止まったら、頭へ戻す**（受付 T0111。記録 431章）。

 iPhone で、キーボードを出したまま［‹］で話の一覧へ戻ると、キーボードの高さほど上が白く空いたまま、起こし直すまで戻らないことが
 あった（1回だけ。どの順で起きたかは分かっていない）。頭より上の位置は、指で引いているあいだと、離して戻るあいだにしか無いはず
 なので、起きたわけは問わず、そこで止まっていたら頭へ戻す。ふつうの送りの位置（頭より下）には触らない

 試し：起動の引数に `-novelaiPageSkew` があるときだけ、キーボードが隠れたあとにわざと 300 ずらす（直るかを見るため）。
 `-novelaiPageSkewOnly` なら、ずらすだけで直さない（直しが無いとどう見えるか）
 */
final class PageTopKeeper {
    /** 位置が変わらなくなってから見るまで */
    private static let settle: TimeInterval = 0.4
    /** 指を離したあとの戻りを待つ長さ。戻る動きが途中で切れると、戻っている印だけが立ったまま残りうるので、ここまでで打ち切る */
    private static let patience: TimeInterval = 1.5
    private static let tolerance: CGFloat = 1

    private weak var scrollView: UIScrollView?
    private var watching: NSKeyValueObservation?
    private var pending: DispatchWorkItem?
    /** 頭より上にいるのを見つけた時（指が触れているあいだは数えない） */
    private var since: Date?
    private var skew: NSObjectProtocol?

    init(scrollView: UIScrollView) {
        self.scrollView = scrollView
        let arguments = ProcessInfo.processInfo.arguments
        let skewOnly = arguments.contains("-novelaiPageSkewOnly")
        if !skewOnly {
            watching = scrollView.observe(\.contentOffset) { [weak self] view, _ in
                guard let self = self else { return }
                if Self.aboveTop(view) { self.checkSoon() } else { self.since = nil }
            }
        }
        if skewOnly || arguments.contains("-novelaiPageSkew") {
            skew = NotificationCenter.default.addObserver(forName: UIResponder.keyboardDidHideNotification, object: nil, queue: .main) { [weak scrollView] _ in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { scrollView?.contentOffset.y = -300 }
            }
        }
    }

    private static func aboveTop(_ view: UIScrollView) -> Bool {
        view.contentOffset.y < -view.adjustedContentInset.top - tolerance
    }

    private func checkSoon() {
        if since == nil { since = Date() }
        pending?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.check() }
        pending = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.settle, execute: work)
    }

    private func check() {
        guard let view = scrollView, Self.aboveTop(view) else { return }
        // 指が触れているあいだは、いくらでも待つ
        if view.isTracking {
            since = nil
            return checkSoon()
        }
        let moving = view.isDragging || view.isDecelerating || view.isZooming || view.isZoomBouncing
        if moving, let since = since, Date().timeIntervalSince(since) < Self.patience { return checkSoon() }
        since = nil
        view.setContentOffset(CGPoint(x: view.contentOffset.x, y: -view.adjustedContentInset.top), animated: false)
    }

    deinit {
        pending?.cancel()
        if let skew = skew { NotificationCenter.default.removeObserver(skew) }
    }
}

/** 押しの道筋の1行を、端末の記録へ */
final class TouchTraceHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let line = message.body as? String else { return }
        NSLog("[novelai-touch] %@", line as NSString)
    }
}

/** 声の一覧（1つの JSON の行）を、端末の記録へ */
final class VoiceDumpHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let line = message.body as? String else { return }
        NSLog("[novelai-voices] %@", line as NSString)
    }
}
