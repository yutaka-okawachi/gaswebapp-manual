# 管理者ブラウザの解析・検索記録除外

管理者モードはブラウザごとに設定する．以下を開くとGA4解析・検索通知・検索履歴送信を抑止する．

https://yutaka-okawachi.github.io/gaswebapp-manual/index.html?admin=1

表示は「管理者モード：計測・検索記録 OFF」になる．解除は同じブラウザで次を開く．

https://yutaka-okawachi.github.io/gaswebapp-manual/index.html?admin=0

ブラウザーに設定を保存できない場合も，`?admin=1` を付けて開いたページでは計測・検索記録を止める．バッジに「このページのみ」と表示されたときは，別ページでも記録を止めるにはそのページのURLに `admin=1` を付けて開く．

[schleppen の用語別URL](https://yutaka-okawachi.github.io/gaswebapp-manual/mahler-search-app/terms/schleppen.html?admin=1)でも右下の表示を確認する．管理者モードでは見出しが開いても `dictionary_term_open` を送らず，[Web検索から直接開かれた用語](DASHBOARD_GUIDE.md#web-term-entries)にも加算しない．

保守用の未登録語候補を自動記帳する処理は廃止した．candidate_observeパラメータは使わない．必要な語は検索画面の文字選択でコピーし，スプレッドシートの「日常保守 → 用語を調べて登録・編集」へ入力する．[操作手順](DAILY_MAINTENANCE.md)を参照．
