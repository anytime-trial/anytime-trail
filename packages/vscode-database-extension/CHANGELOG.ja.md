# 変更履歴

"Anytime Database" 拡張機能の主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/) に基づいています。

## [Unreleased]

### 修正

- README の言語切り替えリンク（日本語 | English）が、なくなったファイルを指して開けなかったのを直した。ER 図の説明にある `graph-core` のリンクも、今の置き場所を指すように直した。

## [0.5.1] - 2026-12-28

### 修正

- C4 図などのもとになるグラフ（1 件で十数 MB）を Supabase へ送るとき、途中で接続を切られて失敗することがある問題を直した。圧縮して送る。**圧縮したグラフは、対応した版の trail-web でだけ表示できる。trail-web を自分で公開している場合は、先に trail-web を更新する。**
- 名前が空のリポジトリが `activity.db` にあると、Supabase への同期が `trail_repos_repo_name_key` の一意制約違反で止まる問題を直した。Supabase 側の「リポジトリ不明」の行（`repo_id` が 0）に対応づけて送る。

## [0.5.0] - 2026-12-28

### 削除

- `activity.db` の、使わなくなったテーブルを削除しました。対象は、DORA 指標の月次集計（`activity_dora_metrics`）、ソース横断の相関（`activity_cross_source_correlations`）、古い受入台帳（`acceptance_records`）、緊急操作の監査ログ（`activity_emergency_log`）、修正指示の記録（`activity_user_feedback_entries`）、ファイル別・関数別の解析結果（`activity_current_file_analysis`、`activity_current_function_analysis`）、設計と実装のずれの検出（`activity_boundary_drift_runs`、`activity_boundary_drift_warnings`）、コミット時点のコードグラフ（`activity_commit_code_graphs`）、セーフポイント（`activity_safe_points`）、旧版の振り返りの記録（`flight_reviews`、`flight_reviews__pre_move_backup`）、理由コメント（`activity_code_decision_comments`）、リリース間の変更ファイル（`activity_release_files`）、テストカバレッジ（`activity_current_coverage`、`activity_release_coverage`）です。**この版で最初に Supabase へ同期したときに、残っている行ごと消えます。元に戻せません。** Anytime Trail を更新していなくても消えます。残したい場合は、更新の前に VS Code を終了し、`activity.db` を複製してください。

## [0.4.1] - 2026-12-27

### 修正

- Supabase のエラーなど、Error でない値のエラーがログに `[object Object]` と出る問題を直した。中身を JSON で出す。パスワード・トークン・API キーなど認証情報の項目の値は `[REDACTED]` に置き換える。
- ER 図に、スクリーンリーダーが読み上げる名前を付けた。

### セキュリティ

- エディタの Content Security Policy で使う nonce を、暗号用の乱数で作るようにした。

## [0.4.0] - 2026-12-26

### 修正

- SQL 入力欄から実行した `INSERT ... SELECT`・`UPDATE`・`DELETE` が、`anytimeDatabase.query.maxRows` + 1 件（既定では 1,001 件）で黙って打ち切られる問題を直した。0.3.14 以前でこれらの文を実行した場合、データの一部しか変わっていない可能性がある。
- ページ取得の応答が遅れて届いたとき、新しい表示を古い内容で上書きする問題を直した。
- DB を開いているだけでは、他のプロセスの書き込みを止めなくなった。書き込みロックは最初の変更文で取り、保存か取り消しで手放す。開いた DB を WAL へ変換することもやめた。
- 拡張の起動時に `activity.db` を作成・マイグレーションしなくなった。Trail DB は Supabase 同期の実行時に初めて開く。フォルダを開いていないときは作らない。
- `INSERT ... RETURNING` や `PRAGMA user_version = n` を実行したとき、未保存として扱うようにした。
- `Ctrl+Z` で未保存の表示だけが消え、閉じるときに確認なしで変更が破棄される問題を直した。
- ハイフンや日本語を含む名前のテーブルが 1 つあると、DB 全体が開けない問題を直した。
- webview が再読込されると「Loading database...」のまま戻らない問題を直した。
- SQL 入力欄から DDL・`PRAGMA`・`INSERT ... RETURNING` を実行すると構文エラーになる問題を直した。
- テーブルを開くと行の取得が止まらずに繰り返される問題を直した。
- `PRAGMA journal_mode` の参照や `EXPLAIN` 付きの文で、未保存の表示になる問題を直した。
- 実行した文が SQLite にトランザクションごと取り消されたとき、先に行った未保存の変更も消えたことをエラーで知らせる。
- 未保存の変更があるままウィンドウを閉じるとき、バックアップ済みとして確認を省かないようにした。
- 行コメントで終わる `SELECT` に、行数の上限が効かない問題を直した。

