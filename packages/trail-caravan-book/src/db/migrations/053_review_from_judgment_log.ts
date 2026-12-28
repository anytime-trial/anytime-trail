import type { CaravanDbConnection } from '../connection/types';
import { tableExists } from '../tableExists';

/**
 * 053: レビュー指摘の取り込み元を log.md だけにする（spec 31.trail/24 §8）。
 *
 * - レビュー会話・レビュー文書・GitHub の PR から取り込んだレビューと指摘を、実体（Review・ReviewFinding）、
 *   それに繋がる辺、レイアウトごと消す。コミットとファイルの実体は、ほかの取り込みも使うので残す
 * - 2 表を作り直す。`source_kind` は `judgment_log` だけを受け付け、`caravan_reviews.source_path`（どの log.md
 *   から作ったか）と `caravan_review_findings.disposition`（直した / 対応しない / 後で対応する）を足す
 * - `caravan_judgment_log_entries.label` の CHECK に `指摘` を足す（行はそのまま移す）
 * - 廃止した取り込みの状態と失敗の記録を消す
 *
 * **行が残っている DB でも消す（戻せない）。** log.md にある分は、次の取り込みが作り直す（解釈の版を
 * 上げてあるので、内容の変わらない log.md も読み直される）。
 *
 * superseded_by は索引の無い自己参照の外部キーなので、消す間だけ索引を張る（049 と同じ理由）。
 * 消した実体は contentless FTS5 に残るので、054 で索引を作り直す。
 * 1 トランザクションで行い、途中で失敗したら ROLLBACK して throw する（次回起動で再試行される）。
 */
export function applyDestructiveReviewFromJudgmentLog(conn: CaravanDbConnection): void {
  conn.execMany('BEGIN');
  try {
    conn.execMany(`
      DROP TABLE IF EXISTS temp.mig053_entities;
      CREATE TEMP TABLE mig053_entities (id TEXT PRIMARY KEY);
      INSERT INTO mig053_entities
        SELECT id FROM caravan_entities WHERE type IN ('Review', 'ReviewFinding')
        UNION SELECT review_entity_id FROM caravan_reviews
        UNION SELECT finding_entity_id FROM caravan_review_findings;
      DELETE FROM caravan_edges
       WHERE source_type = 'review'
          OR subject_entity_id IN (SELECT id FROM temp.mig053_entities)
          OR object_entity_id IN (SELECT id FROM temp.mig053_entities);
    `);
    // ドリフトの表は、別の移行で消えていることがある
    if (tableExists(conn, 'caravan_drift_events')) {
      conn.execMany(
        'DELETE FROM caravan_drift_events WHERE subject_entity_id IN (SELECT id FROM temp.mig053_entities)',
      );
    }
    conn.execMany(`
      DROP TABLE caravan_review_findings;
      DROP TABLE caravan_reviews;
      DELETE FROM caravan_entity_layout WHERE entity_id IN (SELECT id FROM temp.mig053_entities);
      CREATE INDEX mig053_superseded_by ON caravan_entities(superseded_by);
      UPDATE caravan_entities SET superseded_by = NULL
       WHERE superseded_by IN (SELECT id FROM temp.mig053_entities);
      DELETE FROM caravan_entities WHERE id IN (SELECT id FROM temp.mig053_entities);
      DROP INDEX mig053_superseded_by;
      DROP TABLE temp.mig053_entities;
      ${CREATE_REVIEWS}
      ${CREATE_FINDINGS}
      ${REBUILD_ENTRIES}
      DELETE FROM caravan_pipeline_state
       WHERE scope IN ('review_incremental', 'review_session_incremental', 'review_body_backfill');
      DELETE FROM caravan_failed_items WHERE scope IN ('review_incremental', 'review_session_incremental');
    `);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }
}

/** UTC の ISO 8601（ミリ秒は任意）だけを通す CHECK の式 */
function isUtc(column: string): string {
  const base = '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]';
  return `(${column} GLOB '${base}.[0-9][0-9][0-9]Z' OR ${column} GLOB '${base}Z')`;
}

