package com.nonahisa.novelai;

import android.system.ErrnoException;
import android.system.Os;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;

/**
 * 書き終えた一時ファイルで、在るファイルを1手で置き換える口（`src/platform/atomicReplace.ts`。引継ぎ書 360章）。
 *
 * Filesystem の部品（ionfilesystem-android 1.1.1）の rename は、置き先を消してから名前を変える2手で、間にアプリが止められると
 * 原稿のファイルが無くなる。rename(2) は、置き先が在っても1手で入れ替わり、途中の形が見えない。
 * target は、exists（既定。在る物だけを置き換える）・missing（無いときだけ作る）・any。sync が false なら記憶域への書き切りを省く。
 * 道はアプリ専用の領域（Directory.Data と同じ getFilesDir）からの相対。置けなければ、元のファイルには触れていない。
 */
@CapacitorPlugin(name = "AtomicFile")
public class AtomicFilePlugin extends Plugin {

    @PluginMethod
    public void replace(PluginCall call) {
        final String from = call.getString("from");
        final String to = call.getString("to");
        final String wanted = call.getString("target", "exists");
        final boolean sync = Boolean.TRUE.equals(call.getBoolean("sync", true));
        if (from == null || to == null) {
            call.reject("from と to が要ります");
            return;
        }
        try {
            final File root = getContext().getFilesDir().getCanonicalFile();
            final File source = inside(root, from);
            final File target = inside(root, to);
            // 無い物は作り直さない（外で消された話を、保存で生き返らせない）
            if ("exists".equals(wanted) && !target.isFile()) {
                call.reject("置き先のファイルがありません");
                return;
            }
            // 作るときは、在る物に重ねない（確かめてから置くまでに書くのは、このアプリだけ）
            if ("missing".equals(wanted) && target.exists()) {
                call.reject("同じ名前のファイルがすでにあります");
                return;
            }
            // 無い一時ファイルを "rw" で開くと、空のファイルができてしまい、それで原稿を置き換える
            if (!source.isFile()) {
                call.reject("書いた一時ファイルがありません");
                return;
            }
            // 中身を記憶域へ書き切ってから名前を変える（電源が切れたとき、名前だけが先に替わって空にならないように）
            if (sync) {
                try (RandomAccessFile file = new RandomAccessFile(source, "rw")) {
                    file.getFD().sync();
                }
            }
            Os.rename(source.getPath(), target.getPath());
            call.resolve();
        } catch (ErrnoException | IOException | RuntimeException error) {
            call.reject("ファイルを置き換えられませんでした: " + error.getMessage(), error);
        }
    }

    private static File inside(File root, String path) throws IOException {
        final File file = new File(root, path).getCanonicalFile();
        if (!file.getPath().startsWith(root.getPath() + File.separator)) throw new IOException("置き場の外の道です");
        return file;
    }
}
