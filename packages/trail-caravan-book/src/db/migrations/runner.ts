import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CaravanDbConnection } from '../connection/types';
import { applyTablePrefix, applyTablePrefixFts } from './023_table_prefix';
import { applyFtsIdentifierTokens } from './030_fts_identifier_tokens';
import { applyReviewTrust } from './037_review_trust';
import { applyCommunitySummaryGeneratedBy } from './038_community_summary_generated_by';
import { applyDriftResolutionKind } from './039_drift_resolution_kind';
import { applyDestructiveDropSpecSources } from './041_drop_spec_sources';
import { applyRebuildContentlessFts } from './042_rebuild_contentless_fts';
import { applyJudgmentLogEntries } from './043_judgment_log_entries';
import { applyJudgmentLogSources } from './045_judgment_log_sources';
import { applyJudgmentMaterials } from './046_judgment_materials';
import { applyDestructiveDropUnusedTables } from './048_drop_unused_tables';
import { applyDestructiveDropCodeAstIngest } from './049_drop_code_ast_ingest';
import { applyDestructiveReviewFromJudgmentLog } from './054_review_from_judgment_log';
import { applyDestructiveDropLegacyInstructionTables } from './056_drop_legacy_instruction_tables';
import { applyDestructiveDropKnowledgeGraph } from './058_drop_knowledge_graph';

interface MigrationDef {
  readonly version: number;
  /** SQL ファイル移行。apply とどちらか一方を必ず持つ。 */
  readonly file?: string;
  /** code 移行（存在ガード等、SQL だけで書けない冪等化が要る場合）。 */
  readonly apply?: (conn: CaravanDbConnection) => void;
  /** true なら FTS5 が無い SQLite ビルド (sql.js 既定 WASM 等) では skip する。 */
  readonly requiresFts5?: boolean;
}

