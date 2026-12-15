# ダッシュボードマニュアル

> この文書はダッシュボードの専門資料です。サイト全体の導入順は[マニュアル入口](README.md)、Windows共通設定は[PC移行](PC_MIGRATION_GUIDE.md)に集約しています。画面・入力検証・Sites公開は別repo、本repoは固定GAS APIとその契約・検証が担当です。

利用状況の確認、APIと画面の保守、Sites公開、新PCへの移行をまとめています。サイトの日常更新は[日常保守マニュアル](DEVELOPER_GUIDE.md)、共通環境の復元は[PC移行マニュアル](PC_MIGRATION_GUIDE.md)を参照してください。

## 1. 通常確認と更新・公開

管理者ダッシュボードは、ブラウザから同じSites内の `/api/dashboard` を読み込み、所有者限定のSitesサーバーが固定GAS APIへ認証付きPOSTを送ります。専用トークンはサーバーだけで使用し、ブラウザやURLに渡しません。保守対象は次の2つのリポジトリに分かれています。

| 対象 | リポジトリ | 主な正本 |
|---|---|---|
| 集計・JSON API | `gaswebapp-manual`（本リポジトリ） | `src/dashboard_analytics.js` |
| 表示・入力検証・Sites公開 | `sites-plugin-sites-openai-bundled` | `app/dashboard-data.ts`、`app/page.tsx`、`app/globals.css` |

<a id="web-term-entries"></a>

#### Web検索から直接開かれた用語

1. 画面上部で「全体」「日本語版」「英語版」と，直近7日・30日・90日・180日のいずれかを選びます．
2. 「02 どこから訪れたか」で「主な訪問元」の下を見ます．この欄には選択した期間が適用されます．上の訪問経路のグラフは直近12か月です．
3. Google・Bing・その他の訪問数と見出し語別の内訳を確認します．「全体」では日英の同じ用語をまとめます．最初に上位10件を表示し，続きがあれば最大50件まで開けます．合計には順位外の用語も含みます．現在の見出し語と照合できなかった訪問は合計に含め，件数を別記します．

例えば，Googleの自然検索から最初に `schleppen` の用語別URLへ入り，一覧でその項目が自動で開いたら，`schleppen` に1訪問を数えます．続けて `langsam` を開いても，そちらには加算しません．検索結果から一覧の先頭へ来て自分で項目を開いた場合も対象外です．

ここで分かるのは訪問先の見出し語です．Googleに入力された語句はSearch Consoleの「検索パフォーマンス」，サイト内の用語検索は「04 検索された用語」で確認します．GA4が自然検索と判定した訪問だけが対象です．広告やブックマークなど別の経路に分類された訪問，管理者モードでの確認は含みません．検索サービス側のクリック数とは差が出る場合があります．

2026年12月15日の計測開始前の訪問は復元できません．「まだ記録されていません」は該当する記録が0件です．「取得できませんでした」「まだ届いていません」は件数不明です．GA4の処理時間に加え，集計には最長15分のキャッシュがあります．