### 変更

- `BEGIN` / `COMMIT` / `ROLLBACK` / `SAVEPOINT` / `RELEASE` を SQL 入力欄から実行できなくした。確定と破棄は保存と取り消しで行う。
- 活動バーの Trail DB の最終取り込み時刻は、Supabase 同期を実行するまで表示しない。

### セキュリティ

- S3 と Supabase の送信先・認証情報の設定（`anytimeDatabase.s3.*`・`anytimeTrail.remote.*`）を、ワークスペースの設定から読まないようにした。開いたリポジトリの `.vscode/settings.json` で、バックアップの送信先を差し替えられた。
- 信頼されていないワークスペースでは、`anytimeDatabase.storagePath` と `anytimeDatabase.openMode` のワークスペース設定を無視する。

## [0.3.14] - 2026-11-30

### 修正

- 「バックアップから復元」を、SQLite のオンラインバックアップ API での書き戻しに替えた。Trail のデーモンや他のウィンドウが DB を開いたままでも、復元で DB が壊れない。開いたままの接続にも、復元した内容がその場で見える。

### Database Core (database-core / database-viewer)

- SQLite 経由のコピー `copySqliteDbOnline` と、`FileBackupManager` の `snapshot` / `onlineCopy` 経路を追加した。`restoreFromBackup` は Promise を返す。

## [0.3.13] - 2026-10-03

### Database Core (database-core / database-viewer)

- メニューのバックドロップを `aria-hidden` で隠すようにし、軽微なリファクタリングを行った（挙動の変更なし）。

## [0.3.12] - 2026-09-13

### Database Core (database-core / database-viewer)

- リストの選択行が `aria-current` で状態を伝えるようにし、メニューのバックドロップへ `role="presentation"` を付けた（Sonar S6811）。

## [0.3.11] - 2026-08-20

### 修正

- `webpack --mode production` が `copy-webpack-plugin` の emit した vendored CJS（`better-sqlite3` / `bindings` / `file-uri-to-path`）を minify し、`bindings` が native バイナリの位置を求めるスタックトレースの仕掛けを壊していた。本拡張は常に `nativeBinding` を明示しているため実害は出ていなかったが、壊れたファイルが `dist` に載っていた。copy pattern に `info: { minimized: true }` を付けた。

### Database Core (database-core / database-viewer)

- バージョン更新のみ。機能変更はない。

## [0.3.10] - 2026-08-11

### 変更

- 挙動不変の複雑度リファクタが入った `trail-activity` / `trail-db` / `graph-core` を取り込んで再ビルドした。拡張自体の変更はない。

### Database Core (database-core / database-viewer)

- バージョン更新のみ。機能変更はない。

## [0.3.9] - 2026-08-09

### 変更

- 拡張のエントリ・データベースプロバイダ・ビルド設定を `trail-core` → `trail-activity` のパッケージ改名へ追随させた。バンドル内容は変わるが、動作の差はない。

## [0.3.8] - 2026-08-08

### 変更

- Trail のデータベース改名に追従し、設定説明とローカライズ文字列の参照を `activity.db` へ更新した。

## [0.3.7] - 2026-08-03

### 変更