const MIGRATIONS: MigrationDef[] = [
  { version: 1, file: '001_initial.sql' },
  { version: 2, file: '002_phase2.sql' },
  { version: 3, file: '003_phase2_5.sql' },
  { version: 4, file: '004_pipeline_scope.sql' },
  { version: 5, file: '005_phase2_7_doc_session.sql' },
  { version: 6, file: '006_review_pipeline_scope.sql' },
  { version: 7, file: '007_phase2_7_agent.sql' },
  { version: 8, file: '008_phase3.sql' },
  { version: 9, file: '009_phase4.sql' },
  { version: 10, file: '010_pipeline_heartbeat.sql' },
  { version: 11, file: '011_failed_items_retry_scope.sql' },
  { version: 12, file: '012_function_entity_lifecycle.sql' },
  { version: 13, file: '013_rag_fts.sql', requiresFts5: true },
  { version: 14, file: '014_spec_doc_reference_type.sql' },
  { version: 15, file: '015_checklist_ref.sql' },
  { version: 16, file: '016_review_workspace.sql' },
  { version: 17, file: '017_pipeline_run_ledger.sql' },
  { version: 18, file: '018_pipeline_run_logs.sql' },
  { version: 19, file: '019_pipeline_run_logs_source.sql' },
  { version: 20, file: '020_workspace_scope.sql' },
  { version: 21, file: '021_review_body_backfill_scope.sql' },
  { version: 22, file: '022_review_finding_extracted_by.sql' },
  { version: 23, apply: applyTablePrefix },
  { version: 24, apply: applyTablePrefixFts, requiresFts5: true },
  { version: 25, file: '025_defines_predicate.sql' },
  { version: 26, file: '026_entity_layout.sql' },
  { version: 27, file: '027_entity_layout_degree.sql' },
  { version: 28, file: '028_community_summaries.sql' },
  { version: 29, file: '029_code_edge_predicates.sql' },
  { version: 30, apply: applyFtsIdentifierTokens, requiresFts5: true },
  { version: 31, file: '031_search_events.sql' },
  { version: 32, file: '032_search_event_source.sql' },
  { version: 33, file: '033_review_finding_target_inferred_by.sql' },
  { version: 34, file: '034_review_finding_addressed_signals.sql' },
  { version: 35, file: '035_pipeline_run_skipped.sql' },
  { version: 36, file: '036_review_finding_category_inferred_by.sql' },
  { version: 37, apply: applyReviewTrust },
  { version: 38, apply: applyCommunitySummaryGeneratedBy },
  { version: 39, apply: applyDriftResolutionKind },
  { version: 40, file: '040_drop_search_events.sql' },
  // 41・42 は 43〜46 より後に登録したので、既存 DB には 46 の後に当たる（runner は適用済みの版の集合で
  // 判定し、最大版や連番を見ない）。42 は 41 が消したノードを索引から外すため、必ず 41 の後に置く
  { version: 41, apply: applyDestructiveDropSpecSources },
  { version: 42, apply: applyRebuildContentlessFts, requiresFts5: true },
  { version: 43, apply: applyJudgmentLogEntries },
  // 45 は 44（未登録）を飛ばして先に登録する。44 は後から 43 と 45 の間へ入れる（45 は 44 が触る行に依存しない）
  { version: 45, apply: applyJudgmentLogSources },
  // 46 は列の追加だけ（44 が消す行にも依存しない）
  { version: 46, apply: applyJudgmentMaterials },
  { version: 47, file: '047_drop_episodes_fts.sql', requiresFts5: true },
  // 41 が読む表を消すので、41 より後に置く
  { version: 48, apply: applyDestructiveDropUnusedTables },
  { version: 49, apply: applyDestructiveDropCodeAstIngest },
  // 49 が消したノードを索引から外すため、42 と同じ作り直しを必ず 49 の後に当てる
  { version: 50, apply: applyRebuildContentlessFts, requiresFts5: true },
  { version: 51, file: '051_drop_drift_events_fts.sql', requiresFts5: true },
  // 39・41・49 が触る表を消すので、どれより後に置く
  { version: 52, file: '052_drop_drift_events.sql' },
  { version: 53, file: '053_drop_acceptance_records.sql' },
  { version: 54, apply: applyDestructiveReviewFromJudgmentLog },
  // 54 が消したノードを索引から外す。必ず 54 の後に当てる
  { version: 55, apply: applyRebuildContentlessFts, requiresFts5: true },
  { version: 56, apply: applyDestructiveDropLegacyInstructionTables },
  { version: 57, file: '057_drop_flight_reviews.sql' },
  // 23〜55 が触るノード・辺・全文索引を消すので、どれより後に置く
  { version: 58, apply: applyDestructiveDropKnowledgeGraph },
  // 41・54・58 が行を消す caravan_failed_items を表ごと消すので、どれより後に置く
  { version: 59, file: '059_drop_point_resolutions_failed_items.sql' },
  // 4〜35 が作り変え、59 までのテストが行を入れる 3 表を消すので、どれより後に置く
  { version: 60, file: '060_drop_pipeline_tables.sql' },
]
// 未登録の migration（ファイルはあるが、まだ MIGRATIONS に入れない）:
//   44: 044_purge_legacy_judgment_records.ts の applyDestructivePurgeLegacyJudgmentRecords（MCP が書いた
//       判断・指示・論点の回答と、人が付けた drift の解決・レビューの手動リンクの削除。spec 31.trail/24 §4.1）
// 登録した migration は、その版の拡張を導入して DB を開いた時に当たる（mcp-trail も導入済みの拡張の dist から
// 起動する）。44 は log.md から再現できない人の判断を消すので、caravan-book.db を退避してから当てる手順が
// 決まるまで登録しない。登録するときは 43 と 45 の間に置き、__tests__/runnerUnregistered.test.ts を書き換える。

