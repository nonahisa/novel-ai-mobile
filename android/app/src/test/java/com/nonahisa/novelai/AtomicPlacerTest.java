package com.nonahisa.novelai;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** 置き換え・消去の照らし（引継ぎ書 404章）。本物のファイルで見る。名前を替える口だけ、パソコンの1手の置き換えにする */
public class AtomicPlacerTest {

    @Rule
    public final TemporaryFolder folder = new TemporaryFolder();

    private static final AtomicPlacer.Renamer RENAME = (from, to) ->
        Files.move(from.toPath(), to.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    private static final AtomicPlacer.Syncer SYNC = (file) -> {};
    private File target;

    @Before
    public void setUp() throws IOException {
        target = file("第1話.txt", "元の字");
    }

    private File file(String name, String text) throws IOException {
        final File made = new File(folder.getRoot(), name);
        Files.write(made.toPath(), text.getBytes(StandardCharsets.UTF_8));
        return made;
    }

    private static String read(File file) throws IOException {
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    private interface Work {
        void run() throws Exception;
    }

    private static String refusedCode(Work work) throws Exception {
        try {
            work.run();
        } catch (AtomicPlacer.Refused refused) {
            return String.valueOf(refused.code);
        }
        fail("断らなかった");
        return "";
    }

    @Test
    public void 中身の名前は決まった値() throws Exception {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", AtomicPlacer.sha256(file("abc", "abc")));
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", AtomicPlacer.sha256(file("空", "")));
    }

    @Test
    public void 読んだときのままなら置き換える() throws Exception {
        final File temp = file("tmp", "新しい字");
        AtomicPlacer.replace(temp, target, "exists", SYNC, AtomicPlacer.sha256(target), RENAME);
        assertEquals("新しい字", read(target));
        assertFalse(temp.exists());
    }

    @Test
    public void 読んだあとで変わっていたら触らない() throws Exception {
        final String before = AtomicPlacer.sha256(target);
        file("第1話.txt", "外で書いた字");
        final File temp = file("tmp", "古い字");
        assertEquals("CHANGED", refusedCode(() -> AtomicPlacer.replace(temp, target, "exists", SYNC, before, RENAME)));
        assertEquals("CHANGED", refusedCode(() -> AtomicPlacer.remove(target, before)));
        assertEquals("外で書いた字", read(target));
    }

    /** 書き切りは長く止まりうる。そのあいだに変わった・消えた物を、古い字で上書き・作り直ししない */
    @Test
    public void 書き切りのあいだに変わっても触らない() throws Exception {
        final String before = AtomicPlacer.sha256(target);
        final File temp = file("tmp", "古い字");
        assertEquals("CHANGED", refusedCode(() ->
            AtomicPlacer.replace(temp, target, "exists", (file) -> file("第1話.txt", "新しい字"), before, RENAME)));
        assertEquals("新しい字", read(target));
        assertEquals("MISSING", refusedCode(() ->
            AtomicPlacer.replace(temp, target, "exists", (file) -> assertTrue(target.delete()), before, RENAME)));
        assertFalse(target.exists());
    }

    @Test
    public void 無い物は作り直さず_在る物には重ねない() throws Exception {
        final File temp = file("tmp", "字");
        final File gone = new File(folder.getRoot(), "無い.txt");
        assertEquals("MISSING", refusedCode(() -> AtomicPlacer.replace(temp, gone, "exists", null, null, RENAME)));
        assertEquals("MISSING", refusedCode(() -> AtomicPlacer.remove(gone, "")));
        assertEquals("null", refusedCode(() -> AtomicPlacer.replace(temp, target, "missing", null, null, RENAME)));
        assertEquals("null", refusedCode(() -> AtomicPlacer.replace(gone, target, "exists", SYNC, null, RENAME)));
        assertFalse(gone.exists());
        assertEquals("元の字", read(target));
        AtomicPlacer.replace(temp, gone, "missing", SYNC, null, RENAME);
        assertEquals("字", read(gone));
    }

    @Test
    public void 変わっていなければ消す() throws Exception {
        AtomicPlacer.remove(target, AtomicPlacer.sha256(target));
        assertFalse(target.exists());
    }

    /** 8つの流れが同じファイルへ50回ずつ書き足す。書けた字が、抜けも巻き戻りもしない */
    @Test
    public void 重なって書いても字が抜けない() throws Exception {
        final ExecutorService pool = Executors.newFixedThreadPool(8);
        final List<Future<List<String>>> all = new ArrayList<>();
        for (int writer = 0; writer < 8; writer++) {
            final int name = writer;
            all.add(pool.submit((Callable<List<String>>) () -> {
                final List<String> written = new ArrayList<>();
                for (int n = 0; n < 50; n++) {
                    final String mark = "［" + name + "-" + n + "］";
                    while (true) {
                        // 読むのと置くのが重なると Windows は断ることがある。どちらも読み直しからやり直す
                        final File read = new File(folder.getRoot(), "read-" + name);
                        final File temp = new File(folder.getRoot(), "tmp-" + name);
                        try {
                            Files.copy(target.toPath(), read.toPath(), StandardCopyOption.REPLACE_EXISTING);
                            Files.write(temp.toPath(), (read(read) + mark).getBytes(StandardCharsets.UTF_8));
                            AtomicPlacer.replace(temp, target, "exists", null, AtomicPlacer.sha256(read), RENAME);
                            written.add(mark);
                            break;
                        } catch (AtomicPlacer.Refused refused) {
                            assertEquals("CHANGED", refused.code);
                        } catch (IOException busy) {
                            Thread.sleep(1);
                        }
                    }
                }
                return written;
            }));
        }
        final List<String> written = new ArrayList<>();
        for (final Future<List<String>> one : all) written.addAll(one.get());
        pool.shutdown();
        final String end = read(target);
        assertEquals(400, written.size());
        assertTrue(end.startsWith("元の字"));
        int length = "元の字".length();
        for (final String mark : written) {
            assertEquals(mark, end.indexOf(mark), end.lastIndexOf(mark));
            assertTrue(mark, end.contains(mark));
            length += mark.length();
        }
        assertEquals(length, end.length());
    }
}
