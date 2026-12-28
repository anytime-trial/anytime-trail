import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { tableExists } from '../../tableExists';
import { applyDestructiveDropKnowledgeGraph } from '../058_drop_knowledge_graph';
import { EXPECTED_MIGRATION_COUNTS, runMigrations } from '../runner';
import { ids } from './specSourcesFixture';

const AT = '2026-12-01T00:00:00.000Z';
const GRAPH_TABLES = [
  'caravan_entities',
  'caravan_edges',
  'caravan_entity_layout',
  'caravan_relation_types',
  'caravan_community_summaries',
  'caravan_entities_fts',
];

function rows(db: BetterSqlite3CaravanDb, sql: string): ReadonlyArray<ReadonlyArray<unknown>> {
  return db.exec(sql)[0]?.values ?? [];
}

function columns(db: BetterSqlite3CaravanDb, table: string): string[] {
  return rows(db, `SELECT name FROM pragma_table_info('${table}')`).map((r) => String(r[0]));
}

function seed(db: BetterSqlite3CaravanDb): void {
  for (const [id, type] of [['rev', 'Review'], ['rf', 'ReviewFinding'], ['file', 'File'], ['commit', 'Commit'], ['bug', 'Bug']]) {
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, type, id, id, AT, AT, AT],
    );
  }
  db.run(`UPDATE caravan_entities SET superseded_by = 'file' WHERE id = 'commit'`);
  for (const [id, s, p, o, type] of [
    ['e-flagged', 'rev', 'flagged', 'rf', 'review'],
    ['e-prec', 'rf', 'precedes', 'bug', 'review'],
    ['e-bug', 'bug', 'affects', 'file', 'bug_history'],
  ]) {
    db.run(
      `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'x')`,
      [id, s, p, o, AT, AT, type],
    );
  }
  db.run(`INSERT INTO caravan_entity_layout (entity_id, x, y, community_id, graph_version, recorded_at) VALUES ('file', 0, 0, 1, 'g', ?)`, [AT]);
  db.run(
    `INSERT INTO caravan_bug_fixes (id, commit_sha, bug_entity_id, package, category, subject_summary, body_excerpt,
       affected_file_paths_json, related_session_id, introduced_commit_sha, committed_at, recorded_at, workspace)
     VALUES ('bf1', 'abc', 'bug', 'trail-db', 'logic', 's', 'b', '["a.ts"]', 'sess', 'def', ?, ?, '/ws')`,
    [AT, AT],
  );
  db.run(
    `INSERT INTO caravan_reviews (id, source_kind, source_ref, source_path, review_entity_id, target_kind, title, reviewer,
       severity_overall, summary, reviewed_at, recorded_at, workspace, trust)
     VALUES ('r1', 'judgment_log', 'log#1', '/l/log.md', 'rev', 'code', 't', 'codex', 'warn', 'sum', ?, ?, '/ws', 'agent')`,
    [AT, AT],
  );
  db.run(
    `INSERT INTO caravan_review_findings (id, review_id, finding_entity_id, finding_index, target_file_path, category, severity,
       finding_text, suggestion_text, disposition, addressed_commit_sha, addressed_at, recorded_at, addressed_source_path)
     VALUES ('f1', 'r1', 'rf', 0, 'a.ts', 'logic', 'warn', 'x', 'y', 'fixed', 'abc', ?, ?, '/l/log.md')`,
    [AT, AT],
  );
  db.run(
    `INSERT INTO caravan_pipeline_state (scope, status, last_processed_at)
     VALUES ('code_incremental', 'idle', ?), ('rag_fts_rebuild', 'idle', ?), ('bug_history_incremental', 'idle', ?)`,
    [AT, AT, AT],
  );
  db.run(
    `INSERT INTO caravan_failed_items (scope, item_key, failed_at, reason) VALUES ('code_incremental', 'k', ?, 'r'), ('judgment_log', 'k', ?, 'r')`,
    [AT, AT],
  );
}

