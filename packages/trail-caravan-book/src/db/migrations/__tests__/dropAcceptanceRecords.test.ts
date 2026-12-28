import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../runner';
import { ids, tableExists } from './specSourcesFixture';

// 053: 受入台帳の表を削除する

describe('migration 053: 受入台帳の削除', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig053-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it.each(['caravan_acceptance_records', 'acceptance_records'])(
    '行の入った %s を索引ごと消し、ほかの表は残す',
    (table) => {
      runMigrations(db, (version) => version <= 52);
      db.execMany(`
        CREATE TABLE ${table} (commit_sha TEXT PRIMARY KEY, decided_at TEXT) STRICT;
        CREATE INDEX idx_acceptance_records_decided_at ON ${table}(decided_at);
        INSERT INTO ${table} VALUES ('abc', '2026-12-01T00:00:00.000Z');
      `);
      const others = `SELECT name FROM sqlite_master WHERE name NOT LIKE '%acceptance_records%' ORDER BY name`;
      const before = ids(db, others);

      runMigrations(db, (version) => version <= 53);

      expect(tableExists(db, table)).toBe(false);
      expect(tableExists(db, 'idx_acceptance_records_decided_at')).toBe(false);
      expect(ids(db, others)).toEqual(before);
    },
  );

  it('表の無い DB でも失敗しない', () => {
    expect(() => runMigrations(db)).not.toThrow();
    expect(tableExists(db, 'caravan_acceptance_records')).toBe(false);
  });
});
