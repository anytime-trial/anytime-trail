# 変更履歴

"mcp-trail" パッケージの主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) に基づいています。

## [Unreleased]

### 変更

- MCP ツール `get_bug_causality` を `get_bug_history` へ、`list_unaddressed_review_findings` と `get_review_history` を新しい `list_review_findings` へ統合し、元の 3 ツールを削除した。
  - `get_bug_history` は、`commit_sha`・`query`（件名の語）・フォルダでも絞り込める。`detail: full` で、修正の理由（`why`）と再発の件数（`recurrence`）を返す。`get_bug_causality` の `cards`・`matched` は無くなり、`items` で返す。条件を付けなければ、空でなく全体から新しい順に返す。
  - `list_review_findings` は、既定で未対処の指摘だけを返す。`status: all` で対処済みも返す。親レビューの題名・日時と、対処の日時・コミットも返す。`get_review_history` と違い、レビューごとにまとめず指摘を 1 件ずつ返す。`limit` の既定は 50 で、レビューの `source_kind`・`source_ref`・`target_kind`・`severity_overall` は返さない。

### 修正

- `get_plan_context` の `cochange_partners` が、削除済み・改名前のファイルを返していた。改名をたどって現在のパスにまとめ、現存しないファイルは除いて件数を `missing_files_excluded` に返す。変更予定のパスの配下にあるファイルも、共変更の相手に含めない。
- `get_plan_context` の `recurring_bugs` が、パッケージと分類が同じ不具合をまとめ、1 回だけの不具合や別のファイルの不具合も含んでいた。2 回以上直したファイルごとに返す（`package`・`category` の代わりに `file_path`）。改名前のパスに付いた不具合も数える。レビュー指摘への対処は数えず、件数を `review_fixes_excluded` に返す。現存しないファイルは除き、件数を `missing_files_excluded` に含める。
- 未対処のレビュー指摘の一覧（現 `list_review_findings`）が、別のリポジトリへ移したファイルなど、現存しないファイルへの指摘を返していた。除いて件数を `meta.incomplete` の `missing_files_excluded` に返す（`include_missing_files` で含められる）。後で対応と決めた指摘と、対処の記録が無い指摘を `handling` で区別し、`target_repo` も返す。

### 削除

- `get_bug_history`・`get_bug_causality`・`get_review_history`・`list_unaddressed_review_findings`・`get_plan_context` の `meta` から、`asOf`・`asOfSource` と `incomplete` の `ingest_error` を削除した。元の表 `caravan_pipeline_state` と `caravan_pipeline_runs` の廃止による。これらのツールの `meta` は `incomplete` だけを持ち、理由が無ければ空のオブジェクトになる。コードグラフ系のツールの `meta` は変わらない。
- MCP ツール `evaluate_approval_policy`・`get_odd_policy`・`record_plan_snapshot`・`verify_plan_snapshot`・`get_threat_framework`・`get_doctrine_agreement`・`list_instruction_judgments`・`evaluate_doctrine_gate`・`get_acceptance_review`・`list_review_target_hints`・`evaluate_reverse_spec`・`list_recurring_bugs`・`get_cochange_partners` を削除した。再発と共変更は `get_plan_context` で引く。`odd.json` は読まなくなる。プランの指紋のテーブル `caravan_plan_snapshots` は消さない。
- ツール `detect_drift` と `explain_drift` を、ドリフト検出の廃止に合わせて削除した。
- ツール `list_boundary_drift` を、境界ドリフト検出の廃止に合わせて削除した。
- ツール `get_important_files` を、元データの解析結果の廃止に合わせて削除した。
- ツール `check_alignment`（設計書追随チェック）を削除した。
- `search_caravan_book` の応答の `episodes` と、`get_bug_causality` の `root_cause_episode` を削除した。会話の取り込みを廃止してから常に空だったため。
- `search_caravan_book` のベクトル検索と環境変数 `OLLAMA_BASE_URL` を廃止し、キーワード検索だけにした。