describe('migration 058: 知識グラフを廃止する', () => {
  let db: BetterSqlite3CaravanDb;
  beforeEach(() => {
    db = BetterSqlite3CaravanDb.openInCaravan();
    db.run('PRAGMA foreign_keys = ON');
    runMigrations(db, (version) => version < 58);
    seed(db);
  });
  afterEach(() => db.close());

  it('知識グラフの 6 表を消す', () => {
    runMigrations(db);
    for (const table of GRAPH_TABLES) expect([table, tableExists(db, table)]).toEqual([table, false]);
    expect(rows(db, `SELECT name FROM sqlite_master WHERE name LIKE 'mig058%' OR name LIKE 'caravan_entities_fts%'`)).toEqual([]);
    expect(rows(db, `SELECT name FROM sqlite_temp_master WHERE name LIKE 'mig058%'`)).toEqual([]);
  });

  it('不具合修正・レビュー・指摘の行を、ノードを指す列だけ外して引き継ぐ', () => {
    runMigrations(db);
    expect(columns(db, 'caravan_bug_fixes')).not.toContain('bug_entity_id');
    expect(columns(db, 'caravan_reviews')).not.toContain('review_entity_id');
    expect(columns(db, 'caravan_review_findings')).not.toContain('finding_entity_id');
    expect(rows(db, `SELECT * FROM caravan_bug_fixes`)).toEqual([
      ['bf1', 'abc', 'trail-db', 'logic', 's', 'b', '["a.ts"]', 'sess', 'def', AT, AT, '/ws'],
    ]);
    expect(rows(db, `SELECT id, source_kind, source_ref, source_path, target_kind, title, reviewer, severity_overall, summary, workspace, trust FROM caravan_reviews`)).toEqual([
      ['r1', 'judgment_log', 'log#1', '/l/log.md', 'code', 't', 'codex', 'warn', 'sum', '/ws', 'agent'],
    ]);
    expect(rows(db, `SELECT id, review_id, finding_index, target_file_path, category, severity, finding_text, suggestion_text, disposition, addressed_commit_sha, addressed_at, addressed_source_path FROM caravan_review_findings`)).toEqual([
      ['f1', 'r1', 0, 'a.ts', 'logic', 'warn', 'x', 'y', 'fixed', 'abc', AT, '/l/log.md'],
    ]);
    expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([]);
    expect(rows(db, 'PRAGMA integrity_check')).toEqual([['ok']]);
  });

  it('作り直した表は、制約・索引・レビューから指摘への連鎖削除を保つ', () => {
    runMigrations(db);
    const indexes = ids(db, `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'
      AND tbl_name IN ('caravan_bug_fixes', 'caravan_reviews', 'caravan_review_findings') ORDER BY name`);
    expect(indexes).toEqual([
      'idx_caravan_review_findings_category_pending',
      'idx_caravan_reviews_source_path',
      'idx_memory_bug_fixes_category',
      'idx_memory_bug_fixes_committed_at',
      'idx_memory_bug_fixes_package',
      'idx_memory_bug_fixes_session',
      'idx_memory_bug_fixes_workspace',
      'idx_memory_review_findings_addressed',
      'idx_memory_review_findings_category',
      'idx_memory_review_findings_checklist',
      'idx_memory_review_findings_extracted_by',
      'idx_memory_review_findings_file',
      'idx_memory_review_findings_review',
      'idx_memory_review_findings_target_repo',
      'idx_memory_review_findings_unaddressed',
      'idx_memory_reviews_reviewed_at',
      'idx_memory_reviews_severity',
      'idx_memory_reviews_target_kind',
      'idx_memory_reviews_workspace',
    ]);
    expect(() =>
      db.run(`INSERT INTO caravan_bug_fixes (id, commit_sha, package, category, subject_summary, committed_at, recorded_at)
              VALUES ('bf2', 'abc', 'p', 'logic', 's', ?, ?)`, [AT, AT]),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db.run(`INSERT INTO caravan_review_findings (id, review_id, finding_index, finding_text, recorded_at)
              VALUES ('f2', 'none', 1, 'x', ?)`, [AT]),
    ).toThrow(/FOREIGN KEY/);
    db.run(`DELETE FROM caravan_reviews WHERE id = 'r1'`);
    expect(ids(db, `SELECT id FROM caravan_review_findings`)).toEqual([]);
  });

  it('廃止した取り込みの状態と失敗の記録だけを消す', () => {
    // 失敗の記録の表は 059 が消すので、058 までを当てて確かめる
    runMigrations(db, (version) => version <= 58);
    expect(ids(db, `SELECT scope FROM caravan_pipeline_state`)).toEqual(['bug_history_incremental']);
    expect(ids(db, `SELECT scope FROM caravan_failed_items`)).toEqual(['judgment_log']);
  });

  it('記帳の前に落ちて当て直しても失敗しない', () => {
    applyDestructiveDropKnowledgeGraph(db);
    expect(() => applyDestructiveDropKnowledgeGraph(db)).not.toThrow();
    expect(ids(db, `SELECT id FROM caravan_review_findings`)).toEqual(['f1']);
    expect(ids(db, `SELECT id FROM caravan_bug_fixes`)).toEqual(['bf1']);
  });

  it('途中で失敗したら、何も消さずに例外を投げる', () => {
    db.run(`CREATE TABLE mig058_blocker (id TEXT PRIMARY KEY REFERENCES caravan_relation_types(predicate))`);
    db.run(`INSERT INTO mig058_blocker (id) VALUES ('affects')`);
    expect(() => applyDestructiveDropKnowledgeGraph(db)).toThrow();
    expect(ids(db, `SELECT id FROM caravan_edges ORDER BY id`)).toEqual(['e-bug', 'e-flagged', 'e-prec']);
    expect(columns(db, 'caravan_bug_fixes')).toContain('bug_entity_id');
    expect(ids(db, `SELECT id FROM caravan_review_findings`)).toEqual(['f1']);
  });

  it('FTS5 の無い環境で 058 まで当てた DB を、FTS5 のある環境で開いても失敗しない', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig058-'));
    const filePath = path.join(dir, 'caravan-book.db');
    try {
      const noFts = new BetterSqlite3CaravanDb({ filePath });
      const execMany = noFts.execMany.bind(noFts);
      jest.spyOn(noFts, 'execMany').mockImplementation((sql: string) => {
        if (sql.includes('__fts5_probe')) throw new Error('no such module: fts5');
        execMany(sql);
      });
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      runMigrations(noFts);
      jest.restoreAllMocks();
      // 後回しになった版がある（023 が 13 を記帳するので、件数でなく版で見る）
      expect(rows(noFts, 'SELECT version FROM _migrations WHERE version IN (24, 30, 42, 50, 55)')).toEqual([]);
      noFts.close();

      // FTS5 の有無は接続ごとに覚えるので、開き直す
      const withFts = new BetterSqlite3CaravanDb({ filePath });
      try {
        expect(() => runMigrations(withFts)).not.toThrow();
        expect(rows(withFts, 'SELECT COUNT(*) FROM _migrations')[0][0]).toBe(EXPECTED_MIGRATION_COUNTS[1]);
        for (const table of GRAPH_TABLES) expect([table, tableExists(withFts, table)]).toEqual([table, false]);
      } finally {
        withFts.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('全文索引を持つ DB が FTS5 の無い環境で 058 まで進んでも、FTS5 のある環境で開き直すと索引が消える', () => {
    const ftsTables = ['caravan_entities_fts', 'caravan_episodes_fts', 'caravan_drift_events_fts'];
    const pending = 'SELECT version FROM _migrations WHERE version IN (47, 51, 55)';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig058-'));
    const filePath = path.join(dir, 'caravan-book.db');
    // FTS5 の無い SQLite は、FTS5 の判定にも、FTS5 で作った仮想表の DROP にも失敗する
    const migrateWithoutFts5 = (): void => {
      const noFts = new BetterSqlite3CaravanDb({ filePath });
      try {
        const execMany = noFts.execMany.bind(noFts);
        jest.spyOn(noFts, 'execMany').mockImplementation((sql: string) => {
          if (sql.includes('__fts5_probe') || /DROP TABLE (IF EXISTS )?caravan_\w+_fts/.test(sql)) {
            throw new Error('no such module: fts5');
          }
          execMany(sql);
        });
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        runMigrations(noFts);
        jest.restoreAllMocks();
        for (const table of ftsTables) expect([table, tableExists(noFts, table)]).toEqual([table, true]);
        expect(rows(noFts, pending)).toEqual([]);
      } finally {
        jest.restoreAllMocks();
        noFts.close();
      }
    };
    try {
      const old = new BetterSqlite3CaravanDb({ filePath });
      runMigrations(old, (version) => version < 47);
      for (const table of ftsTables) expect([table, tableExists(old, table)]).toEqual([table, true]);
      old.close();

      migrateWithoutFts5();
      // 058 が適用済みになった後も、FTS5 が無い間は索引を消す版を記帳しない
      migrateWithoutFts5();

      const withFts = new BetterSqlite3CaravanDb({ filePath });
      try {
        runMigrations(withFts);
        expect(rows(withFts, 'SELECT COUNT(*) FROM _migrations')[0][0]).toBe(EXPECTED_MIGRATION_COUNTS[1]);
        for (const table of ftsTables) expect([table, tableExists(withFts, table)]).toEqual([table, false]);
      } finally {
        withFts.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('新しい DB にも当たる', () => {
    const fresh = BetterSqlite3CaravanDb.openInCaravan();
    try {
      fresh.run('PRAGMA foreign_keys = ON');
      runMigrations(fresh);
      for (const table of GRAPH_TABLES) expect([table, tableExists(fresh, table)]).toEqual([table, false]);
      expect(columns(fresh, 'caravan_review_findings')).toContain('review_id');
    } finally {
      fresh.close();
    }
  });
});
