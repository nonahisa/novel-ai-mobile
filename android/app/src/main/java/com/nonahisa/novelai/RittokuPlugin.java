package com.nonahisa.novelai;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * かな漢字変換のエンジン（Rittoku IME）を、アプリの中で動かす口（`src/platform/rittoku.ts`。設計書 5.8）。
 * 頼みは1本のスレッドで順に答える。置き場は画面の側に決めさせず、ここで決める：
 * モデルは files/rittoku/models、エンジンが書く所は noBackupFilesDir（機械の番号が、引っ越しやバックアップで別の端末へ写らないように）
 */
@CapacitorPlugin(name = "Rittoku")
public class RittokuPlugin extends Plugin {

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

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
                    request.put("models", new File(getContext().getFilesDir(), "rittoku/models").getPath());
                    request.put("work", new File(getContext().getNoBackupFilesDir(), "rittoku").getPath());
                }
                call.resolve(new JSObject().put("answer", RittokuEngine.ask(request.toString())));
            } catch (JSONException | RuntimeException error) {
                call.reject("変換を頼めませんでした: " + error.getMessage(), error);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
    }
}