const CREATE_REVIEWS = `
CREATE TABLE caravan_reviews (
  id                TEXT PRIMARY KEY,
  source_kind       TEXT NOT NULL CHECK (source_kind IN ('judgment_log')),
  source_ref        TEXT NOT NULL,
  source_path       TEXT NOT NULL CHECK (length(source_path) > 0),
  review_entity_id  TEXT NOT NULL REFERENCES caravan_entities(id) ON DELETE CASCADE,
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
CREATE INDEX idx_memory_reviews_target_kind ON caravan_reviews(target_kind);
CREATE INDEX idx_memory_reviews_reviewed_at ON caravan_reviews(reviewed_at);
CREATE INDEX idx_memory_reviews_severity ON caravan_reviews(severity_overall);
CREATE INDEX idx_memory_reviews_workspace ON caravan_reviews(workspace);
CREATE INDEX idx_caravan_reviews_review_entity ON caravan_reviews(review_entity_id);
CREATE INDEX idx_caravan_reviews_source_path ON caravan_reviews(source_path);`;

const CREATE_FINDINGS = `
CREATE TABLE caravan_review_findings (
  id                       TEXT PRIMARY KEY,
  review_id                TEXT NOT NULL REFERENCES caravan_reviews(id) ON DELETE CASCADE,
  finding_entity_id        TEXT NOT NULL REFERENCES caravan_entities(id) ON DELETE CASCADE,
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
CREATE INDEX idx_memory_review_findings_review ON caravan_review_findings(review_id);
CREATE INDEX idx_memory_review_findings_file ON caravan_review_findings(target_file_path);
CREATE INDEX idx_memory_review_findings_category ON caravan_review_findings(category);
CREATE INDEX idx_memory_review_findings_addressed ON caravan_review_findings(addressed_commit_sha);
CREATE INDEX idx_memory_review_findings_unaddressed ON caravan_review_findings(addressed_at) WHERE addressed_at IS NULL;
CREATE INDEX idx_memory_review_findings_checklist ON caravan_review_findings(checklist_ref);
CREATE INDEX idx_memory_review_findings_target_repo ON caravan_review_findings(target_repo);
CREATE INDEX idx_memory_review_findings_extracted_by ON caravan_review_findings(extracted_by);
CREATE INDEX idx_caravan_review_findings_category_pending
  ON caravan_review_findings(category_inferred_by, category_refine_attempts, recorded_at);
CREATE INDEX idx_caravan_review_findings_finding_entity ON caravan_review_findings(finding_entity_id);`;

const REBUILD_ENTRIES = `
CREATE TABLE mig053_entries (
  id            INTEGER PRIMARY KEY,
  task_id       TEXT NOT NULL CHECK (task_id GLOB 'TASK-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-?*'),
  session_id    TEXT NOT NULL CHECK (length(session_id) > 0),
  entry_at      TEXT NOT NULL CHECK ${isUtc('entry_at')},
  label         TEXT NOT NULL CHECK (label IN (
    '目的', '完了', '承認', '決定', '却下', '訂正', '残り',
    'drift 解決', '指摘', 'レビュー対処', '緊急操作', '振り返り訂正'
  )),
  body          TEXT NOT NULL DEFAULT '',
  children_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(children_json) AND json_type(children_json) = 'array'),
  source_path   TEXT NOT NULL CHECK (length(source_path) > 0),
  line_no       INTEGER NOT NULL CHECK (line_no >= 1),
  created_at    TEXT NOT NULL CHECK ${isUtc('created_at')},
  UNIQUE (source_path, line_no)
) STRICT;
INSERT INTO mig053_entries
  (id, task_id, session_id, entry_at, label, body, children_json, source_path, line_no, created_at)
  SELECT id, task_id, session_id, entry_at, label, body, children_json, source_path, line_no, created_at
    FROM caravan_judgment_log_entries;
DROP TABLE caravan_judgment_log_entries;
ALTER TABLE mig053_entries RENAME TO caravan_judgment_log_entries;
CREATE INDEX idx_caravan_judgment_log_entries_task_id ON caravan_judgment_log_entries(task_id, entry_at);`;
