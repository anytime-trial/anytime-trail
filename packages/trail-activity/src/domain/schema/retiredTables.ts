/**
 * 廃止した機能が activity.db に残したテーブルの一覧。
 *
 * activity.db にはマイグレーション台帳が無いため、trail-db の TrailDatabase が初期化のたびに
 * 本一覧を `DROP TABLE IF EXISTS` する（存在しなければ no-op で冪等）。インデックスはテーブルと
 * 一緒に消える。接頭辞移行（tablePrefixMigration）の改名表からは外してあるため、旧名
 * （接頭辞なし）が残る DB もあり得る — 新名・旧名の両方を載せる。
 *
 * 機能を廃止するときは、DDL・改名表からテーブルを外し、ここへ追記する。
 */
export const RETIRED_ACTIVITY_TABLES: readonly string[] = [
  // C4 の手入力（2026-12-21 廃止）。子（relationships / groups）を親（elements）より先に並べる。
  'activity_c4_manual_relationships',
  'activity_c4_manual_groups',
  'activity_c4_manual_elements',
  'c4_manual_relationships',
  'c4_manual_groups',
  'c4_manual_elements',
  // 検証台帳（2026-12-21 廃止）。
  'activity_verification_runs',
  'verification_runs',
  // DORA 指標の月次集計とソース横断の相関（2026-12-27 廃止）。書き込むだけで、読む画面も API も無かった。
  'activity_dora_metrics',
  'activity_cross_source_correlations',
  'dora_metrics',
  'cross_source_correlations',
  // 受入台帳（2026-12-28 廃止）。caravan-book.db へ移す前（2026-08-07 まで）の表。移した先は caravan-book の 053 が消す。
  'acceptance_records',
  // 緊急イベントの監査ログと、ユーザーの事後修正指示の記録（2026-12-28 廃止）。前者は読む画面が無く、後者は記録するフックを先に廃止していた。
  'activity_emergency_log',
  'activity_user_feedback_entries',
  'emergency_log',
  'user_feedback_entries',
  // ファイル別・関数別の解析値（2026-12-28 廃止）。C4 の色分け・関数の散布図・get_important_files を機能ごと廃止した。
  'activity_current_file_analysis',
  'activity_current_function_analysis',
  'current_file_analysis',
  'current_function_analysis',
  // 境界ずれの検知（2026-12-28 廃止）。記録するだけで、読む MCP ツールが使われていなかった。
  'activity_boundary_drift_warnings',
  'activity_boundary_drift_runs',
  'boundary_drift_warnings',
  'boundary_drift_runs',
  // コミット時点のコードグラフ（2026-12-28 廃止）。スライダーのコミット粒度ごと廃止した。リリース時点のグラフは残る。
  'activity_commit_code_graphs',
  'commit_code_graphs',
  // セーフポイント（2026-12-28 廃止）。記録していた Stop フックを先に廃止していた。
  'activity_safe_points',
  'safe_points',
  // 振り返り（2026-12-28 廃止）。caravan-book.db へ移す前（2026-08-07 まで）の表と、移すときの退避。移した先は caravan-book の 057 が消す。
  'flight_reviews',
  'flight_reviews__pre_move_backup',
  // ソースの理由コメント（2026-12-28 廃止）。知識グラフの Decision ノードの元だった。知識グラフは caravan-book の 058 が消す。
  'activity_code_decision_comments',
  'code_decision_comments',
  // リリース間の変更ファイル（2026-12-28 廃止）。Supabase / PostgreSQL への同期だけが読み、画面も MCP も読んでいなかった。
  'activity_release_files',
  'release_files',
  // テストカバレッジ（2026-12-28 廃止）。coverage-summary.json の取り込み・C4 の色分け・マトリクス・Supabase への同期を機能ごと廃止した。
  'activity_current_coverage',
  'activity_release_coverage',
  'current_coverage',
  'release_coverage',
];
