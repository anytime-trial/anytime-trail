import type { CaravanDbConnection } from '../connection/types';
import { tableExists } from '../tableExists';

/**
 * 058: 知識グラフ（ノードと辺）を廃止する（spec 31.trail/04 冒頭の注記）。
 *
 * - ノードを指す列（`caravan_bug_fixes.bug_entity_id`・`caravan_reviews.review_entity_id`・
 *   `caravan_review_findings.finding_entity_id`）を外す。外部キーと索引を持つ列は DROP COLUMN できないので、
 *   3 表を作り直す。ほかの列と行は、ID ごと引き継ぐ
 * - ノード・辺・配置・述語の定義・コミュニティ要約・全文索引の 6 表を消す
 * - 廃止した取り込み（`code_incremental`・`rag_fts_rebuild`）の状態と失敗の記録を消す
 *
 * **行が残っている DB でも消す（戻せない）。** 辺にしか無い関係（`precedes`・`rationale_for`・`relates_to`）は
 * 作り直せない。指摘への対処・不具合が触れたファイル・不具合を入れたコミットは、表の列に残っている。
 *
 * foreign_keys=ON の接続では、親の表を消すと子の行が連鎖して消える。そのため
 * - 指摘は、レビューの表を消す前に、外部キーの無い一時表へ退避する
 * - ノードの表は、参照する表（3 表・辺・配置）をすべて消すか作り直した後に消す
 * `superseded_by` は索引の無い自己参照の外部キーなので、消す間だけ索引を張る（049・054 と同じ理由）。
 *
 * 1 トランザクションで行い、途中で失敗したら ROLLBACK して throw する（記帳されず、次回起動で再試行される）。
 * 再適用しても失敗しない。
 */
export function applyDestructiveDropKnowledgeGraph(conn: CaravanDbConnection): void {
  conn.execMany('BEGIN IMMEDIATE');
  let ftsKept = false;
  try {
    if (hasColumn(conn, 'caravan_bug_fixes', 'bug_entity_id')) conn.execMany(REBUILD_BUG_FIXES);
    if (
      hasColumn(conn, 'caravan_reviews', 'review_entity_id') ||
      hasColumn(conn, 'caravan_review_findings', 'finding_entity_id')
    ) {
      conn.execMany(REBUILD_REVIEWS);
    }
    conn.execMany(`
      DROP TABLE IF EXISTS caravan_edges;
      DROP TABLE IF EXISTS caravan_entity_layout;
      DROP TABLE IF EXISTS caravan_community_summaries;
    `);
    ftsKept = !dropEntitiesFts(conn);
    if (tableExists(conn, 'caravan_entities')) {
      conn.execMany(`
        CREATE INDEX IF NOT EXISTS mig058_superseded_by ON caravan_entities(superseded_by);
        DROP TABLE caravan_entities;
      `);
    }
    conn.execMany(`
      DROP TABLE IF EXISTS caravan_relation_types;
      DELETE FROM caravan_pipeline_state WHERE scope IN ('code_incremental', 'rag_fts_rebuild');
      DELETE FROM caravan_failed_items WHERE scope IN ('code_incremental', 'rag_fts_rebuild');
    `);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }
  if (ftsKept) {
    // eslint-disable-next-line no-console
    console.log(
      `[${new Date().toISOString()}] [WARN] trail-caravan-book: migration 058 kept caravan_entities_fts (SQLite build lacks FTS5)`,
    );
  }
}