- 拡張マニフェストに `homepage` を追加し、Marketplace のページからプロジェクトサイトへ辿れるようにした。
- README にプロジェクトサイトと他の Anytime 拡張へのリンクを追加した。

### Database Core (database-core / database-viewer)

- 変更なし（バージョン同期のみ）

## [0.3.6] - 2026-08-01

### 変更

- 更新後のビューアバンドルで再ビルドした。

### Database Core (database-core / database-viewer)

- database-viewer のスタイル注入を ui-core の `ensureStyle` へ集約

## [0.3.5] - 2026-07-30

### 修正

- `ts-loader` の `configFile` を絶対パスで固定し、親方向探索がルートの `tsconfig` を掴んで空のプログラムになる間欠的なビルド失敗を解消した。

## [0.3.4] - 2026-07-22

### 修正

- Codex セッションの `messages` が消失する `@anytime-markdown/trail-db` の修正を同梱。Codex 取り込み経路は `messages.uuid` を `codex-${seq}`（`seq` はセッションごとに 0 リセット）で採番しており、`messages.uuid` は全セッション横断の PRIMARY KEY で `INSERT OR REPLACE` されるため、後から取り込んだセッションが先行セッションの行を無言で上書きしていた（Codex 243 セッション中 23 件しか `messages` が残っておらず、trail-viewer のエージェントタブに Codex のバーが描画されなかった）。uuid 採番にセッション ID を含めるよう修正し、旧採番の残骸を除去する migration を追加。
- 同一修正に対するマージ前レビュー指摘の対処として、依存テーブル `message_tool_calls` の削除漏れ（FK 無効化のため orphan が静かに蓄積し、再取り込みでツール呼び出しが二重計上され得た）と、uuid を導出する 2 経路（取り込み経路とコミット突合経路）が `event_msg` を含む rollout で `seq` の進み方が食い違っていた問題を修正。

### Database Core (database-core / database-viewer)

- 機能変更なし（依存更新のみ）。

## [0.3.3] - 2026-07-17

### Database Core (database-core / database-viewer)

- `FileBackupManager` が 2 GiB 以上のファイルを全読み込みせずに扱えるようになり、非圧縮世代を世代系列として扱うようになりました。バックアップサフィックス指定と失敗ラッチ無効化のオプションを追加しています。

## [0.3.2] - 2026-07-14

### 修正

- 拡張機能が表示する日時をローカルタイムゾーンで表示するようにしました。WSL の Extension Host は `TZ=UTC` で動くため、`Date` のローカル getter が UTC 値を返していました。

## [0.3.1] - 2026-06-13

### 変更

- TypeScript 6.0.3 へアップグレード（モノレポ全体のビルドツールチェーン更新）。

## [0.3.0] - 2026-06-08

### 変更

- `database-viewer` の自前テーマ化に追随し、冗長な MUI ラッパを除去。

### 修正

- VS Code Node 24 ターゲット（Node 24 ABI）向けにビルドした `better-sqlite3` を同梱し、`prepare-native` の reuse をターゲット一致時のみに限定。

### Database Core (database-core / database-viewer)

- `database-viewer` の `@mui` を全廃し自前 `ui/` キットへ置換（MUI 削減 Phase3d）。

## [0.2.5] - 2026-05-27

### Database Core (database-core / database-viewer)

- SonarCloud コード品質改善（認知的複雑度削減・機械的安全修正）。

## [0.2.4] - 2026-05-24

### 変更

- `storagePath` / `docsPath` の設定を trail 拡張から database 拡張側へ移行

### Database Core (database-core / database-viewer)

- `database-core`: `limitDetection` の正規表現から二重 `\s*` による多項式 ReDoS を除去

## [0.2.3] - 2026-05-21

### 変更

- `database-core` / `database-viewer` 0.2.3 に合わせたバージョン更新（拡張固有のソース変更なし）

### Database Core (database-core / database-viewer)

- `database-core`: ユニットテストカバレッジを 99% に改善（各 Adapter を 90%+ に）

## [0.2.2] - 2026-05-20

