import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../runner';
import { ids, tableExists } from './specSourcesFixture';

// 060: 取り込みの実行の記録 3 表を削除する

const AT = '2026-12-01T00:00:00.000Z';
const PIPELINE_TABLES = ['caravan_pipeline_run_logs', 'caravan_pipeline_runs', 'caravan_pipeline_state'];

describe('migration 060: 取り込みの実行の記録 3 表の削除', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig060-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('行の入った 3 表を索引ごと消し、ほかの表と不具合履歴の行は残す', () => {
    runMigrations(db, (version) => version <= 59);
    db.run(
      `INSERT INTO caravan_pipeline_state (scope, status, last_processed_at) VALUES ('bug_history_incremental', 'idle', ?)`,
      [AT],
    );
    db.run(
      `INSERT INTO caravan_pipeline_runs (id, scope, started_at, status) VALUES ('run-1', 'bug_history_incremental', ?, 'success')`,
      [AT],
    );
    db.run(
      `INSERT INTO caravan_pipeline_run_logs (run_id, timestamp, level, message) VALUES ('run-1', ?, 'info', 'm')`,
      [AT],
    );
    db.run(
      `INSERT INTO caravan_bug_fixes (id, commit_sha, package, category, subject_summary, committed_at, recorded_at)
       VALUES ('bf-1', 'sha1', 'pkg', 'logic', 's', ?, ?)`,
      [AT, AT],
    );
    const others = `SELECT name FROM sqlite_master WHERE tbl_name NOT LIKE 'caravan_pipeline_%' ORDER BY name`;
    const leftovers = `SELECT name FROM sqlite_master WHERE tbl_name LIKE 'caravan_pipeline_%'`;
    const before = ids(db, others);
    expect(ids(db, leftovers).length).toBeGreaterThan(PIPELINE_TABLES.length);

    runMigrations(db, (version) => version <= 60);

    for (const table of PIPELINE_TABLES) expect(tableExists(db, table)).toBe(false);
    expect(ids(db, leftovers)).toEqual([]);
    expect(ids(db, others)).toEqual(before);
    expect(ids(db, `SELECT commit_sha FROM caravan_bug_fixes`)).toEqual(['sha1']);
    expect(db.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
    expect(db.exec('PRAGMA integrity_check')[0]?.values).toEqual([['ok']]);
  });

  it('新規 DB には 3 表とも無く、再適用しても失敗しない', () => {
    expect(() => runMigrations(db)).not.toThrow();
    expect(() => runMigrations(db)).not.toThrow();
    for (const table of PIPELINE_TABLES) expect(tableExists(db, table)).toBe(false);
  });
});
