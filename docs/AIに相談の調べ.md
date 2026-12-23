# 「AIに相談」の調べ（統合 v1.26.1 を読んだ。2026-12-23）

作る側の覚え。作者が読む案は `AIに相談の案.md`。場所はどれも `node_modules/novel-ai-assistant/src/` の下。**読んだだけで、動かしてはいない。**

## 1. 本体の相談は、何を AI に渡しているか

| 渡す物 | どこで組むか | 量 |
|---|---|---|
| 開いている画面（選んだ所があればそこだけ、無ければカーソルの前後） | `core/chatContext.ts` の `buildExcerpt`（呼ぶのは `features/workChatPanel.ts:4956`） | 4,000字まで（`workChatPanel.ts:337`） |
| 作品の全体像（話の一覧・紹介文と各話あらすじ・プロット） | `core/chatFileRequest.ts` の `formatChatOverview` | 文書1つに 2,000字まで、話の一覧は40話まで |
| 登場人物の名前 | `core/workChatMaterials.ts` の `characterNamesBlock` | 60人まで |
| 質問に近い場面（本文・設定資料・あらすじから探す） | `workChatPanel.ts:4997` の `findRelated` | 8,000字まで（`workChatPanel.ts:345`） |
| これまでのやり取り | `workChatPanel.ts:2274` | 新しいほうから12発言（`core/workChatMaterials.ts:42`）。字数の上限は無い |
| 操作の目次・よくある質問 | `core/featureGuide.ts`・`core/helpMaterials.ts` | 使い方を訊かれた回だけ |
| 作者の方針・書き方・読者像 | `workChatPanel.ts` の `buildSystemPrompt` | 診断した作者だけ |

- 頼みの文は `prompts/workChat.ts:693` の `buildWorkChatPrompt`。材料は【画面の内容】【この作品の材料】などの見出しで分ける
- 1回の相談で AI を**最大3回**呼ぶ：質問を検索の語に直す（`workChatPanel.ts:5065`）・答える・AI が見たいファイルを読んで聞き直す（同 2372。1回だけ）

## 2. 長い本文・履歴・守り・答えの扱い

- **長い本文**：前後を切り取るだけで、要約はしない。切ったことを AI に伝える（「長いため一部だけを抜き出しています」）
- **履歴**：画面の部品が覚えているだけ（`workChatPanel.ts:593`）。閉じると消える。記録は別に `.aiwriter/logs/chat.md`（`core/chatLog.ts`。GitHub へは送らない）。失敗した問いは履歴に積まない（同 2420 は答えが取れたあと）
- **本文の守り**：本文は書き込みの宛先に無い（`core/chatEdit.ts:89-93` の `manuscript_not_allowed`）。ただし**プロット・紹介文・あらすじには、頼むと確認なしで書き込む**（取り消しはできる。`workChatPanel.ts:3382`）
- **答え**：決まった形（`WORK_CHAT_SCHEMA`）で受け、`parseWorkChatAnswer`（`prompts/workChat.ts:983`）で読む。途中で切れた答えも閉じて見せる（`salvaged`）。形の崩れたものは見せない
- **材料の中の文を指示として扱わせない一文は、見つからなかった。** 囲いは見出しだけ

## 3. そのまま借りるもの（vscode に頼らない）

- `core/chatContext.ts` の `buildExcerpt`
- もう借りているもの：`trimPlotForDeviation`・`nearbyDeviationSynopses`・`blankMemoLines`・`expandNameVariants`・Ollama と LM Studio の頼みの部品

## 4. 借りられず、モバイル版の側で書くもの

| 物 | 訳 |
|---|---|
| 頼みの文の並べ方（`buildWorkChatPrompt`）と揺らし（`WORK_CHAT_TEMPERATURE`） | 動かすだけなら vscode は要らないが、読む先（`core/writerProfileStore.ts`）が vscode の型を使い、型検査で落ちる。同じ文を組む関数を置き、試験で本体と照らす |
| システムの指示（`buildWorkChatSystemPrompt`） | 設定への書き込み・機能の起動・ファイルの聞き直し・パソコンのメニューの道順が入っている。モバイル版には無いので、そのまま送ると、していない書き込みを「しました」と答えかねない |
| 決まった形の答え（`WORK_CHAT_SCHEMA`） | 使うのは返事の文だけ。Claude では上限を超えていて、断られてから送り直す形（スキーマの中の注記） |
| 作品の全体像（`formatChatOverview`） | 「全文が要るなら needFiles で求めてください」が文に入る。モバイル版は聞き直しをしない |
| 履歴の数（`WORK_CHAT_HISTORY_TURNS`） | 定数1つのために56ファイルを引く。同じ値を置き、試験で本体と照らす |
| 流れ・履歴の置き場・検索（`features/`・`core/chatLog.ts`） | vscode に頼る |

## 5. 画面を作るときにつなぐ物（まだつないでいない）

- 使う AI：`aiAssignment.ts` の割り当て（本体の相談は `chat`）・`aiChoose.ts`。口は `consultCallers.ts` の `replyCallerFor`
- 灰色と訳：`aiReach.ts` の `AiAction` に足す。料金の確かめ：`paidConfirm.ts`。裏に回ったとき：`backgroundWork.ts`
- 手元の AI は、送る量がモデルの文脈に入りきらないと断る。`planConsult` は文脈の長さを見ないので、上限いっぱいの相談は 32,768 のモデルでも断られる。訳の文が勧めるのはモデルの変更だけなので、送る物を減らす道も画面で示す
- 控え（`consultHistory.ts`）は、作品を外す・フォルダーの名前を変えるのに付いていかない（`workRemove.ts`・`workRename.ts` につなぐ）

## 6. 本体へ頼むと助かるもの（急がない）

- `prompts/workChat.ts` を、vscode の型に届かずに読める形にする（`core/writerProfileStore.ts` への型の道を切る）
- システムの指示のうち、原則と答え方だけを取り出せる口（いまは写しになる）
- 材料の中の文を指示として扱わせない一文（モバイル版では足した。本体にも要るかを見てもらう）
