# Handoff

## Records

### 方針
- POL-20261009-basic-loopback: Basic 認証は、信頼済みプロキシを考慮したクライアント IP が loopback の場合だけ許可し、ローカル AI／スクリプト操作のため残す。Web UI 用の通常 API は維持し、外部アクセスは Cookie 認証、RSS クライアントは GReader トークン認証を使う。Caddy 経由では `HAYARI_TRUSTED_PROXIES` を必ず設定する。監査で挙がった購読先の悪意／侵害を前提とする解析負荷の問題は、利用者判断により参考情報とし、今回の修正対象から外す。
- POL-20260728-client-ui-scope: Reeder は対応・実機検証の対象外とする。フィードエラー表示と汎用フィルター管理は既存 API/バックエンドの現状で確定し、追加 Web UI は実装しない。Web UI の記事タイトル検索は現仕様（FTS5 trigram）で確定済み。
- POL-20260728-item-image-scope: RSS enclosure 等に由来する `item.image` は Web UI に表示しない。記事本文に含まれる画像の既存表示は維持する。
- POL-20260728-favicon-storage: `feeds.icon` は TEXT data URL を正式な保存形式とする。取得・ETag キャッシュ付き配信の現実装を維持し、BLOB へ移行しない。
- POL-20260728-item-order: Web UI の記事順は新着順とする。UI の並び順設定・切替は将来機能として保留する。
- POL-20260728-greader-token-lifetime: GReader トークンはインメモリのみとし、再起動時に失効する。クライアントは401後に再ログインする現仕様を維持し、トークンの永続化・起動オプションは追加しない。
- POL-20260728-cross-compile: ローカル用の cross-compile ターゲットは追加しない。リリース前の手動6対象検査と Forgejo CI の6対象クロスビルドを維持する。
- POL-20260728-distribution: Docker イメージは提供しない。単一バイナリによる既存の配布・運用を維持する。
- POL-20260728-fever-api: Fever API は対応しない。FreshRSS / Google Reader API の現行互換を維持する。
- POL-20260728-readability-quality: Readability 抽出品質の追加改善は現時点で行わない。具体的な抽出不良が報告・再現された場合にのみ再検討する。
- POL-20260728-refresh-interval: フィード別更新間隔は追加しない。全フィード共通の `refresh_rate` を維持する。
- POL-20260801-item-ingestion: 新規記事は全フィード共通の `item_max_age_days` に従って保存前に公開日時を判定する。既定は30日、0は無制限とし、既存の記事は自動削除しない。GUIDなしの記事は安定したリンクを優先して重複排除する。
- POL-20260728-settings-transfer: 設定の import / export は追加しない。フィード・フォルダ移行は既存の OPML import / export を維持する。
- POL-20260728-theme-scope: 追加テーマは将来機能として保留する。現行の auto / light / dark を維持する。
- POL-20260728-j-navigation: `j` / `k` による記事移動は現状維持とする。選択、スクロール、未読記事の既読化の挙動は変更しない。
- POL-20260730-favicon-retry: 未取得フィードfaviconの自動再試行は追加しない。必要時はフィードを再登録し、取得不能時の UI は Hayari マークを表示する。
- POL-20260730-title-translation-confirm: AI ボタンによる未読タイトル翻訳は、最大50件の外部 Henji 呼び出しを開始する前に確認ダイアログを表示する。
- POL-20260730-title-translation-slot-wait: Henji 同時実行枠の待機中に記事が既読・非表示へ変わった場合、再確認せずタイトルを送信してよい。

### 未決事項
- なし

### ユーザー判断待ち
- なし

## Checkpoints

## 2026-12-18 v1.2.11 リリース

