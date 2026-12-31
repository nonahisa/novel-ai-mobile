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
 * expected（SHA-256）を渡すと、動く直前に置き先の中身を照らし、違えば CHANGED で断る。確かめの順は {@link AtomicPlacer}。
 * 道はアプリ専用の領域（Directory.Data と同じ getFilesDir）からの相対。置けなければ、元のファイルには触れていない。
 */
@CapacitorPlugin(name = "AtomicFile")
public class AtomicFilePlugin extends Plugin {

    @PluginMethod
    public void replace(PluginCall call) {
        final String from = call.getString("from");
        final String to = call.getString("to");
        final String wanted = call.getString("target", "exists");
        final String expected = call.getString("expected");
        final boolean sync = Boolean.TRUE.equals(call.getBoolean("sync", true));
        if (from == null || to == null) {
            call.reject("from と to が要ります");
            return;
        }
        try {
            final File root = getContext().getFilesDir().getCanonicalFile();
            AtomicPlacer.replace(inside(root, from), inside(root, to), wanted, sync ? AtomicFilePlugin::sync : null, expected, (source, target) -> {
                try {
                    Os.rename(source.getPath(), target.getPath());
                } catch (ErrnoException error) {
                    throw new IOException(error.getMessage(), error);
                }
            });
            call.resolve();
        } catch (AtomicPlacer.Refused refused) {
            call.reject(refused.getMessage(), refused.code);
        } catch (IOException | RuntimeException error) {
            call.reject("ファイルを置き換えられませんでした: " + error.getMessage(), error);
        }
    }

    /** 中身が expected のままのファイルだけを消す（部品の消去は別の流れで動き、止まっているあいだに書かれた新しい字ごと消しうる） */
    @PluginMethod
    public void remove(PluginCall call) {
        final String path = call.getString("path");
        final String expected = call.getString("expected");
        if (path == null || expected == null) {
            call.reject("path と expected が要ります");
            return;
        }
        try {
            AtomicPlacer.remove(inside(getContext().getFilesDir().getCanonicalFile(), path), expected);
            call.resolve();
        } catch (AtomicPlacer.Refused refused) {
            call.reject(refused.getMessage(), refused.code);
        } catch (IOException | RuntimeException error) {
            call.reject("ファイルを消せませんでした: " + error.getMessage(), error);
        }
    }

    private static void sync(File written) throws IOException {
        try (RandomAccessFile file = new RandomAccessFile(written, "rw")) {
            file.getFD().sync();
        }
    }

    private static File inside(File root, String path) throws IOException {
        final File file = new File(root, path).getCanonicalFile();
        if (!file.getPath().startsWith(root.getPath() + File.separator)) throw new IOException("置き場の外の道です");
        return file;
    }
}
