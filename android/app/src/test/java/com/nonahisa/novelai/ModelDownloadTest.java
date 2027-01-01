package com.nonahisa.novelai;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** モデルの取り寄せ。手元に立てた偽の配り口から落とす */
public class ModelDownloadTest {

    @Rule
    public final TemporaryFolder folder = new TemporaryFolder();

    private final byte[] body = new byte[300_000];
    private ServerSocket server;
    private File target;
    private String base;
    private String sha256;

    @Before
    public void start() throws Exception {
        for (int i = 0; i < body.length; i++) body[i] = (byte) (i * 31);
        final StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(body)) hex.append(String.format("%02x", b));
        sha256 = hex.toString();
        server = new ServerSocket(0, 0, InetAddress.getLoopbackAddress());
        base = "http://127.0.0.1:" + server.getLocalPort();
        final Thread thread = new Thread(this::serve);
        thread.setDaemon(true);
        thread.start();
        target = new File(folder.getRoot(), "Diphylleia/encoder.safetensors");
    }

    @After
    public void stop() throws IOException {
        server.close();
    }

    /** 偽の配り口。`/cut` は、長さを言ったのに途中で切る */
    private void serve() {
        while (!server.isClosed()) {
            try (Socket socket = server.accept()) {
                final BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                final String path = in.readLine().split(" ")[1];
                while (!in.readLine().isEmpty()) {
                    // 頼みの頭を読み終える
                }
                final OutputStream out = socket.getOutputStream();
                final boolean cut = path.equals("/cut");
                if (path.equals("/moved")) {
                    out.write(head("302 Found\r\nLocation: /whole", 0));
                } else if (cut || path.equals("/whole")) {
                    out.write(head("200 OK", body.length));
                    out.write(body, 0, cut ? 100_000 : body.length);
                } else {
                    out.write(head("404 Not Found", 0));
                }
                out.flush();
            } catch (IOException ignored) {
                // 受ける側が先に切った・止めた
            }
        }
    }

    private static byte[] head(String status, int length) {
        return ("HTTP/1.1 " + status + "\r\nContent-Length: " + length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII);
    }

    private void nothingPlaced() {
        assertFalse(target.exists());
        assertFalse(new File(target.getPath() + ".part").exists());
    }

    @Test
    public void 合えば置く_転送もたどる() throws Exception {
        ModelDownload.place(base + "/moved", target, body.length, sha256);
        assertArrayEquals(body, Files.readAllBytes(target.toPath()));
        assertFalse(new File(target.getPath() + ".part").exists());
    }

    @Test
    public void 途中で切れたら何も置かず_もう一度で置ける() throws Exception {
        assertThrows(IOException.class, () -> ModelDownload.place(base + "/cut", target, body.length, sha256));
        nothingPlaced();
        ModelDownload.place(base + "/whole", target, body.length, sha256);
        assertEquals(body.length, target.length());
    }

    @Test
    public void 中身か大きさが合わなければ置かない() {
        final String other = sha256.replace(sha256.charAt(0), sha256.charAt(0) == '0' ? '1' : '0');
        assertTrue(assertThrows(IOException.class, () -> ModelDownload.place(base + "/whole", target, body.length, other)).getMessage().contains("合いません"));
        assertThrows(IOException.class, () -> ModelDownload.place(base + "/whole", target, body.length - 1, sha256));
        assertThrows(IOException.class, () -> ModelDownload.place(base + "/nothing", target, body.length, sha256));
        nothingPlaced();
    }

    @Test
    public void 前からある物は_失敗しても消さない() throws Exception {
        ModelDownload.place(base + "/whole", target, body.length, sha256);
        assertThrows(IOException.class, () -> ModelDownload.place(base + "/cut", target, body.length, sha256));
        assertArrayEquals(body, Files.readAllBytes(target.toPath()));
    }
}
