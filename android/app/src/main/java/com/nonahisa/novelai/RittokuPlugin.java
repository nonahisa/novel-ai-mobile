package com.nonahisa.novelai;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * かな漢字変換のエンジン（Rittoku IME）を、アプリの中で動かす口（`src/platform/rittoku.ts`。設計書 5.8）。
 * 頼みは1本のスレッドで順に答える。置き場は画面の側に決めさせず、ここで決める：
 * モデルは files/rittoku/models、エンジンが書く所は noBackupFilesDir（機械の番号が、引っ越しやバックアップで別の端末へ写らないように）
 */
@CapacitorPlugin(name = "Rittoku")
public class RittokuPlugin extends Plugin {

    /** モデルを取り寄せてよい先（作った人の置き場だけ） */
    private static final String MODELS_FROM = "https://huggingface.co/esehe/";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    /** 取り寄せは時間が掛かるので、変換とは別のスレッドで1つずつ */
    private final ExecutorService fetcher = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void available(PluginCall call) {
        worker.execute(() -> call.resolve(new JSObject().put("available", RittokuEngine.available())));
    }

    @PluginMethod
    public void call(PluginCall call) {
        final String line = call.getString("line", "");
        worker.execute(() -> {
            if (!RittokuEngine.available()) {
                call.reject("変換のエンジンが入っていません");
                return;
            }
            try {
                final JSONObject request = new JSONObject(line);
                if ("start".equals(request.optString("op"))) {
                    request.put("models", models().getPath());
                    request.put("work", new File(getContext().getNoBackupFilesDir(), "rittoku").getPath());
                }
                call.resolve(new JSObject().put("answer", RittokuEngine.ask(request.toString())));
            } catch (JSONException | RuntimeException error) {
                call.reject("変換を頼めませんでした: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void modelSizes(PluginCall call) {
        final JSONArray paths = call.getArray("paths", new JSArray());
        final JSArray sizes = new JSArray();
        for (int i = 0; i < paths.length(); i++) {
            final File file = new File(models(), paths.optString(i));
            sizes.put(file.isFile() ? file.length() : -1L);
        }
        call.resolve(new JSObject().put("sizes", sizes));
    }

    @PluginMethod
    public void fetchModel(PluginCall call) {
        final String to = call.getString("to", "");
        final String url = call.getString("url", "");
        final String sha256 = call.getString("sha256", "");
        final long bytes = call.getData().optLong("bytes", -1L); // 小さな数は Integer で届くので getLong では読めない
        if (!to.matches("[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*") || to.contains("..") || !url.startsWith(MODELS_FROM) || !sha256.matches("[0-9a-f]{64}") || bytes <= 0) {
            call.reject("モデルの一覧が正しくありません");
            return;
        }
        fetcher.execute(() -> {
            final File target = new File(models(), to);
            final File draft = new File(target.getPath() + ".part");
            try {
                final File folder = target.getParentFile();
                if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("置き場を作れません");
                if (!sha256.equals(download(url, draft, bytes))) throw new IOException("届いた中身が一覧と合いません");
                // 中身を照らし終えた物だけが、モデルの名前になる
                if (!draft.renameTo(target)) throw new IOException("置けませんでした");
                call.resolve();
            } catch (IOException | GeneralSecurityException | RuntimeException error) {
                draft.delete();
                call.reject("取り寄せられませんでした: " + error.getMessage(), error);
            }
        });
    }

    private File models() {
        return new File(getContext().getFilesDir(), "rittoku/models");
    }

    /** 書きながら数えて、SHA-256 を返す。大きさが違えば投げる */
    private static String download(String from, File file, long bytes) throws IOException, GeneralSecurityException {
        final HttpURLConnection connection = (HttpURLConnection) new URL(from).openConnection();
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(60_000);
        try {
            final int status = connection.getResponseCode();
            if (status != 200) throw new IOException("HTTP " + status);
            if (!"https".equals(connection.getURL().getProtocol())) throw new IOException("https ではありません");
            final MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long total = 0;
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                final byte[] buffer = new byte[64 * 1024];
                int n;
                while ((n = in.read(buffer)) > 0) {
                    total += n;
                    if (total > bytes) throw new IOException("大きすぎます");
                    digest.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                }
                out.getFD().sync();
            }
            if (total != bytes) throw new IOException("途中で切れました");
            final StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format("%02x", b));
            return hex.toString();
        } finally {
            connection.disconnect();
        }
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
        fetcher.shutdown();
    }
}
