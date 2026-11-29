# ローカルLLM をモバイル版から使う手順（パソコンの側）

パソコンの Ollama（または LM Studio）を、モバイル版から Tailscale の https の住所で呼べるようにする手順です。パソコンでは最初に1回だけ行います。2026-11-29 作者の答え「https にする（パソコンで tailscale serve を1回）」による手順です（引継ぎ書 217章）。

モバイル版は、Tailscale の住所（`https://〜.ts.net`）にしか送りません。Tailscale の中の通信は暗号化されていて、同じアカウントにつないだ端末どうしでしか届きません。

## 先にそろっていること

- パソコンに Ollama（または LM Studio）が入っていて、モデルを1つ以上取り込んである
- パソコンとスマホ（iPad）の両方に Tailscale が入っていて、同じアカウントでつないである

## 1. Tailscale で https を使えるようにする（1回だけ）

1. パソコンのブラウザで `https://login.tailscale.com/admin/dns` を開き、Tailscale にログインします。
2. 「DNS」の画面の「MagicDNS」が「Enabled」になっているか見ます。なっていなければ［Enable MagicDNS］を押します。
3. 同じ画面を下へ送り、「HTTPS Certificates」の［Enable HTTPS］を押します。確かめの窓が出たら［Enable］を押します。

## 2. Ollama を https で出す（Ollama を使うとき）

1. パソコンのキーボードで Windows キーを押し、「PowerShell」と打って［Windows PowerShell］を開きます。
2. 次の1行を貼り付けて Enter を押します。

```powershell
tailscale serve --bg 11434
```

3. `https://<パソコンの名前>.<tailnet の名前>.ts.net` の形の住所が出ます。この住所を写しておきます（モバイル版で使います）。

`--bg` を付けると、PowerShell を閉じても、パソコンを入れ直しても出し続けます。いま出しているものは `tailscale serve status` で見られます。止め方は、初めて通すときに説明書で確かめてここへ書きます。

## 3. LM Studio を https で出す（LM Studio を使うとき）

1. LM Studio を開き、サーバーを動かします（既定の港は 1234。画面の場所は LM Studio の版で違うので、初めて通すときにここへ書き足します）。
2. PowerShell を開き、次の1行を貼り付けて Enter を押します（Ollama と同じパソコンで両方出すとき、LM Studio は 8443 の港にします）。

```powershell
tailscale serve --bg --https=8443 1234
```

3. 出た住所（`https://〜.ts.net:8443`）を写しておきます。

## 4. モバイル版に登録する

1. モバイル版の下のタブの［ほか］を押し、「設定」の欄の［AI］を押します。
2. 「ローカルLLM」の欄の［パソコンの登録］を押します。
3. 「パソコンの住所」に、2 か 3 で写した住所を貼り付けて［次へ］を押します。
4. ［Ollama］か［LM Studio］を押します。
5. 「つながりました（モデル N個）」と出たら［登録］を押します。「つながりませんでした」と出たら、パソコンと Tailscale がついているか、住所が合っているかを見直します。

## 確かめた資料

- Tailscale の serve の使い方：<https://tailscale.com/docs/reference/tailscale-cli/serve>（港の番号だけを渡す形・`--bg`・`--https`）
- Tailscale Serve の例：<https://tailscale.com/kb/1313/serve-examples/>
- まだ実機で通していない（Ollama の 11434 を serve で出したときに、モバイル版の確かめが通るか）。初めて作者さんが通すときに、結果をこの手順へ書き足す
