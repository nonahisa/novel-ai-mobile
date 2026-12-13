package com.nonahisa.novelai;

import android.text.TextUtils;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * git の取得の本体（git-upload-pack への POST）を投げ、答えを一時のファイル（キャッシュの git-http/ の下）へ流して受ける口。
 *
 * CapacitorHttp は答えを丸ごと base64 の字にして橋を渡すので、2026-12-13 AQUOS で 34MB の pack を受けたとき
 * 「Failed to allocate a 47333664 byte allocation」（256MB の上限）で落ち、その OutOfMemoryError は JS へ返らず、
 * 取り寄せが止まったままになった（引継ぎ書 327章）。ここではメモリーに貯めず、64KB ずつファイルへ書く。
 * 失敗（OutOfMemoryError も）は必ず JS へ返す。失敗の番号（4xx・5xx）の答えも、ファイルへ書いて番号と一緒に返す。
 * JS は `gitHttp.ts` の `deviceGitStream` で 1MB ずつ読み、読み終えたら消す。
 */
@CapacitorPlugin(name = "GitHttp")
public class GitHttpPlugin extends Plugin {

    @PluginMethod
    public void post(PluginCall call) {
        final String url = call.getString("url");
        final JSObject headers = call.getObject("headers", new JSObject());
        final String data = call.getString("data", "");
        final int connectTimeout = call.getInt("connectTimeout", 30000);
        final int readTimeout = call.getInt("readTimeout", 120000);
        if (url == null || url.isEmpty()) {
            call.reject("url がありません");
            return;
        }
        new Thread(() -> {
            File dir = new File(getContext().getCacheDir(), "git-http");
            File out = new File(dir, UUID.randomUUID().toString() + ".bin");
            HttpURLConnection connection = null;
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) throw new java.io.IOException("一時の置き場を作れません");
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(connectTimeout);
                connection.setReadTimeout(readTimeout);
                connection.setInstanceFollowRedirects(true);
                connection.setDoOutput(true);
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    connection.setRequestProperty(key, headers.getString(key));
                }
                // 送るのは「この版が欲しい」という ASCII の行だけ（gitHttp.ts の asciiBody）
                byte[] body = data.getBytes(StandardCharsets.ISO_8859_1);
                connection.setFixedLengthStreamingMode(body.length);
                try (OutputStream sending = connection.getOutputStream()) {
                    sending.write(body);
                }
                int status = connection.getResponseCode();
                InputStream receiving = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                long size = 0;
                try (OutputStream file = new FileOutputStream(out)) {
                    if (receiving != null) {
                        try (InputStream in = receiving) {
                            byte[] buffer = new byte[64 * 1024];
                            int read;
                            while ((read = in.read(buffer)) > 0) {
                                file.write(buffer, 0, read);
                                size += read;
                            }
                        }
                    }
                }
                JSObject answerHeaders = new JSObject();
                for (Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
                    if (entry.getKey() == null || entry.getValue() == null || entry.getValue().isEmpty()) continue;
                    answerHeaders.put(entry.getKey(), TextUtils.join(", ", entry.getValue()));
                }
                JSObject answer = new JSObject();
                answer.put("status", status);
                answer.put("url", connection.getURL().toString());
                answer.put("headers", answerHeaders);
                answer.put("path", "git-http/" + out.getName());
                answer.put("size", size);
                call.resolve(answer);
            } catch (Throwable error) {
                // OutOfMemoryError（Error）も拾って返す。返さないと JS の取り寄せが止まったままになる
                //noinspection ResultOfMethodCallIgnored
                out.delete();
                String message = error.getMessage();
                call.reject(message != null ? error.getClass().getSimpleName() + ": " + message : error.toString());
            } finally {
                if (connection != null) connection.disconnect();
            }
        }).start();
    }
}
