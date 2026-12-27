package com.nonahisa.novelai;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;

/** 変換のモデルを1つ取り寄せて置く（`RittokuPlugin` から。端末の部品に頼らないので、試験は PC で走る） */
final class ModelDownload {

    private ModelDownload() {}

    /** 大きさと SHA-256 が合った物だけを `target` に置く。合わない・切れたときは、書きかけを消して投げる（前からある物には触れない） */
    static void place(String url, File target, long bytes, String sha256) throws IOException, GeneralSecurityException {
        final File folder = target.getParentFile();
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("置き場を作れません");
        final File draft = new File(target.getPath() + ".part");
        try {
            if (!sha256.equals(download(url, draft, bytes))) throw new IOException("届いた中身が一覧と合いません");
            if (!draft.renameTo(target)) throw new IOException("置けませんでした");
        } finally {
            draft.delete();
        }
    }

    /** 書きながら数えて、SHA-256 を返す。大きさが違えば投げる */
    private static String download(String from, File file, long bytes) throws IOException, GeneralSecurityException {
        final URL url = new URL(from);
        final HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(60_000);
        try {
            final int status = connection.getResponseCode();
            if (status != 200) throw new IOException("HTTP " + status);
            // 転送をたどった先でも、暗号の無い道へ落ちない
            if (!url.getProtocol().equals(connection.getURL().getProtocol())) throw new IOException("https ではありません");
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
}