/**
 * 適用済みになるはずの migration 件数 `[FTS5 非対応環境, FTS5 対応環境]`。
 * FTS5 非対応環境では `requiresFts5` の migration が適用されないため 2 値を持つ。
 * テスト側が件数をハードコードすると migration 追加のたびに期待値が陳腐化するため公開する。
 */
export const EXPECTED_MIGRATION_COUNTS: readonly [number, number] = [
  MIGRATIONS.filter((migration) => !migration.requiresFts5).length,
  MIGRATIONS.length,
];

/**
 * 全文索引の対象の表を最後まで消した版（058）。これが当たった DB では、FTS5 の無い環境で後回しになっていた
 * 移行を当てない（索引を作り直す版は、消えた caravan_entities を読んで失敗する）。代わりに、残っている
 * 全文索引を消してから適用済みとして記帳する。FTS5 の無い SQLite は FTS5 の仮想表を DROP できないので、
 * FTS5 のある環境で開かれるまで記帳しない。
 */
const FTS_RETIRED_AT_VERSION = 58;

/** FTS5 が要る移行が作ったことのある全文索引。058 の時点で、どれも読む機能が無い */
const DROP_RETIRED_FTS_TABLES = `
DROP TABLE IF EXISTS caravan_entities_fts;
DROP TABLE IF EXISTS caravan_episodes_fts;
DROP TABLE IF EXISTS caravan_drift_events_fts;
`;

let cachedFts5: WeakMap<CaravanDbConnection, boolean> | null = null;

export function hasFts5(conn: CaravanDbConnection): boolean {
  cachedFts5 ??= new WeakMap();
  const cached = cachedFts5.get(conn);
  if (cached !== undefined) return cached;
  let supported = false;
  try {
    conn.execMany(
      `CREATE VIRTUAL TABLE temp.__fts5_probe USING fts5(content); DROP TABLE temp.__fts5_probe`,
    );
    supported = true;
  } catch {
    // 例外は「この SQLite に FTS5 が無い」という判定結果そのもの。FTS5 が要る migration だけが飛ばされる。
    supported = false;
  }
  cachedFts5.set(conn, supported);
  return supported;
}

/**
 * 未適用の migration を当てる。
 *
 * `include` はテスト専用で、当てる版を絞って「旧版が作った DB」を再現するために使う。本番では渡さない。
 */
export function runMigrations(
  conn: CaravanDbConnection,
  include: (version: number) => boolean = () => true,
): void {
  conn.execMany(`CREATE TABLE IF NOT EXISTS _migrations (
    version    INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  ) STRICT`);

  const result = conn.exec('SELECT version FROM _migrations');
  const applied = new Set<number>((result[0]?.values ?? []).map((r) => Number(r[0])));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version) || !include(migration.version)) continue;
    if (migration.requiresFts5 && !hasFts5(conn)) {
      const ts = new Date().toISOString();
      const migrationLabel = migration.file ?? `v${migration.version}`;
      // eslint-disable-next-line no-console
      console.log(
        `[${ts}] [WARN] trail-caravan-book: migration ${migrationLabel} skipped (SQLite build lacks FTS5)`,
      );
      continue;
    }
    if (migration.requiresFts5 && applied.has(FTS_RETIRED_AT_VERSION)) {
      conn.execMany(DROP_RETIRED_FTS_TABLES);
      recordApplied(conn, applied, migration.version);
      continue;
    }
    if (migration.apply) {
      migration.apply(conn);
    } else if (migration.file) {
      const sqlPath = path.join(__dirname, migration.file);
      const sql = fs.readFileSync(sqlPath, 'utf8');
      conn.execMany(sql);
    } else {
      throw new Error(
        `trail-caravan-book: migration v${migration.version} has neither file nor apply`,
      );
    }
    recordApplied(conn, applied, migration.version);
  }
}

function recordApplied(conn: CaravanDbConnection, applied: Set<number>, version: number): void {
  conn.run(`INSERT INTO _migrations (version, applied_at) VALUES (?, ?)`, [version, new Date().toISOString()]);
  applied.add(version);
}
