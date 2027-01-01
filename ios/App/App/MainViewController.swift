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

    override open func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        keyboardFixer?.turn(true)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.keyboardFixer?.turn(false) }
    }

    override open func capacitorDidLoad() {
        saveGrace.watch()
        if let webView = bridge?.webView { keyboardFixer = KeyboardFrameFixer(webView: webView) }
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
