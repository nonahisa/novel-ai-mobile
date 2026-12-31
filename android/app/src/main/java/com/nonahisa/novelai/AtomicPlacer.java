package com.nonahisa.novelai;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * 在るファイルを1手で置き換える・消すときの、確かめの順（{@link AtomicFilePlugin} の中身。端末の無い所で試験できるように分けた）。
 *
 * 在るか・中身が読んだときのままか（expected）は、**記憶域へ書き切ったあと、動く直前に**見る。書き切りは長く止まることがあり、先に見ると、
 * そのあいだに書かれた新しい字を古い字で上書きする（引継ぎ書 404章）。
 */
final class AtomicPlacer {

    /** 断った訳。code は JavaScript の側が見分ける（`capacitorFileStore.ts`）。訳が無いものは null */
    static final class Refused extends Exception {

        final String code;

        Refused(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    /** 名前を1手で替える口（端末は rename(2)） */
    interface Renamer {
        void rename(File from, File to) throws IOException;
    }

    static final String CHANGED = "CHANGED";
    static final String MISSING = "MISSING";

    private AtomicPlacer() {}

    /** この口どうしは1つずつ（照らしてから動くまでに、別の呼び出しを挟まない） */
    static synchronized void replace(File source, File target, String wanted, boolean sync, String expected, Renamer renamer)
        throws IOException, Refused {
        // 無い一時ファイルを "rw" で開くと、空のファイルができてしまい、それで原稿を置き換える
        if (!source.isFile()) throw new Refused(null, "書いた一時ファイルがありません");
        // 中身を記憶域へ書き切ってから名前を変える（電源が切れたとき、名前だけが先に替わって空にならないように）
        if (sync) {
            try (RandomAccessFile file = new RandomAccessFile(source, "rw")) {
                file.getFD().sync();
            }
        }
        // 無い物は作り直さない（外で消された話を、保存で生き返らせない）
        if ("exists".equals(wanted) && !target.isFile()) throw new Refused(MISSING, "置き先のファイルがありません");
        // 作るときは、在る物に重ねない
        if ("missing".equals(wanted) && target.exists()) throw new Refused(null, "同じ名前のファイルがすでにあります");
        if (expected != null && !expected.equals(sha256(target))) throw new Refused(CHANGED, "置き先の中身が、読んだあとで変わっています");
        renamer.rename(source, target);
    }

    static synchronized void remove(File target, String expected) throws IOException, Refused {
        if (!target.isFile()) throw new Refused(MISSING, "消すファイルがありません");
        if (!expected.equals(sha256(target))) throw new Refused(CHANGED, "消すファイルの中身が、読んだあとで変わっています");
        if (!target.delete()) throw new IOException("消せませんでした");
    }

    static String sha256(File file) throws IOException {
        final MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new IOException(error);
        }
        try (InputStream in = new FileInputStream(file)) {
            final byte[] part = new byte[64 * 1024];
            for (int read = in.read(part); read >= 0; read = in.read(part)) digest.update(part, 0, read);
        }
        final StringBuilder hex = new StringBuilder(64);
        for (final byte one : digest.digest()) {
            hex.append(Character.forDigit((one >> 4) & 0xf, 16)).append(Character.forDigit(one & 0xf, 16));
        }
        return hex.toString();
    }
}
