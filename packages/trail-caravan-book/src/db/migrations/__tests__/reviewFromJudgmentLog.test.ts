import { rebuildContentlessFtsIndexes } from '../../../maintenance/rebuildContentlessFts';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { applyDestructiveReviewFromJudgmentLog } from '../053_review_from_judgment_log';
import { runMigrations } from '../runner';
import { ftsIds, ids } from './specSourcesFixture';

const AT = '2026-12-01T00:00:00.000Z';

function seed(db: BetterSqlite3CaravanDb): void {
  for (const [id, type] of [['rev', 'Review'], ['rf', 'ReviewFinding'], ['file', 'File'], ['commit', 'Commit'], ['bug', 'Bug'], ['pkg', 'Package']]) {
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, type, id, `zz${id}`, AT, AT, AT],
    );
  }
  db.run(`UPDATE caravan_entities SET superseded_by = 'rf' WHERE id = 'pkg'`);
  for (const [id, s, p, o, type] of [
    ['e-flagged', 'rev', 'flagged', 'rf', 'review'], ['e-addr', 'commit', 'addresses', 'rf', 'review'],
    ['e-prec', 'rf', 'precedes', 'bug', 'review'], ['e-bug', 'bug', 'affects', 'file', 'bug_history'],
  ]) {
    db.run(
      `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'x')`,
      [id, s, p, o, AT, AT, type],
    );
  }
  db.run(
    `INSERT INTO caravan_reviews (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewed_at, recorded_at)
     VALUES ('r1', 'session', 's#m', 'rev', 'code', 't', ?, ?)`,
    [AT, AT],
  );
  db.run(
    `INSERT INTO caravan_review_findings (id, review_id, finding_entity_id, finding_index, finding_text, recorded_at)
     VALUES ('f1', 'r1', 'rf', 0, 'x', ?)`,
    [AT],
  );
  db.run(`INSERT INTO caravan_entity_layout (entity_id, x, y, community_id, graph_version, recorded_at) VALUES ('rf', 0, 0, 1, 'g', ?), ('file', 0, 0, 1, 'g', ?)`, [AT, AT]);
  db.run(
    `INSERT INTO caravan_judgment_log_entries (id, task_id, session_id, entry_at, label, body, source_path, line_no, created_at)
     VALUES (7, 'TASK-20261201-x', 's', ?, '決定', 'b', '/l/log.md', 3, ?)`,
    [AT, AT],
  );
  db.run(`INSERT INTO caravan_pipeline_state (scope, status, last_processed_at) VALUES ('review_incremental', 'idle', ?), ('code_incremental', 'idle', ?)`, [AT, AT]);
  rebuildContentlessFtsIndexes(db);
}

describe('migration 053・054: レビュー指摘の取り込み元を log.md だけにする', () => {
  let db: BetterSqlite3CaravanDb;
  beforeEach(() => {
    db = BetterSqlite3CaravanDb.openInCaravan();
    db.run('PRAGMA foreign_keys = ON');
    runMigrations(db, (version) => version < 53);
    seed(db);
  });
  afterEach(() => db.close());

  it('レビューと指摘を実体・辺・配置・索引ごと消し、ほかの取り込みの実体と辺は残す', () => {
    runMigrations(db);
    expect(ids(db, `SELECT id FROM caravan_reviews`)).toEqual([]);
    expect(ids(db, `SELECT id FROM caravan_review_findings`)).toEqual([]);
    expect(ids(db, `SELECT id FROM caravan_entities ORDER BY id`)).toEqual(['bug', 'commit', 'file', 'pkg']);
    expect(ids(db, `SELECT id FROM caravan_edges`)).toEqual(['e-bug']);
    expect(ids(db, `SELECT entity_id FROM caravan_entity_layout`)).toEqual(['file']);
    expect(ids(db, `SELECT scope FROM caravan_pipeline_state`)).toEqual(['code_incremental']);
    expect(ftsIds(db, 'zzrf')).toEqual([]);
    expect(ftsIds(db, 'zzfile')).toHaveLength(1);
    expect(db.exec('PRAGMA foreign_key_check').flatMap((r) => r.values)).toEqual([]);
    expect(db.exec('PRAGMA integrity_check')[0].values).toEqual([['ok']]);
  });

  it('判断ログの項目を ID ごと残し、指摘のラベルと、対処の状態の列を受け付ける', () => {
    runMigrations(db);
    expect(ids(db, `SELECT id FROM caravan_judgment_log_entries`)).toEqual(['7']);
    db.run(`UPDATE caravan_judgment_log_entries SET label = '指摘'`);
    const review = (kind: string): void =>
      db.run(
        `INSERT INTO caravan_reviews (id, source_kind, source_ref, source_path, review_entity_id, target_kind, title, reviewed_at, recorded_at)
         VALUES ('r', ?, 's#t', 'log.md', 'pkg', 'code', 't', ?, ?)`,
        [kind, AT, AT],
      );
    for (const kind of ['session', 'review_doc', 'pr_comment', 'agent']) expect(() => review(kind)).toThrow(/CHECK/);
    review('judgment_log');
    const finding = (index: number, disposition: string): void =>
      db.run(
        `INSERT INTO caravan_review_findings (id, review_id, finding_entity_id, finding_index, finding_text, disposition, recorded_at)
         VALUES (?, 'r', 'pkg', ?, 'x', ?, ?)`,
        [`f${index}`, index, disposition, AT],
      );
    ['fixed', 'dismissed', 'deferred'].forEach((d, i) => finding(i, d));
    expect(() => finding(9, 'other')).toThrow(/CHECK/);
  });

  it('ドリフトの表が別の移行で消えていても通り、記帳の前に落ちて当て直しても失敗しない', () => {
    db.run('DROP TABLE caravan_drift_events');
    applyDestructiveReviewFromJudgmentLog(db);
    expect(() => applyDestructiveReviewFromJudgmentLog(db)).not.toThrow();
    expect(ids(db, `SELECT id FROM caravan_judgment_log_entries`)).toEqual(['7']);
  });

  it('途中で失敗したら、何も消さずに例外を投げる', () => {
    db.run('CREATE TABLE mig053_entries (x INTEGER)');
    expect(() => applyDestructiveReviewFromJudgmentLog(db)).toThrow();
    expect(ids(db, `SELECT id FROM caravan_review_findings`)).toEqual(['f1']);
    expect(ids(db, `SELECT id FROM caravan_edges ORDER BY id`)).toEqual(['e-addr', 'e-bug', 'e-flagged', 'e-prec']);
  });
});