function hasColumn(conn: CaravanDbConnection, table: string, column: string): boolean {
  const rows = conn.exec(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`, [table, column]);
  return (rows[0]?.values.length ?? 0) > 0;
}

/**
 * 全文索引を消す。FTS5 の無い SQLite は、FTS5 で作った仮想表を DROP できない。その DB では索引を残す
 * （ノードの表とは独立した contentless の索引で、読む機能はもう無い）。
 *
 * @returns 消したか、もともと無ければ true
 */
function dropEntitiesFts(conn: CaravanDbConnection): boolean {
  if (!tableExists(conn, 'caravan_entities_fts')) return true;
  try {
    conn.execMany('DROP TABLE caravan_entities_fts');
    return true;
  } catch (err) {
    if (/no such module/i.test(err instanceof Error ? err.message : String(err))) return false;
    throw err;
  }
}

/** UTC の ISO 8601（ミリ秒は任意）だけを通す CHECK の式 */
function isUtc(column: string): string {
  const base = '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]';
  return `(${column} GLOB '${base}.[0-9][0-9][0-9]Z' OR ${column} GLOB '${base}Z')`;
}

const BUG_FIX_COLUMNS = `id, commit_sha, package, category, subject_summary, body_excerpt, affected_file_paths_json,
  related_session_id, introduced_commit_sha, committed_at, recorded_at, workspace`;

const REBUILD_BUG_FIXES = `
DROP TABLE IF EXISTS mig058_bug_fixes;
CREATE TABLE mig058_bug_fixes (
  id                       TEXT PRIMARY KEY,
  commit_sha               TEXT NOT NULL UNIQUE,
  package                  TEXT NOT NULL,
  category                 TEXT NOT NULL CHECK (category IN
    ('spec', 'logic', 'regression', 'typo', 'deps', 'unknown')),
  subject_summary          TEXT NOT NULL,
  body_excerpt             TEXT NOT NULL DEFAULT '',
  affected_file_paths_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(affected_file_paths_json)),
  related_session_id       TEXT,
  introduced_commit_sha    TEXT,
  committed_at             TEXT NOT NULL CHECK ${isUtc('committed_at')},
  recorded_at              TEXT NOT NULL CHECK ${isUtc('recorded_at')},
  workspace                TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO mig058_bug_fixes (${BUG_FIX_COLUMNS}) SELECT ${BUG_FIX_COLUMNS} FROM caravan_bug_fixes;
DROP TABLE caravan_bug_fixes;
ALTER TABLE mig058_bug_fixes RENAME TO caravan_bug_fixes;
CREATE INDEX idx_memory_bug_fixes_package ON caravan_bug_fixes(package);
CREATE INDEX idx_memory_bug_fixes_category ON caravan_bug_fixes(category);
CREATE INDEX idx_memory_bug_fixes_committed_at ON caravan_bug_fixes(committed_at);
CREATE INDEX idx_memory_bug_fixes_session ON caravan_bug_fixes(related_session_id)
  WHERE related_session_id IS NOT NULL;
CREATE INDEX idx_memory_bug_fixes_workspace ON caravan_bug_fixes(workspace);`;

const REVIEW_COLUMNS = `id, source_kind, source_ref, source_path, target_kind, target_refs_json, title, reviewer,
  severity_overall, summary, body_excerpt, reviewed_at, recorded_at, workspace, trust`;

const FINDING_COLUMNS = `id, review_id, finding_index, target_file_path, target_symbol, target_line_start,
  target_line_end, category, severity, finding_text, suggestion_text, disposition, addressed_commit_sha,
  addressed_at, recorded_at, checklist_ref, target_repo, extracted_by, target_inferred_by,
  addressed_signals_json, category_inferred_by, category_refine_attempts, addressed_source_path`;

const REBUILD_REVIEWS = `
DROP TABLE IF EXISTS temp.mig058_findings;
DROP TABLE IF EXISTS mig058_reviews;
CREATE TEMP TABLE mig058_findings AS SELECT ${FINDING_COLUMNS} FROM caravan_review_findings;
DROP TABLE caravan_review_findings;
CREATE TABLE mig058_reviews (
  id                TEXT PRIMARY KEY,
  source_kind       TEXT NOT NULL CHECK (source_kind IN ('judgment_log')),
  source_ref        TEXT NOT NULL,
  source_path       TEXT NOT NULL CHECK (length(source_path) > 0),
  target_kind       TEXT NOT NULL CHECK (target_kind IN ('spec', 'code', 'package', 'release', 'mixed')),
  target_refs_json  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(target_refs_json)),
  title             TEXT NOT NULL,
  reviewer          TEXT NOT NULL DEFAULT '',
  severity_overall  TEXT NOT NULL DEFAULT 'info' CHECK (severity_overall IN ('info', 'warn', 'error')),
  summary           TEXT NOT NULL DEFAULT '',
  body_excerpt      TEXT NOT NULL DEFAULT '',
  reviewed_at       TEXT NOT NULL CHECK ${isUtc('reviewed_at')},
  recorded_at       TEXT NOT NULL CHECK ${isUtc('recorded_at')},
  workspace         TEXT NOT NULL DEFAULT '',
  trust             TEXT NOT NULL DEFAULT 'external' CHECK (trust IN ('primary', 'agent', 'external')),
  UNIQUE (source_kind, source_ref)
) STRICT;
INSERT INTO mig058_reviews (${REVIEW_COLUMNS}) SELECT ${REVIEW_COLUMNS} FROM caravan_reviews;
DROP TABLE caravan_reviews;
ALTER TABLE mig058_reviews RENAME TO caravan_reviews;
CREATE INDEX idx_memory_reviews_target_kind ON caravan_reviews(target_kind);
CREATE INDEX idx_memory_reviews_reviewed_at ON caravan_reviews(reviewed_at);
CREATE INDEX idx_memory_reviews_severity ON caravan_reviews(severity_overall);
CREATE INDEX idx_memory_reviews_workspace ON caravan_reviews(workspace);
CREATE INDEX idx_caravan_reviews_source_path ON caravan_reviews(source_path);
CREATE TABLE caravan_review_findings (
  id                       TEXT PRIMARY KEY,
  review_id                TEXT NOT NULL REFERENCES caravan_reviews(id) ON DELETE CASCADE,
  finding_index            INTEGER NOT NULL,
  target_file_path         TEXT,
  target_symbol            TEXT,
  target_line_start        INTEGER,
  target_line_end          INTEGER,
  category                 TEXT NOT NULL DEFAULT 'other'
    CHECK (category IN ('design', 'a11y', 'security', 'perf', 'naming', 'spec', 'logic', 'other')),
  severity                 TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warn', 'error')),
  finding_text             TEXT NOT NULL,
  suggestion_text          TEXT NOT NULL DEFAULT '',
  disposition              TEXT CHECK (disposition IS NULL OR disposition IN ('fixed', 'dismissed', 'deferred')),
  addressed_commit_sha     TEXT,
  addressed_at             TEXT CHECK (addressed_at IS NULL OR ${isUtc('addressed_at')}),
  recorded_at              TEXT NOT NULL CHECK ${isUtc('recorded_at')},
  checklist_ref            TEXT
    CHECK (checklist_ref IS NULL OR checklist_ref = 'none' OR checklist_ref GLOB '§[0-9]*'),
  target_repo              TEXT,
  extracted_by             TEXT NOT NULL DEFAULT '',
  target_inferred_by       TEXT CHECK (target_inferred_by IS NULL OR target_inferred_by IN ('basename')),
  addressed_signals_json   TEXT CHECK (addressed_signals_json IS NULL
    OR (json_valid(addressed_signals_json) AND json_type(addressed_signals_json) = 'array')),
  category_inferred_by     TEXT NOT NULL DEFAULT '' CHECK (category_inferred_by IN ('', 'llm', 'pending_llm')),
  category_refine_attempts INTEGER NOT NULL DEFAULT 0 CHECK (category_refine_attempts >= 0),
  addressed_source_path    TEXT CHECK (addressed_source_path IS NULL OR length(addressed_source_path) > 0),
  UNIQUE (review_id, finding_index)
) STRICT;
INSERT INTO caravan_review_findings (${FINDING_COLUMNS}) SELECT ${FINDING_COLUMNS} FROM temp.mig058_findings;
DROP TABLE temp.mig058_findings;
CREATE INDEX idx_memory_review_findings_review ON caravan_review_findings(review_id);
CREATE INDEX idx_memory_review_findings_file ON caravan_review_findings(target_file_path);
CREATE INDEX idx_memory_review_findings_category ON caravan_review_findings(category);
CREATE INDEX idx_memory_review_findings_addressed ON caravan_review_findings(addressed_commit_sha);
CREATE INDEX idx_memory_review_findings_unaddressed ON caravan_review_findings(addressed_at) WHERE addressed_at IS NULL;
CREATE INDEX idx_memory_review_findings_checklist ON caravan_review_findings(checklist_ref);
CREATE INDEX idx_memory_review_findings_target_repo ON caravan_review_findings(target_repo);
CREATE INDEX idx_memory_review_findings_extracted_by ON caravan_review_findings(extracted_by);
CREATE INDEX idx_caravan_review_findings_category_pending
  ON caravan_review_findings(category_inferred_by, category_refine_attempts, recorded_at);`;
