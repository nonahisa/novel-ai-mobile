# AQUOS：試しのビルド 0.13.1・359 の上書きと、保存・消去の確かめ

378・379・381・385〜387 を合わせた試し用（PR 388。マージしない）。いま入っている 0.13.0・351 へ上書きする。**始めるのは、母艦の合図が来てから。それまで端末には触らない（画面もつけない）。**

守ることは `端末の入れ替えの手順.md` と同じ：上書きだけ・アプリもデータも消さない・`works` は見るのと写すだけ・試しは `_確認用` だけ・作品の名前と写しはリポジトリの外・報告は数だけ。命令は全部 `-s` で AQUOS を名指しする。

## 1. 入れる前の控えと照らし（Git Bash）

```bash
export MSYS_NO_PATHCONV=1
S=SX3LHMB3C1201845; P=com.nonahisa.novelai; B="$USERPROFILE/Documents/novelai-device-backup"; OUT="$B/aquos-$(date +%Y%m%d-%H%M)"
APK="$B/apk/novelai-0.13.1-359-52b6926-debug.apk"
mkdir -p "$OUT"
sha256sum "$APK" | cut -c1-8            # 443d79b8
adb -s $S shell dumpsys package $P | grep -E "versionName|versionCode"   # 0.13.0・351
adb -s $S shell am force-stop $P
list(){ adb -s $S shell "run-as $P find files/works -type f -exec sha256sum {} +" | tr -d '\r' | sort -k2; }
list > "$OUT/before.txt"; adb -s $S shell "run-as $P ls files/works" > "$OUT/works-before.txt"
adb -s $S exec-out run-as $P tar cf - files/works > "$OUT/works.tar"
wc -l < "$OUT/before.txt"; tar tf "$OUT/works.tar" | grep -vc '/$'       # この2つが同じ
adb -s $S shell "run-as $P find files/works -name '.tmp-*'" | wc -l        # 数を控える
python scripts/count-half-works.py "$(cygpath -m "$OUT/works.tar")"        # 「入れてよい」
```

番号・数・「入れてよい」のどれかが違えば、入れずに止めて母艦へ。

## 2. 上書きと、起こす前の照らし

```bash
adb -s $S install -r "$APK"
list > "$OUT/after.txt"; adb -s $S shell "run-as $P ls files/works" > "$OUT/works-after.txt"
cmp "$OUT/before.txt" "$OUT/after.txt" && cmp "$OUT/works-before.txt" "$OUT/works-after.txt" && echo 同じ
```

「同じ」と出なければ、起こさずに止めて母艦へ。断られたときも、消して入れ直さない。

## 3. 起こして、`_確認用` の作品で3つの操作

起こすと自動の受信が動くので、本物の作品の `.git` などは変わりうる。3つの操作の前後で、**操作した話のほかの本文が変わっていないか**を見る。

```bash
texts(){ list | grep -v "/\.git/\|novelai-recovery\|/\.aiwriter/"; }
```

起こして受信が落ち着いてから `texts > "$OUT/ops0.txt"`。操作を1つ済ませるごとに撮り直し、1つ前と `diff` する。画面を見て、開いているのが `_確認用` の作品だと確かめてから打つ。

1. **保存**：話を開いて1字足し、確定する →「保存済み」になる。次に、もう1字足して確定し、すぐホームへ回す → 3秒待って落とし、開き直す。どちらの字も残っている。`diff` に出るのはその話だけ
2. **話の名前の変更**：話の一覧で長押し →［名前の変更］→ 名前の後ろに語を足す →［名前の変更］。`diff` は、ハッシュが同じまま名前だけが替わった1件（前の名前が消え、新しい名前が増える）。終わったら元の名前へ戻す
3. **消去**：話を1つだけ消すボタンは無い。画面から原稿を消すのは、2の「前の名前を消す」と、同期で「あちらが消した話」を受けるときだけ。2で前の名前が残っていないことを見れば、同じ口を通ったことになる。同期の分は、GitHub の `mobile-sync-kakuninyou` で話を1つ消してから受信する（端末のほかの作品を同期しない）

最後に `.tmp-` の数が、入れる前から増えていないのを見る。

止める条件：本物の作品の本文が1つでも変わった・`_確認用` の話が欠けた・「前の保存が途中で止まって無くなっていたファイルを、元の場所に戻しました」の窓が出た（閉じる前に写真。名前は作者にだけ）。

## 4. 済んだら

作者の手の試し5つは、このビルドのままできる。母艦へは、ファイルの数・前後が同じか・3つの操作の○×だけを送る。戻すときも、アプリを消さない（番号の下がる上書きは断られるので、直しは 360 より上で出す）。

## エミュレーターの結果（2027-01-01、Android 16、調べ口を開けた同じコミットのビルド）

- 351 → 359 の上書き：89ファイルの一覧と中身が前後で同じ。起こしたあとも原稿は同じ
- 保存：○。変換中に裏へ回して落とす 1回、確定のすぐあとに裏へ回して落とす 5回：字は全部残った
- 話の名前の変更：○。中身は同じまま、前の名前は残っていない。ほかの原稿は変わらない
- 端末の口を直に：合う置き換え・消去は通り、変わったあとの置き換え・消去は断って新しい字が残る。無い物は「無い」と断る
- `.tmp-` の残りは 0
- 見ていない：同期で「あちらが消した話」を受ける消去（サインインが要る）