- Web UI の既読・未読変更後の件数再取得をまとめ、フィード一覧から favicon データを除外した。手動更新は記事一覧を差分描画し、次ページの先読み中も読み込み済みの記事間を `j` / `k` で移動できるようにした。全体の未読一覧用の SQLite 索引を追加した（自動マイグレーション 41）。改善本体 `3401a38802b032290bdf31a015c9e2a2fb47ab96` を `main` と注釈付き `v1.2.11` タグで atomic push した。
- vm200 で `go.mod` 指定の依存を取得し、`go mod verify`、`go test ./...`、`go vet ./...`、`go test -race ./...`、JavaScript 構文確認、`git diff --check`、CGO 無効の6対象ビルドが成功した。`./scripts/browser-e2e-smoke.sh` は実 Chromium 158（sandbox 有効・API モック）で成功した。
- [Forgejo Actions run 25](https://forge.harakara.site/littleisland/hayari/actions/runs/25)（API run ID 268）の対象タグ・コミットと `build-and-release` の成功を確認し、[v1.2.11 リリース](https://forge.harakara.site/littleisland/hayari/releases/tag/v1.2.11) の英語ノートを更新した。
- 公開バイナリ6件のサイズ・SHA-256 を公開情報と `SHA256SUMS` に照合し、全件で `vcs.revision` がタグ先に一致した。公開 Linux amd64 版を loopback と v1.2.10 スキーマの一時 DB で起動し、版番号、マイグレーション 41 と索引作成、ヘルスチェック、Cookie ログイン、手動更新 API の受付、favicon の分離取得、未読一覧のページ送り・本文、既読変更・未読件数・一覧差分、Google Reader API の未読 ID、SIGTERM 終了、SQLite の整合性を確認した。

## 2026-11-19 v1.2.10 リリース

- Web UI の手動更新中に、保存できた新着から記事一覧と未読件数に反映する修正を `4371131f321f905e2a2e44afd6d1dc1d357e2053` にコミットし、`main` と注釈付き `v1.2.10` タグを atomic push した。
- `go mod verify`、通常テスト、`go test -race ./...`、`go vet`、JavaScript 構文確認、`git diff --check`、Chromium の API モック E2E、CGO 無効の6対象クロスビルドが成功した。Chromium では、全フィードの取得が終わる前に最初の新着と未読件数が反映されることを確認した。
- Forgejo Actions run 24（API run ID 262）が、タグと候補 SHA の一致を確認した上で成功した。公開リリースノートに順次反映の挙動を記載した。[Forgejo Actions run 24](https://forge.harakara.site/littleisland/hayari/actions/runs/24) · [v1.2.10 リリース](https://forge.harakara.site/littleisland/hayari/releases/tag/v1.2.10)
- 公開バイナリ6件のサイズと SHA-256 を照合した。公開 Linux amd64 版を一時 DB で起動し、版番号、ヘルスチェック、Cookie ログイン、手動更新 API、記事一覧・本文、未読件数、Google Reader API 同期、SIGTERM 終了と SQLite の整合性を確認した。

## 2026-11-19 v1.2.9 リリース

- NetNewsWire などの既読・スター更新の一括保存、Web UI の本文遅延取得、未読集計と差分同期の索引を `12defb727e5b056a74cf92c32c0c51c01c57f96e` にコミットした。注釈付き `v1.2.9` と `main` を atomic push した。
- 候補コミットで `go mod verify`、通常テスト、`go test -race ./...`、`go vet`、JavaScript 構文確認、`git diff --check`、Chromium の API モック E2E が成功した。
- Forgejo Actions run 23（API run ID 256）でタグと対象 SHA の一致、test・vet、Darwin／Linux／Windows の amd64・arm64 ビルド、チェックサム生成、アセット公開を確認した。[Forgejo Actions run 23](https://forge.harakara.site/littleisland/hayari/actions/runs/23)
- 公開バイナリ6件と `SHA256SUMS` を取得し、サイズと SHA-256 を照合した。公開 Linux amd64 版で `v1.2.8` のスキーマからの一時 DB 移行、版番号、ヘルスチェック、Cookie ログイン、一覧と本文、件数、両 Reader API の差分同期、1,001件の一括既読、SIGTERM 終了、SQLite の整合性を確認した。[v1.2.9 リリース](https://forge.harakara.site/littleisland/hayari/releases/tag/v1.2.9)

## 2026-11-19 v1.2.8 リリース

- Codex がフィード更新と記事取得の効率化を `c381e93b443f6f09fb11e2abc273a11d58522d06` にコミットした。このコミットまでの Web UI・FreshRSS 互換修正を含め、注釈付き `v1.2.8` タグと `main` を atomic push した。
- 候補コミットで `go mod verify`、通常テスト、`go test -race ./...`、`go vet`、JavaScript 構文確認、`git diff --check`、Chromium の API モック E2E が成功した。
- Forgejo Actions run 22（API run ID 255）でタグと対象 SHA の一致、test・vet、Darwin／Linux／Windows の amd64・arm64 ビルド、チェックサム生成、アセット公開を確認した。[Forgejo Actions run 22](https://forge.harakara.site/littleisland/hayari/actions/runs/22)
- 公開バイナリ6件と `SHA256SUMS` を取得し、全バイナリのサイズと SHA-256 が一致した。公開 Linux amd64 版で版番号、ヘルスチェック、Cookie ログイン、`v1.2.7` スキーマからの一時 DB 移行、検索と件数、両 Reader API の記事取得、SIGTERM 終了、SQLite の整合性を確認した。[v1.2.8 リリース](https://forge.harakara.site/littleisland/hayari/releases/tag/v1.2.8)

## 2026-10-09 v1.2.7 リリース

- 実行エージェント: Codex
- 実施: Caddy 経由の IP 判定修正 `82f0f23` と、Basic 認証を loopback クライアントに限定する修正 `492bf5181f798ea7a08a1520ac93aa1684d91150` を main へ fast-forward。利用者のコミット・リリース指示に従い、注釈付き `v1.2.7` を後者へ作成し、main とタグを atomic push した。
- CI: Forgejo Actions run 21（API run ID 178、`release.yml`／`build-and-release`）が、タグ `v1.2.7` と対象コミットの一致で成功。test・vet・CGO 無効の Darwin／Linux／Windows amd64／arm64 ビルド、`SHA256SUMS`、Release 添付を完了した。
- 公開物: Release の6バイナリと `SHA256SUMS` を取得し、全6ファイルのサイズ・SHA-256を検証。公開 linux/amd64 版の `--version` と `/api/status` が `v1.2.7` であることを確認。一時 DB とダミー資格情報で、loopback／private IPv4 待受の local Basic API 読み書き、trusted loopback peer＋public XFF の Basic401、Cookie と両 GReader 経路の成功、SIGTERM 終了も確認した。
- リリースノート: proxy の IP 明示設定、Basic のローカル制限、同一／別 LXC の設定例、DB スキーマ変更なしを記載した。公開先: https://forge.harakara.site/littleisland/hayari/releases/tag/v1.2.7
- 運用: 本番配置・再起動は未実施。Caddy 経由で更新する際は `HAYARI_TRUSTED_PROXIES` を必ず設定する。同一 LXC は `127.0.0.1,::1`、別 LXC は Hayari に見える Caddy の送信元 IP。実 Caddy／実クライアントの確認は本番設定に依存する。タグは公開済みの修正コミットに固定し、この公開記録は別 docs commit とする。

## 2026-10-09 Basic 認証のローカル制限

- 実行エージェント: Codex
- 対象: `82f0f2378d259ea5e06b9d1b6a353ae1fc237213` から `fix/local-only-basic-auth` を作成。repository 内に `AGENTS.md` はなく、利用者提示の共通指示と既存 CI 定義を参照した。
- 実施: `authMiddleware` は共通 `clientIP` で解決した IP が loopback の場合だけ Basic 資格情報を照合し、Basic challenge もローカルだけに返す。有効な Cookie は従来どおり先に受理し、通常 API と GReader／別名経路は維持。英日 README と E2E smoke 文書を更新した。
- 検証: 新規ハンドラテストで修正前は外部／LAN／同一・別 LXC のプロキシ経由の正しい Basic が200になり、想定401との差で失敗することを確認。修正後はローカル IPv4／IPv6／mapped IPv4 と設定済みプロキシの共通 IP 判定、外部 Basic の拒否、Cookie と両 GReader 経路の成功、既存のログイン失敗制限テストを成功確認。現在のソースを一時コピーして `go test ./...`・`go vet ./...`・`go build -o <temporary>/hayari ./cmd/hayari` が成功し、`git diff --check` も成功した。
- 実バイナリ: loopback と VM 自身の private IPv4 にそれぞれ待ち受け、一時 DB・テスト資格情報でローカル Basic の API 読み書き、public XFF を設定した信頼済み loopback プロキシ扱いの Basic 401、Web Cookie／両 GReader の成功、SIGTERM 終了を確認。private IPv4 待受では、同じ Hayari ホストから `curl --interface 127.0.0.1` で loopback 送信元を選べば Basic が成功し、通常の private 送信元では401になることも確認した。
- レビュー: 新規 agent は thread 上限で起動不可。既存 reviewer にコード・テスト・文書の read-only レビューを依頼し、別 LXC 待受への loopback URL の例が使えないという具体的な文書指摘を修正。文書再レビューで解消を確認し、コードに具体的な回避・回帰の指摘はなかった。
- 本番反映: 同一 LXC は `HAYARI_TRUSTED_PROXIES=127.0.0.1,::1`、別 LXC は実際に見える Caddy の接続元 IP を設定して Hayari を再起動する。未設定の loopback Caddy は外部アクセスもローカルに見えるので、この制限の前提を満たさない。ローカル操作の接続例は README を参照。
- 状態: ローカル修正・検証済み。利用者からコミット・リリースの明示指示を受け、`v1.2.7` の公開準備を開始。タグ作成前に `browser-e2e` を実行して成功した。race は既に確認済みの CGO 無効・gcc 不在と並行処理変更なしのため参考検査を省略する。実 Caddy／本番 LXC への反映は対象外。

## 2026-10-09

- 実行エージェント: Codex
- 作業トピック: Caddy 経由のログイン失敗制限
- 対象: `35cef6b1f4e4fe8c34af98e2c9396ec1472e7cb3` を起点に `fix/caddy-login-rate-limit` でローカル修正。repository 内に `AGENTS.md` はなく、利用者提示の共通指示と既存 CI 定義を参照した。
- 実施: `HAYARI_TRUSTED_PROXIES` の IPv4/IPv6 リテラル一覧を起動時に検証。実 TCP 接続元が一致したときだけ XFF 末尾の IP を使い、未設定・未信頼・XFF 欠落/末尾不正では接続元 IP を使う。Web/GReader/別名経路は共通判定と従来の5回失敗・15分ロックを維持。英日 README に同一/別 LXC、IPv6 loopback、systemd の例を追加した。差分レビューで IPv6 TCP peer の interface zone 表記と設定 literal の不一致を確認し、信頼判定時だけ zone を除いて一致させる修正と再現テストを追加した。
- 検証: 修正前は `go test ./src/server -run '^TestLoginRateLimitBehindCaddy$' -count=1` で、A の5失敗後に B が429となる問題を再現。修正後は同テストを含む `go test ./src/server -count=1`、`go test ./...`、`go vet ./...`、`go mod verify`、`go build -o /tmp/hayari-caddy-login-check ./cmd/hayari`、`git diff --check` が成功。ローカル起動したバイナリでも、環境変数の反映、経路間の失敗共有、A のロック中の B の成功と A のロック維持、Cookie/token の使用、未設定時の XFF 無視、不正設定の起動エラー、SIGTERM 終了を確認した。一時 DB と検証バイナリは削除した。
- 制約: `go test -race ./...` は CGO 無効で実行不可。`CGO_ENABLED=1 go test -race ./...` も `gcc` がないためビルド不可。race は pre-release 参考検査で、通常 CI の必須 build/test/vet は成功。UI を変更していないためブラウザ E2E は対象外。実 Caddy・本番 LXC の検証、push、release、本番反映は行っていない。
- 本番反映: Hayari の起動環境に、実際に見える Caddy の接続元 IP を設定して再起動する。同一 LXC は `127.0.0.1,::1`、別 LXC は Caddy 側の接続元 IP。systemd は unit を再読み込みする。設定例は README を参照。

## 2026-07-30 14:59 JST

- 実行エージェント: Codex
- 作業トピック: 実Henjiタイトル翻訳E2E
- 実施: `live_henji` build tag と `HAYARI_LIVE_HENJI_TEST=1` が揃う場合だけ実行するE2Eを追加。英語1件の翻訳、日本語のローカルskip、英語2件の同一ジョブ翻訳を `hayari` ユーザーの実Henji/OpenRouter構成で成功確認した。
- 次: 必要時だけ docs/e2e-smoke.md の手順で実行する。
- 注意: 1回のlive E2Eは英語タイトル3件を外部providerへ送信し、利用量が発生する。一時テストバイナリは削除済み。

## 2026-07-30 14:56 JST

- 実行エージェント: Codex
- 作業トピック: 本番相当Henji実翻訳
- 実施: 専用 `hayari:hayari` ユーザー、`HOME=/var/lib/hayari`、`/usr/local/bin/henji`、root非依存のHenji config / secret permissionsを整えた。OpenRouter経由で1件のHayari翻訳を実行し、`202 {"accepted":1}`後に原文を保持した翻訳タイトル `RSSリーダーの実践ガイド` が `translated` として保存されることを確認した。
- 次: Hayari本体の実運用配置・起動管理は利用者が選ぶ方式で設定する。
- 注意: 実翻訳は外部API呼び出し・利用量を1件発生させた。テストDB・一時バイナリは削除済み。`/var/lib/hayari` にはHenji設定と秘密ファイルだけを残している。

## 2026-07-30 14:09 JST

- 実行エージェント: Codex
- 作業トピック: Henji OpenRouter model 定義
- 実施: `~/.config/henji/henji.yml` の `openrouter.models` に `google/gemini-2.5-flash-lite` と aliases、4,000,000 input chars、4,096 completion tokensを追加し、Henjiのmodel選択を確認した。
- 次: OpenRouter APIトークンをHenji側へ登録し、実翻訳の任意統合テストを行う。
- 注意: APIトークンには触れていない。設定ファイルは0600を維持。

## 2026-07-30 13:56 JST

- 実行エージェント: Codex
- 作業トピック: Henji 導入準備
- 実施: 公式リポジトリの `v2.1.7` タグ（`ec960e68a399df2e96fb6233dfde194fe847eeba`）からビルドし、SHA-256 `508a6762d8a093320d1dd1655bb9e080c7a7e098c50a3d780d22260793d95e81` の `/home/masat.guest/.local/bin/henji` を導入した。実Henji確認で `--json-schema` がファイルパスを要求すると判明したため、Hayariが都度private schema fileを渡すよう修正した。Hayari capability=trueも確認済み。
- 次: OpenRouterのAPIトークンをHenji側へ登録し、`google/gemini-2.5-flash-lite` のmodel定義をHenji設定へ追加後、実翻訳の任意統合テストを行う。
- 注意: 既存 `~/.config/henji/henji.yml` は変更していない（0600）。現設定にはHayari既定のOpenRouter model定義がない。

## 2026-07-30 13:52 JST

- 実行エージェント: Codex
- 作業トピック: Henji 設定のREADME
- 実施: Shirushi の Henji 文書構成を参照し、英日 README に任意依存、起動引数、外部送信範囲、APIキー非保持、非同期UI、Web UI限定表示を追記した。
- 次: 実 Henji の導入元・バージョン・チェックサムを確認後、任意の統合テストを追加する。
- 注意: Henji は未導入のままでも通常機能を利用できる。

## 2026-07-30 13:48 JST

- 実行エージェント: Codex
- 作業トピック: タイトル翻訳のブラウザE2E
- 実施: 一時SQLite DBとfake Henjiでローカル起動し、Playwrightによりフィード選択時のAIボタン、確認、翻訳後の一覧・詳細、翻訳語検索を確認した。
- 次: READMEにHenji設定と外部送信の説明を追加する。
- 注意: consoleの404は意図的にicon未保存のテストフィードに対するfavicon取得のみ。一時サーバー・DB・ブラウザ出力は削除済み。

## 2026-07-30 13:42 JST

- 実行エージェント: Codex
- 作業トピック: タイトル翻訳の実装レビュー対応
- 実施: reviewer 指摘を反映し、翻訳状態のDB制約、厳密JSON検証、停止時claim回復、DBエラー分類、Henji模擬プロセステストを追加した。Henji枠待ち中の状態再確認は POL-20260730-title-translation-slot-wait として行わない方針を明記した。
- 次: 実 Henji の導入元・バージョン・チェックサムを確認後、任意の統合テストを追加する。
- 注意: reviewer 最終確認で高・中の未解決指摘なし。通常・race・vet・JavaScript構文検査が成功。

## 2026-07-30 13:24 JST

- 実行エージェント: Codex
- 作業トピック: タイトル翻訳の実装
- 実施: `feature/title-translations` に要件・計画を保存し、手動AIボタン、SQLite状態/claim、Henjiジョブ管理、検索、API、起動オプションを実装した。`go test ./...` 成功。
- 次: 実 Henji の導入先・バージョン・チェックサムを確認後、任意の実サービス統合テストを追加する。
- 注意: 通常テストは Henji を必要としない。Web UI は Henji 実行ファイルを検出できる場合だけAIボタンを表示する。

## 2026-07-30 13:03 JST

- 実行エージェント: Codex
- 作業トピック: タイトル翻訳の安全要件レビュー
- 実施: 要件書を作成し、reviewer 指摘を反映して原子的claim、Henji実行契約、言語判定、API、shutdown、検索の受入条件を具体化した。
- 次: 要件書の最終再レビュー結果を確認後、実装計画を作る。
- 注意: 翻訳実装は未着手。要件書は未コミット。

## 2026-07-30 12:58 JST

- 実行エージェント: Codex
- 作業トピック: タイトル翻訳の対象整合性と検索
- 実施: 原文・翻訳文の両方をWeb検索対象にし、Henji起動直前に既読・非表示・削除を再確認する仕様を確定・要件書へ反映した。
- 次: reviewer 指摘の Henji 実行契約、言語判定、API、shutdown 要件を詰める。
- 注意: GReader / FreshRSS 互換 API のタイトル・検索は原文のまま維持する。

## 2026-07-30 12:48 JST

- 実行エージェント: Codex
- 作業トピック: タイトル翻訳の重複実行防止
- 実施: 翻訳開始時に最大50件を原子的に processing / claim へ確保し、再起動時に pending へ戻す仕様を確定・要件書へ反映した。
- 次: reviewer 指摘の Henji 実行契約、言語判定、API、shutdown 要件を詰める。
- 注意: processing 復帰後も自動翻訳は開始しない。

## 2026-07-30 12:24 JST

- 実行エージェント: Codex
- 作業トピック: タイトル翻訳の実行確認
- 実施: AI ボタンで最大50件の外部翻訳を開始する前に確認ダイアログを出す方針を確定した。
- 次: ISS-20260730-title-translation の実装計画を作る。
- 注意: 失敗通知は出さず、翻訳不能記事は原文のままにする。

## 2026-07-30 12:23 JST

- 実行エージェント: Codex
- 作業トピック: 記事タイトル翻訳の要件確認
- 実施: ISS-20260730-title-translation の設計を確定。手動AIボタン、Web UI限定表示、Henji外部コマンド、状態保存、多言語への将来拡張方針を記録した。
- 次: ASK-20260730-title-translation-confirm を決定後、DB・worker・Web UI の実装計画を作る。
- 注意: 翻訳APIキーはHayariへ保存しない。GReader / FreshRSS は原文タイトルを維持する。

## 2026-07-30 11:19 JST

- 実行エージェント: Codex
- 作業トピック: YouTube フィード種別の候補選択
- 実施: チャンネル RSS 検出時に All／Videos／Live Streams／Shorts の4候補を生成し、既存の候補選択 UI で選べるよう実装した。実際の YouTube チャンネルページで Playwright 確認済み。
- 次: なし
- 注意: 直接入力した playlist RSS は候補生成せず、その URL をそのまま購読する。

## 2026-07-30 11:16 JST

- 実行エージェント: Codex
- 作業トピック: favicon 取得不能時の扱い
- 実施: 複数 icon 候補の順次取得、Atom フィード URL からの favicon フォールバック、空レスポンス拒否、UI の Hayari マーク表示を実装。POL-20260730-favicon-retry を確定した。
- 次: なし
- 注意: 実アイコンの再取得が必要な場合はフィードを再登録する。

## 2026-07-30 11:16 JST

- 実行エージェント: Codex
- 作業トピック: フィード URL の確認表示
- 実施: フィード編集ダイアログに `feed_url` を読み取り専用で表示し、Playwright で確認した。
- 次: ISS-20260729-youtube-feed-variants の着手要否を判断する。
- 注意: URL の編集機能は提供しない。

## 2026-07-29 19:33 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: フィード編集での購読 URL 表示
- 実施: edit feed ダイアログに登録済み `feed_url` を確認表示する将来機能を ISS-20260729-edit-feed-url-display として記録した。
- 次: 読み取り専用の URL 表示をダイアログへ追加する。
- 注意: URL の編集機能は提供しない。

## 2026-07-29 19:26 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: v1.1.6 リリース
- 実施: `eb630b4` を `v1.1.6` として tag・push し、Forgejo Release の公開を確認。Darwin/Linux/Windows のamd64・arm64計6バイナリと `SHA256SUMS` の計7アセットを確認した。
- 次: なし
- 注意: tag に含まれる変更はフィード探索の MIME 型判定、直接入力 Atom フィードの回帰テスト、ソース切替時の詳細クリア。YouTube の候補生成は ISS-20260729-youtube-feed-variants として保留。

## 2026-07-29 19:22 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 直接入力 RSS の購読回帰防止
- 実施: YouTube playlist のような直接入力 Atom フィードで、entry の `alternate` リンクを候補にしないテストを追加。Playwright でも playlist URL の入力後に候補選択を経ず `Videos` フィードとして15件を購読できることを確認した。
- 次: なし
- 注意: 未取得 favicon の `/api/feeds/:id/icon` 404 はテスト用フィード固有で、直接入力 RSS の購読結果には影響しない。

## 2026-07-29 19:19 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: ソース切替時の記事詳細クリア
- 実施: フィード／フォルダなどのソースが実際に変わるときだけ右ペインを閉じるよう実装。同一ソースの再選択と同一フィード内の記事選択は詳細を維持する。Playwright で別フィード切替時のクリアと同一フィード再選択時の維持を確認した。
- 次: なし
- 注意: ISS-20260728-clear-detail-on-source-change は解消。テスト用の未取得 favicon は `/api/feeds/:id/icon` の404をブラウザ console に出すが、本機能のエラーではない。

## 2026-07-29 19:15 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: フィード探索候補の MIME 型判定
- 実施: `rel=alternate` 単独での候補採用を廃止し、RSS／Atom／JSON Feed の専用 MIME 型だけを受理するよう修正。YouTube のモバイル・アプリ URL、動画ページ、一般 JSON API を除外する回帰テストを追加し、`go test ./...` が成功した。
- 次: ISS-20260729-youtube-feed-variants の実装時に、型付き YouTube channel RSS を起点に選択候補を追加する。
- 注意: generic `application/json` の自動検出は行わない。JSON Feed は標準の `application/feed+json` を検出し、型が不明な既存フィードは直接 URL 入力で購読できる。

## 2026-07-29 19:02 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: YouTube フィード種別の将来対応
- 実施: Yarr の YouTube 固有候補生成を確認し、All／Videos／Live Streams／Short videos を利用者が選択する将来機能として ISS-20260729-youtube-feed-variants を記録した。
- 次: 実装時にフィード候補 API と追加フィード UI を拡張し、YouTube の channel RSS を起点に4種の候補を表示・選択できるようにする。
- 注意: `UULF` 等の playlist URL は YouTube ページのリンクではなく、Yarr が channel ID 規則から生成している。既存の channel RSS を自動置換しない。

- 2026-07-10 15:48 [codex] docs/tasks.md と docs/yarr-research.md を実装へ同期。次は v1 Phase 0（CI・healthz・version）または SSRF 対策。
- 2026-07-10 15:56 [codex] Phase 0 完了: /healthz、/api/status の Version 貫通、GitHub Actions CI を追加。go test/vet/race は成功。次は SSRF 対策（/page・feed・favicon）。
- 2026-07-10 16:04 [codex] SSRF 対策を実装: safehttp が public HTTP(S) のみ許可し、/page・feed・favicon・リダイレクトを保護。go test/vet/race 成功。次はログインレート制限または HTTP サーバータイムアウト。
- 2026-07-10 16:09 [codex] Web/GReader ログインに IP 単位のレート制限を追加（5 回失敗で15分ロック、成功でリセット）。go test/vet/race 成功。次は HTTP サーバータイムアウト。
- 2026-07-10 16:14 [codex] HTTP server に ReadHeader 10s、Read/Write 30s、Idle 2m、shutdown 10s を設定。go test/vet/race 成功。次は無認証の外部 bind 警告または Cookie Secure/セキュリティヘッダ。
- 2026-07-10 16:24 [codex] レビュー指摘を修正: ログイン失敗 IP 記録に15分TTLと10,000件上限を追加。go test/vet/race 成功。変更一式をコミット予定。
- 2026-07-10 18:50 [codex] 全体レビューの5件を修正: keyset continuation、Server単位token、Cookie username照合、status制約、FTS削除同期。go test/vet/race 成功。コミット後にセキュリティ全体レビュー予定。
- 2026-07-10 19:01 [codex] 実用的セキュリティレビューの残件を修正: 無認証外部bind拒否、Secure Cookie opt-in、feed 5MiB上限、GReader POST既定。go test/vet/race 成功。コミット予定。
- 2026-07-10 20:01 [codex] E2E/実機検証で OPML・Readability・画面幅・既読/スターを確認。サイドバー縦並びCSSと SQLite 単一接続（SQLITE_BUSY 解消）を追加。次は HTTPS リバースプロキシ検証。

## 2026-07-23 22:03 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: UI 縮小とサイト URL からのフィード検出

### 実施したこと
- 基準フォントサイズとデスクトップ・タブレットのカラム幅を 80% に縮小。
- フィード検出に RSS 用 User-Agent、HTTP エラー処理、2 MiB の HTML 読取上限を追加。2NN と animanch.com のベース URL から RSS 候補を実機確認。
- `go test ./...` と `git diff --check` が成功。

### 次のタスク候補
- ブラウザで縮小後の密度とフィード追加フローを確認し、必要なら縮小率を調整。

### 連絡・注意事項
- ローカルテストサーバーは `http://127.0.0.1:17070`、認証は `e2e-user` / `e2e-password`。一時 DB を使用。

## 2026-07-23 22:45 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 一覧右端揃えとショートカット一覧

### 実施したこと
- 入れ子フィード行を含めて行幅を統一し、未読数と `…` の固定右端位置を揃えた。
- 検索欄のプレースホルダーを削除し、Settings に実装済みキーボードショートカット一覧を追加。
- `node --check`、`go test ./...`、差分チェックを成功させ、ローカルサーバーを再起動。

### 次のタスク候補
- 右端揃えとショートカット一覧の表示密度をブラウザで確認。

### 連絡・注意事項
- テーマが反映されない場合は Settings の保存値を確認する。直前の確認では `light` が保存されていた。

## 2026-07-23 22:48 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: hayari ローカル UI 改善の中間記録
- アプリ名: hayari（流行）

### 実施したこと
- ベース URL からのフィード検出、UI 基準サイズ・可変カラム、フィード／フォルダ操作、フォルダ作成、テーマ・フォント・ダイアログ・未読数表示、検索欄、ショートカット一覧を変更。
- フィード検出は 2NN と animanch.com の実機確認済み。各変更後に `node --check`、`go test ./...`、差分チェックを実施。
- ローカル確認サーバーを `http://127.0.0.1:17070` で起動中。

### 次のタスク候補
- ユーザーから続く UI 改善要望を受け、最新スクリーンショットを基に表示・操作を調整。
- Beige は Settings で選択して Save する。保存値が `light` のままなら Firefox 起因ではない。

### 連絡・注意事項
- 作業ツリーには未コミット変更あり（`.handoff/handoff.md`、assets、crawler と crawler_test）。コミット・push は未実施。
- ローカル確認用 DB は一時領域 `/tmp/hayari-local-test.sTPhEq/`。認証は `e2e-user` / `e2e-password`。

## 2026-07-23 22:41 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 未読数の右端揃えとテーマ反映確認

### 実施したこと
- 未読数と `…` を右端から固定配置し、フォルダ／インデントされたフィードを含めて数値の右端を揃えた。
- 保存済み設定を確認し、テーマが反映されない原因は Firefox ではなく `theme: light` が保存されていたためと特定。
- `node --check`、`go test ./...`、差分チェックを成功させ、ローカルサーバーを再起動。

### 次のタスク候補
- Settings で Beige を選択して Save し、色味が期待どおりか確認。

### 連絡・注意事項
- ローカルテストサーバーは `http://127.0.0.1:17070`、認証は `e2e-user` / `e2e-password`。一時 DB を使用。

## 2026-07-23 22:35 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 表示密度とベージュテーマ

### 実施したこと
- ダイアログを本文・最大幅ともに 90% 相当に縮小し、未読数をフィード名の後方で右寄せ。
- Font size 設定を記事本文だけでなくアプリ全体の基準フォントサイズへ適用し、Settings に Beige テーマを追加。
- `node --check`、`go test ./...`、差分チェックを成功させ、ローカルサーバーを再起動。

### 次のタスク候補
- Beige の色味、ダイアログ縮小率、Small/Large の体感をブラウザで確認し、必要なら色値・倍率を微調整。

### 連絡・注意事項
- ローカルテストサーバーは `http://127.0.0.1:17070`、認証は `e2e-user` / `e2e-password`。一時 DB を使用。

## 2026-07-23 22:15 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: リロード操作と可変カラム

### 実施したこと
- リロード操作を `try/finally` 化し、失敗時も busy 表示と無効化を必ず解除。
- デスクトップでサイドバー／記事一覧の境界をドラッグ可能にし、幅を localStorage に保持。基準 UI サイズは 90% に変更。
- `node --check`、`go test ./...`、差分チェック、ローカルの refresh API（202）を確認。

### 次のタスク候補
- ブラウザで 90% の密度とドラッグ幅を確認。必要に応じて縮小率・最小幅を再調整。

### 連絡・注意事項
- ローカルテストサーバーは引き続き `http://127.0.0.1:17070` で稼働中。一時 DB を使用。

## 2026-07-23 22:24 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: フィード一覧の個別操作とフォルダ作成

### 実施したこと
- UI 基準サイズを 100% に復帰し、フィード／フォルダ行の `…` 操作を常時表示。従来の編集ダイアログをそのまま開く。
- サイドバー下部に `+ Folder` を追加し、名前入力ダイアログからフォルダを作成可能にした。
- `node --check`、`go test ./...`、差分チェックを成功させ、ローカルサーバーを再起動。

### 次のタスク候補
- 実データで 100% の表示密度と、フィード行操作／フォルダ作成フローを確認。

### 連絡・注意事項
- ローカルテストサーバーは `http://127.0.0.1:17070`、認証は `e2e-user` / `e2e-password`。一時 DB を使用。

## 2026-07-24 16:00 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: UI reviewer P1/P2 対応
- アプリ名: hayari（流行）

### 実施したこと
- 保存済みカラム幅を現在のビューポートへクランプし、フォルダ選択時は子フィードに active を付けないよう状態更新を分離。
- 未読数を固定幅・右寄せのプレーンテキストへ変更。Refresh の誤った `r` ヒントとキーボード操作不能な区切りのフォーカスを削除。
- Light/Beige のツールバーを高コントラスト化。`node --check`、`go test ./...`、差分チェックを成功させ、ローカルサーバーを再起動。

### 次のタスク候補
- 最新 UI をブラウザ確認。Beige は Settings で選択・Save する（直前の保存値は light）。

### 連絡・注意事項
- Settings 内ショートカット一覧の再追加はユーザー意図に反するため見送り。検索欄はプレースホルダーなしで `title="Search (/)"` のみ保持。

## 2026-07-24 19:26 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: FreshRSS互換同期とUI改善
- アプリ名: hayari（流行）

### 実施したこと
- `/api/greader.php` 別名、10進数記事ID／継続トークン、両方の本文ID形式、必須 `updated` を実装し、ReadKit と NetNewsWire のログイン・同期・`edit-tag` 更新を実機確認した。
- `docs/freshrss-api.md` に入口URL、同期形式、確認済みクライアント、未実装APIを記録した。
- UIでは中央ヘッダーのフィード管理、検索アイコン削除、設定アイコン、テーマ整理、キーボード／更新処理を調整した。

### 次のタスク候補
- 常用環境での同期継続と、未読数表示など保留したUI調整を必要になった時点で再検討する。

### 連絡・注意事項
- ローカルテストサーバーは `http://127.0.0.1:17070` で稼働中。ReadKit診断プロキシは停止済み。

## 2026-07-24 19:58 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari リリース計画と名称移行

### 実施したこと
- `docs/v1-release-plan.md` を更新し、Forgejo の新規リポジトリ `forge.harakara.site/littleisland/hayari`、採用済み v1 要件、対象外、公開・検証・ロールバック手順を保存した。
- Go module path、`cmd/hayari`、ビルド、CI、UI、テスト、文書、既定 DB、User-Agent を Hayari／`hayari` へ統一し、旧表記の残存を除去した。
- `go test ./...`、`go vet ./...`、JavaScript 構文確認、`make build VERSION=v1.0.0-rc.0`、`./hayari --version`、差分チェックを成功させた。

### 次のタスク候補
- 認証情報を安全に渡す起動設定、README 日本語版、LICENSE/CHANGELOG、Forgejo Actions リリース workflow を計画順に実装する。

### 連絡・注意事項
- Forgejo リポジトリ作成、remote 設定、commit、push、タグ、Release は未実施。公開承認後にだけ行う。

## 2026-07-24 20:00 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari Forgejo リポジトリ作成

### 実施したこと
- `fja repo create hayari --force-remote` で private の `littleisland/hayari` を Forgejo に作成した。
- `origin` を `https://forge.harakara.site/littleisland/hayari.git` に設定し、空のリモートであることを確認した。

### 次のタスク候補
- 常用環境で確認できる候補コミットを作成して private リポジトリへ push する。公開設定の変更は確認後に別途行う。

### 連絡・注意事項
- 現在の名称移行・リリース準備の変更は未コミットかつ未 push。リポジトリの public 化、タグ、Release は未実施。

## 2026-07-24 20:02 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 初回 private push

### 実施したこと
- Hayari 名称移行とリリース計画を commit `63aa075`（`Rename application to Hayari`）にまとめ、private の `origin/main` へ push した。
- ローカルと `origin/main` の SHA が `63aa075149d6bd48d57c376c5d232af30f55a045` で一致することを確認した。

### 次のタスク候補
- private 常用環境で候補を確認し、認証設定、公開用ドキュメント、Forgejo Actions リリース workflow を計画順に実装する。

### 連絡・注意事項
- リポジトリの public 化、タグ、Release は未実施。常用確認後に明示的な判断を得る。

## 2026-07-24 22:24 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari post-release 修正メモ

### 実施したこと
- 常用画面の観察を `docs/post-release-followups.md` に記録した。未読数の右端揃え、favicon 表示、検索ヒット漏れ、記事本文リンクの新規タブ表示を分離している。

### 次のタスク候補
- 検索漏れの再現ケースを最初に採取し、次にサイドバー表示と記事本文リンクを小さな独立変更として実装・検証する。

### 連絡・注意事項
- この記録ではコードを変更していない。検索問題は再現条件が未確定のため、FTS や UI の原因を断定しない。

## 2026-07-25 14:25 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari favicon と記事本文リンク

### 実施したこと
- 埋め込みの `/favicon.svg` を追加し、ログイン画面を含む HTML から参照した。favicon は認証なしで取得できる。
- 記事本文を表示した直後に、本文リンクへ新規タブと `noopener noreferrer` を付与する処理を追加した。
- `node --check`、`go test ./...`、`go vet ./...`、差分チェックを成功させた。

### 次のタスク候補
- ローカル起動後に、ブラウザタブの favicon と記事本文リンクが新規タブで開くことを実機確認する。

### 連絡・注意事項
- 既存の post-release 修正メモと合わせて未コミット。未読数・検索の変更はまだ実装していない。

## 2026-07-25 14:29 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 印章風 favicon

### 実施したこと
- favicon を角丸の印章風アウトラインと「流」の SVG に更新し、ログイン後のサイドバー見出しで Hayari の左にも同じマークを表示した。
- `node --check`、`go test ./...`、`go vet ./...`、差分チェックを成功させた。

### 次のタスク候補
- ローカル起動後に小さい favicon とサイドバー表示を実機確認する。

### 連絡・注意事項
- favicon・本文リンク新規タブ・修正メモを含めて未コミット。未読数・検索の変更はまだ実装していない。

## 2026-07-25 14:38 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 日本語検索のヒット漏れ調査

### 実施したこと
- あにまんch の `All` で、タイトル `【ハンターハンター】` に対する検索語 `ハンター` が 0 件となる再現を確認した。
- SQLite FTS5 の `MATCH` は日本語の部分一致を行わず、完全語と前方一致のみが一致することを最小 DB で確認し、修正メモに記録した。

### 次のタスク候補
- 検索仕様（タイトルのみか本文も含むか、任意部分一致を必須にするか）を決め、再現テストを先に追加して検索方式を修正する。

### 連絡・注意事項
- 調査・文書化のみ。検索実装、未読数の変更はまだ行っていない。

## 2026-07-25 15:04 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari タイトル専用の日本語検索

### 実施したこと
- 検索索引を本文なし・タイトル専用の FTS5 trigram 索引へ移行し、3文字以上の日本語部分一致と1〜2文字のタイトル限定フォールバックを実装した。
- 旧 DB の索引再構築、本文だけの語句が不一致、`ハンター` の一致をテストし、`go test`・`go vet`・差分チェックを成功させた。

### 次のタスク候補
- 実データを持つ環境で、あにまんch の `ハンター` 検索と短い検索語を確認する。

### 連絡・注意事項
- localhost:7070 は `/tmp/hayari-preview.db` を使う更新版プレビュー。今回までの favicon・記事リンク・検索変更は未コミット。

## 2026-07-25 15:12 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 将来のフィード非表示フィルタ

### 実施したこと
- Web UI 管理、フィード単位、タイトルのリテラル部分一致、新規記事の完全非表示、Google Reader API 対象外という将来仕様を修正メモへ記録した。

### 次のタスク候補
- 実装を始める際に、既存の `/api/filters` をこの仕様へ置換するためのデータモデル・API・UI・既存記事の扱いを設計する。

### 連絡・注意事項
- 記録のみ。フィルタの動作・API・UI は変更していない。

## 2026-07-25 15:16 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 未読数バッジの整列

### 実施したこと
- 未読数バッジを固定幅・等幅数字へ変更し、1,000 件以上を `999+` と表示するようにした。フォルダ合計と既読・未読更新時も同じ表示規則を使う。
- `node --check`、`go test ./...`、`go vet ./...`、差分チェックを成功させた。

### 次のタスク候補
- harakara の実データで、フィード・フォルダ・ネスト済みフィードの未読バッジが揃うことを視覚確認する。

### 連絡・注意事項
- 0 件フィード・空フォルダの Unread 表示からの非表示は、今回の対象外として未実装。変更は未コミット。

## 2026-07-25 15:32 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 未読数バッジの Grid 修正と DOM 検証

### 実施したこと
- favicon 欠落時に Grid 自動配置がずれる問題を、アイコン・名前・バッジの列明示指定で修正した。Pico CSS のネストリスト余白も上書きした。
- Playwright CLI でフォルダと `3`・`47`・`999`・`999+` の各バッジが同じ左端 208px、右端 251px、幅 43px となることを確認した。

### 次のタスク候補
- なし

### 連絡・注意事項
- `/tmp/hayari-unread-preview.db` を使う localhost:7070 のプレビューは起動中。今回までの変更は未コミット。

## 2026-07-25 15:42 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari Unread の0件フィード非表示

### 実施したこと
- Unread では未読0件フィードと未読の子がないフォルダを隠し、既読・未読更新、タブ切替、キーボード移動対象、選択中の対象が消えた場合の Unread 全体への復帰を同じ規則で実装した。
- Playwright で Unread には0件フィード・空フォルダがなく、All には両方が復帰することを確認した。

### 次のタスク候補
- なし

### 連絡・注意事項
- `/tmp/hayari-unread-preview.db` を使う localhost:7070 のプレビューは起動中。変更は未コミット。

## 2026-07-25 15:53 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari Starred の空フィード・空フォルダ非表示

### 実施したこと
- `/api/stats` にフィード別スター件数を追加し、Starred ではスター付き記事0件のフィードと該当する子がないフォルダを非表示にした。All は従来どおり全件表示する。
- 最後のスターを外して選択元が消えた場合は Starred 全体へ戻る。Go テスト・vet と Playwright DOM 検証を完了し、検証用スターも復元した。

### 次のタスク候補
- なし

### 連絡・注意事項
- `/tmp/hayari-unread-preview.db` を使う localhost:7070 のプレビューは起動中。変更は未コミット。

## 2026-07-25 16:02 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari Starred の件数バッジ

### 実施したこと
- サイドバーの件数を表示中タブに合わせ、Unread は未読数、Starred はスター数、All はバッジなしに変更した。フォルダ合計も同じ規則で集計する。
- Playwright DOM で Starred の各バッジが `starred items`、All のバッジ数が0であることを確認した。

### 次のタスク候補
- なし

### 連絡・注意事項
- `/tmp/hayari-unread-preview.db` を使う localhost:7070 のプレビューは起動中。変更は未コミット。

## 2026-07-25 16:14 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari フィード単位タイトル非表示キーワード

### 実施したこと
- フィード編集ダイアログにカンマ区切りキーワード欄を追加し、フィード設定として保存する DB マイグレーションと API 更新を実装した。空白・空要素・重複を正規化する。
- 取り込み時に記事タイトルのリテラル部分一致を OR で判定し、一致した新規記事を保存しない。Go テスト・vet・Playwright の入力欄確認を完了した。

### 次のタスク候補
- 既存記事にフィルタを遡及適用するかは別機能として検討する。

### 連絡・注意事項
- `/api/filters` の既存正規表現ルールとは別の、フィード設定として実装している。`/tmp/hayari-unread-preview.db` を使う localhost:7070 のプレビューは起動中。変更は未コミット。

## 2026-07-25 16:25 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari タイトル非表示フィルタの既存記事適用と追加後再表示

### 実施したこと
- キーワード保存時に既存記事を `hidden` 状態へ再評価し、一覧・検索・GReader 同期の取得対象から除外するようにした。キーワードを外せば再表示する。旧DBも移行時に一度再評価する。
- 入力欄のキーワード例 placeholder を削除し、フィード追加後は初回取得を最大5秒待って新しいフィードを選択・再読込するようにした。

### 次のタスク候補
- なし

### 連絡・注意事項
- Playwright で あにまんch の `/api/items` にハンター記事が含まれないことを確認済み。localhost:7070 のプレビューは起動中。変更は未コミット。

## 2026-07-25 16:51 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari reviewer 指摘の整合性修正

### 実施したこと
- 追加フィードはサーバー側の初回取得完了後に応答するようにし、UI の5秒ポーリングを削除した。非表示になるフィードは All を選択してから開く。
- 記事作成トランザクション内で最新のタイトルキーワードを読むようにし、既存正規表現フィルタの `hide` も完全非表示へ統一した。既読更新は API 成功後に UI へ反映する。

### 次のタスク候補
- セキュリティ reviewer の hidden 記事 GReader 全経路専用回帰テスト不足は、ユーザー判断で受容。

### 連絡・注意事項
- `go test ./...`、`go vet ./...`、`node --check`、`git diff --check` が成功。localhost:7070 のプレビューは起動中。変更は未コミット。

## 2026-07-25 17:08 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari v1.1.1 リリース

### 実施したこと
- README に登録済みフィードを表示した実画面のスクリーンショットを追加し、タイトル非表示フィルタを含む変更を `v1.1.0` として push した。
- Forgejo runner の展開済みモジュールキャッシュ不整合で `v1.1.0` の macOS arm64 ビルドが失敗したため、リリースビルドだけ空の `GOMODCACHE` を使うよう修正した。
- Go 1.25.0 で6配布対象をビルドし、`v1.1.1` を push。Forgejo Actions run 8 の build-and-release 成功を確認した。

### 次のタスク候補
- harakara の稼働環境を `v1.1.1` へ更新する場合は、既存DBをそのまま使ってバックアップ後にバイナリを差し替える。

### 連絡・注意事項
- `v1.1.0` の失敗済みタグは履歴として残している。利用・配布対象は成功済みの `v1.1.1`。

## 2026-07-25 17:13 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari README スクリーンショット差し替え

### 実施したこと
- ローカル Hayari で The Go Blog を通常の追加フローで登録し、「Go 1.26 is released」を開いた実画面を README 用画像として撮影した。
- README の画像参照を `docs/images/hayari-go-blog.png` へ変更し、記事内容が不適切だった旧スクリーンショットを削除して `main` へ push した。

### 次のタスク候補
- なし

### 連絡・注意事項
- ドキュメント更新は `v1.1.1` タグの後の `main` にある。配布バイナリは引き続き `v1.1.1`。

## 2026-07-25 18:54 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 追加テーマ機能

### 実施したこと
- 将来の機能候補として、追加のテーマ機能を記録した。現時点では実装・仕様決定を行っていない。

### 次のタスク候補
- テーマの対象範囲、選択方法、保存先、既存UIとの互換性を決めてから設計・実装する。

### 連絡・注意事項
- 既存の未コミット変更には触れていない。

## 2026-07-25 19:01 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 一覧表示の小調整

### 実施したこと
- 未読数・スター数を楕円バッジではなく、右寄せの数字のみで表示するようにした。記事タイトルは省略せず常時折り返す。
- フィード一覧の未保存時の既定幅を 260px から 288px へ広げた。利用者が保存済みの列幅は維持する。

### 次のタスク候補
- なし

### 連絡・注意事項
- `GOCACHE=/tmp/yarr2-gocache go test ./...`、`node --check`、`git diff --check` が成功。変更は未コミット。

## 2026-07-25 19:09 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari README Engadget スクリーンショット

### 実施したこと
- ローカルHayariでEngadgetフィードを選択し、記事を開いた実画面を `docs/images/hayari-engadget.png` として撮影した。
- 英日READMEの説明と画像参照を更新し、旧Go Blogスクリーンショットを置き換えた。

### 次のタスク候補
- なし

### 連絡・注意事項
- 画像は 1224x768 のPNGとして確認済み。変更は未コミット。

## 2026-07-25 19:15 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari README キーボードショートカット

### 実施したこと
- 実装済みの一覧操作・記事操作・検索・フィルター切替のキーボードショートカットを英日READMEへ記載した。

### 次のタスク候補
- なし

### 連絡・注意事項
- 入力欄への入力中とダイアログ表示中にショートカットが無効になる実装条件も記載。変更は未コミット。

## 2026-07-25 19:18 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari v1.1.2 リリース

### 実施したこと
- 一覧表示改善、Engadgetスクリーンショット、READMEショートカット一覧をコミットし、`v1.1.2` タグを `b7eb5c6` に作成・pushした。
- Forgejo Actions run 9（`build-and-release`）が、タグとコミットの完全一致で成功した。

### 次のタスク候補
- なし

### 連絡・注意事項
- リリース前に `go test ./...`、`go vet ./...`、JavaScript構文確認、6対象のCGO無効クロスビルドを成功確認した。

## 2026-07-25 21:10 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 明朝faviconと未読一覧の遅延更新

### 実施したこと
- Hayari faviconの「流」をShirushiと同じ明朝系の `serif`、中央揃え、字重へ統一した。
- 未読記事を開いて既読にしても記事・フィードを直ちに隠さず、未読数だけ即時同期するよう変更した。次のフィード／フォルダー選択または `h`・`l` で未読一覧を再適用する。

### 次のタスク候補
- なし

### 連絡・注意事項
- Firefox の古い favicon キャッシュを避けるため、favicon URL を `/hayari-mark.svg` に替え、同経路を `Cache-Control: no-store` で配信するようにした。ユーザーが見たホーム画面上で明朝体への更新を確認済み。
- リリース前に `go test ./...`、`go vet ./...`、`node --check`、`git diff --check`、6対象のCGO無効クロスビルドが成功。変更は未コミット。

## 2026-07-25 21:30 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari v1.1.3 リリース

### 実施したこと
- `fix: refresh favicon and unread list behavior`（`b99e397`）をmainへpushし、注釈付きタグ `v1.1.3` を作成・pushした。
- Forgejo Actions run 10（`build-and-release`）が、タグ `v1.1.3` とコミット `b99e397` の完全一致で成功した。

### 次のタスク候補
- なし

### 連絡・注意事項
- リリース後の引き継ぎ記録はこのエントリーをコミットしてmainへpushする。

## 2026-07-25 21:32 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 英語フィードの記事タイトル翻訳（将来機能）

### 実施したこと
- 指定したフィードごとに、英語記事タイトルを日本語訳で表示する将来機能を記録した。

### 次のタスク候補
- フィード単位でオン／オフを切り替える設定、外部翻訳サービスの選定・認証情報・失敗時表示を設計する。

### 連絡・注意事項
- 翻訳は外部サービスを前提とする。元のタイトルを保持し、翻訳不能時は原文表示へフォールバックする方針を検討する。

## 2026-07-26 02:08 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari Mark all read の挙動修正（将来対応）

### 実施したこと
- Mark all read の挙動を見直して修正する将来対応を記録した。

### 次のタスク候補
- 現在の挙動と期待する画面更新・未読数・フィード表示の仕様を具体化して実装する。

### 連絡・注意事項
- なし

## 2026-07-26 02:08 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari `j` キーボード移動の挙動修正（将来対応）

### 実施したこと
- 記事一覧で `j` を使って移動する際の挙動を見直して修正する将来対応を記録した。

### 次のタスク候補
- 現在の `j` 操作時の選択・スクロール・既読状態の挙動と期待値を具体化して実装する。

### 連絡・注意事項
- なし

## 2026-07-26 12:55 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari Mark all read の遅延一覧更新

### 実施したこと
- Mark all read後も記事一覧を残し、未読数だけ即時更新するようにした。
- 次にフィード一覧へ移動した時点で、既読記事と未読0件フィードをまとめて非表示にする既存の遅延更新へ接続した。

### 次のタスク候補
- なし

### 連絡・注意事項
- `node --check src/assets/javascripts/app.js` と `git diff --check` が成功。変更は未コミット。

## 2026-07-26 13:16 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari v1.1.4 リリース

### 実施したこと
- `fix: defer mark-all-read list refresh`（`02df223`）をmainへpushし、注釈付きタグ `v1.1.4` を作成・pushした。
- Forgejo Actions run 11（`build-and-release`）が、タグ `v1.1.4` とコミット `02df223` の完全一致で成功した。

### 次のタスク候補
- なし

### 連絡・注意事項
- リリース後の引き継ぎ記録はこのエントリーをコミットしてmainへpushする。

## 2026-07-27 11:59 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari フィード移動時の記事詳細クリア（将来対応）

### 実施したこと
- 他のフィードへフォーカスを移した時は、表示中の記事詳細をブランクに戻す将来対応を記録した。

### 次のタスク候補
- フィード選択、フォルダー選択、キーボードでのフィード移動の各経路で詳細表示をクリアする仕様を実装する。

### 連絡・注意事項
- 同一フィード内の記事選択では詳細を維持する。

## 2026-07-27 18:21 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari Pico.css のローカル同梱

### 実施したこと
- Pico.css 2.1.1（MIT）を `src/assets/stylesheets/pico.min.css` として追加し、アプリ画面とログイン画面をCDNではなくローカルURL参照へ変更した。
- 埋め込み配信、ローカル参照、外部資産URL不使用を確認するサーバーテストを追加した。

### 次のタスク候補
- Pico.css を更新する場合は、同ファイルを新しい公式配布物で置き換え、ライセンス表記とテストを維持する。

### 連絡・注意事項
- `GOCACHE=/tmp/yarr2-gocache go test ./...` はローカルloopback許可環境で成功した。

## 2026-07-27 18:34 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari Pico.css 廃止と独自CSS移行（将来対応）

### 実施したこと
- 独自CSS移行の依存範囲を調査し、Pico依存がテーマ変数10種（62箇所）、標準フォーム・ボタン、ダイアログ、ログインカード、少数のボタンバリアントに集中することを確認した。
- 段階移行案、ブラウザ確認を含む受け入れ条件、見積もり（実装1〜2日、確認0.5〜1日）をHikaeの保留項目 `itm_11dbd05c0cd34b6a0891982fd15469a8` に記録した。

### 次のタスク候補
- ユーザーが実装を指示した場合にのみ、base.cssと--hayari-*変数の導入から着手する。

### 連絡・注意事項
- 現時点ではPico.cssを維持する。独自CSS化のコード変更は行っていない。

## 2026-07-27 20:56 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari 外部取得User-Agentの共通化

### 実施したこと
- ビルド時に注入される `main.Version` を起動時にworkerへ渡し、`Hayari/<version> (+https://forge.harakara.site/littleisland/hayari)` を共通User-Agentとして生成するようにした。リリースタグの先頭 `v` はUser-Agentでは除去する。
- フィード本体、フィード検出、faviconのHTML・画像取得をすべて共通User-Agent経由に統一し、faviconの各取得経路をテストした。

### 次のタスク候補
- なし

### 連絡・注意事項
- 2NNは既定Go User-Agentで403、Hayari User-Agentで200を確認済み。`GOCACHE=/tmp/yarr2-gocache go test ./...` はローカルloopback許可環境で成功した。

## 2026-07-27 20:59 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Hayari v1.1.5 リリース

### 実施したこと
- 外部取得User-Agentの共通化を `fix: identify external fetches`（`ba1933b`）としてmainへpushし、注釈付きタグ `v1.1.5` を同コミットへ作成・pushした。
- Forgejo Actions run 12（`build-and-release`）が、タグ `v1.1.5` とコミット `ba1933b` の完全一致で成功した。

### 次のタスク候補
- なし

### 連絡・注意事項
- リリース前に `go test ./...`、`go vet ./...`、CGO無効の6対象クロスビルド、Darwin arm64成果物の `--version` を確認した。

## 2026-07-28 09:14 UTC

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: タスクリストの現状同期
- 実施: ReadKit・NetNewsWire の実機確認、Web UI 記事検索、カラム幅リサイズ、フィード追加後の初回取得反映、Forgejo リリースを完了へ同期。Reeder と追加のエラー／汎用フィルター UI を対象外として記録。
- 次: 未決の将来機能を選択するときに `docs/tasks.md` を起点にする。記事画像は DB/API にはあるが Web UI 描画は未実装。
- 注意: POL-20260728-client-ui-scope を維持する。

## 2026-07-28 09:23 UTC

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 将来機能候補の棚卸し
- 実施: フィード追加後の初回取得反映は実装済みとして完了へ訂正。記事画像は parser・DB・API にあるが Web UI 描画は未実装、記事順は保留と確認。
- 次: 記事画像表示、記事順、favicon 保存形式、Docker、翻訳、Fever API などから着手対象を選ぶ。
- 注意: 未コミット変更は `.handoff/handoff.md`、`docs/tasks.md`、`docs/yarr-research.md`。`git diff --check` は直前に成功。

## 2026-07-28 18:50 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 将来機能候補の棚卸し
- 実施: タスクリストとコードを照合。記事順は storage 層・GReader API のみ昇順対応済みで、REST API/UI 設定は未実装。icon は TEXT data URL、GReader token は再起動で失効、item.image は parser・DB・API にあり Web UI は未表示と確認。
- 次: 記事順、favicon 保存形式、記事画像表示の3方針から着手対象を選ぶ。Docker・Fever・翻訳・フィード別更新・設定移送は独立した将来候補。
- 注意: CI は6対象クロスビルド済みだが、ローカルの Makefile/Taskfile と Dockerfile は存在しない。POL-20260728-client-ui-scope を維持する。

## 2026-07-28 18:52 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 記事代表画像の表示方針
- 実施: `item.image` は iOS RSS クライアント等で使われるサムネイル／代表画像用であり、本文画像とは別と確認。Web UI の追加表示は不要としてタスクリストを完了へ更新した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-item-image-scope。本文コンテンツ内の画像表示は変更していない。

## 2026-07-28 18:53 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: favicon 保存形式の確定
- 実施: `feeds.icon` の TEXT data URL 保存を正式採用し、保存形式の検討タスクを完了へ更新した。取得と ETag キャッシュ付き配信は既に実装済み。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-favicon-storage。BLOB への移行は行わない。

## 2026-07-28 19:02 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 記事順の方針確定
- 実施: Web UI は新着順を維持する方針を確定し、既定順の判断タスクを完了へ更新した。並び順設定と REST API/UI 連携は将来機能として残した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-item-order。GReader API の `r=o` による古い順取得は既存どおり維持する。

## 2026-07-28 19:11 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: GReader トークン寿命の確定
- 実施: GReader トークンは `ClientLogin` 時に生成してメモリのみへ保持し、再起動後は失効する現仕様を維持すると確定した。トークン永続化の判断タスクを完了へ更新した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-greader-token-lifetime。起動オプションはトークン用ではなく `--user`／`--pass` によるログイン認証用。

## 2026-07-28 19:18 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: ReadKit の再認証実運用確認
- 実施: 実運用ログで ReadKit の `/api/greader.php/accounts/ClientLogin` を確認（2026-07-25 は18:42・22:44、07-26 は13:44・14:11、07-27 は21:29 JST）。再起動後のトークン失効時に自動再認証できる根拠を得た。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-greader-token-lifetime を維持する。

## 2026-07-28 19:21 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: クロスコンパイル用ローカルターゲットの方針
- 実施: ローカルの短縮ターゲットは追加しないと確定。v1.1.2・v1.1.3・v1.1.5 のリリース前に6対象検査を記録済みで、タグリリースCIも同じ6対象をビルドするため、タスクを完了へ更新した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-cross-compile。

## 2026-07-28 19:22 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Docker 配布形態の方針
- 実施: Docker イメージは提供しないと確定し、単一バイナリによる既存運用を維持する方針としてタスクを完了へ更新した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-distribution。

## 2026-07-28 19:23 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Fever API 対応方針
- 実施: Fever API は対応しないと確定し、FreshRSS / Google Reader API の現行互換を維持する方針としてタスクを完了へ更新した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-fever-api。

## 2026-07-28 19:23 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: Readability 抽出品質の方針
- 実施: Readability 抽出品質の追加改善は現時点では不要と確定し、具体的な問題が出た場合だけ再検討する方針としてタスクを完了へ更新した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-readability-quality。

## 2026-07-28 19:32 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 未取得フィードfaviconの再試行方針
- 実施: faviconの再取得は継続検討とした。起動時に `icon IS NULL` のフィードを別途走査する案を記録。通常の起動時更新は304応答で早期終了するため、未取得faviconを確実には再試行しないと確認した。
- 次: ISS-20260728-missing-feed-favicon-retry の実施要否を判断する。
- 注意: `ba1933b` はフィード・検出・favicon取得を共通User-Agentへ統一した変更であり、再試行実装時も同経路を利用する。

## 2026-07-28 19:33 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: フィード別更新間隔の方針
- 実施: フィード別更新間隔は追加せず、全フィード共通の `refresh_rate` を維持すると確定してタスクを完了へ更新した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-refresh-interval。

## 2026-07-28 19:34 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 設定移行の方針
- 実施: 設定の import / export は追加しないと確定し、フィード・フォルダ移行は既存の OPML import / export を維持する方針としてタスクを完了へ更新した。
- 次: 将来機能候補の棚卸しを継続する。
- 注意: POL-20260728-settings-transfer。認証情報は移行対象にしない。

## 2026-07-28 19:35 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 追加テーマの方針
- 実施: 追加テーマは将来機能として保留し、現行の auto / light / dark を維持すると確定した。
- 次: handoff の残る将来機能候補を順に確認する。
- 注意: POL-20260728-theme-scope。

## 2026-07-28 19:37 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 英語タイトル翻訳の着手時期
- 実施: 翻訳は将来機能として維持し、今週末に着手予定、今日は実装しないと記録した。
- 次: ISS-20260728-title-translation の開始時に外部翻訳サービスと失敗時挙動を決める。
- 注意: 外部サービスの選定・認証情報は未決。

## 2026-07-28 19:39 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: `j` キー記事移動の方針
- 実施: `j` / `k` による記事移動は現状で問題ないため、将来の挙動調整は不要として現行仕様を維持すると確定した。
- 次: handoff の残る将来機能候補を順に確認する。
- 注意: POL-20260728-j-navigation。

## 2026-07-28 19:40 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: フィード移動時の詳細クリアの着手時期
- 実施: フィード／フォルダ移動時に右ペインの記事詳細を空にする機能は、今週末に着手予定、今日は実装しないと記録した。
- 次: ISS-20260728-clear-detail-on-source-change の開始時に、フィード選択・フォルダ選択・`h` / `l` の各経路を実装・検証する。
- 注意: 同一フィード内の記事選択では詳細を維持する。

## 2026-07-28 19:50 JST

- 実行エージェント: Codex
- モデル: 不明
- 作業トピック: 将来機能候補の棚卸し完了
- 実施: 不要・現状維持・将来保留・今週末着手予定をタスクリストとRecordsへ反映。Hikae v1.1.1 を `~/.local/bin/hikae` にSHA256検証のうえ配置し、翻訳・詳細クリア（8月1日予定）、favicon再試行（継続検討）、記事順切替・Pico CSS移行（parked）を登録した。
- 次: 今週末に ISS-20260728-title-translation と ISS-20260728-clear-detail-on-source-change を着手する。ISS-20260728-missing-feed-favicon-retry は継続検討。
- 注意: 未コミット変更は `.handoff/handoff.md`、`docs/tasks.md`、`docs/yarr-research.md`。`git diff --check` は成功。

## 2026-07-30 15:10 JST

- 実行エージェント: Codex
- 作業トピック: staticcheck / gosec の初回仕分け
- 実施: `Worker.mu` の未使用フィールドを削除し、通常テストと staticcheck を通過。gosec 45件をコード上の防御策・実害有無で分類した。
- 次: 必要なら、実害のあるディレクトリ権限とエラー伝播をまとめて修正する。
- 注意: gosec の SSRF/XSS 指摘は `safehttp` と favicon MIME allowlist により設計上抑止済み。

## 2026-07-30 15:14 JST

- 実行エージェント: Codex
- 作業トピック: gosec 実害指摘の修正
- 実施: DB親ディレクトリを新規作成時0700にし、migration・OPML・GReaderの更新失敗を伝播。根拠が固定された誤検出だけを局所的に `#nosec` 抑制した。
- 次: なし
- 注意: gosec は残り23件（設計上許容のG104/G124）。

## 2026-07-30 15:16 JST

- 実行エージェント: Codex
- 作業トピック: タイトル翻訳ブランチのマージ
- 実施: タイトル翻訳・Henji実行確認・gosec実害指摘の修正を完了し、`main` への fast-forward マージを実施する。
- 次: なし
- 注意: gosec の残り23件は設計上許容として確認済み。

## 2026-07-30 15:22 JST

- 実行エージェント: Codex
- 作業トピック: v1.2.0 リリース
- 実施: `v1.2.0` を c006e6e に注釈付きタグで公開。Forgejo Actions run 14、6アセットとSHA256SUMS、ダウンロードしたlinux/arm64版のチェックサム・`--version` を確認した。
- 次: なし
- 注意: 実Henji E2Eは外部利用量が発生するため、今回の再実行は省略し、直近成功済みの記録を利用した。

## 2026-07-30 21:32 JST

- 実行エージェント: Codex
- 作業トピック: v1.2.1 Webログイン認証修正リリース
- 実施: 未認証のWeb UI入口をフォームログインへ固定し、ログイン用Pico CSSを公開。Playwright E2E、通常/race/vet/JS検査、6対象クロスビルドを成功させ、`v1.2.1` を 4c7189d にタグ・公開した。Forgejo Actions run 15 と6バイナリ・SHA256SUMSを確認し、linux/arm64公開物で版番号・healthz・Cookieログインを再確認した。
- 次: なし
- 注意: API／GReaderクライアントのHTTP Basic・ClientLogin互換は維持。公開後の運用記録はこのcheckpointコミットに含まれ、`v1.2.1`タグ自体は直前の修正コミットを指す。

## 2026-07-30 21:44 JST

- 実行エージェント: Codex
- 作業トピック: v1.2.2 favicon公開修正リリース
- 実施: `/favicon.ico` を未認証でSVG faviconとして配信するよう修正し、`v1.2.2` を 3874760 にタグ・公開した。FJA `ci status --tag v1.2.2` でForgejo Actions run 16の完全一致・成功を確認し、6アセットとSHA256SUMS、linux/arm64版の埋め込み版番号を検証した。
- 次: なし
- 注意: FJAはCI監視に使用する。任意Release assetの取得は未対応のため、公開物再検証ではcurlを用いた。

## 2026-08-01 17:32 JST

- 実行エージェント: Codex
- 作業トピック: 古い記事の受信制限とRSS重複防止
- 実施: Settingsに全フィード共通の最大記事年齢（無制限/7/30/90日、既定30日）を追加し、保存前に古い記事を除外。GUIDなしの記事はリンク由来の識別子を用い、同一リンクの既存記事も重複保存しないようにした。
- 次: なし
- 注意: 既存の記事は変更しない。既存の重複行を消す場合は別途クリーンアップが必要。

## 2026-08-01 18:09 JST

- 実行エージェント: Codex
- 作業トピック: v1.2.3 リリース
- 実施: `e71f3c8` を注釈付き `v1.2.3` タグとして公開。Forgejo Actions run 17 の6対象ビルド・チェックサム・Release添付が成功し、公開linux/arm64成果物のSHA-256と埋め込み版番号を確認した。
- 次: なし
- 注意: ユーザー判断により race、ブラウザE2E、実TTYテストは今回実行していない。

## 2026-08-06 18:08 JST

- 実行エージェント: Codex
- 作業トピック: Firefox ブックマーク favicon の最小切り分け
- 実施: SVG、HTML の参照先、互換ルートは維持し、favicon の `Cache-Control: no-store` だけを `public, max-age=604800` に変更。PNG案は採用しなかった。
- 次: Firefox の新規プロファイルでブックマーク保存・再起動後の表示を確認する。
- 注意: 今回は原因切り分け用の最小変更。表示が直らない場合に初めて寸法明示やPNG fallbackを再検討する。

## 2026-08-06 18:30 JST

- 実行エージェント: Codex
- 作業トピック: Firefox ブックマーク favicon の最小切り分け結果
- 実施: ユーザー環境で確認し、favicon が表示された。`no-store` を外して公開キャッシュ可能にした最小修正が有効だった可能性が高い。
- 次: なし。追加のSVG寸法指定やPNG fallbackは不要。
- 注意: 根本原因はFirefoxのブックマーク用favicon保持と`no-store`の組み合わせと判断するが、今回の変更は切り分け結果に基づく最小修正。

## 2026-08-06 18:37 JST

- 実行エージェント: Codex
- 作業トピック: v1.2.4 リリース
- 実施: `b3398e5` を注釈付き `v1.2.4` タグとしてpush。Forgejo Actions run 18が成功し、6バイナリと`SHA256SUMS`がReleaseへ添付された。公開物のチェックサムとlinux/arm64版の埋め込みバージョン`v1.2.4`を確認した。
- 次: なし。
- 注意: ユーザー判断により追加テスト（race、追加E2E、実TTY）は実行していない。通常ゲートはリリース前に成功済み。

## 2026-08-15 15:18 JST

- 実行エージェント: Codex
- 作業トピック: 未読一覧の追加読込
- 実施: 40件単位の無限スクロール監視要素を実スクロール領域 `#item-list` の内側へ移し、一覧リセット後も保持して追加記事の直前に置くよう修正した。`node --check src/assets/javascripts/app.js`、`go test ./...`、`git diff --check` が成功。
- 次: なし。
- 注意: `~/.local/share/pnpm/bin/playwright cli` でheadless Chromiumを起動。100件の未読記事を返すAPIモックで、初期40件から末尾スクロール2回後に100件が一覧へ表示されることを確認した。一時確認用DBは `/tmp/tmp.d8kFQWQFLt` に残っている。

## 2026-08-15 15:35 JST

- 実行エージェント: Codex
- 作業トピック: v1.2.5 リリース
- 実施: `1726110` を注釈付き `v1.2.5` として公開。release profileをv2へ移行し、失敗時のRelease upload経路を除去した。Forgejo Actions run 19が成功し、6バイナリと`SHA256SUMS`を公開。linux/arm64公開物のSHA-256と埋め込み版番号`v1.2.5`を確認した。
- 次: なし。
- 注意: ユーザー判断により今回の追加手動ゲート（race・実サービスE2E・実TTY）は実行していない。通常ゲートと100件一覧のPlaywright APIモックE2Eは成功済み。

## 2026-10-03 16:30 JST

- 実行エージェント: pi
- 作業トピック: Pico CSS 依存の除去（独自 base.css へ移行）

### 実施したこと
- 同梱していた Pico CSS 2.1.1（`src/assets/stylesheets/pico.min.css`）を削除し、独自の `src/assets/stylesheets/base.css` を新規作成した。テーマ変数を `--hayari-*` に改名し、リセット・タイポグラフィ・フォーム・ボタン・カード・ダイアログの各ルールと Pico 由来の配色値を移植した。
- `index.html` / `login.html` の参照、`routes.go` の公開スタイルシート経路（`/stylesheets/base.css`）、`routes_test.go` のテスト（`TestLoginUsesLocalStylesheet`）を base.css 向けに更新し、`app.css`・`app.js` の Pico 言及を整理した。
- 見た目検証は Playwright で実施。旧（Pico）／新（base.css）のログイン・一覧・記事・追加ダイアログ・設定ダイアログ・ダークテーマ計8画面のスクリーンショットがピクセル一致し、主要要素の computed style・座標比較も一致した。

### 次のタスク候補
- 変更のレビュー後にコミット・push。推奨コミットは `refactor: replace Pico CSS with bundled base stylesheet`。

### 連絡・注意事項
- 移行中に見つけた挙動差2件を Pico 互換へ合わせた。1) リンク要素が `--pico-color` をプライマリ色へ再定義するため `.icon-btn` のログアウト記号が青くなる挙動は `a` 上の `--hayari-color` 再定義で維持。2) `--pico-muted-background-color` は Pico 未定義でホバー背景が無効だったが、`--hayari-muted-background-color` を定義して薄いホバー表示が有効になった（意図的な唯一の見た目差分。`transparent` にすれば無効化できる）。
- 変更は未コミット（`.handoff/handoff.md`、README 英日、`docs/tasks.md`、`docs/yarr-research.md`、assets、routes / routes_test 含む）。`go test ./...`・`go vet ./...`・`node --check` 成功済み。

## 2026-10-03 17:30 JST

- 実行エージェント: pi
- 作業トピック: v1.2.6 リリース（Pico CSS 除去・browser-e2e 整備込み）

### 実施したこと
- `refactor: replace Pico CSS with bundled base stylesheet`（`2ba43f6`）と `test: add release browser-e2e smoke`（`ad61890`）を main へ push し、注釈付きタグ `v1.2.6` を `ad61890` に作成・push した。
- リリース前ゲート: `go test ./...`・`go vet ./...`・JS 構文確認・`git diff --check`・browser-e2e（`./scripts/browser-e2e-smoke.sh` → `browser-e2e: PASS`、API モック方式・headless Chromium）を成功させた。スクリーンショット比較（Playwright、8画面ピクセル一致）で CSS 移行の見た目一致も確認済み。
- Forgejo Actions run 20（`build-and-release`）がタグ `v1.2.6` とコミット `ad61890` の完全一致で成功。6 バイナリと `SHA256SUMS` が Release へ添付され、公開物の SHA-256（`hayari-linux-arm64: OK`）と埋め込みバージョン `v1.2.6`（linux/amd64 公開物の `--version`）を確認した。

### 次のタスク候補
- なし

### 連絡・注意事項
- ユーザー判断により `go test -race ./...` は今回未実行。profile の reference check からは削除せず、skip は本記録を証拠とする（v1.2.3〜1.2.5 と同じ扱い）。
- リリースプロファイルは再作成不要と確認済み。profile からの workflow render との差分は `permissions: contents: write`、`GOMODCACHE` 差し替え＋`-trimpath`（project 固有保持）、コメント・`id: build` のみで、機能面は一致した。
- browser-e2e は `PLAYWRIGHT_MODULE` に Playwright のモジュールパスを設定して実行する（この VM では `/home/agent/projects/shirushi/node_modules/playwright`）。