[IndexNowの受付件数](DEVELOPER_GUIDE.md#indexnow)は検索エンジンへ変更を知らせたURLの数です．通知の送信でGA4の訪問数が増えることはありません．

#### 認証方式の初回移行（公開前に必要）

GAS、Sites、秘密設定の本番反映は以下の順序で行います。画面からGASへ直接GETする旧版を残したままGASだけを先に更新すると、ダッシュボードの新規取得が失敗します。検索ページの検索処理は影響を受けません。

1. 管理用 `GAS_SECRET_TOKEN` と異なる、暗号学的にランダムな32文字以上の値を専用の `DASHBOARD_API_TOKEN` として用意します。同じ値をGASのスクリプトプロパティ、Sitesの非公開ランタイム設定、PCのGit対象外 `.env` に設定します。値をソース、`.openai/hosting.json`、公開マニュアル、チャット、URLへ記載しません。未設定・短すぎる値・管理用トークンの流用は拒否されます。
2. Sites側は `worker/index.ts` の `/api/dashboard`、サーバー専用 `app/dashboard-proxy.ts`、`app/page.tsx` の同一オリジン取得をまとめて更新します。今回の対応差分は [dashboard-sites-security.patch](../scripts/dashboard-sites-security.patch) です。適用元はSitesソース `53b50f142d2841bc1a261dc7e008b6d593d0ace3` です。別の版に適用するときは `git apply --check` と内容確認を先に行い、最新変更を上書きしません。
3. Sites側で `npm test` と `npx tsc --noEmit` を通します。既存の所有者限定アクセスを維持したまま、**Sitesを先に公開**します。新しいプロキシは旧GASにもPOSTできるため、GASを切り替えるまでの表示を維持できます。ただし旧GASの認証なしAPIは、この段階では閉じていません。
4. その後，公開する差分を確認し，`.\sync-data.ps1 -Mode Auto` でGAS・公開サイトを更新します．7・30・90・180日、全体・日本語・英語の取得、所有者の表示、Sitesへの匿名アクセス拒否、GASへのトークンなしGET/POSTの `UNAUTHORIZED` を確認します。
5. `DASHBOARD_API_TOKEN` 未設定では通常同期は公開前に停止します。`-Mode Check` は秘密設定や本番接続を必要とせず、ローカルの組み立て・テストだけを行います。Check成功は認証移行の本番完了を意味しません。

GASの `ContentService` はエラーでもHTTP 200を返すため、HTTPコードだけで認証成功を判定しません。GASの拒否応答は `error.code=UNAUTHORIZED`、`httpStatus=401` です。Sitesプロキシは未認証をHTTP 401、GAS取得・検証失敗をHTTP 502に変換し、上流の本文や例外情報を公開しません。GETのURLへトークンを書いてもGASは認証しません。

API契約の現在値は、`src/dashboard_analytics.js` の `DASHBOARD_SCHEMA_VERSION` と `scripts/dashboard-api-check.ps1` を基準にしてください。APIの `schemaVersion` がSites側の受け付ける範囲に含まれ、必須項目・件数・言語区分の契約が一致することを確認します。

#### 通常のデータ更新

シートだけを編集した日は，作業フォルダの差分を確認し，**`.\sync-data.ps1` または `02_RUN_SYNC.bat` を1回実行**します．日英の用語集・用語別URL・サイトマップの更新からPagesの公開確認までを行います．同期完了の表示を確認してください．ダッシュボードの再公開や集計開始の操作は不要です．

引数なしは `DataOnly` です．手動変更したサイトやGASも公開するときは，対象を確認して `.\sync-data.ps1 -Mode Auto` を使います．旧指定の `-Mode Data` は `Auto` と同じ扱いです．

検索数・閲覧数・実例クリック数・「実例を見る」の表示時間・訪問経路・継続利用はGA4 Data APIの集計です。スプレッドシートの「検索履歴」タブを編集しても、これらの利用状況集計は直接変更されません。「Notes」タブは検索語の訳語補完に利用され、変更内容は `mahler-search-app/data/dic_notes.json` と生成済み `mahler-search-app/dic.html` に反映されます。`dic.html` と `data/` は生成物なので、永続的な修正はスプレッドシートまたはGAS側の生成元へ入れてください。

「実例を見る」の表示時間は、用語集で作曲家名をクリックした時点から、遷移先で検索結果の描画が完了するまでを `dictionary_example_timing` イベントで計測します。ダッシュボードには選択期間内の全体平均、作曲家別平均、測定件数を表示します。公開前の実例結果表示には時間値がないため集計対象に含めず、管理者モード、URLの直接入力、コピーしたURLからの表示も測定対象外です。

集計結果は15分間キャッシュされます。更新直後に表示が変わらない場合は、すぐに再公開せず、キャッシュ時間をおいて再確認します。継続利用の `collecting` は対象期間が未完了であることを示す正常な表示です。

#### GAS APIを変更する場合

指標、対象ページ、JSONのキー、配列件数などを変えるときは、次を同じ変更単位でそろえます。

1. 本リポジトリの `src/dashboard_analytics.js` と `scripts/test-dashboard-analytics.js`
2. 本リポジトリの `scripts/dashboard-api-check.ps1`
3. Sitesリポジトリの `app/dashboard-data.ts`（型・入力検証）
4. Sitesリポジトリの `app/page.tsx`、必要に応じて `app/globals.css`
5. Sitesリポジトリの `worker/index.ts`、`app/dashboard-proxy.ts`、`tests/dashboard-proxy.test.mjs`、`tests/rendered-html.test.mjs`

必須キーの追加など、旧画面が新しい応答を安全に読めない変更では `schemaVersion` を上げます。GASだけを先に公開すると現行画面がエラーになる場合があるため、公開順序と互換性を事前に確認してください。

本リポジトリでの検証：

```powershell
node scripts/test-dashboard-analytics.js
node scripts/test-dashboard-term-entries.js
node --check src/dashboard_analytics.js
git diff --check
```

ダッシュボードの集計コード・GASソース・同期／認証関連コードに差分があるとき，前回公開コミットと安全に比較できないとき，ローカルの `.env` にある固定API URL・管理用／ダッシュボード用トークンが変わったとき，または前回の**実API検査成功**から7日以上経過したときは，通常同期で固定 Web アプリ URL の7・30・90・180日応答を検査します．Pages公開確認とAPI検査の成功日時は `.sync-state/state.json` に別々に記録し，検査省略時にはAPI成功日時を更新しません．このファイルと認証情報はGitへ登録しません．Git管理外のGASスクリプトプロパティ・Sitesのシークレット・GA4設定は自動検出できないため，それらを変更した場合は次の強制検査を行ってください．Sites経由の認証と所有者表示も別途確認します．`scripts/verify-dashboard.ps1` が `scripts/dashboard-api-check.ps1` の検査関数を呼び出します。トークンは環境変数または Git 対象外の `.env` の `DASHBOARD_API_TOKEN` から読み取ります。

```powershell
$gasWebAppUrl = Read-Host '既存の固定GAS WebアプリURL'
.\scripts\verify-dashboard.ps1 -BaseUrl $gasWebAppUrl
```

通常同期と同じ公開確認でAPI検査を**強制**する場合は，次のオプションも使えます．既存の`.env`やGASプロパティを書き換えず，API検査を実行します．

```powershell
.\sync-data.ps1 -VerifyDashboard
```

検査が失敗した場合は，Pages公開が済んでいても同期は未完了として保留されます．失敗したまま認証情報を再発行・上書きしないでください．7日ごとの再検査は問題の早期検出を目的とするもので，Git管理外の設定変更を即時に検出できる保証ではありません．

この再検査は全体（`language=all`）の4期間が対象です。日英の切替は所有者画面でも確認します。ローカルテストの成功だけで本番APIの更新済みとは判断しません。

Sitesリポジトリでの検証：

```powershell
npm test
npm run lint
npm run build
git diff --check
```

これらの `npm` コマンドは `package.json` があるSitesリポジトリで実行します。本リポジトリでは実行しません。

#### 画面だけを変更する場合

表示文言、グラフ、レイアウト、レスポンシブ表示だけの変更はSitesリポジトリで行います。API契約を変えない限り、GASの再デプロイや `sync-data.ps1` は不要です。PC・タブレット・スマートフォン相当の幅で、表の横スクロール、文字切れ、値が0または欠損の場合の表示も確認します。

#### Sitesへの公開

1. Sitesリポジトリの作業ツリーがクリーンであることを確認します。
2. テスト・lint・本番ビルドを通し、公開対象のコミットIDを記録します。
3. そのコミットを、`.openai/hosting.json` が設定されたリポジトリへpushします。
4. `.openai/hosting.json` の既存プロジェクトを再利用してSitesバージョンを保存・公開します。新しいSitesプロジェクトは作りません。
5. 公開したSitesバージョン、コミットID、GASの固定デプロイ、確認日時を作業記録へ残します。
6. 所有者で実データ表示を確認し、匿名アクセスがHTTP 401になることを確認します。アクセス設定は所有者限定のまま変更しません。

GAS APIの更新とSitesの公開は別作業です。どちらか一方の成功を、もう一方の更新確認として扱わないでください。


## 2. 新PC・継承時の準備

閲覧だけなら開発環境は不要です。引き継いだ公開URLを所有者アカウントで開き、7・30・90・180日と全体・日本語・英語を切り替えて実データを確認します。PCを替えただけではSites再公開やGAS再デプロイは不要です。

画面を保守する場合は次を行います。

1. 旧PCで画面用リポジトリの `git remote -v`、ブランチ、コミット、未送信の変更、Node.jsの版、公開URL、Sitesバージョンを記録します。私有リポジトリのURLやアカウント情報は公開マニュアルに記載しません。
2. `.openai/hosting.json` と、Git対象外の必要な設定を安全に保存します。既存Sitesプロジェクトへの接続情報を失わないようにします。
3. 新PCで[共通環境](PC_MIGRATION_GUIDE.md)を用意し、引き継いだ実際のリモートURLから画面用リポジトリを別フォルダへcloneします。フォルダ名だけからURLを推測しないでください。
4. `package.json` の指定とロックファイルに合わせて依存関係を復元します。`package-lock.json` があるnpm構成なら `npm ci` を実行します。
5. `.openai/hosting.json` が既存プロジェクトを指すことと、そのプロジェクトを管理できるアカウントで接続できることを確認します。欠落時は旧PC・バックアップから戻し、新規プロジェクトを作らないでください。
6. サーバー専用の `app/dashboard-proxy.ts` が参照する `GAS_API_URL` を既存の固定APIと照合します。ブラウザは同一オリジンの `/api/dashboard` を使い、GASへ直接接続しません。PCのユーザー名や保存場所を変えただけならURLを変えません。
7. 画面用フォルダで `npm test`、`npm run lint`、`npm run build` を実行し、ローカル表示を確認します。サイト側フォルダでこれらのnpmコマンドを実行しないでください。
8. 公開済みの所有者画面を確認します。変更を公開する場合だけ第1章の公開手順へ進みます。

担当者交代ではSitesの管理権限・所有者限定アクセス、画面用リポジトリ権限、GAS実行主体のGA4アクセス権を個別に確認します。一般公開へ切り替えて引き継ぎを代用しないでください。

## 3. 障害対応と記録

### 復元手順

* 問題発生時は、作業直前に記録したコミットと公開バージョンを基準に差分を確認してください。過去の特定コミットやSitesバージョン番号を恒久的な復元先にはしません。
* コードを戻す場合は、復元対象のコミットから確認用ブランチを作り、必要な差分だけを通常のコミットとして反映します。作業ツリー全体を消す `git reset --hard` は使用しません。
* ダッシュボードの公開を戻す場合は、Sitesの管理画面で所有者が直前の正常なバージョンを選び、内容と所有者限定設定を確認してから公開します。コードの復元とSitesの公開切替は別作業です。
* GASに問題がある場合は、固定Webアプリのデプロイを直前の正常なコードへ戻してAPI検査を行います。Sitesを戻しただけではGAS APIは戻りません。
* 用語データを戻す場合は `dic.html` や `data/` を直接修正せず、スプレッドシートまたはGASの生成元を修正して `sync-data.ps1` を再実行します。
* 固定GAS WebアプリURLを変更しない限り、ダッシュボード側の `GAS_API_URL` は変更しません。


公開作業では日付、両リポジトリのコミットID、GAS固定デプロイ、Sitesバージョン、API検査結果、所有者表示と匿名401の確認結果を記録します。

## 4. 計測とAPIの保守資料

ローカル実装では `schemaVersion` は **9** です。本番が同じ版かどうかは公開後のAPI検査で確認します。古いschemaVersion 1のJSON例は使用しません。

### 日本語版・英語版の切替（schemaVersion 9）

- APIの `language=all|ja|en` で表示対象を指定します。省略時は `all`、未知の値や文字列以外は `INVALID_LANGUAGE` です。Sites側の例は `/api/dashboard?period=30&language=en` です。GASには `api`、`period`、`language`、`dashboardToken` をJSON本文でPOSTします。認証確認を入力期間・言語の検証やキャッシュ参照より先に行います。用語別の自然検索集計は，schemaVersion 9の任意項目として追加しています．
- 閲覧、用語、作品、検索方法、実例表示、表示時間、都市は実際に利用したページの言語で分類します。端末やブラウザの言語、アクセス元の国から推定しません。言語情報のない過去イベントは全体集計に残し、日英どちらかへ推定配分しません。
- 訪問経路（02）は、そのセッションの `landingPage` を基準に分類します。継続利用（08）はユーザープロパティ `gmt_initial_language` を基準に分類し、別言語での再訪も含みます。
- `mahler-search-app/js/analytics.js` が、計測を許可された公開サイトで最初に開いた言語を端末に保存し、GA4の同名プロパティへ送信します。管理者端末、ローカルプレビュー、ストレージを利用できない端末では新しい分類を送りません。個人識別子や検索語を追加しません。
- GA4の管理 → カスタム定義で、名前「初回訪問言語」、範囲「ユーザー」、ユーザープロパティ `gmt_initial_language` を登録します。対象プロパティへ登録済みです。既存の登録は重複作成しません。
- 過去の初回言語は復元できません。初回日が2026年11月1日以降のコホートから言語別の継続利用を計測します。それより前は `unmeasured`（未計測）、対象月が終わっていなければ `collecting`（集計中）です。カスタム定義がAPIにまだ現れない場合は `availability: not_configured` と表示し、ゼロ人と扱いません。全体の継続利用は従来の履歴を維持します。
- 対象は主要11種類と補助2種類の計13種類の日英ページです。運用していない「訳出についての覚書」（`notes.html`）は集計・表示対象から除き、`privacy.html`・`license.html` は `group: auxiliary` として画面のチェック欄で追加表示します。
- 月別推移（03）は切替と日英比較表に対応します。英語版の2026年10月20日公開より前の月は `before_launch`（公開前）、閲覧数・検索数・平均時間は `null` です。公開月には部分月の注記を付け、直近の未確定値には集計中と表示します。日別・週別推移も公開前を描画せず、公開前を含む前期間比には注意書きを付けます。
- 用語（04）はNotesの `ja` と `en` を併記します。作品（05）は作曲家と作品IDで統合し、`languageCounts` の日英・言語不明の内訳を表示します。
- 平均エンゲージメント時間は、日英ページやHOMEの別名URLが重なる場合、GA4に論理ページ単位で再問い合わせし、重複を除いた `activeUsers` を分母にします。日英の平均や人数を単純合算しません。都市の全体ユーザー数も日英の人数の和とは限りません。
- キャッシュは期間と言語ごとに分離します。新画面はschema 5〜8の全体表示も受け付けますが、言語別の要求に旧APIの全体応答が返った場合はエラーにします。公開順序は「新画面（旧API互換）」→「GAS・計測コード」の順にそろえ、両方の公開後に日英切替を確認します。

必須キーは `schemaVersion`、`period`、`updatedAt`、`range`、`granularity`、`daily`、`previous`、`searchSummary`、`searchMethods`、`retention`、`pageTrends`、`acquisition`、`pages`、`dictionaryExampleMoves`、`dictionaryExamplePerformance`、`terms`、`works`、`cities` です。型・値の制約は `scripts/dashboard-api-check.ps1`、計算方法は `src/dashboard_analytics.js` とそのテストを正本とします。

### 用語別URLからの訪問の集計条件

- `sessionDefaultChannelGroup` が `Organic Search` で，日英いずれかの用語別URLを最初に開いた訪問を対象にします．`dictionary_term_open` が記録された `pagePath` と `landingPage` が一致する行の `sessions` を集計します．`dic.html` やそのページ内リンク，旧索引の `terms/index.html` は含めません．
- `sessionSource` からGoogle・Bing・その他に振り分けます．公開時と同じ規則でURLとNotesの見出しを対応させ，例えば `abdaempfen` は `abdämpfen` と表示します．譜例部分は `[…]` と表示します．
- `dictionaryEntries` は `google`，`bing`，`other`，`unmapped` と `terms` を返します．`terms` の各行は `term`，`google`，`bing`，`other` です．`unmapped` は内数です．集計不能は `null`，旧応答では項目自体がない場合があります．空のランキングと区別します．

### GA4・GAS設定の引き継ぎ確認

- GASのスクリプトプロパティ `GA4_PROPERTY_ID` と、実行アカウントの対象プロパティへの読み取り権限を確認します。
- `src/appsscript.json` のAnalytics DataサービスとOAuthスコープを維持します。
- イベントスコープの `search_type`、`composer`、`source_page`、`destination_page`、`link_type`、`term`（表示名 `term_toggle`）、`work_id`、`work_title` とカスタム指標 `result_count` を確認します。`search_term` は標準の `searchTerm` を使います。
- 拡張計測の「サイト内検索」を無効にし、明示送信イベントとの重複を避けます。これらはクラウド側設定なので、PC変更だけで再作成しません。
- 管理者自身の計測除外は[日常保守マニュアル](DEVELOPER_GUIDE.md)第5章に従い、ブラウザごとに設定します。

### 集計期間

- `period` は `7`、`30`、`90`、`180` のいずれかだけを受け付ける。
- 終了日はGA4プロパティのタイムゾーンにおける当日とする。
- 開始日は当日を含めて `period` 日前ではなく、`period - 1` 日前とする。
- `daily` は期間内の推移を古い順に返す。7日・30日・90日は日別推移（`granularity: 'day'`）、180日は週別推移（約26週、`granularity: 'week'`）として集約して返す。
- データがない日も省略せず、各値を `0` として返す。ただし英語版の公開前は `status: before_launch` を付け、画面でゼロ件と表示しない。
- 日付境界はGA4プロパティとGASの双方を日本時間にそろえる。
- 集計結果は期間と言語ごとに15分間キャッシュする。
- 同じ期間のキャッシュが同時に失効した場合は処理を直列化し、待機後に
  キャッシュを再確認してGA4 Data APIの重複呼び出しを避ける。

### 指標の定義

### 検索実行数

- 1回の検索結果表示につき、次のどちらか一方を1件として数える。
  - 検索結果が1件以上: `view_search_results`
  - 検索結果が0件: `search_no_results`
- `source_page`、GA4標準の `pagePath`、または既知の `search_type` のいずれかで
  登録済み検索ページへ帰属できるイベントだけを対象とする。
- いずれの方法でも検索元を特定できないGA4拡張計測の自動イベントや旧イベントは
  全体検索数・ページ別検索数のどちらにも含めない。
- `result_count` の合計は検索実行数に使用しない。
- 無効入力、検索中止、処理失敗は数えない。
- 日別または週別の検索実行数は `daily[].searches` に返す。180日だけは週別、ほかは日別とする。
- 1日平均検索数は、期間内の検索実行数合計を選択期間の日数で割り、ダッシュボード側で四捨五入して整数表示する。

### 訪問都市ランキング（アクセス元都市）

- `cities` はGA4の `city` と `country` ディメンションを集計し、訪問者数（`users` / `activeUsers`）の多い順に上位30件を返す。
- 同数の場合は訪問回数（`sessions`）順、表示名順に並べる。
- 国名を併記した `displayName`（例: `Tokyo (Japan)`）を提供する。
- 地域判定が特定できないアクセス（GA4の `(not set)`）は、都市・国の判定状況に応じて `特定不能/その他 (Japan)` や `特定不能/その他` として集約する。

### 閲覧数

- `daily[].views` は対象13種類の `page_view` の合計です．`pages` の用語集には日英の一覧と用語別URLの閲覧を，指定言語に応じてまとめます．用語別URLで一覧を読み込んでも，追加のページビューは送りません．
- ページ別の `pages[].views` は、それぞれのページの `page_view` 数とする。

### 「実例を見る」から検索結果が表示された回数

- 用語集の作曲家リンクから検索ページへ移動し、検索結果が1件以上表示されたときに
  送信する `view_example_search_results` のイベント数を数える。
- 用語集で「実例を見る」の欄を開いただけの場合や、移動先で検索結果が表示されなかった
  場合は数えない。
- `daily[].exampleClicks` は全ページの同イベント数とする。
- `pages[].exampleClicks` はクリックが発生したページへ帰属させる。
- 実例クリック率は、期間内の全 `view_example_search_results` 数を期間内の
  `dic.html` 閲覧数で割って100を掛ける。
- 分母が0の場合の実例クリック率は `0.0%` とする。

### 検索ページへの移動数

- `search_page_move` のイベント数を数える。
- `pages[].searchMoves` はリンクが置かれていた移動元ページへ帰属させる。
- `dictionaryExampleMoves` は用語集の作曲家リンクから、
  Wagner・Mahler・R. Straussの各「用語から検索」ページへ移動し、
  1件以上の検索結果が表示された回数を返す。
- `view_example_search_results` の `destination_page` ごとに集計し、
  3作曲家の合計は同期間の `exampleClicks` 合計と一致させる。
- 移動先ページの閲覧数とは別の指標として扱う。

### `source_page` の定義

- 検索イベントの `source_page` は「その検索操作を実行したページ」とする。
- 検索ページ移動イベントの `source_page` は「移動リンクをクリックしたページ」とする。
- 検索ページ移動イベントでは、移動先を別パラメータ `destination_page` に記録する。
- `document.referrer` や、その前に閲覧していたページを `source_page` に混在させない。
- 値はイベント発生時の `location.pathname` を基にし、次の規則で正規化する。
  - クエリ文字列とハッシュを含めない。
  - 先頭の `/` を含める。
  - ルート `/gaswebapp-manual/` を除き、末尾の `/` を除く。
  - 完全なURL、ホスト名、画面表示名は格納しない。

### 用語別集計

「04 検索された用語」の対象はサイト内の検索です．検索エンジンからの訪問は[Web検索から直接開かれた用語](#web-term-entries)を参照してください．

- 検索総数にはすべての検索形式を含める。
- `terms` と `topTerms` には、用語入力による検索だけを含める。
- `terms` と `topTerms` は `view_search_results` だけを対象とし、
  `search_no_results` だけだった検索語は含めない。
- 対象となる `search_type` は `gm_term`、`rs_term`、`rw_term` とする。
- 作品、楽器、場面、人物などを連結した内部検索条件は用語として表示しない。
- 同じ用語の表記ゆれは、集計キー作成時に次を適用してまとめる。
  - Unicode NFKC正規化
  - 前後空白の除去と連続空白の1文字化
  - 小文字化
  - `ä → ae`、`ö → oe`、`ü → ue`、`ß → ss`
- 表示する用語は、同じ集計キーの中で最も多く観測された元表記を使う。
- 同数の場合は、大文字・小文字を無視した昇順で先に来る表記を使う。

### 作品別集計

- 作品検索が完了したとき、通常の検索結果イベントとは別に、選択された作品ごとに
  `work_search_selection` を1件送る。
- GMで複数作品を選択した場合は、1回の検索でも各作品を1件ずつ数える。このため
  `works[].searches` の合計は検索実行数を上回ることがある。
- GMで作品の `ALL` を選択した場合は個別作品へ展開せず、`work_id=gm_all`、
  `work_title=マーラーの全ての楽曲` の1件として数える。
- RW・RSは選択された1作品を1件として数える。
- 検索結果が0件の場合も、完了した作品検索として作品別集計に含める。
- 無効入力、検索中止、検索処理の失敗は送信しない。
- `composer` と `work_id` の組み合わせで集約し、検索数降順で最大50件を返す。
- 新しいカスタムディメンションは設定後のイベントから有効になり、過去データには遡及しない。

公開前にGA4のイベントスコープのカスタムディメンションとして `work_id` と
`work_title` を登録する。登録前にschemaVersion 7のGAS APIを公開すると作品レポートの
取得に失敗するため、公開順序は「GA4の2項目を登録」→「schemaVersion 7を受け取れる
Sitesを公開」→「`.\sync-data.ps1 -Mode Auto` でサイト計測とGAS APIを公開」とする。既存の
schemaVersion 5・6を受け取ったSitesは、作品ランキングを空欄として表示し、ほかの集計を
継続する。

#### 訳語

- `Notes` シートのドイツ語見出しを同じ規則で正規化して照合する。
- 見つかった場合は、訳語欄の最初の空でない行を使用する。
- HTMLタグを除き、連続空白を1文字にまとめる。
- 80文字を超える場合は、79文字までに省略記号 `…` を付ける。
- 見つからない場合は `translation` を空文字 `""` とする。
- 訳語が空でも、その用語の検索数とページ内訳は返す。

### ページ名と実在パス

`pages` は次の13ページを常にこの順で返す。対象期間の値がすべて0でも省略しない。

| `page` | `path` |
|---|---|
| HOME | `/gaswebapp-manual/` |
| ドイツ語の音楽用語集 | `/gaswebapp-manual/mahler-search-app/dic.html` |
| 曲名と楽器等から検索 (GM) | `/gaswebapp-manual/mahler-search-app/mahler.html` |
| 用語から検索 (GM) | `/gaswebapp-manual/mahler-search-app/terms_search.html` |
| 用語から検索 (RS) | `/gaswebapp-manual/mahler-search-app/rs_terms_search.html` |
| 用語から検索 (RW) | `/gaswebapp-manual/mahler-search-app/rw_terms_search.html` |
| 曲名から検索 (RS) | `/gaswebapp-manual/mahler-search-app/richard_strauss.html` |
| 曲名から検索 (RW) | `/gaswebapp-manual/mahler-search-app/richard_wagner.html` |
| あらすじ集 (RS) | `/gaswebapp-manual/mahler-search-app/rs_synopsis.html` |
| あらすじ集 (RW) | `/gaswebapp-manual/mahler-search-app/rw_synopsis.html` |
| その他 | `/gaswebapp-manual/mahler-search-app/other.html` |
| プライバシーポリシー（補助） | `/gaswebapp-manual/privacy.html` |
| ライセンス（補助） | `/gaswebapp-manual/license.html` |

ページ別の帰属規則は次のとおりとする。

- `views`: そのパスの `page_view`
- `searchMoves`: そのパスを `source_page` とする `search_page_move`
- `searches`: そのパスを `source_page` とする検索イベント
- `exampleClicks`: そのパスを `source_page` とする `view_example_search_results`
- `topTerms`: そのパスで実行された用語検索の上位3件
- `source_page` 導入前の既存イベントは、GA4標準の `pagePath` が上記13パスの
  いずれかに完全一致する場合だけ、その値を検索元ページとして補完する。
- `source_page` と `pagePath` のどちらでも検索元を特定できない既存検索は、
  `search_type`（例: `gm_term`、`rs_term`、`rw_term`、各作曲家の作品検索形式）
  から対応する検索ページを補完する。

### 並び順と件数上限

- `daily`: 期間の古い順。7・30・90日は日別で `period` と同じ件数、180日は週別で26件。
- `previous.daily`: 選択期間の直前に連続する同日数期間の古い順。
  日別・週別の区分と件数は `daily` と同じ。
- `pages`: 上記ページ対応表の固定順、主要11件と補助2件の計13件。日英は同じ論理ページへ集約する。
- `pages[].topTerms`: 検索数降順、同数は正規化済み用語の昇順、最大3件。
- `dictionaryExampleMoves`: Wagner、Mahler、R. Straussの固定順、3件。
- `terms`: 検索数降順、同数は正規化済み用語の昇順、最大50件。
- `works`: 検索数降順、同数は作曲家名、作品名の昇順、最大50件。
- `terms[].pages`: 検索数が1件以上のページだけを対象とし、検索数降順、同数はページ対応表の順。
- `terms` が50件を超える場合も、検索総数や日別・ページ別の合計値は切り詰めない。


### イベント送信の規則


#### 検索実行

検索処理が完了し、結果表示が確定した時点で、次のどちらか一方だけを送る。

| 結果 | イベント |
|---|---|
| 1件以上 | `view_search_results` |
| 0件 | `search_no_results` |

共通パラメータ:

- `search_term`: 実際に検索した入力値
- `search_type`: 検索形式
- `result_count`: 結果件数
- `composer`: 対象作曲家。該当する検索だけで送る
- `source_page`: 検索を実行したページ

検索総数は、この2イベントのイベント数を合計する。`result_count` は合計しない。

#### 選択作品

作品検索が完了した時点で、選択作品ごとに `work_search_selection` を送る。

パラメータ:

- `composer`: `GM`、`RW`、`RS`
- `work_id`: 作曲家接頭辞を含む固定の作品ID
- `work_title`: ダッシュボードに表示する作品名
- `search_type`: 検索形式
- `result_count`: その検索全体の結果件数
- `source_page`: 検索を実行したページ

同じ検索内で同一の `work_id` は重複送信しない。作品イベントは検索実行数には加えない。

#### 検索ページへの移動

検索ページへのリンクをクリックした時点で `search_page_move` を1回送る。

パラメータ:

- `source_page`: リンクが置かれていたページ
- `destination_page`: 移動先の検索ページ
- `link_type`: `search_navigation`、`prefilled_search`、`example_search`
- `search_term`: 移動先URLに空でない `q` がある場合だけ追加

`search_term` は `search_page_move` の説明情報であり、イベントを追加発生させるものではない。
リンククリック時には `view_search_results` と `search_no_results` を送らない。
移動先で検索処理が完了した後にだけ、検索結果イベントを別途送る。

#### 「実例を見る」

閉じている実例欄を開いた時点で `click_view_example` を1回送る。

パラメータ:

- `term`: 開いた用語
- `source_page`: 用語集ページ
- `page_path`: 既存データとの互換性のため当面維持

実例欄を閉じる操作では送らない。

#### ページ閲覧

既存のGA4 `page_view` を利用する。独自のページ閲覧イベントは追加しない。

#### 二重計測の防止

- `search_page_move` は検索実行数へ含めない。
- ダッシュボードの検索総数は、イベント名が
  `view_search_results` または `search_no_results` の行だけを集計する。
- GA4拡張計測の「サイト内検索」は無効にする。
- 拡張計測を無効にするまでは、`?q=` のあるページで自動生成される
  `view_search_results` と明示送信イベントが重複する可能性があるため公開しない。
- Realtime検証では、1回の操作について送信イベント名と回数を確認する。

#### 実例結果と表示時間

`click_view_example` は欄を開く操作です。ダッシュボードの実例数には、遷移先で1件以上の結果が表示されたときの `view_example_search_results` を使います。`dictionary_example_timing` はクリックから描画完了までの時間を送り、平均と測定件数を集計します。欄を開いた回数、移動回数、結果表示回数、時間を混同しないでください。

入力期間の不正は `error.code=INVALID_PERIOD` を含むエラー応答とし、GA4取得失敗時にもダミー集計値で代用しません。個人識別情報、認証情報、例外スタックは応答に含めません。
