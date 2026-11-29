import AVFoundation
import Capacitor

/**
 端末の読み上げ（AVSpeechSynthesizer）で1文ずつ読む口（Android の ReadAloudPlugin と同じ名前「ReadAloud」。
 `src/platform/speech.ts` の NativeSpeaker）。2026-11-29 作者の答え「声を Swift で読む」。

 WKWebView の speechSynthesis は、端末に初めから入っている声しか見せない（WebKit の票 203689。端末を見分けられるのを防ぐため）。
 iPad の［設定］→［アクセシビリティ］→［読み上げコンテンツ］→［声］で入れた「Kyoko（拡張）」を選べるよう、ここで端末の声を使う。
 日本語の声だけを返す。声を出すだけで、本文はどこにも送らない・残さない。
 速さは画面の側で 0〜1 に直して渡す（`iosSpeechRate`。ふつうは 0.5）。
 */
@objc(ReadAloudPlugin)
public class ReadAloudPlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate {
    public let identifier = "ReadAloudPlugin"
    public let jsName = "ReadAloud"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "check", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "voices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    private let synthesizer = AVSpeechSynthesizer()
    /** いま読んでいる文と、読み終えたら返す呼び出し（触るのはメインの順番待ちの中だけ） */
    private var currentUtterance: AVSpeechUtterance?
    private var currentCall: CAPPluginCall?

    override public func load() {
        synthesizer.delegate = self
    }

    private func japaneseVoices() -> [AVSpeechSynthesisVoice] {
        AVSpeechSynthesisVoice.speechVoices().filter { $0.language.lowercased().hasPrefix("ja") }
    }

    @objc func check(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let available = !self.japaneseVoices().isEmpty || AVSpeechSynthesisVoice(language: "ja-JP") != nil
            call.resolve(["available": available])
        }
    }

    /** 日本語の声（［設定］→［読み上げ］で選ぶ）。識別子・名前・品質（1 標準・2 拡張・3 プレミアム）・言語。名前の順、同じ名前は品質の低い順 */
    @objc func voices(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let sorted = self.japaneseVoices().sorted { a, b in
                a.name == b.name ? a.quality.rawValue < b.quality.rawValue : a.name < b.name
            }
            let list: [[String: Any]] = sorted.map { voice in
                ["id": voice.identifier, "name": voice.name, "quality": voice.quality.rawValue, "language": voice.language]
            }
            call.resolve(["voices": list])
        }
    }

    @objc func speak(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else {
            call.reject("text が要ります")
            return
        }
        let rate = Float(call.getDouble("rate") ?? Double(AVSpeechUtteranceDefaultSpeechRate))
        let voiceId = call.getString("voice") ?? ""
        DispatchQueue.main.async {
            // 前の文がまだ読み終わっていなければ止める（その呼び出しには「止めた」を返す）
            self.finish(self.currentUtterance, end: "stopped")
            if self.synthesizer.isSpeaking {
                self.synthesizer.stopSpeaking(at: .immediate)
            }
            let utterance = AVSpeechUtterance(string: text)
            utterance.rate = min(max(rate, AVSpeechUtteranceMinimumSpeechRate), AVSpeechUtteranceMaximumSpeechRate)
            // 選んだ声が端末に無くなっていたら、決まりの日本語の声で読む（読み上げは止めない）
            utterance.voice = (voiceId.isEmpty ? nil : AVSpeechSynthesisVoice(identifier: voiceId)) ?? AVSpeechSynthesisVoice(language: "ja-JP")
            self.currentUtterance = utterance
            self.currentCall = call
            self.synthesizer.speak(utterance)
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            // 先に「止めた」を返してから止める（止めたあとに届く知らせは、もう誰のものでもない）
            self.finish(self.currentUtterance, end: "stopped")
            if self.synthesizer.isSpeaking {
                self.synthesizer.stopSpeaking(at: .immediate)
            }
            call.resolve()
        }
    }

    /** いまの文の呼び出しに結果を返す（いまの文でなければ何もしない） */
    private func finish(_ utterance: AVSpeechUtterance?, end: String) {
        guard let utterance = utterance, utterance === currentUtterance, let call = currentCall else { return }
        currentUtterance = nil
        currentCall = nil
        call.resolve(["end": end])
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            self.finish(utterance, end: "done")
        }
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            self.finish(utterance, end: "stopped")
        }
    }
}