### 修正

- 配布した `anytime-trail` VSIX で DB 系ツールが全滅し、`Cannot read properties of undefined (reading 'indexOf')` を返していた。production の webpack ビルドが vendored な `bindings` を minify し、native バイナリの解決に使う副作用の無い `dummy.stack` 参照を落としていたため。DB の open を `openBetterSqlite3` へ集約し、バンドル済みの `.node` を `nativeBinding` で明示して `bindings` の解決経路を通らないようにした。
- `list_open_instructions` の caravan-book → activity フォールバックが、無関係な 2 件のエラーとして見えていた。両 DB は open 経路を共有するため、共通原因を `describeDbOpenFailure` 経由で 1 度だけ返す。

### 追加

- `runStartupDbSelfCheck` を追加した。起動時に各 DB を 1 回 readonly で開き、1 つも開けなければ stderr へ明示的に警告する。DB 系ツールの全滅が、個々のツールの 1 行エラーではなく起動時に見える。

### 変更

- DB 改名に追従し、活動・記憶データベースを `activity.db` / `caravan-book.db` として解決するようにした。
- ワークスペースルートの解決を `resolveWorkspacePath`（`src/dbPath.ts`）へ一元化した（2026-08-02）。優先順は `workspacePath` 引数 > `TRAIL_WORKSPACE_PATH` > `process.cwd()`。各ツールが個別に `process.env` を読む重複を除去した
- 全ツールに任意の `workspacePath` 引数を追加した。memory-core 系 13 ツールはこれまで引数を持たず cwd 固定で、別ワークスペースから呼ぶと他プロジェクトの DB を掴み得た
- cwd へフォールバックした場合に stderr へ警告を出すようにした（暗黙のフォールバックをやめる）
- SQLite アクセスを `sql.js` (WASM) から `better-sqlite3` (ネイティブ) に置換。memory-core / trail-db / trail-server も同時に better-sqlite3 一本化済みであり、`vsce package --no-dependencies` 配布の制約も解消したため WASM 経由は不要になった。`openTrailDb` の `tmp + rename` による atomic 書き出しは、better-sqlite3 の close 時 WAL checkpoint に置き換わった。

## [0.10.1] - 2026-05-08

### 追加

- 読み取り系ツール（`get_c4_model` / `list_elements` / `list_groups` / `list_relationships` / `list_communities`）を SQLite 直アクセス化。Anytime Trail サイドバー未起動環境でも MCP ツールが動作する
- 書き込み系ツールに probe ベースの自動切替を追加。TrailDataServer 生存時は HTTP 経由、未起動時は SQLite 直書き（WAL モード + 指数バックオフリトライ）にフォールバック
- 環境変数 `TRAIL_DB_PATH` / `TRAIL_WORKSPACE_PATH` / `MCP_TRAIL_FORCE_DIRECT` を追加（CI / ヘッドレス用途）
- VS Code 拡張が mcp-trail サーバ起動時に `TRAIL_WORKSPACE_PATH` を渡すよう改修

### 修正

- sql.js ローダを `sql-asm.js`（asm.js、16 MB ヒープ固定）から `sql-wasm.js`/`sql-wasm.wasm`（WASM、最大 2 GB ヒープ）に切替。大規模コードグラフ保存時の OOM を回避

### 変更

- `analyze_*` 系ツールは引き続き TrailDataServer 必須。未起動時は明示的なエラーで誘導
- `vsce package --no-dependencies` の配布モデルと整合させるため `sql.js` WASM バックエンドを採用（`better-sqlite3` 不採用）

## [0.10.0] - 2026-05-04

### 追加

- インメモリ DB 競合を回避するコミュニティ書き込みツール（`upsert_community_mappings`・`upsert_community_summaries`）
- 解析パイプライントリガーツールと HTTP API エンドポイントを追加

## [0.9.1] - 2026-05-02

### 変更

- モノレポのワークスペースに追加し、Jest カバレッジ設定を整備