### セキュリティ

- `makeTransport` の `postMessage` データ形状を検証してからリスナーへ通知するよう修正: `typeof === 'object'` および `typeof type === 'string'` ガードを追加し `InsufficientPostmessageValidation`（SnykCode）を解消

### Database Core (database-core / database-viewer)

- バージョン同期のみ (ソース変更なし)

## [0.2.1] - 2026-05-17

### 追加

- VSIX に MIT `LICENSE` ファイルを同梱。`package.json` では `"license": "MIT"` を宣言済みだったが、公開拡張機能本体にライセンス全文が含まれていなかったため追加

### Database Core (database-core / database-viewer)

- バージョン同期のみ (ソース変更なし)

## [0.2.0] - 2026-05-16

### 追加

- `anytime-database.uploadBackupToS3` コマンド: TreeView の最新世代 `.bak.1.gz` を AWS S3 へ手動アップロード
- 設定 `anytimeDatabase.s3.bucket` / `s3.region` / `s3.prefix` / `s3.accessKeyId` / `s3.secretAccessKey` を追加
- ワークスペース内の全 DB ファイルを SQLite ツリーノードに一覧表示

### 変更

- バックアップ UI を `vscode-trail-extension` から `vscode-database-extension` に移管
- `BackupTreeItem` の `contextValue` を分割し、バックアップ種別単位でコマンドを差し向け可能に

### セキュリティ

- 多項式バックトラッキング（ReDoS）対策として正規表現リテラルを強化
- 4 件の webview message listener で origin 検証を追加

### Database Core (database-core)

- `trail-db` から `FileBackupManager` を `database-core` に分離し、ローリングバックアップ処理を共通化

## [0.1.0] - 2026-05-15

### 追加

- 初回リリース。VS Code 用 SQLite データベースブラウザ
- `*.db` / `*.sqlite` / `*.sqlite3` / `*.db3` ファイルの Custom Editor
- Activity Bar `Anytime Database` パネル（SQLite / Supabase / PostgreSQL バックエンド、ステータス、最終インポート時刻、Backups ツリー）
- 設定:
  - `anytimeDatabase.openMode` (readwrite / readonly)
  - `anytimeDatabase.query.maxRows` (既定 1000)
  - `anytimeDatabase.query.warnThresholdMs` (既定 5000)
- コマンド:
  - `anytime-database.syncToSupabase`
  - `anytime-database.reconnectSupabase`
- per-platform VSIX 配布（linux/darwin/win32 × x64/arm64）。`better-sqlite3` ネイティブバイナリ向け
- read-write モードで `BEGIN IMMEDIATE` → `COMMIT` / `ROLLBACK` のトランザクション分離方式 Save
- WebView ↔ Extension Host IPC ブリッジ（ready ハンドシェイク方式で取りこぼし防止）
- l10n バンドル (`l10n/bundle.l10n.json` + `l10n/bundle.l10n.ja.json`) を導入。ツリーアイテムラベルを多言語化
- `DbLogger` (`Anytime Database` Output チャンネル) に timestamp と `Error.stack` を出力

### 変更

- 拡張機能バンドルから `sql.js` を撤去し、ネイティブ `better-sqlite3` のみに統一（Phase 4）
- `database-viewer` の自己完結 i18n 移行に合わせて webview の shim を更新

### 修正

- webview バンドルでの `navigator` アクセスと動的 import 解決の不整合を解消

### Database Core (database-core / database-viewer)

- SQLite アダプタ層 (`BetterSqlite3Adapter`, `SqlJsAdapter`, `PaginatedSqlSheetAdapter`) とデータベース UI (`DatabaseEditor`, `ErdView`, `TableTree`, `ResultGrid`, `SqlEditorPanel`) を初回リリース。詳細は `packages/database-core/CHANGELOG.ja.md` および `packages/database-viewer/CHANGELOG.ja.md` を参照
- `database-viewer` を自己完結 i18n に移行（公開 API 経由でメッセージを参照）
