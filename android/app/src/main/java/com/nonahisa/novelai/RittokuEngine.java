package com.nonahisa.novelai;

import java.nio.charset.StandardCharsets;

/** 変換のエンジンの口（`native/rittoku`）。1行の JSON を渡すと、1行の JSON が返る。待たせるので、画面のスレッドからは呼ばない */
final class RittokuEngine {

    private static Boolean loaded;

    private RittokuEngine() {}

    /** エンジンの入っていない組み立て・合わない端末（arm64 でない）では false */
    static synchronized boolean available() {
        if (loaded == null) {
            try {
                System.loadLibrary("novelai_rittoku");
                loaded = true;
            } catch (UnsatisfiedLinkError error) {
                loaded = false;
            }
        }
        return loaded;
    }

    static String ask(String line) {
        final byte[] answer = call(line.getBytes(StandardCharsets.UTF_8));
        return answer == null ? "{\"error\":\"エンジンが答えませんでした\"}" : new String(answer, StandardCharsets.UTF_8);
    }

    private static native byte[] call(byte[] line);
}
