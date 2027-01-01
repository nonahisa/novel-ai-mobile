import CryptoKit
import Foundation
import Capacitor

/**
 書き終えた一時ファイルで、在るファイルを1手で置き換える口（`src/platform/atomicReplace.ts`。引継ぎ書 360章）。

 Filesystem の部品（ion-ios-filesystem 2.0.1）の renameItem は、置き先を消してから動かす2手で、間にアプリが止められると原稿の
 ファイルが無くなる（2026-12-24 Mac で、部品の Swift をその瞬間に止めて確かめた）。rename(2) は、置き先が在っても1手で入れ替わり、
 途中の形が見えない。target は、exists（既定。在る物だけを置き換える）・missing（無いときだけ作る）・any。sync が false なら
 記憶域への書き切りを省く。expected（SHA-256）を渡すと、動く直前に置き先の中身を照らし、違えば CHANGED で断る（引継ぎ書 404章。
 在るか・中身は、長く止まりうる書き切りのあとに見る）。道は書類の置き場（Directory.Data と同じ）からの相対。置けなければ、元のファイルには触れていない。
 */
@objc(AtomicFilePlugin)
public class AtomicFilePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AtomicFilePlugin"
    public let jsName = "AtomicFile"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "replace", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
    ]

    @objc func replace(_ call: CAPPluginCall) {
        guard let from = call.getString("from"), let to = call.getString("to"),
              let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            call.reject("from と to が要ります")
            return
        }
        guard Self.isInside(from), Self.isInside(to) else {
            call.reject("置き場の外の道です")
            return
        }
        let source = root.appendingPathComponent(from, isDirectory: false)
        let target = root.appendingPathComponent(to, isDirectory: false)
        let wanted = call.getString("target") ?? "exists"
        if call.getBool("sync") ?? true {
            do {
                // 中身を記憶域へ書き切ってから名前を変える（電源が切れたとき、名前だけが先に替わって空にならないように）。
                // iOS の fsync は記憶装置の中の待ちまでは書き切らないので、順番を守らせる F_BARRIERFSYNC を使い、使えなければ fsync
                let handle = try FileHandle(forUpdating: source)
                defer { try? handle.close() }
                if fcntl(handle.fileDescriptor, F_BARRIERFSYNC) == -1 { try handle.synchronize() }
            } catch {
                call.reject("ファイルを置き換えられませんでした: \(error.localizedDescription)")
                return
            }
        }
        // 無い物は作り直さない（外で消された話を、保存で生き返らせない）
        if wanted == "exists", !Self.isFile(target) {
            call.reject("置き先のファイルがありません", "MISSING")
            return
        }
        if let expected = call.getString("expected") {
            do {
                guard try Self.sha256(target) == expected else {
                    call.reject("置き先の中身が、読んだあとで変わっています", "CHANGED")
                    return
                }
            } catch {
                call.reject("ファイルを置き換えられませんでした: \(error.localizedDescription)")
                return
            }
        }
        // 作るときは、在る物に重ねない（RENAME_EXCL は、在れば失敗する）
        let placed = wanted == "missing" ? renamex_np(source.path, target.path, UInt32(RENAME_EXCL)) : Darwin.rename(source.path, target.path)
        guard placed == 0 else {
            call.reject("ファイルを置き換えられませんでした: \(String(cString: strerror(errno)))")
            return
        }
        call.resolve()
    }

    /** 中身が expected のままのファイルだけを消す（照らしと消去のあいだに、ほかの書き込みを挟まない） */
    @objc func remove(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), let expected = call.getString("expected"),
              let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            call.reject("path と expected が要ります")
            return
        }
        guard Self.isInside(path) else {
            call.reject("置き場の外の道です")
            return
        }
        let target = root.appendingPathComponent(path, isDirectory: false)
        guard Self.isFile(target) else {
            call.reject("消すファイルがありません", "MISSING")
            return
        }
        do {
            guard try Self.sha256(target) == expected else {
                call.reject("消すファイルの中身が、読んだあとで変わっています", "CHANGED")
                return
            }
            try FileManager.default.removeItem(at: target)
            call.resolve()
        } catch {
            call.reject("ファイルを消せませんでした: \(error.localizedDescription)")
        }
    }

    private static func isFile(_ url: URL) -> Bool {
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) && !isDirectory.boolValue
    }

    private static func sha256(_ url: URL) throws -> String {
        SHA256.hash(data: try Data(contentsOf: url)).map { String(format: "%02x", $0) }.joined()
    }

    private static func isInside(_ path: String) -> Bool {
        !path.isEmpty && !path.hasPrefix("/") && !path.split(separator: "/").contains("..")
    }
}
