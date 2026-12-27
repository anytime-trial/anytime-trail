import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../runner';

// 040: 廃止した検索履歴（caravan_search_events）をテーブルごと削除する。設計書のテーブルは 041 の担当

function tableExists(db: BetterSqlite3CaravanDb, name: string): boolean {
  const rows = db.exec(`SELECT 1 FROM sqlite_master WHERE type IN ('table', 'index') AND name = ?`, [name]);
  return (rows[0]?.values.length ?? 0) > 0;
}

describe('migration 040: drop_search_events', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig040-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    db.run('PRAGMA foreign_keys = ON');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('新規 DB では検索履歴のテーブルが残らず、040 が記帳される', () => {
    runMigrations(db);
    expect(tableExists(db, 'caravan_search_events')).toBe(false);
    expect(tableExists(db, 'idx_caravan_search_events_occurred_at')).toBe(false);
    expect(db.exec(`SELECT 1 FROM _migrations WHERE version = 40`)[0]?.values ?? []).toHaveLength(1);
  });

  it('039 まで適用済みで行の入った DB を開くと、検索履歴をテーブルごと消す', () => {
    runMigrations(db);
    db.run(`DELETE FROM _migrations WHERE version = 40`);
    db.execMany(`
      CREATE TABLE caravan_search_events (
        id TEXT PRIMARY KEY, occurred_at TEXT NOT NULL, kind TEXT NOT NULL, query TEXT NOT NULL,
        result_count INTEGER, entity_id TEXT, source TEXT NOT NULL DEFAULT 'screen',
        origin TEXT, hit_entity_ids TEXT
      ) STRICT;
      CREATE INDEX idx_caravan_search_events_occurred_at ON caravan_search_events(occurred_at);
      INSERT INTO caravan_search_events (id, occurred_at, kind, query) VALUES ('e1', '2026-12-01T00:00:00.000Z', 'search', 'q');
    `);
    runMigrations(db);

    expect(tableExists(db, 'caravan_search_events')).toBe(false);
    expect(tableExists(db, 'idx_caravan_search_events_occurred_at')).toBe(false);
  });

  it('再適用しても失敗しない（IF EXISTS）', () => {
    runMigrations(db);
    db.run(`DELETE FROM _migrations WHERE version = 40`);
    expect(() => runMigrations(db)).not.toThrow();
  });
});
