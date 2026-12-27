package com.nonahisa.novelai;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // アプリの中に置いた口（長い AI の処理を裏でも続ける。AiWorkPlugin）
        registerPlugin(AiWorkPlugin.class);
        // 新しい版を取り寄せて照らし、端末のインストーラーへ渡す口（AppUpdatePlugin。引継ぎ書 156章）
        registerPlugin(AppUpdatePlugin.class);
        // 端末の読み上げ（TextToSpeech）で原稿を読む口（ReadAloudPlugin。本体の設計書 6.42）
        registerPlugin(ReadAloudPlugin.class);
        // git の取得の答え（pack）を一時のファイルへ流して受ける口（GitHttpPlugin。引継ぎ書 327章）
        registerPlugin(GitHttpPlugin.class);
        // 保存で、在るファイルを1手で置き換える口（AtomicFilePlugin。引継ぎ書 360章）
        registerPlugin(AtomicFilePlugin.class);
        // かな漢字変換のエンジンの口（RittokuPlugin。設計書 5.8）
        registerPlugin(RittokuPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
