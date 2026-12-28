/**
 * `pipeline-status.json` に記録する 2 scope。
 *
 * 重い依存 (sql.js / better-sqlite3) を一切持たない軽量モジュール。
 * index から static import してよい (openCaravanDbSession 経由だと遅延 require 対象の
 * 重いモジュールを eager load してしまうため、scope 定義のみここに分離する)。
 */
export const PIPELINE_SCOPES = [
  'bug_history_incremental',
  'judgment_log_incremental',
] as const;

/** `PIPELINE_SCOPES` のいずれか。 */
export type PipelineScope = (typeof PIPELINE_SCOPES)[number];
