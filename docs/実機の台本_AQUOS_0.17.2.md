# AQUOS：0.17.2・ビルド 374 の上書きと確かめ

main の `d362fde` をそのまま組んだ物。**始めるのは、母艦から番が来てから**（作者の「入れてよい」は D0341。0.17.2 の1回分）。

守ることは [端末の入れ替えの手順](端末の入れ替えの手順.md) と同じ：上書きだけ・アプリもデータも消さない・`-d` を付けない・`works` は見るのと写すだけ・試しは `_確認用` だけ・作品の名前と写しはリポジトリの外・報告は数だけ。

**いま AQUOS に入っているのは 0.13.1・359 の見込み**（2027-01-01 の昼に、0.13.0・351 の上から 359 を入れた。417章）。始めに番号を見て、351 でも 359 でもなければ止める。

## 1. 入れる前（Git Bash）

```bash
export MSYS_NO_PATHCONV=1
S=SX3LHMB3C1201845; P=com.nonahisa.novelai; B="$USERPROFILE/Documents/novelai-device-backup"; OUT="$B/aquos-$(date +%Y%m%d-%H%M)"
APK="$B/apk/novelai-0.17.2-374-d362fde-debug.apk"
mkdir -p "$OUT"
sha256sum "$APK" | cut -c1-8            # 606b9e39
adb -s $S shell dumpsys package $P | grep -E "versionName|versionCode"   # 0.13.1・359
adb -s $S shell am force-stop $P
list(){ adb -s $S shell "run-as $P find files/works -type f -exec sha256sum {} +" | tr -d '\r' | sort -k2; }
list > "$OUT/before.txt"; adb -s $S shell "run-as $P ls files/works" > "$OUT/works-before.txt"
adb -s $S exec-out run-as $P tar cf - files/works > "$OUT/works.tar"
wc -l < "$OUT/before.txt"; tar --force-local -tf "$OUT/works.tar" | grep -vc '/$'   # この2つが同じ
wc -l < "$OUT/works-before.txt"
adb -s $S shell "run-as $P find files/works -name '.tmp-*'" | wc -l     # 前回は 0
python scripts/count-half-works.py "$(cygpath -m "$OUT/works.tar")"     # 「入れてよい」
```

前後で見る数は4つ：**いちばん上のフォルダーの数・ファイルの数・1つずつの中身の照らし（sha256）・`.tmp-` の数**。前回の終わりは、フォルダー 5・ファイル 4,647。作者がそのあと書いていれば変わる。

## 2. 上書きと、起こす前の照らし

```bash
adb -s $S install -r "$APK"
list > "$OUT/after.txt"; adb -s $S shell "run-as $P ls files/works" > "$OUT/works-after.txt"
cmp "$OUT/before.txt" "$OUT/after.txt" && cmp "$OUT/works-before.txt" "$OUT/works-after.txt" && echo 同じ
adb -s $S shell dumpsys package $P | grep -E "versionName|versionCode"   # 0.17.2・374
```

「同じ」なら起こす。起こすと自動の受信が動くので、照らすのは起こす前まで。

## 3. 起こして、こちらで見ること

この APK は画面の調べ口を閉じてあるので、押す所と文は写真で見る（作品の名前が写った写真は、使い終わったら消す）。

1. ［作品］の一覧に、作品が前と同じ数だけ並ぶ。［ほか］の上の行が「モバイル版 0.17.2」
2. `_確認用` の作品で、1字足して確定し、すぐホームへ回して落とし、開き直す。字が残り、変わった本文がその話だけ
3. 漢字変換：アプリのキーボードが出て、漢字の候補が並ぶ（エミュレーターでは変換の部品が動かないので、ここでだけ見られる）
4. ［ほか］→［障害報告用の記録］→［記録の作成］→［Discord で報告］を押し、記録を置いておく（作者の試し【1】で使う。Discord は開かない）
5. 終わりに `.tmp-` の数が増えていない

## 4. うまくいかないとき

- **断られた**（署名・番号）：消して入れ直さない。前のアプリと作品はそのまま残る。止めて母艦へ
- **前後が「同じ」にならない**：起こさずに止めて母艦へ。中身は `works.tar` にある。端末へ書き戻すのは、作者に訊いてから
- **起きない・作品が開かない**：アプリもデータも消さない。前の中身（`52b6926`）を、その時点の main の次のビルド番号で組み、もう一度上書きする（番号の下がる上書きは断られる）。作品には触れない
- **「前の保存が途中で止まって無くなっていたファイルを…」の窓が出た**：閉じる前に写真を撮り、名前は作者にだけ伝える

## エミュレーターの結果（2027-01-01、Android 16。調べ口だけを開けた同じコミットのビルド）

- 署名は 351・359 と同じ、番号は 374 で上がる。求める権限も 359 と同じ
- **359 → 374**・**351 → 374** のどちらも、作り物の作品の93ファイルが、上書きの前後でも起こしたあとでも同じ。作品の一覧・端末の設定・`.tmp-` 0 も同じ（作り物は作品2つ。AQUOS の量では見ていない）
- 359 から上げた形で：アプリのキーボードの設定が残り、かなを打って確定 → ホームへ回して落とす → 開き直す、で字が残った。変わった本文はその話だけ
- 見ていない：漢字の変換（PC のエミュレーターでは部品が動かない）・GitHub との同期（サインインが要る）
